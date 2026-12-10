import { AsyncLocalStorage } from 'node:async_hooks';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * The old-host hop for the dashboard, the wizard and the session refresh.
 *
 * Requests use the address the standalone server really listens on; the
 * public host only exists in the headers, as behind a proxy.
 */

const state = vi.hoisted(() => {
  class Redirect extends Error {
    constructor(readonly url: string) {
      super(`NEXT_REDIRECT:${url}`);
    }
  }
  return {
    Redirect,
    /** The request being served: what `cookies()` and `headers()` answer from. */
    current: { jar: new Map<string, string>(), headers: new Headers(), writes: [] as string[] },
  };
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = state.current.jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
    set: (name: string, value: string) => {
      state.current.writes.push(name);
      state.current.jar.set(name, value);
    },
    delete: (name: string) => {
      state.current.writes.push(name);
      state.current.jar.delete(name);
    },
  }),
  headers: async () => state.current.headers,
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new state.Redirect(url);
  },
}));

import { config, proxy } from './proxy';
import { GET as refreshRoute } from './app/api/auth/refresh/route';
import { GET as logoutRoute } from './app/api/auth/logout/route';
import { adminApi } from './lib/admin-api';
import { decodeSession, encodeSession, type Session } from './lib/auth-session';
import { SESSION_COOKIE } from './lib/session';

// Next's matcher helper reads its async storage at import time, which only a
// running Next server provides globally.
let doesMatch: (url: string) => boolean;
beforeAll(async () => {
  (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
  const { unstable_doesMiddlewareMatch } = await import('next/experimental/testing/server');
  doesMatch = (url) => unstable_doesMiddlewareMatch({ config, url, nextConfig: {} });
});

const CANONICAL = 'https://app.example.com';
const OLD = 'forms.example.org';
const LISTEN = 'http://0.0.0.0:3000';

const at = (path: string, headers: Record<string, string>, method = 'GET') =>
  new NextRequest(`${LISTEN}${path}`, { method, headers });

const expectHop = (res: Response, path: string) => {
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe(`${CANONICAL}${path}`);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('set-cookie')).toBeNull();
};
const expectPass = (res: Response) => {
  expect(res.headers.get('location')).toBeNull();
  expect(res.headers.get('x-middleware-next')).toBe('1');
};

describe('proxy matcher', () => {
  const HOPPED = [
    '/admin',
    '/admin/forms/f1/submissions?view=all&page=2',
    '/admin/developers/connect',
    '/admin/forms/f1/submissions/export?ids=a,b',
    '/onboarding',
    '/onboarding?step=3',
    '/api/auth/refresh',
  ];
  const UNTOUCHED = [
    '/',
    '/login',
    '/login?signedout=1',
    '/acme/f/contact',
    '/acme/f/contact?embed=1',
    '/acme/jane/contact',
    '/acme/jane/contact?embed=1&utm_source=x',
    '/acme/jane',
    '/acme/f/contact/opengraph-image',
    '/embed.js',
    '/file/tok_abc',
    '/api/public/forms/acme/contact',
    '/api/public/forms/acme/contact/submissions',
    '/_next/static/chunks/main.js',
    '/_next/image?url=%2Fforms_logo.svg&w=64&q=75',
    '/icon.svg',
    '/apple-icon.png',
    '/forms_logo.svg',
    '/onboarding/hubspot.svg',
    '/mcp/logos/claude.svg',
    '/api/auth/login',
    '/api/auth/logout',
    '/api/auth/callback',
    '/api/workspace/reset',
    '/preview',
    '/administrator',
    '/onboardingx',
  ];

  it.each(HOPPED)('runs on %s', (url) => {
    expect(doesMatch(url)).toBe(true);
  });

  it.each(UNTOUCHED)('never runs on %s (it keeps serving on the old host)', (url) => {
    expect(doesMatch(url)).toBe(false);
  });
});

