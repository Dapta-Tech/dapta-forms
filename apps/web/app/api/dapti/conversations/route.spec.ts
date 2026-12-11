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
import { GET as statusOf } from './[id]/status/route';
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
    const res = await list();
    expect(res.status).toBe(503);
    // The same answer as the stream route: Dapti cannot run in this workspace at all.
    expect(await res.json()).toEqual({ error: 'DAPTI_NOT_IN_WORKSPACE' });
  });

  it('answers 502, not "not in this workspace", when /v1/me answers something unreadable', async () => {
    hostFetch.mockResolvedValue(new Response('<html>', { status: 200 }));
    const res = await list();
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'DAPTI_UNAVAILABLE' });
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
      { role: 'user', text: 'Crea un form de leads', createdAt: null },
      {
        role: 'assistant',
        text: 'Listo.\n\n```dcb-card\ntitle: Leads\nlink: /admin/forms/frm_1/edit\n```',
        createdAt: null,
        tools: [],
        formIds: ['frm_1'],
        documents: [],
        artifacts: [],
      },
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

describe('GET /api/dapti/conversations/:id/status', () => {
  const ask = (id: string) => statusOf(new Request(`https://forms.example.com/api/dapti/conversations/${id}/status`), params(id));

  it('says Dapti is still finishing a turn, asking it with the token and the surface key from the server', async () => {
    upstream.mockImplementation(async () => json({ conversation_id: 'c-1', streaming: true, status: 'completing' }));
    const res = await ask('c-1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ conversationId: 'c-1', streaming: true, status: 'completing' });
    const [url, init] = upstream.mock.calls[0]!;
    expect(url).toBe('https://dapti.example.com/dapti/workspaces/ws-iam-1/conversations/c-1/status');
    expect(init.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(init.headers['x-dforms-surface-key']).toBe(SURFACE_KEY);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('reads nothing running when Dapti runs no turn, does not know the conversation, or fails', async () => {
    upstream.mockImplementationOnce(async () => json({ conversation_id: 'c-1', streaming: false, status: null }));
    expect(await (await ask('c-1')).json()).toEqual({ conversationId: 'c-1', streaming: false, status: null });
    upstream.mockImplementationOnce(async () => json({ detail: 'Conversation not found' }, 404));
    expect(await (await ask('c-1')).json()).toEqual({ conversationId: 'c-1', streaming: false, status: null });
    upstream.mockImplementationOnce(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await (await ask('c-1')).json()).toEqual({ conversationId: 'c-1', streaming: false, status: null });
  });

  it('refuses an id that is not one, and is off with the chat', async () => {
    expect((await ask('../../me')).status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'false');
    expect((await ask('c-1')).status).toBe(404);
  });
});

describe('GET /api/dapti/forms/:id', () => {
  it('answers the draft the builder would open, with the live config beside it to tell what the draft changed', async () => {
    const res = await form(new Request('https://forms.example.com/api/dapti/forms/frm_1'), params('frm_1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      id: 'frm_1',
      name: 'Leads Q1',
      slug: 'leads-q1',
      config: { version: 1, steps: [{ key: 'draft' }] },
      hasDraft: true,
      liveConfig: { version: 1, steps: [{ key: 'live' }] },
      updatedAt: 5,
    });
  });

  it('answers the live config when nothing waits to be published', async () => {
    const res = await form(new Request('https://forms.example.com/x'), params('frm_live'));
    expect(await res.json()).toMatchObject({ config: { steps: [{ key: 'live' }] }, hasDraft: false, liveConfig: null });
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

describe('GET /api/dapti/conversations/:id, the resume payload', () => {
  /** A conversation of three turns as Dapti stores it, with traces, a file and a report. */
  const STORED = {
    id: 'c-3',
    messages: [
      { id: 'u1', role: 'user', content: 'Crea un form de leads', created_at: '2026-12-02T15:00:00Z' },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Listo, aquí está: [Abre el formulario público](https://forms.example.com/acme/f/leads)',
        created_at: '2026-12-02T15:00:20Z',
        metadata: null,
        trace: {
          total_cost: 0.0123,
          reasoning_text: 'secret reasoning',
          tool_calls: [
            { tool: 'skill', status: 'completed', input: { name: 'dforms-support' } },
            { tool: 'list_forms', mcp_server: 'dforms', status: 'completed', input: { workspace_id: 'ws' }, output: 'Leads Q1 (frm_1) respondent ana@example.com' },
            {
              tool: 'create_form',
              mcp_server: 'dforms',
              status: 'completed',
              input: { name: 'Leads', steps: [{ question: 'private input' }] },
              output: 'Created "Leads" (frm_new). Draft saved.',
            },
            { tool: 'update_form', mcp_server: 'dforms', status: 'completed', input: { form_id: 'frm_1' } },
            { tool: 'update_form', mcp_server: 'dforms', status: 'error', input: { form_id: 'frm_failed' } },
            { tool: 'search_voice_agent', mcp_server: 'voice-agents', status: 'completed', input: { q: 'x' } },
          ],
        },
      },
      { id: 'u2', role: 'user', content: 'Exporta las respuestas', created_at: '2026-12-02T15:01:00Z' },
      {
        id: 'a2',
        role: 'assistant',
        content: 'Tu CSV está listo.',
        created_at: '2026-12-02T15:01:30Z',
        metadata: { artifact_data: [{ artifact_ref: 'r', artifact_id: 'art-1', status: 'created', title: 'Resumen de leads' }] },
        trace: {
          tool_calls: [
            { tool: 'export_responses_csv', mcp_server: 'dforms', status: 'completed', input: { form_id: 'frm_1' }, output: 'email,ana@example.com' },
            { tool: 'generate_csv', mcp_server: 'pdf-generation', status: 'completed', input: { rows: [['ana@example.com']] } },
          ],
        },
      },
      {
        id: 'd1',
        role: 'assistant',
        content: 'Aquí está tu archivo.',
        content_type: 'document',
        created_at: '2026-12-02T15:01:31Z',
        attachments: { file_base64: 'ZW1haWwK', file_name: 'leads.csv', title: 'Leads', row_count: 3, column_count: 2, query: 'q' },
      },
      { id: 'u3', role: 'user', content: 'Borra el form de leads', created_at: '2026-12-02T15:02:00Z' },
      {
        id: 'a3',
        role: 'assistant',
        content: 'Borrado.',
        created_at: 'not a date',
        trace: { tool_calls: [{ tool: 'delete_form', mcp_server: 'dforms', status: 'completed', input: { form_id: 'frm_new' } }] },
      },
      { id: 'u4', role: 'user', content: 'Y el de encuestas', created_at: '2026-12-02T15:03:00Z' },
      { id: 'a4', role: 'assistant', content: 'Míralo en el builder: /admin/forms/frm_2/edit', created_at: '2026-12-02T15:03:10Z', trace: null },
    ],
  };

  beforeEach(() => {
    upstream.mockImplementation(async (url: string) => {
      if (url.endsWith('/conversations?surface=dforms'))
        return json({ conversations: [{ ...CONVERSATIONS.conversations[0], conversation_id: 'c-3' }] });
      if (url.endsWith('/conversations/c-3')) return json(STORED);
      return json({ detail: 'Conversation not found' }, 404);
    });
  });

  async function resume() {
    const res = await one(new Request('https://forms.example.com/api/dapti/conversations/c-3'), params('c-3'));
    expect(res.status).toBe(200);
    return (await res.json()) as { conversationId: string; messages: Record<string, unknown>[] };
  }

  it('gives each answer its dForms tool steps by name and status, and the CSV step', async () => {
    const { messages } = await resume();
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
    expect(messages[1]!.tools).toEqual([
      { name: 'dforms_list_forms', status: 'done' },
      { name: 'dforms_create_form', status: 'done' },
      { name: 'dforms_update_form', status: 'done' },
      { name: 'dforms_update_form', status: 'failed' },
    ]);
    expect(messages[3]!.tools).toEqual([
      { name: 'dforms_export_responses_csv', status: 'done' },
      { name: 'generate_csv', status: 'done' },
    ]);
    expect(messages[7]!.tools).toEqual([]);
    // The person's own messages carry no steps.
    expect(messages[0]).not.toHaveProperty('tools');
  });

  it('never forwards tool inputs, outputs, costs or reasoning to the browser', async () => {
    const text = JSON.stringify(await resume());
    for (const leak of ['private input', 'ana@example.com', 'secret reasoning', '0.0123', 'input', 'output', 'total_cost', 'trace', 'workspace_id']) {
      expect(text).not.toContain(leak);
    }
  });

  it('names the forms each answer touched as the live preview would, without the ones deleted later', async () => {
    const { messages } = await resume();
    // Created then deleted two turns later: gone. Updated: kept. A failed write shows nothing.
    expect(messages[1]!.formIds).toEqual(['frm_1']);
    expect(messages[3]!.formIds).toEqual([]);
    expect(messages[5]!.formIds).toEqual([]);
    // No trace stored: the builder links of the text still count, as before.
    expect(messages[7]!.formIds).toEqual(['frm_2']);
  });

  it('puts a turn\'s files on its answer as file cards, never as a text bubble, and names its reports', async () => {
    const { messages } = await resume();
    expect(messages.some((m) => m.text === 'Aquí está tu archivo.')).toBe(false);
    expect(messages[3]!.documents).toEqual([
      { fileName: 'leads.csv', fileBase64: 'ZW1haWwK', kind: 'csv', title: 'Leads', rowCount: 3, columnCount: 2 },
    ]);
    expect(messages[3]!.artifacts).toEqual([{ id: 'art-1', title: 'Resumen de leads' }]);
    expect(messages[1]!.documents).toEqual([]);
    expect(messages[1]!.artifacts).toEqual([]);
  });

  it('dates every message for the recovery match, null when the date cannot be read', async () => {
    const { messages } = await resume();
    expect(messages[0]!.createdAt).toBe(Date.parse('2026-12-02T15:00:00Z'));
    expect(messages[3]!.createdAt).toBe(Date.parse('2026-12-02T15:01:30Z'));
    expect(messages[5]!.createdAt).toBeNull();
  });

  it('calls a completed write failed when its output says it failed, as the live chat does, and moves no preview', async () => {
    upstream.mockImplementation(async (url: string) => {
      if (url.endsWith('/conversations?surface=dforms'))
        return json({ conversations: [{ ...CONVERSATIONS.conversations[0], conversation_id: 'c-3' }] });
      const write = (tool: string, input: unknown, output: unknown) => ({ tool, mcp_server: 'dforms', status: 'completed', input, output });
      return json({
        id: 'c-3',
        messages: [
          { id: 'u1', role: 'user', content: 'Edita el form' },
          {
            id: 'a1',
            role: 'assistant',
            content: 'Lo intenté.',
            trace: {
              tool_calls: [
                write('update_form', { form_id: 'frm_1' }, { isError: true, content: [{ type: 'text', text: 'Form not found' }] }),
                write('update_form', { form_id: 'frm_2' }, { error: 'FORBIDDEN' }),
                write('create_form', { name: 'Leads' }, 'Error: the workspace has too many forms'),
                write('duplicate_form', { form_id: 'frm_1' }, '{"success": false, "form": {"id": "frm_copy"}}'),
                write('update_form', { form_id: 'frm_3' }, { isError: false, content: [{ type: 'text', text: 'Updated' }] }),
              ],
            },
          },
          { id: 'u2', role: 'user', content: 'Bórralo' },
          {
            id: 'a2',
            role: 'assistant',
            content: 'No pude borrarlo.',
            trace: { tool_calls: [write('delete_form', { form_id: 'frm_3' }, '{"isError": true}')] },
          },
        ],
      });
    });
    const { messages } = await resume();
    expect(messages[1]!.tools).toEqual([
      { name: 'dforms_update_form', status: 'failed' },
      { name: 'dforms_update_form', status: 'failed' },
      { name: 'dforms_create_form', status: 'failed' },
      { name: 'dforms_duplicate_form', status: 'failed' },
      { name: 'dforms_update_form', status: 'done' },
    ]);
    // Only the write that worked shows its form.
    expect(messages[1]!.formIds).toEqual(['frm_3']);
    // A delete that failed leaves the form where the live chat left it.
    expect(messages[3]!.tools).toEqual([{ name: 'dforms_delete_form', status: 'failed' }]);
    expect(messages[3]!.formIds).toEqual([]);
    // The failure reasons stay on the server, as every output does.
    const text = JSON.stringify(messages);
    for (const leak of ['Form not found', 'FORBIDDEN', 'too many forms', 'isError']) expect(text).not.toContain(leak);
  });

  it('opens no form for a turn that only changed notifications, and puts the preview aside after a folder or link page turn', async () => {
    upstream.mockImplementation(async (url: string) => {
      if (url.endsWith('/conversations?surface=dforms'))
        return json({ conversations: [{ ...CONVERSATIONS.conversations[0], conversation_id: 'c-3' }] });
      const call = (tool: string, input: Record<string, unknown>) => ({ tool, mcp_server: 'dforms', status: 'completed', input });
      return json({
        id: 'c-3',
        messages: [
          { id: 'u1', role: 'user', content: 'Cambia el título' },
          { id: 'a1', role: 'assistant', content: 'Listo.', trace: { tool_calls: [call('update_form', { form_id: 'frm_1' })] } },
          { id: 'u2', role: 'user', content: 'Apaga su correo de respuestas' },
          { id: 'a2', role: 'assistant', content: 'Apagado.', trace: { tool_calls: [call('update_form_notification', { form_id: 'frm_1' })] } },
          { id: 'u3', role: 'user', content: 'Borra la carpeta y la página' },
          {
            id: 'a3',
            role: 'assistant',
            content: 'Borradas.',
            trace: { tool_calls: [call('delete_folder', { folder_id: 'fld_1' }), call('delete_link_page', { link_page_id: 'lp_1' })] },
          },
          { id: 'u4', role: 'user', content: 'Mueve el form y crea una carpeta' },
          {
            id: 'a4',
            role: 'assistant',
            content: 'Hecho.',
            trace: { tool_calls: [call('update_form', { form_id: 'frm_2' }), call('create_folder', { name: 'Q1' })] },
          },
        ],
      });
    });
    const { messages } = await resume();
    expect(messages[1]!.formIds).toEqual(['frm_1']);
    expect(messages[3]!.formIds).toEqual([]);
    expect(messages[3]).not.toHaveProperty('previewAside');
    expect(messages[5]!.formIds).toEqual([]);
    expect(messages[5]!.previewAside).toBe(true);
    // The turn also showed a form: the form stays.
    expect(messages[7]!.formIds).toEqual(['frm_2']);
    expect(messages[7]).not.toHaveProperty('previewAside');
  });

  it('keeps a turn whose answer is only a file or a report, and drops a file with nothing to download', async () => {
    upstream.mockImplementation(async (url: string) => {
      if (url.endsWith('/conversations?surface=dforms'))
        return json({ conversations: [{ ...CONVERSATIONS.conversations[0], conversation_id: 'c-3' }] });
      return json({
        id: 'c-3',
        messages: [
          { id: 'u1', role: 'user', content: 'Exporta', created_at: '2026-12-02T15:00:00Z' },
          { id: 'd1', role: 'assistant', content: '', content_type: 'document', attachments: { file_base64: 'YQ==', file_name: 'a.csv' } },
          { id: 'u2', role: 'user', content: 'Haz un informe' },
          { id: 'a2', role: 'assistant', content: '', metadata: { artifact_data: [{ artifact_id: 'art-2', status: 'created', title: 'Informe' }] } },
          { id: 'd2', role: 'assistant', content: 'nada', content_type: 'document', attachments: { file_name: 'empty.csv' } },
        ],
      });
    });
    const { messages } = await resume();
    const empty = { createdAt: null, tools: [], formIds: [], documents: [], artifacts: [] };
    expect(messages).toEqual([
      { role: 'user', text: 'Exporta', createdAt: Date.parse('2026-12-02T15:00:00Z') },
      {
        role: 'assistant',
        text: '',
        ...empty,
        documents: [{ fileName: 'a.csv', fileBase64: 'YQ==', kind: 'csv', title: '', rowCount: null, columnCount: null }],
      },
      { role: 'user', text: 'Haz un informe', createdAt: null },
      { role: 'assistant', text: '', ...empty, artifacts: [{ id: 'art-2', title: 'Informe' }] },
    ]);
  });
});

describe('GET /api/dapti/forms/:id, the workspace the tab shows', () => {
  const pinned = (id: string) => new Request(`https://forms.example.com/api/dapti/forms/${id}`, { headers: { 'x-dapti-workspace': 'acc-1' } });

  it('reads the form when the tab and dForms agree', async () => {
    const res = await form(pinned('frm_1'), params('frm_1'));
    expect(res.status).toBe(200);
  });

  it('answers 409, not "gone", when another tab switched dForms, and never reads the form there', async () => {
    hostFetch.mockImplementation(async (p: string) =>
      p === '/v1/me' ? json({ accountId: 'acc-2', accountName: 'Acme', daptaWorkspaceId: 'ws-iam-2' }) : json({ error: 'NOT_FOUND' }, 404),
    );
    const res = await form(pinned('frm_1'), params('frm_1'));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'WORKSPACE_CHANGED', current: { accountId: 'acc-2', name: 'Acme' } });
    expect(hostFetch.mock.calls.map((c) => c[0])).toEqual(['/v1/me']);
  });
});
