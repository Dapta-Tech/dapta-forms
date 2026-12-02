import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const getSession = vi.fn();
const hostFetch = vi.fn();
vi.mock('@/lib/auth-session', () => ({
  getSession: (...a: unknown[]) => getSession(...a),
  hostFetch: (...a: unknown[]) => hostFetch(...a),
}));

import { GET as list } from './route';
import { GET as one } from './[id]/route';
import { GET as form } from '../forms/[id]/route';

const TOKEN = 'eyJ.secret-iam-token.sig';
const SURFACE_KEY = 'surface-key-never-in-browser';

/**
 * The contract's own fixture (C7): one dForms conversation and one born in
 * Dapta's web app. Mirrored here so the spec runs from this repo alone.
 */
const CONVERSATIONS = {
  conversations: [
    {
      conversation_id: 'c-1',
      title: 'Form de leads',
      created_at: '2026-12-01T14:50:00Z',
      updated_at: '2026-12-01T15:00:00Z',
      workspace_id: '00000000-0000-4000-8000-000000000002',
      account_id: '00000000-0000-4000-8000-000000000003',
      agent_type: 'dapti',
      message_count: 6,
      channel: 'dforms',
    },
    {
      conversation_id: 'c-2',
      title: 'Agente de voz',
      created_at: '2026-11-30T14:00:00Z',
      updated_at: '2026-11-30T15:00:00Z',
      workspace_id: '00000000-0000-4000-8000-000000000002',
      account_id: '00000000-0000-4000-8000-000000000003',
      agent_type: 'dapti',
      message_count: 12,
      channel: 'web',
    },
  ],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const upstream = vi.fn();
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
  vi.stubEnv('DAPTI_API_URL', 'https://dapti.example.com');
  vi.stubEnv('DFORMS_SURFACE_KEY', SURFACE_KEY);
  vi.stubGlobal('fetch', upstream);
  getSession.mockResolvedValue({ provider: 'workos', accessToken: TOKEN, refreshToken: 'r' });
  hostFetch.mockImplementation(async (p: string) => {
    if (p === '/v1/me') return json({ accountId: 'acc-1', daptaWorkspaceId: 'ws-iam-1' });
    if (p === '/v1/forms/frm_1')
      return json({
        id: 'frm_1',
        name: 'Leads Q1',
        slug: 'leads-q1',
        config: { version: 1, steps: [{ key: 'live' }] },
        draftConfig: { version: 1, steps: [{ key: 'draft' }] },
        updatedAt: 5,
      });
    if (p === '/v1/forms/frm_live')
      return json({ id: 'frm_live', name: 'Live', slug: 'live', config: { version: 1, steps: [{ key: 'live' }] }, updatedAt: 6 });
    return json({ error: 'NOT_FOUND' }, 404);
  });
  upstream.mockImplementation(async (url: string) => {
    if (url.endsWith('/conversations?surface=dforms')) return json(CONVERSATIONS);
    if (url.endsWith('/conversations/c-1'))
      return json({
        id: 'c-1',
        messages: [
          { id: 'm1', role: 'user', content: 'Crea un form de leads' },
          { id: 'm2', role: 'tool', content: '{"secret":"x"}' },
          { id: 'm3', role: 'assistant', content: 'Listo.\n\n```dcb-card\ntitle: Leads\nlink: /admin/forms/frm_1/edit\n```' },
          { id: 'm4', role: 'assistant', content: '' },
        ],
      });
    return json({ detail: 'Conversation not found' }, 404);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GET /api/dapti/conversations', () => {
  it('lists only dForms conversations, asking Dapti with the token and the surface key from the server', async () => {
    const res = await list();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.conversations).toEqual([
      {
        conversationId: 'c-1',
        title: 'Form de leads',
        updatedAt: Date.parse('2026-12-01T15:00:00Z'),
      },
    ]);
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('https://dapti.example.com/dapti/workspaces/ws-iam-1/conversations?surface=dforms');
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.headers['x-dforms-surface-key']).toBe(SURFACE_KEY);
    expect(init.headers['x-client-platform']).toBe('dforms');
    const text = JSON.stringify(body);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(SURFACE_KEY);
  });

  it('is off when the deployment did not turn the chat on', async () => {
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'false');
    expect((await list()).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('answers 503 for a workspace without an identity service id', async () => {
    hostFetch.mockResolvedValue(json({ accountId: 'acc-1', daptaWorkspaceId: null }));
    expect((await list()).status).toBe(503);
  });

  it('answers 502 when Dapti fails or cannot be reached', async () => {
    upstream.mockResolvedValueOnce(json({}, 500));
    expect((await list()).status).toBe(502);
    upstream.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect((await list()).status).toBe(502);
  });

  it('matches the contract fixture when the contracts checkout is beside this repo', () => {
    const fixture = path.resolve(
      process.cwd(),
      '../../../landing-dapti-contracts/docs/dapti-in-dforms/fixtures/conversations.json',
    );
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(fixture, 'utf8'));
    } catch {
      return; // not checked out here (CI): the mirror above is what runs
    }
    expect(parsed).toEqual(CONVERSATIONS);
  });
});

describe('GET /api/dapti/conversations/:id', () => {
  it('returns the person and Dapti messages of a dForms conversation', async () => {
    const res = await one(new Request('https://forms.example.com/api/dapti/conversations/c-1'), params('c-1'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.conversationId).toBe('c-1');
    expect(body.messages).toEqual([
      { role: 'user', text: 'Crea un form de leads' },
      { role: 'assistant', text: 'Listo.\n\n```dcb-card\ntitle: Leads\nlink: /admin/forms/frm_1/edit\n```' },
    ]);
    expect(upstream.mock.calls[1]![0]).toBe('https://dapti.example.com/dapti/workspaces/ws-iam-1/conversations/c-1');
  });

  it('never opens a conversation that was not born in dForms', async () => {
    const res = await one(new Request('https://forms.example.com/api/dapti/conversations/c-2'), params('c-2'));
    expect(res.status).toBe(404);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('refuses an id that is not one', async () => {
    const res = await one(new Request('https://forms.example.com/x'), params('../../me'));
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('GET /api/dapti/forms/:id', () => {
  it('answers the draft the builder would open', async () => {
    const res = await form(new Request('https://forms.example.com/api/dapti/forms/frm_1'), params('frm_1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 'frm_1',
      name: 'Leads Q1',
      slug: 'leads-q1',
      config: { version: 1, steps: [{ key: 'draft' }] },
      hasDraft: true,
      updatedAt: 5,
    });
  });

  it('answers the live config when nothing waits to be published', async () => {
    const res = await form(new Request('https://forms.example.com/x'), params('frm_live'));
    expect(await res.json()).toMatchObject({ config: { steps: [{ key: 'live' }] }, hasDraft: false });
  });

  it('says when the form is gone, and is off with the chat', async () => {
    expect((await form(new Request('https://forms.example.com/x'), params('frm_gone'))).status).toBe(404);
    vi.stubEnv('DAPTI_CHAT_ENABLED', '');
    expect((await form(new Request('https://forms.example.com/x'), params('frm_1'))).status).toBe(404);
  });

  it('refuses an id that is not one', async () => {
    expect((await form(new Request('https://forms.example.com/x'), params('a/b'))).status).toBe(400);
    expect(hostFetch).not.toHaveBeenCalled();
  });
});
