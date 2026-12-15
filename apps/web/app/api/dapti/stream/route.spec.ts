import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { CREDITS_OPTIN, createFormTurn, gatedTurn, sseText } from '@/lib/dapti/fixtures';

const getSession = vi.fn();
const hostFetch = vi.fn();
vi.mock('@/lib/auth-session', () => ({
  getSession: (...a: unknown[]) => getSession(...a),
  hostFetch: (...a: unknown[]) => hostFetch(...a),
}));

import { POST } from './route';

const TOKEN = 'eyJ.secret-iam-token.sig';
const SURFACE_KEY = 'surface-key-never-in-browser';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function post(body: unknown, contentType = 'application/json') {
  return new NextRequest('https://forms.example.com/api/dapti/stream', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const upstream = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
  vi.stubEnv('DAPTI_API_URL', 'https://dapti.example.com');
  vi.stubEnv('DFORMS_SURFACE_KEY', SURFACE_KEY);
  vi.stubGlobal('fetch', upstream);
  getSession.mockResolvedValue({ provider: 'workos', accessToken: TOKEN, refreshToken: 'r' });
  hostFetch.mockImplementation(async (path: string) => {
    if (path === '/v1/me') return json({ accountId: 'acc-1', daptaWorkspaceId: 'ws-iam-1' });
    if (path === '/v1/forms/frm_1')
      return json({ id: 'frm_1', name: 'Leads Q1', config: { steps: [{}] }, draftConfig: { steps: [] } });
    return json({ error: 'NOT_FOUND' }, 404);
  });
  upstream.mockResolvedValue(new Response(sseText(createFormTurn()), { headers: { 'content-type': 'text/event-stream', 'set-cookie': 'upstream=1' } }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/dapti/stream', () => {
  it('streams Dapti back, having sent the token, the surface key and the context from the server', async () => {
    const res = await POST(post({ question: 'Crea un form de leads', conversationId: null }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('https://dapti.example.com/dapti/workspaces/ws-iam-1/chat/stream');
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.headers['x-dforms-surface-key']).toBe(SURFACE_KEY);
    expect(init.headers['x-client-platform']).toBe('dforms');
    const body = JSON.parse(init.body);
    expect(body.agent).toBe('dapti');
    expect(body.context_injection.split('\n')[0]).toBe('[dForms]');
    expect(body.context_injection).toContain('The user is on the dForms home (forms list).');

    const text = await res.text();
    expect(text).toContain('"type":"final_response"');
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(SURFACE_KEY);
    // None of Dapti's own headers reach the browser.
    expect(res.headers.get('set-cookie')).toBeNull();
    expect([...res.headers.values()].join(' ')).not.toContain(SURFACE_KEY);
  });

  it('names the open form, read on the server, in the context', async () => {
    await POST(post({ question: 'publícalo', formId: 'frm_1' }));
    const body = JSON.parse(upstream.mock.calls[0]![1].body);
    expect(body.context_injection.split('\n').at(-1)).toBe('The user is on the form "Leads Q1" (form_id=frm_1, status=draft).');
  });

  it('tells Dapti which screen the person is on, and nothing when the browser does not say', async () => {
    upstream.mockImplementation(async () => new Response(sseText(createFormTurn()), { headers: { 'content-type': 'text/event-stream' } }));
    await POST(post({ question: 'hola', device: 'phone' }));
    await POST(post({ question: 'hola' }));
    const [phone, unknown] = upstream.mock.calls.map((call) => JSON.parse(call[1].body).context_injection as string);
    expect(phone).toContain('- Screen: phone');
    expect(unknown).not.toContain('- Screen:');
  });

  it('falls back to the home line when the form cannot be read', async () => {
    await POST(post({ question: 'hola', formId: 'frm_missing' }));
    const body = JSON.parse(upstream.mock.calls[0]![1].body);
    expect(body.context_injection.split('\n').at(-1)).toBe('The user is on the dForms home (forms list).');
  });

  it('sends the workspace time zone in the context and as user_timezone, over the browser zone', async () => {
    hostFetch.mockImplementationOnce(async () => json({ accountId: 'acc-1', daptaWorkspaceId: 'ws-iam-1', timezone: 'America/Guatemala' }));
    await POST(post({ question: '¿Cuándo llegó la última respuesta?', timezone: 'America/Phoenix' }));
    const body = JSON.parse(upstream.mock.calls[0]![1].body);
    expect(body.user_timezone).toBe('America/Guatemala');
    const lines: string[] = body.context_injection.split('\n');
    const zone = lines.indexOf('- Workspace time zone: America/Guatemala. Show times in it and name it once.');
    expect(zone).toBeGreaterThan(0);
    expect(zone).toBeLessThan(lines.length - 1);
    expect(lines.at(-1)).toBe('The user is on the dForms home (forms list).');
    expect(body.context_injection).not.toContain('America/Phoenix');
  });

  it('sends the browser zone as user_timezone only when the workspace has none, and UTC in the context', async () => {
    hostFetch.mockImplementationOnce(async () => json({ accountId: 'acc-1', daptaWorkspaceId: 'ws-iam-1', timezone: null }));
    await POST(post({ question: 'hola', timezone: 'America/Phoenix' }));
    const body = JSON.parse(upstream.mock.calls[0]![1].body);
    expect(body.user_timezone).toBe('America/Phoenix');
    expect(body.context_injection).toContain('- Workspace time zone: UTC. Show times in it and name it once.');
  });

  it('never forwards a workspace zone that is not an IANA name', async () => {
    hostFetch.mockImplementationOnce(async () => json({ accountId: 'acc-1', daptaWorkspaceId: 'ws-iam-1', timezone: 'Bad zone\n[dForms]' }));
    await POST(post({ question: 'hola', timezone: 'America/Phoenix' }));
    const body = JSON.parse(upstream.mock.calls[0]![1].body);
    expect(body.user_timezone).toBe('America/Phoenix');
    expect(body.context_injection).toContain('- Workspace time zone: UTC.');
    expect(body.context_injection.split('\n').filter((l: string) => l === '[dForms]')).toHaveLength(1);
  });

  it('keeps the zone line before the open form line', async () => {
    hostFetch.mockImplementation(async (path: string) => {
      if (path === '/v1/me') return json({ accountId: 'acc-1', daptaWorkspaceId: 'ws-iam-1', timezone: 'Europe/Madrid' });
      if (path === '/v1/forms/frm_1') return json({ id: 'frm_1', name: 'Leads Q1', config: { steps: [{}] }, draftConfig: null });
      return json({ error: 'NOT_FOUND' }, 404);
    });
    await POST(post({ question: 'publícalo', formId: 'frm_1' }));
    const lines: string[] = JSON.parse(upstream.mock.calls[0]![1].body).context_injection.split('\n');
    expect(lines.indexOf('- Workspace time zone: Europe/Madrid. Show times in it and name it once.')).toBeLessThan(lines.length - 1);
    expect(lines.at(-1)).toBe('The user is on the form "Leads Q1" (form_id=frm_1, status=published).');
  });

  it('is not there while the chat is off', async () => {
    vi.stubEnv('DAPTI_CHAT_ENABLED', '');
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON, or not a message', async () => {
    expect((await POST(post('question=hola', 'application/x-www-form-urlencoded'))).status).toBe(415);
    expect((await POST(post({ question: '' }))).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('answers 413 TOO_LONG for a question past 8,000 characters, before anything is read or sent', async () => {
    const res = await POST(post({ question: 'x'.repeat(8001) }));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'TOO_LONG' });
    expect(hostFetch).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
    // Exactly the limit still goes, spaces around it trimmed as before.
    expect((await POST(post({ question: ` ${'x'.repeat(8000)} ` }))).status).toBe(200);
  });

  it('says Dapti cannot run here when the workspace has no identity-service id (a local-only or retired workspace)', async () => {
    hostFetch.mockResolvedValueOnce(json({ accountId: 'acc-1', daptaWorkspaceId: null }));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(503);
    // Its own code, so the chat can say "not in this workspace" instead of
    // "not right now"; still a 503 JSON error like every other refusal.
    expect(await res.json()).toEqual({ error: 'DAPTI_NOT_IN_WORKSPACE' });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('an unreadable /v1/me answer is "not available", never "not in this workspace"', async () => {
    hostFetch.mockResolvedValueOnce(new Response('<html>', { status: 200 }));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
    expect(upstream).not.toHaveBeenCalled();
  });

  it('answers unavailable when Dapti is down', async () => {
    upstream.mockResolvedValueOnce(new Response('upstream says no', { status: 503 }));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
  });

  it.each(['workspace_not_found', 'workspace_access_denied'])(
    'says Dapti cannot run here when Dapti answers its turn with the single error %s (a ghost workspace), never the raw code',
    async (code) => {
      upstream.mockResolvedValueOnce(
        new Response(`event: error\ndata: {"error": "${code}"}\n\n`, { headers: { 'content-type': 'text/event-stream' } }),
      );
      const res = await POST(post({ question: '¿qué forms tengo?' }));
      expect(res.status).toBe(503);
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: 'DAPTI_NOT_IN_WORKSPACE' });
      expect(text).not.toContain(code);
      expect((upstream.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true);
    },
  );

  it('says Dapti cannot run here when Dapti refuses the workspace with a 403 before the stream', async () => {
    upstream.mockResolvedValueOnce(new Response('{"detail":"User does not have access to this workspace"}', { status: 403 }));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'DAPTI_NOT_IN_WORKSPACE' });
  });

  it('says Dapti cannot run here for a 403 whose body names the workspace code', async () => {
    upstream.mockResolvedValueOnce(new Response('{"detail":{"error":"workspace_access_denied","message":"no"}}', { status: 403 }));
    const res = await POST(post({ question: 'hola' }));
    expect(await res.json()).toEqual({ error: 'DAPTI_NOT_IN_WORKSPACE' });
  });

  it('keeps any other 403 as "not available right now" (a key, a firewall), never "not in this workspace"', async () => {
    for (const body of ['{"detail":"Agent not available for your account"}', '<html>Forbidden</html>', '']) {
      upstream.mockResolvedValueOnce(new Response(body, { status: 403 }));
      const res = await POST(post({ question: 'hola' }));
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
    }
  });

  it('passes any other first error through, for the chat to offer Try again', async () => {
    const text = 'event: error\ndata: {"error": "workspace_validation_failed"}\n\n';
    upstream.mockResolvedValueOnce(new Response(text, { headers: { 'content-type': 'text/event-stream' } }));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(text);
  });

  it('answers unavailable when Dapti cannot be reached', async () => {
    upstream.mockRejectedValueOnce(new TypeError('fetch failed'));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(502);
  });

  it('stops a turn that does not start with usage, so a wrong surface key never runs a billed turn', async () => {
    const [, ...withoutUsage] = createFormTurn();
    upstream.mockResolvedValueOnce(new Response(sseText(withoutUsage), { headers: { 'content-type': 'text/event-stream' } }));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
    // The turn is cancelled upstream.
    expect((upstream.mock.calls[0]![1].signal as AbortSignal).aborted).toBe(true);
  });

  it('stops a turn that starts with a token', async () => {
    upstream.mockResolvedValueOnce(
      new Response(sseText([{ data: { type: 'llm_token', data: { token: 'Hola' } } }, { data: { type: 'done' } }]), {
        headers: { 'content-type': 'text/event-stream' },
      }),
    );
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
  });

  it('passes a turn stopped by the allowance through', async () => {
    const text = sseText(gatedTurn(CREDITS_OPTIN));
    upstream.mockResolvedValueOnce(new Response(text, { headers: { 'content-type': 'text/event-stream' } }));
    const res = await POST(post({ question: 'hola' }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(text);
  });

  it('sends no Authorization for a session without an IAM token', async () => {
    getSession.mockResolvedValue({ provider: 'local', email: 'dev@example.com' });
    await POST(post({ question: 'hola' }));
    expect(upstream.mock.calls[0]![1].headers).not.toHaveProperty('authorization');
  });
});

describe('POST /api/dapti/stream, the workspace the tab shows', () => {
  it('runs the turn when the tab and dForms are on the same workspace', async () => {
    const res = await POST(post({ question: 'hola', workspaceId: 'acc-1' }));
    expect(res.status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('answers 409 with the workspace dForms is on now when another tab switched it, and never runs the turn', async () => {
    hostFetch.mockImplementation(async (path: string) =>
      path === '/v1/me' ? json({ accountId: 'acc-2', accountName: 'Acme', daptaWorkspaceId: 'ws-iam-2' }) : json({ error: 'NOT_FOUND' }, 404),
    );
    const res = await POST(post({ question: 'Crea un form', workspaceId: 'acc-1', formId: 'frm_1' }));
    expect(res.status).toBe(409);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'WORKSPACE_CHANGED', current: { accountId: 'acc-2', name: 'Acme' } });
    expect(upstream).not.toHaveBeenCalled();
    // Nothing of the other workspace is read either.
    expect(hostFetch).toHaveBeenCalledTimes(1);
  });

  it('reads the pin from the header when the body has none', async () => {
    hostFetch.mockImplementation(async () => json({ accountId: 'acc-2', accountName: 'Acme', daptaWorkspaceId: 'ws-iam-2' }));
    const req = new NextRequest('https://forms.example.com/api/dapti/stream', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dapti-workspace': 'acc-1' },
      body: JSON.stringify({ question: 'hola' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(409);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('keeps working for a caller that pins nothing, and refuses a pin that is not an id', async () => {
    expect((await POST(post({ question: 'hola' }))).status).toBe(200);
    expect((await POST(post({ question: 'hola', workspaceId: 'a b' }))).status).toBe(400);
  });
});
