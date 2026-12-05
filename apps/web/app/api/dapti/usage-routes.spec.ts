/**
 * The chat's allowance routes (`/api/dapti/usage`, `credits-consent`,
 * `what-is-dapta`, `memory-notice`) and the "What is Dapta?" turns of the
 * stream route, with Dapti, Dapta billing and the dForms API mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { sseText, createFormTurn } from '@/lib/dapti/fixtures';

const getSession = vi.fn();
const hostFetch = vi.fn();
vi.mock('@/lib/auth-session', () => ({
  getSession: (...a: unknown[]) => getSession(...a),
  hostFetch: (...a: unknown[]) => hostFetch(...a),
}));
const notice = vi.fn();
vi.mock('@/lib/admin-api', () => ({ adminApi: { notice: (...a: unknown[]) => notice(...a) } }));

import { GET as usageGET } from './usage/route';
import { POST as consentPOST } from './credits-consent/route';
import { POST as whatIsDaptaPOST } from './what-is-dapta/route';
import { POST as memoryPOST } from './memory-notice/route';
import { POST as streamPOST } from './stream/route';
import { GET as conversationsGET } from './conversations/route';
import { GET as conversationGET } from './conversations/[id]/route';
import { loadDaptiUsageSetup } from '@/lib/dapti/usage-server';

const TOKEN = 'eyJ.secret-iam-token.sig';
const SURFACE_KEY = 'surface-key-never-in-browser';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const upstream = vi.fn();

function post(path: string, body: unknown = {}, contentType = 'application/json') {
  return new NextRequest(`https://forms.example.com${path}`, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
  vi.stubEnv('DAPTI_API_URL', 'https://dapti.example.com');
  vi.stubEnv('DFORMS_SURFACE_KEY', SURFACE_KEY);
  vi.stubEnv('IAM_BASE_URL', '');
  vi.stubEnv('DAPTA_BACKEND_URL', '');
  vi.stubGlobal('fetch', upstream);
  getSession.mockResolvedValue({ provider: 'workos', accessToken: TOKEN, refreshToken: 'r' });
  hostFetch.mockImplementation(async (path: string) => {
    if (path === '/v1/me') return json({ accountId: 'acc-1', daptaWorkspaceId: 'ws-iam-1' });
    if (path === '/v1/me/notices/dapti-memory') return json({ ok: true });
    return json({ error: 'NOT_FOUND' }, 404);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GET /api/dapti/usage', () => {
  it('reads the allowance from Dapti with the token and the surface key, and answers it in camelCase', async () => {
    upstream.mockResolvedValue(json({ mode: 'free', free_used: 12, free_limit: 25, balance: null }));
    const res = await usageGET(new NextRequest('https://forms.example.com/api/dapti/usage'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ usage: { mode: 'free', freeUsed: 12, freeLimit: 25, balance: null } });
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('https://dapti.example.com/dapti/workspaces/ws-iam-1/usage?surface=dforms');
    expect(init.method).toBe('GET');
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.headers['x-dforms-surface-key']).toBe(SURFACE_KEY);
    expect(init.headers['x-client-platform']).toBe('dforms');
  });

  it('reads the balance from Dapta billing when Dapti could not, on credits or when asked', async () => {
    vi.stubEnv('IAM_BASE_URL', 'https://iam.example.com');
    vi.stubEnv('DAPTA_BACKEND_URL', 'https://backend.example.com');
    upstream.mockImplementation(async (url: string) => {
      if (url.includes('/usage?surface=dforms')) return json({ mode: 'credits', free_used: 25, free_limit: 25, balance: null });
      if (url === 'https://iam.example.com/workspace/ws-iam-1') return json({ account_id: 'acc-9', account: { stripe_customer_id: 'cus_1' } });
      if (url === 'https://backend.example.com/billing/acc-9/balance?customer_id=cus_1') return json({ data: { available_credits_ledger: 6840 } });
      return json({}, 404);
    });
    const res = await usageGET(new NextRequest('https://forms.example.com/api/dapti/usage'));
    expect((await res.json()).usage).toEqual({ mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 6840 });

    // Free messages: no balance is read unless the limit screen asks for it.
    upstream.mockClear();
    upstream.mockImplementation(async (url: string) =>
      url.includes('/usage?surface=dforms')
        ? json({ mode: 'free', free_used: 25, free_limit: 25, balance: null })
        : url.includes('/workspace/')
          ? json({ account_id: 'acc-9', account: { stripe_customer_id: 'cus_1' } })
          : json({ data: { available_credits_ledger: 50 } }),
    );
    expect((await (await usageGET(new NextRequest('https://forms.example.com/api/dapti/usage'))).json()).usage.balance).toBeNull();
    expect(upstream).toHaveBeenCalledTimes(1);
    const asked = await usageGET(new NextRequest('https://forms.example.com/api/dapti/usage?balance=1'));
    expect((await asked.json()).usage.balance).toBe(50);
  });

  it('passes billed and exempt through, and never reads a balance for a person who is not billed', async () => {
    vi.stubEnv('IAM_BASE_URL', 'https://iam.example.com');
    vi.stubEnv('DAPTA_BACKEND_URL', 'https://backend.example.com');
    upstream.mockImplementation(async (url: string) =>
      url.includes('/usage?surface=dforms')
        ? json({ mode: 'credits', free_used: 25, free_limit: 25, balance: null, billed: false, exempt: 'team' })
        : json({ data: { available_credits_ledger: 8500 } }),
    );
    for (const path of ['/api/dapti/usage', '/api/dapti/usage?balance=1']) {
      const res = await usageGET(new NextRequest(`https://forms.example.com${path}`));
      expect((await res.json()).usage).toEqual({ mode: 'credits', freeUsed: 25, freeLimit: 25, balance: null, billed: false, exempt: 'team' });
    }
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(upstream.mock.calls.every(([url]) => String(url).includes('/usage?surface=dforms'))).toBe(true);
  });

  it('is off without the chat, 503 without a Dapta workspace, 502 when Dapti does not answer', async () => {
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'false');
    expect((await usageGET(new NextRequest('https://forms.example.com/api/dapti/usage'))).status).toBe(404);
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
    hostFetch.mockResolvedValueOnce(json({ accountId: 'acc-1', daptaWorkspaceId: null }));
    expect((await usageGET(new NextRequest('https://forms.example.com/api/dapti/usage'))).status).toBe(503);
    upstream.mockResolvedValue(json({ detail: 'no' }, 503));
    expect((await usageGET(new NextRequest('https://forms.example.com/api/dapti/usage'))).status).toBe(502);
  });
});

describe('POST /api/dapti/credits-consent', () => {
  it('stores the yes in Dapti', async () => {
    upstream.mockResolvedValue(new Response(null, { status: 204 }));
    const res = await consentPOST(post('/api/dapti/credits-consent'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('https://dapti.example.com/dapti/workspaces/ws-iam-1/credits-consent');
    expect(init.method).toBe('POST');
    expect(init.headers['x-dforms-surface-key']).toBe(SURFACE_KEY);
  });

  it('refuses anything but JSON, and says so when Dapti did not store it', async () => {
    expect((await consentPOST(post('/api/dapti/credits-consent', {}, 'application/x-www-form-urlencoded'))).status).toBe(415);
    expect(upstream).not.toHaveBeenCalled();
    upstream.mockResolvedValue(json({ detail: 'counter unavailable' }, 503));
    expect((await consentPOST(post('/api/dapti/credits-consent'))).status).toBe(502);
  });
});

describe('POST /api/dapti/what-is-dapta', () => {
  it('answers the extra turns Dapti gave', async () => {
    upstream.mockResolvedValueOnce(json({ extra_turns: 2 }));
    expect(await (await whatIsDaptaPOST(post('/api/dapti/what-is-dapta'))).json()).toEqual({ extraTurns: 2 });
    expect(upstream.mock.calls[0]![0]).toBe('https://dapti.example.com/dapti/workspaces/ws-iam-1/usage/what-is-dapta');
    upstream.mockResolvedValueOnce(json({ extra_turns: 0 }));
    expect(await (await whatIsDaptaPOST(post('/api/dapti/what-is-dapta'))).json()).toEqual({ extraTurns: 0 });
  });
});

describe('POST /api/dapti/memory-notice', () => {
  it('stores the note as seen for the person', async () => {
    const res = await memoryPOST(post('/api/dapti/memory-notice'));
    expect(await res.json()).toEqual({ ok: true });
    expect(hostFetch).toHaveBeenCalledWith('/v1/me/notices/dapti-memory', expect.objectContaining({ method: 'POST' }));
  });

  it('stores nothing for someone with no Dapta workspace', async () => {
    hostFetch.mockImplementation(async (path: string) =>
      path === '/v1/me' ? json({ accountId: 'acc-1', daptaWorkspaceId: null }) : json({ ok: true }),
    );
    expect((await memoryPOST(post('/api/dapti/memory-notice'))).status).toBe(503);
    expect(hostFetch).not.toHaveBeenCalledWith('/v1/me/notices/dapti-memory', expect.anything());
  });

  it('is off without the chat', async () => {
    vi.stubEnv('DAPTI_CHAT_ENABLED', '');
    expect((await memoryPOST(post('/api/dapti/memory-notice'))).status).toBe(404);
    expect(hostFetch).not.toHaveBeenCalled();
  });
});

describe('the "What is Dapta?" turns of the stream', () => {
  it('adds the turn\'s instruction to the context, keeping the page line last', async () => {
    upstream.mockResolvedValue(new Response(sseText(createFormTurn()), { headers: { 'content-type': 'text/event-stream' } }));
    await streamPOST(
      new NextRequest('https://forms.example.com/api/dapti/stream', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: '¿Qué es Dapta?', whatIsDapta: 1 }),
      }),
    );
    const context: string = JSON.parse(upstream.mock.calls[0]![1].body).context_injection;
    expect(context.split('\n')[0]).toBe('[dForms]');
    expect(context).toContain('Turn 1 of 2');
    expect(context.trim().split('\n').at(-1)).toBe('The user is on the dForms home (forms list).');
  });

  it('adds nothing on a normal turn, nor for a value it does not know', async () => {
    // A fresh body per turn: the stream route reads its first event.
    upstream.mockImplementation(async () => new Response(sseText(createFormTurn()), { headers: { 'content-type': 'text/event-stream' } }));
    for (const whatIsDapta of [undefined, 3, 'yes']) {
      upstream.mockClear();
      await streamPOST(
        new NextRequest('https://forms.example.com/api/dapti/stream', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ question: 'hola', whatIsDapta }),
        }),
      );
      expect(JSON.parse(upstream.mock.calls[0]![1].body).context_injection).not.toContain('What is Dapta');
    }
  });
});

describe('loadDaptiUsageSetup (the home\'s first paint)', () => {
  it('hands the chat the counter, the links and the memory note', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLATFORM_URL', 'https://app.example.com');
    upstream.mockResolvedValue(json({ mode: 'free', free_used: 3, free_limit: 25, balance: null }));
    notice.mockResolvedValue({ seen: false });
    expect(await loadDaptiUsageSetup({ workspaceId: 'ws-iam-1', locale: 'es' })).toEqual({
      usage: { mode: 'free', freeUsed: 3, freeLimit: 25, balance: null },
      links: {
        claude: '/admin/developers/connect',
        chatgpt: '/admin/developers/connect',
        memory: 'https://app.example.com/account-settings/dapti',
      },
      showMemoryNotice: true,
      locale: 'es',
    });
  });

  it('never shows the memory note twice, nor when its state could not be read', async () => {
    upstream.mockResolvedValue(json({}, 500));
    notice.mockResolvedValueOnce({ seen: true });
    const seen = await loadDaptiUsageSetup({ workspaceId: 'ws-iam-1', locale: 'en' });
    expect(seen?.showMemoryNotice).toBe(false);
    expect(seen?.usage).toBeNull();
    notice.mockRejectedValueOnce(new Error('down'));
    expect((await loadDaptiUsageSetup({ workspaceId: 'ws-iam-1', locale: 'en' }))?.showMemoryNotice).toBe(false);
  });

  it('without a Dapta workspace: no counter, and the memory note is neither read nor shown', async () => {
    notice.mockResolvedValue({ seen: false });
    const setup = await loadDaptiUsageSetup({ workspaceId: null, locale: 'en' });
    expect(setup).toMatchObject({ usage: null, showMemoryNotice: false, locale: 'en' });
    expect(setup?.links.chatgpt).toBe('/admin/developers/connect');
    expect(notice).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it('is null when the chat is off', async () => {
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'false');
    expect(await loadDaptiUsageSetup({ workspaceId: 'ws-iam-1', locale: 'en' })).toBeNull();
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('one caller resolver for every chat route', () => {
  const routes: [string, () => Promise<Response>][] = [
    ['usage', () => usageGET(new NextRequest('https://forms.example.com/api/dapti/usage'))],
    ['credits-consent', () => consentPOST(post('/api/dapti/credits-consent'))],
    ['what-is-dapta', () => whatIsDaptaPOST(post('/api/dapti/what-is-dapta'))],
    ['memory-notice', () => memoryPOST(post('/api/dapti/memory-notice'))],
    ['conversations', () => conversationsGET()],
    [
      'conversation',
      () => conversationGET(new Request('https://forms.example.com/api/dapti/conversations/c-1'), { params: Promise.resolve({ id: 'c-1' }) }),
    ],
  ];

  it.each(routes)('%s: 502 when the dForms API cannot be reached or fails, never a crash', async (_name, call) => {
    hostFetch.mockRejectedValueOnce(new TypeError('fetch failed'));
    let res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
    hostFetch.mockResolvedValueOnce(json({ error: 'x' }, 500));
    res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each(routes)('%s: 503 without a Dapta workspace, 404 with the chat off', async (_name, call) => {
    hostFetch.mockResolvedValueOnce(json({ accountId: 'acc-1', daptaWorkspaceId: null }));
    let res = await call();
    expect(res.status).toBe(503);
    // The stream route's code for the same case: Dapti cannot run in this workspace.
    expect(await res.json()).toEqual({ error: 'DAPTI_NOT_IN_WORKSPACE' });
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'false');
    res = await call();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'NOT_FOUND' });
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('every chat route acts only in the workspace the tab shows', () => {
  const pinned = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
    new NextRequest(`https://forms.example.com${url}`, { ...init, headers: { ...init.headers, 'x-dapti-workspace': 'acc-1' } });
  const jsonPost = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
  const routes: [string, () => Promise<Response>][] = [
    ['usage', () => usageGET(pinned('/api/dapti/usage'))],
    ['credits-consent', () => consentPOST(pinned('/api/dapti/credits-consent', jsonPost))],
    ['what-is-dapta', () => whatIsDaptaPOST(pinned('/api/dapti/what-is-dapta', jsonPost))],
    ['memory-notice', () => memoryPOST(pinned('/api/dapti/memory-notice', jsonPost))],
    ['conversations', () => conversationsGET(pinned('/api/dapti/conversations'))],
    ['conversation', () => conversationGET(pinned('/api/dapti/conversations/c-1'), { params: Promise.resolve({ id: 'c-1' }) })],
  ];

  it.each(routes)('%s: 409 with the current workspace when another tab switched dForms', async (_name, call) => {
    hostFetch.mockImplementation(async () => json({ accountId: 'acc-2', accountName: 'Acme', daptaWorkspaceId: 'ws-iam-2' }));
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'WORKSPACE_CHANGED', current: { accountId: 'acc-2', name: 'Acme' } });
    expect(upstream).not.toHaveBeenCalled();
    // Only `/v1/me` was read: nothing was written in the other workspace.
    expect(hostFetch.mock.calls.map((c) => c[0])).toEqual(['/v1/me']);
  });

  it.each(routes)('%s: goes on as before when the tab is on the same workspace', async (_name, call) => {
    upstream.mockResolvedValue(json({ conversations: [], mode: 'free', free_used: 0, free_limit: 25, extra_turns: 0 }));
    const res = await call();
    expect(res.status).not.toBe(409);
  });
});