describe('proxy on a host other than PUBLIC_APP_URL', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('PUBLIC_APP_URL', CANONICAL);
  });

  it.each([
    '/admin',
    '/admin/forms/f1/submissions?view=all&page=2',
    '/admin/forms/f1/edit?step=s2&q=a+b&empty=&bare',
    '/onboarding?step=3',
    '/api/auth/refresh',
    '/api/auth/refresh?reason=x',
  ])('GET %s: 302 to the same path and query on PUBLIC_APP_URL, no cookie', (path) => {
    expectHop(proxy(at(path, { host: OLD, 'sec-fetch-mode': 'navigate' })), path);
  });

  it('hops a HEAD, and a request without fetch metadata (curl, an old client)', () => {
    expectHop(proxy(at('/admin/forms', { host: OLD }, 'HEAD')), '/admin/forms');
    expectHop(proxy(at('/admin/forms', { host: OLD })), '/admin/forms');
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])(
    'lets a %s through: a Server Action or form post from a tab opened before the move keeps working there',
    (method) => {
      expectPass(proxy(at('/admin/forms/f1/edit', { host: OLD, 'next-action': 'abc123' }, method)));
      expectPass(proxy(at('/onboarding', { host: OLD }, method)));
    },
  );

  it.each(['cors', 'same-origin', 'no-cors'])(
    'lets a page fetch() through (Sec-Fetch-Mode: %s): it cannot follow a cross-origin redirect',
    (mode) => {
      expectPass(proxy(at('/admin/integrations/calendly/event-types', { host: OLD, 'sec-fetch-mode': mode })));
      expectPass(proxy(at('/admin/forms/f1', { host: OLD, 'sec-fetch-mode': mode })));
      expectPass(proxy(at('/onboarding', { host: OLD, 'sec-fetch-mode': mode })));
    },
  );

  it('hops the refresh for a fetch() too: it never runs its session logic on another host', () => {
    expectHop(proxy(at('/api/auth/refresh', { host: OLD, 'sec-fetch-mode': 'cors' })), '/api/auth/refresh');
  });

  it('reads X-Forwarded-Host before Host, and a forged one can only send its sender to PUBLIC_APP_URL', () => {
    expectHop(proxy(at('/admin', { 'x-forwarded-host': OLD, host: 'web:3000' })), '/admin');
    expectPass(proxy(at('/admin', { 'x-forwarded-host': 'app.example.com', host: 'web:3000' })));
    const forged = proxy(at('/admin', { 'x-forwarded-host': 'evil.example.net', host: 'app.example.com' }));
    expect(new URL(forged.headers.get('location')!).origin).toBe(CANONICAL);
  });

  it('does not loop on the dev server answering under another name for its own address', () => {
    // `next dev` on localhost:3000 opened as 127.0.0.1:3000: Next would turn a
    // redirect to its own listen address into a relative Location.
    vi.stubEnv('PUBLIC_APP_URL', 'http://localhost:3000');

    expectPass(proxy(new NextRequest('http://localhost:3000/admin', { headers: { host: '127.0.0.1:3000' } })));
  });
});

describe('proxy where nothing changes', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('PUBLIC_APP_URL', CANONICAL);
  });

  it('on the PUBLIC_APP_URL host, whatever the case or port', () => {
    for (const host of ['app.example.com', 'APP.Example.com', 'app.example.com:443']) {
      expectPass(proxy(at('/admin/forms', { host, 'sec-fetch-mode': 'navigate' })));
      expectPass(proxy(at('/api/auth/refresh', { host, 'sec-fetch-mode': 'navigate' })));
    }
  });

  it('without PUBLIC_APP_URL (self-host dev), blank or unparseable', () => {
    for (const value of ['', '   ', 'not a url']) {
      vi.stubEnv('PUBLIC_APP_URL', value);
      expectPass(proxy(at('/admin/forms', { host: OLD })));
      expectPass(proxy(at('/api/auth/refresh', { host: OLD })));
    }
  });

  it('when no host can be read', () => {
    expectPass(proxy(at('/admin', {})));
  });
});

/**
 * The domain-move rehearsal, end to end: a browser with one cookie jar per
 * host, the real proxy, refresh and logout routes, the real session code, and
 * the real admin API client's 401 handling. Only the network (API, identity
 * service) and Next's request scope are stand-ins.
 */
