import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  RECOVERY_CLOCK_SKEW_MS,
  conversationForQuestion,
  pollStoredReply,
  storedReplyFor,
} from './recovery';
import type { DaptiStoredAssistantMessage, DaptiStoredMessage } from './resume';

const SENT = Date.parse('2026-12-02T15:00:00Z');

const user = (text: string, createdAt: number | null = SENT): DaptiStoredMessage => ({ role: 'user', text, createdAt });
const answer = (text: string, createdAt: number | null = SENT + 5_000): DaptiStoredAssistantMessage => ({
  role: 'assistant',
  text,
  createdAt,
  tools: [{ name: 'dforms_create_form', status: 'done' }],
  formIds: ['frm_1'],
  documents: [],
  artifacts: [],
});

describe('storedReplyFor', () => {
  it('finds the stored answer to the question', () => {
    const found = storedReplyFor([user('Hola'), answer('Hola, ¿qué hacemos?'), user('Crea un form'), answer('Listo.')], 'Crea un form', SENT);
    expect(found).toEqual({ kind: 'reply', reply: answer('Listo.') });
  });

  it('says pending when the question is stored with no answer yet', () => {
    expect(storedReplyFor([user('Hola'), answer('Hola'), user('Crea un form')], 'Crea un form', SENT)).toEqual({ kind: 'pending', index: 2 });
  });

  it('says missing when the question is not stored', () => {
    expect(storedReplyFor([user('Hola'), answer('Hola')], 'Crea un form', SENT)).toEqual({ kind: 'missing' });
    expect(storedReplyFor([], 'Crea un form', SENT)).toEqual({ kind: 'missing' });
  });

  it('matches the words, not the spacing', () => {
    expect(storedReplyFor([user('  Crea   un\nform '), answer('Listo.')], 'Crea un form', SENT).kind).toBe('reply');
  });

  it('never takes the answer to an older question with the same words', () => {
    const old = SENT - RECOVERY_CLOCK_SKEW_MS - 1;
    expect(storedReplyFor([user('Publícalo', old), answer('Publicado.', old + 1)], 'Publícalo', SENT)).toEqual({ kind: 'missing' });
    // The newer one, still unanswered, is the one that counts.
    expect(storedReplyFor([user('Publícalo', old), answer('Publicado.', old + 1), user('Publícalo')], 'Publícalo', SENT)).toEqual({
      kind: 'pending',
      index: 2,
    });
  });

  it('counts a stored message with no date', () => {
    expect(storedReplyFor([user('Crea un form', null), answer('Listo.', null)], 'Crea un form', SENT).kind).toBe('reply');
  });
});

describe('conversationForQuestion', () => {
  const rows = [
    { conversationId: 'c-old', title: 'Crea un form de leads', updatedAt: SENT - 3_600_000 },
    { conversationId: 'c-new', title: 'Crea un form de leads para mi…', updatedAt: SENT + 2_000 },
    { conversationId: 'c-other', title: 'Exporta las respuestas', updatedAt: SENT + 4_000 },
  ];

  it('finds the conversation a first question started, by its title and time', () => {
    expect(conversationForQuestion(rows, 'Crea un form de leads para mi negocio de bienes raíces', SENT)).toBe('c-new');
  });

  it('finds none when no recent title starts like the question', () => {
    expect(conversationForQuestion(rows, '¿Cuántas respuestas tengo?', SENT)).toBeNull();
    expect(conversationForQuestion([{ conversationId: 'c', title: null, updatedAt: SENT }], 'Hola', SENT)).toBeNull();
  });
});

describe('pollStoredReply', () => {
  const fetchMock = vi.fn();
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('looks again until the reply is stored, and never posts the question', async () => {
    const pending = { conversationId: 'c1', messages: [user('Crea un form')] };
    const done = { conversationId: 'c1', messages: [user('Crea un form'), answer('Listo.')] };
    fetchMock.mockResolvedValueOnce(json(pending)).mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(json(done));
    vi.stubGlobal('fetch', fetchMock);
    const found = await pollStoredReply({ conversationId: 'c1', question: 'Crea un form', sentAt: SENT }, { windowMs: 1_000, pollMs: 1 });
    expect(found?.reply.text).toBe('Listo.');
    expect(found?.conversationId).toBe('c1');
    expect(fetchMock.mock.calls.every(([url, init]) => url === '/api/dapti/conversations/c1' && !init?.method)).toBe(true);
  });

  it('gives up when the window is over', async () => {
    fetchMock.mockImplementation(async () => json({ conversationId: 'c1', messages: [user('Crea un form')] }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await pollStoredReply({ conversationId: 'c1', question: 'Crea un form', sentAt: SENT }, { windowMs: 20, pollMs: 5 })).toBeNull();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
  });

  it('looks once with a window of 0', async () => {
    fetchMock.mockImplementation(async () => json({ error: 'NOT_FOUND' }, 404));
    vi.stubGlobal('fetch', fetchMock);
    expect(await pollStoredReply({ conversationId: 'c1', question: 'Crea un form', sentAt: SENT }, { windowMs: 0, pollMs: 5 })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('finds the conversation in the history first when its id was never known', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/dapti/conversations') return json({ conversations: [{ conversationId: 'c9', title: 'Crea un form', updatedAt: SENT + 1 }] });
      if (url === '/api/dapti/conversations/c9') return json({ conversationId: 'c9', messages: [user('Crea un form'), answer('Listo.')] });
      return json({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    const found = await pollStoredReply({ conversationId: null, question: 'Crea un form', sentAt: SENT }, { windowMs: 0 });
    expect(found?.conversationId).toBe('c9');
  });

  it('stops when aborted', async () => {
    fetchMock.mockImplementation(async () => json({ conversationId: 'c1', messages: [user('Crea un form')] }));
    vi.stubGlobal('fetch', fetchMock);
    const ctrl = new AbortController();
    const run = pollStoredReply({ conversationId: 'c1', question: 'Crea un form', sentAt: SENT }, { windowMs: 60_000, pollMs: 10_000, signal: ctrl.signal });
    await new Promise((r) => setTimeout(r, 5));
    ctrl.abort();
    expect(await run).toBeNull();
  });
});
