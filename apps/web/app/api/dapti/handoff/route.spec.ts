/**
 * `POST /api/dapti/handoff`: the "Do it with Dapti" button. The server stores
 * the person's request with the identity service and answers a Dapta link that
 * starts Dapti there with it; the browser never sees a credential.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const getSession = vi.fn();
vi.mock('@/lib/auth-session', () => ({ getSession: (...a: unknown[]) => getSession(...a) }));

import { POST } from './route';
import { handoffRateLimit } from '@/lib/dapti/handoff-server';

/** The identity service's answer: a UUID, the only thing that travels in the link. */
const STORED_ID = ['00000000', '0000', '4000', '8000', '000000000001'].join('-');
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A platform JWT whose payload names the person (`sub`); the signature is never read here. */
function jwt(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ sub })).toString('base64url');
  return `eyJhbGciOiJIUzI1NiJ9.${payload}.signature-never-read`;
}

const upstream = vi.fn();

function post(body: unknown, contentType = 'application/json') {
  return new NextRequest('https://forms.example.com/api/dapti/handoff', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  handoffRateLimit.reset();
  vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
  vi.stubEnv('DAPTI_API_URL', 'https://dapti.example.com');
  vi.stubEnv('DFORMS_SURFACE_KEY', 'surface-key');
  vi.stubEnv('IAM_BASE_URL', 'https://iam.example.com/iam/');
  vi.stubEnv('NEXT_PUBLIC_PLATFORM_URL', 'https://app.example.com');
  vi.stubGlobal('fetch', upstream);
  getSession.mockResolvedValue({ provider: 'workos', accessToken: jwt('user-1'), refreshToken: 'r' });
  upstream.mockResolvedValue(json({ prompt_token: STORED_ID, expires_in: 600 }, 201));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/dapti/handoff', () => {
  it('stores the request with the identity service and answers the Dapta link that carries it', async () => {
    const res = await POST(post({ prompt: '  Crea un agente de voz que llame a quienes respondan Leads Q1  ' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ url: `https://app.example.com/home?prompt_token=${STORED_ID}` });

    expect(upstream).toHaveBeenCalledTimes(1);
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('https://iam.example.com/iam/prompt');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ text: 'Crea un agente de voz que llame a quienes respondan Leads Q1' });
    // The prompt store is public: the person's token never leaves this server for it.
    expect(JSON.stringify(init.headers).toLowerCase()).not.toContain('authorization');
    expect(JSON.stringify(init)).not.toContain(jwt('user-1'));
  });

  it('builds the link on the Dapta app, whatever path the platform URL carries', async () => {
    vi.stubEnv('NEXT_PUBLIC_PLATFORM_URL', 'https://app.example.com/some/page?x=1');
    const body = await (await POST(post({ prompt: 'Hola' }))).json();
    expect(body.url).toBe(`https://app.example.com/home?prompt_token=${STORED_ID}`);
  });

  it('caps the request at 2,000 characters before it is stored', async () => {
    await POST(post({ prompt: 'a'.repeat(2500) }));
    expect(JSON.parse(upstream.mock.calls[0]![1].body).text).toBe('a'.repeat(2000));
  });

  it('answers the plain Dapta app when the identity service fails, so the button still opens it', async () => {
    for (const failure of [
      () => upstream.mockRejectedValueOnce(new Error('down')),
      () => upstream.mockResolvedValueOnce(json({ message: 'boom' }, 500)),
      () => upstream.mockResolvedValueOnce(json({ expires_in: 600 }, 201)),
      () => upstream.mockResolvedValueOnce(json({ prompt_token: '../../evil?x=1', expires_in: 600 }, 201)),
      () => upstream.mockResolvedValueOnce(new Response('not json', { status: 201 })),
    ]) {
      failure();
      const res = await POST(post({ prompt: 'Hola' }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ url: 'https://app.example.com/', fallback: true });
    }
  });

  it('answers the plain Dapta app when no identity service is configured, without calling out', async () => {
    vi.stubEnv('IAM_BASE_URL', '');
    const res = await POST(post({ prompt: 'Hola' }));
    expect(await res.json()).toEqual({ url: 'https://app.example.com/', fallback: true });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('needs a session', async () => {
    getSession.mockResolvedValueOnce(null);
    const res = await POST(post({ prompt: 'Hola' }));
    expect(res.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('takes JSON only', async () => {
    const res = await POST(post('prompt=Hola', 'application/x-www-form-urlencoded'));
    expect(res.status).toBe(415);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a missing or empty request', async () => {
    for (const body of [{}, { prompt: '   ' }, { prompt: 42 }, '{not json']) {
      const res = await POST(post(body));
      expect(res.status).toBe(400);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it('is off where the chat is off, or where there is no Dapta app to open', async () => {
    vi.stubEnv('DAPTI_CHAT_ENABLED', '');
    expect((await POST(post({ prompt: 'Hola' }))).status).toBe(404);
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_PLATFORM_URL', 'javascript:alert(1)');
    expect((await POST(post({ prompt: 'Hola' }))).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('lets one person open Dapta at most 10 times a minute, and counts each person apart', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-03T10:00:00Z'), toFake: ['Date'] });
    try {
      for (let i = 0; i < 10; i++) expect((await POST(post({ prompt: `Hola ${i}` }))).status).toBe(200);
      const limited = await POST(post({ prompt: 'Hola 11' }));
      expect(limited.status).toBe(429);
      expect(limited.headers.get('retry-after')).toBe('60');
      expect(upstream).toHaveBeenCalledTimes(10);

      getSession.mockResolvedValueOnce({ provider: 'workos', accessToken: jwt('user-2') });
      expect((await POST(post({ prompt: 'Hola' }))).status).toBe(200);

      vi.setSystemTime(new Date('2026-12-03T10:01:01Z'));
      expect((await POST(post({ prompt: 'Hola again' }))).status).toBe(200);
    } finally {
      vi.useRealTimers();
    }
  });
});