describe('an old-host admin link while signed in on PUBLIC_APP_URL', () => {
  const IAM = 'https://iam.example.com/iam';
  const LIVE = new Set(['canon-access', 'canon-access-2', 'old-access']);
  const canonicalSession: Session = {
    provider: 'workos',
    accessToken: 'canon-access',
    refreshToken: 'canon-refresh',
    sessionId: 'session_shared',
  };
  const fetchMock = vi.fn();
  const revokes: unknown[] = [];
  const jars = new Map<string, Map<string, string>>();
  const jarOf = (hostname: string) => {
    if (!jars.has(hostname)) jars.set(hostname, new Map());
    return jars.get(hostname)!;
  };
  const sessionOn = (hostname: string) => decodeSession(jarOf(hostname).get(SESSION_COOKIE));

  /** One request, served the way Next would: the proxy first when its matcher says so. */
  async function serve(url: URL, useProxy: boolean): Promise<Response> {
    const headers = { host: url.host, 'sec-fetch-mode': 'navigate' };
    state.current = { jar: jarOf(url.hostname), headers: new Headers(headers), writes: [] };
    const req = at(`${url.pathname}${url.search}`, headers);
    if (useProxy && doesMatch(`${url.pathname}${url.search}`)) {
      const res = proxy(req);
      if (res.headers.get('location')) {
        expect(state.current.writes).toEqual([]);
        return res;
      }
      // What the proxy put on the request reaches the render, as in Next.
      const back = res.headers.get('x-middleware-request-x-quill-return');
      if (back) state.current.headers.set('x-quill-return', back);
    }
    if (url.pathname === '/api/auth/refresh') return refreshRoute(req);
    if (url.pathname === '/api/auth/logout') return logoutRoute(req);
    if (url.pathname === '/login') return new Response('sign-in page', { status: 200 });
    if (url.pathname === '/api/auth/login') return new Response('hosted login', { status: 200 });
    if (url.pathname.startsWith('/admin')) {
      // The admin render's auth gate. In the app its redirect rides a streamed
      // 200 (step 1 of the rehearsal); the browser follows it all the same.
      try {
        await adminApi.me();
        return new Response('dashboard', { status: 200 });
      } catch (e) {
        if (e instanceof state.Redirect) return new Response(null, { status: 307, headers: { location: e.url } });
        throw e;
      }
    }
    throw new Error(`no route for ${url.href}`);
  }

  /** Follows redirects like a browser, resolving relative ones against the current URL. */
  async function open(start: string, { useProxy = true } = {}) {
    const trail: string[] = [];
    let url = new URL(start);
    for (let i = 0; i < 10; i++) {
      trail.push(url.href);
      const res = await serve(url, useProxy);
      const location = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !location) return { trail, res };
      url = new URL(location, url);
    }
    throw new Error(`redirect loop: ${trail.join(' -> ')}`);
  }

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('PUBLIC_APP_URL', CANONICAL);
    vi.stubEnv('AUTH_PROVIDER', 'workos');
    vi.stubEnv('IAM_BASE_URL', IAM);
    vi.stubEnv('WEB_SESSION_SECRET', 'test-secret-test-secret-test-secret');
    vi.stubGlobal('fetch', fetchMock);
    revokes.length = 0;
    jars.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/me')) {
        const auth = (init?.headers as Record<string, string> | undefined)?.authorization ?? '';
        return LIVE.has(auth.replace(/^Bearer /, '')) ? json(200, { email: 'owner@example.com' }) : json(401, {});
      }
      if (url === `${IAM}/auth/refresh`) {
        const { refresh_token } = JSON.parse(String(init?.body)) as { refresh_token: string };
        return refresh_token === 'canon-refresh'
          ? json(200, { access_token: 'canon-access-2', refresh_token: 'canon-refresh-2' })
          : json(401, {});
      }
      if (url === `${IAM}/auth/logout?redirect=false`) {
        revokes.push(JSON.parse(String(init?.body)));
        return json(200, {});
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    // Signed in on the canonical host only: cookies are host-only.
    jarOf('app.example.com').set(SESSION_COOKIE, encodeSession(canonicalSession));
  });

  const LINK = `https://${OLD}/admin/forms/f1/submissions?view=all`;

  it('without the hop, reproduces the rehearsal: the old link ends on the canonical logout', async () => {
    const { trail } = await open(LINK, { useProxy: false });

    expect(trail).toEqual([
      LINK,
      `https://${OLD}/api/auth/refresh`,
      `${CANONICAL}/api/auth/logout?reason=expired`,
      `${CANONICAL}/login?signedout=1`,
    ]);
    expect(sessionOn('app.example.com')).toBeNull();
    expect(revokes).toEqual([{ workos_session_id: 'session_shared', session_id: 'session_shared' }]);
  });

  it('with the hop: the old link opens on PUBLIC_APP_URL, signed in, and nothing is revoked', async () => {
    const { trail, res } = await open(LINK);

    expect(trail).toEqual([LINK, `${CANONICAL}/admin/forms/f1/submissions?view=all`]);
    expect(await res.text()).toBe('dashboard');
    expect(trail.some((u) => u.includes('/api/auth/logout'))).toBe(false);
    expect(sessionOn('app.example.com')).toEqual(canonicalSession);
    expect(revokes).toEqual([]);
  });

  it('a refresh reached on the old host runs where the session lives, and returns to the dashboard', async () => {
    // What a render already under way on the old host would do on a 401.
    const { trail, res } = await open(`https://${OLD}/api/auth/refresh`);

    expect(trail).toEqual([`https://${OLD}/api/auth/refresh`, `${CANONICAL}/api/auth/refresh`, `${CANONICAL}/admin`]);
    expect(await res.text()).toBe('dashboard');
    expect(sessionOn('app.example.com')).toMatchObject({ accessToken: 'canon-access-2', refreshToken: 'canon-refresh-2' });
    expect(jarOf(OLD).size).toBe(0);
    expect(revokes).toEqual([]);
  });

  it('a sign-out on the old host clears only that host, stays there, and revokes nothing', async () => {
    // A cookie left from before the move, on the same upstream session.
    jarOf(OLD).set(SESSION_COOKIE, encodeSession({ ...canonicalSession, accessToken: 'old-access' }));

    const { trail } = await open(`https://${OLD}/api/auth/logout`);

    expect(trail).toEqual([`https://${OLD}/api/auth/logout`, `https://${OLD}/login?signedout=1`]);
    expect(sessionOn(OLD)).toBeNull();
    expect(sessionOn('app.example.com')).toEqual(canonicalSession);
    expect(revokes).toEqual([]);
  });

  /**
   * The link of an email: one playbook, asking for its PDF. It has to survive
   * an expired or missing session; no other page changes.
   */
  describe('a playbook link with a session that ran out', () => {
    const PLAYBOOK = '/admin/playbooks/guia?lang=en&pdf=1';
    const NEXT = `next=${encodeURIComponent(PLAYBOOK)}`;
    const expired = (refreshToken: string) =>
      jarOf('app.example.com').set(
        SESSION_COOKIE,
        encodeSession({ ...canonicalSession, accessToken: 'expired', refreshToken }),
      );

    it('refreshes and comes back to the playbook, download request included', async () => {
      expired('canon-refresh');

      const { trail, res } = await open(`${CANONICAL}${PLAYBOOK}`);

      expect(trail).toEqual([
        `${CANONICAL}${PLAYBOOK}`,
        `${CANONICAL}/api/auth/refresh?${NEXT}`,
        `${CANONICAL}${PLAYBOOK}`,
      ]);
      expect(await res.text()).toBe('dashboard');
    });

    it('from the old host too', async () => {
      expired('canon-refresh');

      const { trail } = await open(`https://${OLD}${PLAYBOOK}`);

      expect(trail.at(-1)).toBe(`${CANONICAL}${PLAYBOOK}`);
    });

    it('goes to the hosted login with the destination when there is no session', async () => {
      jars.clear();

      const { trail, res } = await open(`${CANONICAL}${PLAYBOOK}`);

      expect(trail).toEqual([
        `${CANONICAL}${PLAYBOOK}`,
        `${CANONICAL}/api/auth/refresh?${NEXT}`,
        `${CANONICAL}/api/auth/login?${NEXT}`,
      ]);
      expect(await res.text()).toBe('hosted login');
      expect(revokes).toEqual([]);
    });

    it('keeps the destination on the signed-out landing when the refresh token is dead', async () => {
      expired('dead-refresh');

      const { trail } = await open(`${CANONICAL}${PLAYBOOK}`);

      expect(trail.at(-1)).toBe(`${CANONICAL}/login?signedout=1&${NEXT}`);
      expect(sessionOn('app.example.com')).toBeNull();
      expect(revokes).toHaveLength(1);
    });

    it.each(['/admin/forms/f1', '/admin/playbooks/guia?lang=en&pdf=1&utm_source=x'])(
      'leaves %s as it was: the dashboard home after the refresh',
      async (path) => {
        expired('canon-refresh');

        const { trail } = await open(`${CANONICAL}${path}`);

        expect(trail).toEqual([`${CANONICAL}${path}`, `${CANONICAL}/api/auth/refresh`, `${CANONICAL}/admin`]);
      },
    );
  });

  it('a sign-out on PUBLIC_APP_URL still revokes and lands there, as before', async () => {
    const { trail } = await open(`${CANONICAL}/api/auth/logout`);

    expect(trail).toEqual([`${CANONICAL}/api/auth/logout`, `${CANONICAL}/login?signedout=1`]);
    expect(sessionOn('app.example.com')).toBeNull();
    expect(revokes).toHaveLength(1);
  });
});

/**
 * The first-party browser id (lib/browser-id.ts): the proxy mints it on a
 * dashboard or wizard load when the browser has none, on the response AND on
 * the request (so the page rendered by this request forwards it), and never
 * on a hop to another host. Signing out leaves it alone.
 */
describe('proxy and the wizard\'s arrival in the chat with Dapti', () => {
  const BID = 'Q2hyb21lQ2hyb21lQ2hyb21lQ2hyb21lQ2hyb21lQ2g';
  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('PUBLIC_APP_URL', CANONICAL);
  });
  const marked = (res: Response) => res.headers.get('x-middleware-request-x-forms-rail-arrival');

  it('marks the home load the wizard sends into the chat, so the rail is drawn collapsed from the first paint', () => {
    const res = proxy(at('/admin?start=chat&use_case=leads&demo=frm_1', { host: 'app.example.com', cookie: `dforms_bid=${BID}`, 'sec-fetch-mode': 'navigate' }));
    expectPass(res);
    expect(marked(res)).toBe('1');
  });

  it('marks nothing on any other load, and drops a mark that came with the request', () => {
    expect(marked(proxy(at('/admin', { host: 'app.example.com', cookie: `dforms_bid=${BID}` })))).toBeNull();
    expect(marked(proxy(at('/admin/forms?start=chat', { host: 'app.example.com', cookie: `dforms_bid=${BID}` })))).toBeNull();
    const forged = proxy(at('/admin', { host: 'app.example.com', cookie: `dforms_bid=${BID}`, 'x-forms-rail-arrival': '1' }));
    expect(marked(forged)).toBeNull();
    expect(forged.headers.get('x-middleware-override-headers') ?? '').not.toContain('x-forms-rail-arrival');
  });
});

describe('proxy and the browser id', () => {
  const BID = 'Q2hyb21lQ2hyb21lQ2hyb21lQ2hyb21lQ2hyb21lQ2g';

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('PUBLIC_APP_URL', CANONICAL);
  });

  const setCookie = (res: Response) => res.headers.get('set-cookie') ?? '';

  it('mints dforms_bid on a dashboard load without one: httpOnly, Lax, two years', () => {
    const res = proxy(at('/admin', { host: 'app.example.com', 'sec-fetch-mode': 'navigate' }));
    expectPass(res);
    const cookie = setCookie(res);
    expect(cookie).toMatch(/^dforms_bid=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Max-Age=63072000/);
    // The same id rides on to the page's own request.
    const id = /^dforms_bid=([^;]+)/.exec(cookie)![1];
    expect(res.headers.get('x-middleware-request-cookie') ?? '').toContain(`dforms_bid=${id}`);
  });

  it('mints it on the wizard and on a page fetch() too', () => {
    expect(setCookie(proxy(at('/onboarding', { host: 'app.example.com', 'sec-fetch-mode': 'navigate' })))).toContain('dforms_bid=');
    expect(setCookie(proxy(at('/admin/forms', { host: 'app.example.com', 'sec-fetch-mode': 'cors' })))).toContain('dforms_bid=');
  });

  it('leaves an existing one alone', () => {
    const res = proxy(at('/admin', { host: 'app.example.com', cookie: `dforms_bid=${BID}` }));
    expectPass(res);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('replaces a malformed one', () => {
    const res = proxy(at('/admin', { host: 'app.example.com', cookie: 'dforms_bid=short' }));
    expect(setCookie(res)).toMatch(/^dforms_bid=[A-Za-z0-9_-]{43};/);
  });

  it('sets nothing on a hop to PUBLIC_APP_URL: that host mints its own', () => {
    expectHop(proxy(at('/admin', { host: OLD, 'sec-fetch-mode': 'navigate' })), '/admin');
  });

  it('the dashboard forwards it to the API on every server-side call (admin-api)', async () => {
    vi.stubEnv('AUTH_PROVIDER', 'local');
    vi.stubEnv('WEB_SESSION_SECRET', 'test-secret-test-secret-test-secret');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ email: 'ana@example.com' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    state.current = {
      jar: new Map([
        [SESSION_COOKIE, encodeSession({ provider: 'local', email: 'ana@example.com' })],
        ['dforms_bid', BID],
      ]),
      headers: new Headers({ host: 'app.example.com' }),
      writes: [],
    };
    await adminApi.me();
    const headers = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['x-quill-browser']).toBe(BID);
    // Without the cookie, no header (and nothing invented).
    state.current.jar.delete('dforms_bid');
    await adminApi.me();
    const bare = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(bare['x-quill-browser']).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('survives signing out: the logout route clears the session and nothing else', async () => {
    vi.stubEnv('AUTH_PROVIDER', 'local');
    vi.stubEnv('WEB_SESSION_SECRET', 'test-secret-test-secret-test-secret');
    const jar = new Map<string, string>([
      [SESSION_COOKIE, encodeSession({ provider: 'local', email: 'ana@example.com' })],
      ['dforms_bid', BID],
    ]);
    state.current = { jar, headers: new Headers({ host: 'app.example.com' }), writes: [] };
    const res = await logoutRoute(at('/api/auth/logout', { host: 'app.example.com' }));
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect(jar.get('dforms_bid')).toBe(BID);
    expect(state.current.writes).not.toContain('dforms_bid');
    expect(res.headers.get('set-cookie') ?? '').not.toContain('dforms_bid');
  });
});

/**
 * The address of a playbook page, put on the request for the render that may
 * answer 401 there (lib/return-path.ts). Only ever the proxy's own value.
 */
describe('proxy and the playbook return path', () => {
  const BID = 'Q2hyb21lQ2hyb21lQ2hyb21lQ2hyb21lQ2hyb21lQ2g';
  const headers = { host: 'app.example.com', cookie: `dforms_bid=${BID}`, 'sec-fetch-mode': 'navigate' };
  const forwarded = (res: Response) => res.headers.get('x-middleware-request-x-quill-return');

  beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv('PUBLIC_APP_URL', CANONICAL);
  });

  it.each(['/admin/playbooks', '/admin/playbooks/guia', '/admin/playbooks/guia?lang=en&pdf=1'])('names %s', (path) => {
    const res = proxy(at(path, headers));
    expectPass(res);
    expect(forwarded(res)).toBe(path);
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it("leaves the router's own parameter out of it", () => {
    expect(forwarded(proxy(at('/admin/playbooks/guia?_rsc=1ab2', headers)))).toBe('/admin/playbooks/guia');
    expect(forwarded(proxy(at('/admin/playbooks/guia?lang=en&pdf=1&_rsc=1ab2', headers)))).toBe(
      '/admin/playbooks/guia?lang=en&pdf=1',
    );
  });

  it.each(['/admin', '/admin/forms', '/admin/playbooks?category=ads', '/onboarding'])('names nothing on %s', (path) => {
    expect(forwarded(proxy(at(path, headers)))).toBeNull();
  });

  it.each(['/admin', '/admin/forms', '/admin/playbooks/guia'])(
    'drops a return header that arrived with the request (%s)',
    (path) => {
      const res = proxy(at(path, { ...headers, 'x-quill-return': '/admin/playbooks/otro' }));
      expect(forwarded(res)).toBe(path.startsWith('/admin/playbooks') ? path : null);
      expect(res.headers.get('x-middleware-override-headers')).toContain('cookie');
    },
  );
});
