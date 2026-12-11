import { describe, expect, it } from 'vitest';
import type { DaptiBlock } from './dcb';
import {
  CANCEL_MESSAGE,
  DISCARD_MESSAGES,
  EDIT_MESSAGE,
  answerAfter,
  answeredBlock,
  applyDaptiEvent,
  daptiConfirmChoices,
  daptiConfirmReplies,
  daptiConfirmStates,
  confirmNoKind,
  closeOpenTools,
  discardMessageFor,
  daptiEventMeta,
  settleMessage,
  toolLabel,
  type DaptiChatMessage,
} from './chat-state';
import { parseSseChunk } from './sse';
import { CREATE_FORM_ANSWER, CREDITS_EXHAUSTED_PAYWALL, CREDITS_OPTIN, USAGE_CREDITS, createFormTurn, gatedTurn, sseText } from './fixtures';
import {
  DAPTI_FINAL_RESPONSE_KEYS,
  isBilled,
  readDaptiArtifacts,
  readDaptiDocuments,
  readUsage,
} from './chat-state';
import {
  ARTIFACT_DATA,
  CSV_ANSWER,
  CSV_DOCUMENT,
  CSV_FILE_BASE64,
  USAGE_BILLED,
  USAGE_FREE,
  USAGE_PLAN,
  USAGE_STAFF,
  USAGE_TEAM_CREDITS,
  artifactTurn,
  csvExportTurn,
  failedToolTurn,
  toolError,
  toolPending,
} from './fixtures';

const blank = (): DaptiChatMessage => ({ id: 'a', role: 'assistant', text: '', tools: [], status: 'streaming' });

function play(text: string): { message: DaptiChatMessage; finished: boolean; conversationId: string | null } {
  let message = blank();
  let finished = false;
  let conversationId: string | null = null;
  for (const event of parseSseChunk(text).events) {
    const r = applyDaptiEvent(message, event);
    message = r.message;
    finished = finished || r.finished;
    if (r.conversationId) conversationId = r.conversationId;
  }
  return { message: settleMessage(message, finished), finished, conversationId };
}

describe('applyDaptiEvent', () => {
  it('builds a whole turn: tool, tokens, final answer, conversation id', () => {
    const { message, finished, conversationId } = play(sseText(createFormTurn('conv-9')));
    expect(finished).toBe(true);
    expect(conversationId).toBe('conv-9');
    expect(message.status).toBe('done');
    expect(message.text).toBe(CREATE_FORM_ANSWER);
    expect(message.tools).toEqual([{ name: 'dforms_create_form', label: 'create form', status: 'done', startedAt: expect.any(Number) }]);
  });

  it('marks a failed tool', () => {
    let m = applyDaptiEvent(blank(), { type: 'tool_started', data: { tool_name: 'dforms_publish_form', display_name: 'Publish' } }).message;
    m = applyDaptiEvent(m, { type: 'tool_result', data: { tool_name: 'dforms_publish_form', success: false } }).message;
    expect(m.tools).toEqual([{ name: 'dforms_publish_form', label: 'Publish', status: 'failed', startedAt: expect.any(Number) }]);
  });

  it('reads usage without touching the message', () => {
    const [event] = parseSseChunk(sseText([USAGE_CREDITS])).events;
    const r = applyDaptiEvent(blank(), event!);
    expect(r.message).toEqual(blank());
    expect(r.finished).toBe(false);
    expect(r.usage).toEqual({ mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 6840 });
  });

  it('ends the turn on the consent event without an answer', () => {
    const { message } = play(sseText([CREDITS_OPTIN, { data: { type: 'done' } }]));
    expect(message.status).toBe('limit');
    expect(message.text).toBe('');
  });

  it('ends the turn on the credits event as a stopped turn that says why, not an empty answer', () => {
    const { message, finished } = play(sseText(gatedTurn(CREDITS_EXHAUSTED_PAYWALL)));
    expect(finished).toBe(true);
    expect(message.status).toBe('limit');
    expect(message.limitReason).toBe('credits');
    expect(message.text).toBe('');
    expect(daptiEventMeta(parseSseChunk(sseText([CREDITS_EXHAUSTED_PAYWALL])).events[0]!).finished).toBe(true);
  });

  it('ends the turn on an error event', () => {
    const { message } = play(sseText([{ data: { type: 'error', message: 'boom' } }]));
    expect(message.status).toBe('error');
  });

  it('ignores event types it does not know', () => {
    const r = applyDaptiEvent(blank(), { type: 'quantum_leap', data: {} });
    expect(r).toEqual({ message: blank(), finished: false });
  });

  it('starts the text after a tool on a paragraph of its own, and keeps it when the final answer glues it', () => {
    const tool = (type: string) => ({ data: { type, data: { tool: 'dforms_update_form', tool_call_id: 't1', success: true } } });
    const { message } = play(
      sseText([
        { data: { type: 'llm_token', data: { token: 'I will add it to the draft.' } } },
        tool('tool_started'),
        tool('tool_result'),
        { data: { type: 'llm_token', data: { token: 'I added' } } },
        { data: { type: 'llm_token', data: { token: ' a Dapta logo.' } } },
        // Upstream sends the pieces back to back.
        { data: { type: 'final_response', content: 'I will add it to the draft.I added a Dapta logo.' } },
        { data: { type: 'done' } },
      ]),
    );
    expect(message.text).toBe('I will add it to the draft.\n\nI added a Dapta logo.');
    expect(message.segmentBreak).toBeUndefined();
    expect(message.joins).toBeUndefined();
  });

  it('joins nothing when the pieces already have a space, and takes a final answer that says something else', () => {
    const tool = { data: { type: 'tool_result', data: { tool: 'dforms_get_form', tool_call_id: 't1', success: true } } };
    const spaced = play(
      sseText([
        { data: { type: 'llm_token', data: { token: 'Reading it.' } } },
        tool,
        { data: { type: 'llm_token', data: { token: ' Done.' } } },
        { data: { type: 'done' } },
      ]),
    ).message;
    expect(spaced.text).toBe('Reading it. Done.');
    const rewritten = play(
      sseText([
        { data: { type: 'llm_token', data: { token: 'Reading it.' } } },
        tool,
        { data: { type: 'llm_token', data: { token: 'Done.' } } },
        { data: { type: 'final_response', content: 'All done.' } },
        { data: { type: 'done' } },
      ]),
    ).message;
    expect(rewritten.text).toBe('All done.');
  });

  it('a tool before any text starts no paragraph', () => {
    const { message } = play(
      sseText([
        { data: { type: 'tool_result', data: { tool: 'dforms_get_form', tool_call_id: 't1', success: true } } },
        { data: { type: 'llm_token', data: { token: 'Here it is.' } } },
        { data: { type: 'done' } },
      ]),
    );
    expect(message.text).toBe('Here it is.');
  });

  it('marks a stream that ended without done as cut off', () => {
    const { message } = play(sseText([{ data: { type: 'llm_token', data: { token: 'Hola' } } }]));
    expect(message.status).toBe('interrupted');
    expect(message.text).toBe('Hola');
  });

  it('exposes the turn meta alone', () => {
    expect(daptiEventMeta({ type: 'done' })).toEqual({ finished: true });
    expect(daptiEventMeta({ type: 'llm_token', conversation_id: 'c1' })).toEqual({ finished: false, conversationId: 'c1' });
  });
});

describe('toolLabel', () => {
  it('reads the dForms tool names like a person', () => {
    expect(toolLabel('dforms_get_form_analytics')).toBe('get form analytics');
    expect(toolLabel('search_web')).toBe('search web');
    expect(toolLabel('dforms_create_form', 'Creating your form')).toBe('Creating your form');
  });
});

describe('answerAfter', () => {
  it('is the next user message, or null', () => {
    const list: DaptiChatMessage[] = [
      { id: '1', role: 'user', text: 'hola', tools: [], status: 'done' },
      { id: '2', role: 'assistant', text: 'pick', tools: [], status: 'done' },
      { id: '3', role: 'user', text: 'Publicarlo', tools: [], status: 'done' },
      { id: '4', role: 'assistant', text: 'ok', tools: [], status: 'done' },
    ];
    expect(answerAfter(list, 1)).toBe('Publicarlo');
    expect(answerAfter(list, 3)).toBeNull();
  });
});

describe('answeredBlock', () => {
  const select = { type: 'dcb-select', question: 'Color', options: [{ label: 'Morado', description: '' }, { label: 'Verde', description: '' }], allowOther: true } as DaptiBlock;
  const template = { type: 'dcb-template-select', question: 'Plantilla', options: [{ label: 'Leads', description: '' }] } as DaptiBlock;
  const phone = { type: 'dcb-phone-input', label: 'WhatsApp', allowedCountries: ['CO'] } as DaptiBlock;
  const upgrade = { type: 'dcb-upgrade', lang: null, continueMessage: '' } as DaptiBlock;
  const confirm = { type: 'dcb-confirm', title: 'Cambiar', description: '', fields: [], confirm: 'Cambiar a morado', cancel: 'Cancelar' } as DaptiBlock;
  const LITE = ['Sigue en modo Lite.'];

  it('answers nothing before a reply', () => {
    expect(answeredBlock([select, phone], null, LITE)).toBeNull();
  });

  it('gives a confirm card its own words and no other block borrows them', () => {
    const blocks = [phone, upgrade, select, confirm];
    for (const reply of ['Confirmo: Cambiar a morado', CANCEL_MESSAGE, EDIT_MESSAGE]) expect(answeredBlock(blocks, reply, LITE), reply).toBeNull();
  });

  it('answers the block whose button sent the reply, the last one when several could', () => {
    const blocks = [select, template, phone, upgrade];
    expect(answeredBlock(blocks, 'Morado', LITE)).toBe(0);
    expect(answeredBlock(blocks, 'Leads', LITE)).toBe(1);
    expect(answeredBlock(blocks, '+573001234567', LITE)).toBe(2);
    expect(answeredBlock(blocks, 'Sigue en modo Lite.', LITE)).toBe(3);
    expect(answeredBlock([upgrade], 'Dale con Lite', LITE)).toBeNull();
    expect(answeredBlock([{ ...upgrade, continueMessage: 'Dale con Lite' } as DaptiBlock], 'Dale con Lite', LITE)).toBe(0);
    expect(answeredBlock([select, { ...select }], 'Verde', LITE)).toBe(1);
  });

  it('gives a card that takes several the labels its confirm button joined, and the plain card only its own label', () => {
    const extras = {
      type: 'dcb-select',
      question: 'Extras',
      options: [{ label: 'Portada', description: '' }, { label: 'Logo', description: '' }, { label: 'Ninguno', description: '' }],
      allowOther: false,
      multiple: true,
    } as DaptiBlock;
    // The joined labels belong to the multiple card, even before a later select that would take a typed reply.
    expect(answeredBlock([extras, select], 'Portada, Logo', LITE)).toBe(0);
    expect(answeredBlock([extras, select], 'Ninguno', LITE)).toBe(0);
    // Without the flag, a joined reply is typed text: the last select takes it, as before.
    const single = { ...extras, multiple: undefined } as DaptiBlock;
    expect(answeredBlock([single, select], 'Portada, Logo', LITE)).toBe(1);
  });

  it('gives a typed reply to the last block that takes one, never to the upgrade card', () => {
    expect(answeredBlock([select, template, upgrade], 'Un azul oscuro', LITE)).toBe(1);
    expect(answeredBlock([select, phone, upgrade], 'Un azul oscuro', LITE)).toBe(0);
    expect(answeredBlock([select, phone], '300 123 4567', LITE)).toBe(1);
    // A typed number goes to the phone card even with a select after it.
    expect(answeredBlock([phone, select], '300 123 4567', LITE)).toBe(0);
    expect(answeredBlock([phone, upgrade], 'No tengo WhatsApp', LITE)).toBeNull();
    expect(answeredBlock([upgrade], 'Mejor no', LITE)).toBeNull();
  });
});

describe('applyDaptiEvent: tool states', () => {
  const event = (frame: { data: unknown }) => frame.data as Parameters<typeof applyDaptiEvent>[1];

  it('shows a tool as running from tool_pending, then keeps one chip and its start time through tool_started', () => {
    let m = applyDaptiEvent(blank(), event(toolPending('dforms_list_forms')), 1_000).message;
    expect(m.tools).toEqual([{ name: 'dforms_list_forms', label: 'list forms', status: 'running', startedAt: 1_000 }]);
    // The backend repeats tool_pending while the input streams: still one chip.
    m = applyDaptiEvent(m, event(toolPending('dforms_list_forms')), 1_200).message;
    m = applyDaptiEvent(m, { type: 'tool_started', data: { tool: 'dforms_list_forms' } }, 1_500).message;
    expect(m.tools).toEqual([{ name: 'dforms_list_forms', label: 'list forms', status: 'running', startedAt: 1_000 }]);
    m = applyDaptiEvent(m, { type: 'tool_result', data: { tool: 'dforms_list_forms', success: true } }, 4_000).message;
    expect(m.tools).toEqual([{ name: 'dforms_list_forms', label: 'list forms', status: 'done', startedAt: 1_000 }]);
  });

  it('marks the running chip failed on tool_error, so it never spins forever', () => {
    const { message, finished } = play(sseText(failedToolTurn('conv-3')));
    expect(finished).toBe(true);
    expect(message.tools.map(({ name, status }) => ({ name, status }))).toEqual([{ name: 'dforms_list_forms', status: 'failed' }]);
    expect(message.text).toBe('No pude leer tus forms ahora.');
    expect(message.status).toBe('done');
  });

  it('draws a tool_error with no chip before it as a failed chip', () => {
    const m = applyDaptiEvent(blank(), event(toolError('dforms_get_form')), 2_000).message;
    expect(m.tools).toEqual([{ name: 'dforms_get_form', label: 'get form', status: 'failed', startedAt: 2_000 }]);
  });

  it('closes a chip still open when the final answer arrives, so it never spins forever', () => {
    let m = applyDaptiEvent(blank(), event(toolPending('dforms_create_form')), 1).message;
    m = applyDaptiEvent(m, { type: 'tool_pending', data: { tool: 'dforms_get_form' } }, 2).message;
    m = applyDaptiEvent(m, { type: 'tool_started', data: { tool: 'dforms_get_form' } }, 3).message;
    m = applyDaptiEvent(m, { type: 'tool_result', data: { tool: 'dforms_get_form', success: true } }, 4).message;
    const r = applyDaptiEvent(m, { type: 'final_response', content: 'Listo.' }, 5);
    expect(r.finished).toBe(true);
    expect(r.message.tools.map((t) => [t.name, t.status])).toEqual([
      ['dforms_create_form', 'failed'],
      ['dforms_get_form', 'done'],
    ]);
  });

  it('closes a chip still open when the turn ends with done alone', () => {
    let m = applyDaptiEvent(blank(), event(toolPending('dforms_list_forms')), 1).message;
    m = applyDaptiEvent(m, { type: 'tool_started', data: { tool: 'dforms_list_forms' } }, 2).message;
    m = applyDaptiEvent(m, { type: 'done' }, 3).message;
    expect(m.status).toBe('done');
    expect(m.tools.map((t) => t.status)).toEqual(['failed']);
  });

  it('closes a chip still open when the turn ends in an error or a limit', () => {
    for (const type of ['error', 'credits_optin_required', 'credits_exhausted'] as const) {
      const m = applyDaptiEvent(blank(), event(toolPending('dforms_list_forms')), 1).message;
      expect(applyDaptiEvent(m, { type }, 2).message.tools.map((t) => t.status)).toEqual(['failed']);
    }
  });

  it('closes a pending chip as unknown, never failed, when the person presses Stop or the stream is cut', () => {
    // Stop: the fetch aborts mid input and the chat settles the turn as finished.
    const pending = applyDaptiEvent(blank(), event(toolPending('dforms_create_form')), 1).message;
    const stopped = settleMessage(pending, true);
    expect(stopped.status).toBe('done');
    expect(stopped.tools.map((t) => t.status)).toEqual(['unknown']);
    // The stream ended before Dapti said it was done.
    const cut = settleMessage(pending, false);
    expect(cut.status).toBe('interrupted');
    expect(cut.tools.map((t) => t.status)).toEqual(['unknown']);
  });

  it('never calls a running write failed when the chat stops it: the write may have run', () => {
    let m = applyDaptiEvent(blank(), event(toolPending('dforms_publish_form')), 1).message;
    m = applyDaptiEvent(m, { type: 'tool_started', data: { tool: 'dforms_publish_form' } }, 2).message;
    for (const finished of [true, false]) {
      expect(settleMessage(m, finished).tools.map((t) => t.status)).toEqual(['unknown']);
    }
    expect(closeOpenTools(m.tools, 'unknown').map((t) => t.status)).toEqual(['unknown']);
  });

  it('keeps finished chips as they were when the turn closes', () => {
    let m = applyDaptiEvent(blank(), event(toolPending('dforms_list_forms')), 1).message;
    m = applyDaptiEvent(m, { type: 'tool_result', data: { tool: 'dforms_list_forms', success: true } }, 2).message;
    m = applyDaptiEvent(m, event(toolError('dforms_get_form')), 3).message;
    const before = m.tools;
    const settled = settleMessage(m, true);
    expect(settled.tools).toBe(before);
    expect(settled.tools.map((t) => t.status)).toEqual(['done', 'failed']);
  });

  it('starts a new chip when the same tool runs again after it finished', () => {
    let m = applyDaptiEvent(blank(), event(toolPending('dforms_get_form')), 1).message;
    m = applyDaptiEvent(m, { type: 'tool_result', data: { tool: 'dforms_get_form', success: true } }, 2).message;
    m = applyDaptiEvent(m, event(toolPending('dforms_get_form')), 3).message;
    expect(m.tools.map((t) => [t.status, t.startedAt])).toEqual([
      ['done', 1],
      ['running', 3],
    ]);
  });
});

describe('applyDaptiEvent: files and reports of the final answer', () => {
  it('keeps the CSV of research_docs as a file, never as text', () => {
    const { message } = play(sseText(csvExportTurn('conv-5')));
    expect(message.text).toBe(CSV_ANSWER);
    expect(message.text).not.toContain(CSV_FILE_BASE64);
    expect(message.documents).toEqual([
      {
        fileName: 'leads-q1-responses.csv',
        fileBase64: CSV_FILE_BASE64,
        kind: 'csv',
        title: 'Responses of Leads Q1',
        rowCount: 2,
        columnCount: 2,
      },
    ]);
    expect(message.tools.map(({ name, status }) => ({ name, status }))).toEqual([
      { name: 'dforms_export_responses_csv', status: 'done' },
      { name: 'generate_csv', status: 'done' },
    ]);
  });

  it('reads the older single research_doc_data when research_docs is missing', () => {
    const r = applyDaptiEvent(blank(), { type: 'final_response', content: 'Listo.', research_doc_data: CSV_DOCUMENT });
    expect(r.message.documents?.map((d) => d.fileName)).toEqual(['leads-q1-responses.csv']);
  });

  it('drops a document without its file and reads a non CSV one as a file', () => {
    const docs = readDaptiDocuments([
      { ...CSV_DOCUMENT, file_base64: '' },
      { file_name: 'report.docx', file_base64: 'UEsDBA==', title: 'Report', row_count: null },
      'not a document',
      { file_base64: 'eA==' },
    ]);
    expect(docs).toEqual([
      { fileName: 'report.docx', fileBase64: 'UEsDBA==', kind: 'file', title: 'Report', rowCount: null, columnCount: null },
      { fileName: 'download', fileBase64: 'eA==', kind: 'file', title: '', rowCount: null, columnCount: null },
    ]);
    expect(readDaptiDocuments(undefined)).toEqual([]);
  });

  it('keeps the reports Dapti saved, by title, and leaves out the ones it could not save', () => {
    const { message } = play(sseText(artifactTurn()));
    expect(message.artifacts).toEqual([{ id: 'art-1', title: 'Summary of Leads Q1' }]);
    expect(readDaptiArtifacts(ARTIFACT_DATA)).toEqual([{ id: 'art-1', title: 'Summary of Leads Q1' }]);
    expect(readDaptiArtifacts({ title: 'not a list' })).toEqual([]);
  });

  it('adds no files or reports to an answer that has none', () => {
    const { message } = play(sseText(createFormTurn()));
    expect(message).not.toHaveProperty('documents');
    expect(message).not.toHaveProperty('artifacts');
  });

  it('names every final_response key the chat draws, in one frozen list', () => {
    expect([...DAPTI_FINAL_RESPONSE_KEYS]).toEqual(['content', 'research_docs', 'research_doc_data', 'artifact_data']);
    expect(Object.isFrozen(DAPTI_FINAL_RESPONSE_KEYS)).toBe(true);
  });
});

describe('readUsage: billed and exempt', () => {
  const usageOf = (frame: { event?: string; data: unknown }) => readUsage(parseSseChunk(sseText([frame])).events[0]!);

  it('reads the contract examples', () => {
    expect(usageOf(USAGE_BILLED)).toEqual({ mode: 'free', freeUsed: 12, freeLimit: 25, balance: null, billed: true });
    expect(usageOf(USAGE_STAFF)).toEqual({ mode: 'free', freeUsed: 0, freeLimit: 25, balance: null, billed: false, exempt: 'staff' });
    expect(usageOf(USAGE_PLAN)).toMatchObject({ billed: false, exempt: 'plan' });
    expect(usageOf(USAGE_TEAM_CREDITS)).toEqual({
      mode: 'credits',
      freeUsed: 25,
      freeLimit: 25,
      balance: null,
      billed: false,
      exempt: 'team',
    });
  });

  it('reads a payload without billed as billed, like before', () => {
    const usage = usageOf(USAGE_FREE)!;
    expect(usage).not.toHaveProperty('billed');
    expect(isBilled(usage)).toBe(true);
    expect(isBilled(usageOf(USAGE_BILLED)!)).toBe(true);
    expect(isBilled(usageOf(USAGE_STAFF)!)).toBe(false);
  });

  it('keeps an unknown exempt reason out, and never an exempt reason on a billed person', () => {
    expect(readUsage({ type: 'usage', mode: 'free', free_used: 0, free_limit: 25, billed: false, exempt: 'vip' })).toEqual({
      mode: 'free',
      freeUsed: 0,
      freeLimit: 25,
      balance: null,
      billed: false,
    });
    expect(readUsage({ type: 'usage', mode: 'free', free_used: 0, free_limit: 25, billed: true, exempt: 'staff' })).toEqual({
      mode: 'free',
      freeUsed: 0,
      freeLimit: 25,
      balance: null,
      billed: true,
    });
    // Anything but a boolean is not the contract's billed: read as before.
    expect(readUsage({ type: 'usage', mode: 'free', free_used: 0, free_limit: 25, billed: 'no' })).not.toHaveProperty('billed');
  });
});

describe('message statuses of the recovery and limit paths', () => {
  it('are never touched when a stream settles', () => {
    for (const status of ['recovering', 'still_working', 'lost', 'workspace_changed', 'too_long'] as const) {
      const message: DaptiChatMessage = { ...blank(), status };
      expect(settleMessage(message, false)).toBe(message);
      expect(settleMessage(message, true)).toBe(message);
    }
  });
});

describe('daptiConfirmStates', () => {
  const card = (title: string, extra = '') => `\`\`\`dcb-confirm\ntitle: ${title}\nconfirm: Crear form\ncancel: Cancelar\n${extra}\`\`\``;
  let n = 0;
  const user = (text: string): DaptiChatMessage => ({ id: `u${n++}`, role: 'user', text, tools: [], status: 'done' });
  const dapti = (text: string, tools: DaptiChatMessage['tools'] = []): DaptiChatMessage => ({
    id: `a${n++}`,
    role: 'assistant',
    text,
    tools,
    status: 'done',
  });
  const write = (status: DaptiChatMessage['tools'][number]['status']) => [{ name: 'dforms_create_form', label: 'create form', status }];

  it('leaves the newest card open while the person types something else', () => {
    const list = [user('Crea un form de leads'), dapti(card('Crear Leads')), user('¿Quién soy?'), dapti('Eres Ana.'), user('¿Qué forms tengo?'), dapti('Tienes 3.')];
    expect(daptiConfirmStates(list)[1]).toEqual(['open']);
  });

  it('reads Confirmo as confirmed and Cancelo as cancelled, also after other messages', () => {
    const confirmed = [dapti(card('Crear Leads')), user('¿Quién soy?'), dapti('Eres Ana.'), user('Confirmo: Crear form'), dapti('Listo.')];
    expect(daptiConfirmStates(confirmed)[0]).toEqual(['confirmed']);
    const cancelled = [dapti(card('Borrar respuesta')), user(CANCEL_MESSAGE), dapti('OK, no borré nada.')];
    expect(daptiConfirmStates(cancelled)[0]).toEqual(['cancelled']);
  });

  it('reads a confirmed card from the turn that answered it: running, done, may have run, or not finished', () => {
    const yes = (reply?: DaptiChatMessage) => daptiConfirmStates([dapti(card('Crear Leads')), user('Confirmo: Crear form'), ...(reply ? [reply] : [])])[0];
    // No reply yet, or still working: nothing is known.
    expect(yes()).toEqual(['running']);
    for (const status of ['streaming', 'recovering', 'still_working'] as const) expect(yes({ ...dapti(''), status }), status).toEqual(['running']);
    expect(yes(dapti('Listo.'))).toEqual(['confirmed']);
    // A stored conversation where the person spoke again before any reply:
    // never a spinner forever, nor "done".
    expect(yes(user('¿Y ahora?'))).toEqual(['uncertain']);
    for (const status of ['error', 'interrupted', 'unavailable', 'lost', 'limit', 'workspace_changed', 'too_long'] as const) {
      // Stopped with no change run: not finished.
      expect(yes({ ...dapti(''), status }), status).toEqual(['failed']);
      expect(yes({ ...dapti('', write('failed')), status }), status).toEqual(['failed']);
      // Stopped after its change ran: done.
      expect(yes({ ...dapti('', write('done')), status }), status).toEqual(['confirmed']);
      // Stopped while its change may have run: never "not finished", a retry could run it twice.
      expect(yes({ ...dapti('', write('unknown')), status }), status).toEqual(['uncertain']);
      expect(yes({ ...dapti('', write('running')), status }), status).toEqual(['uncertain']);
      // One change ran and another may have: still "may have run".
      const both = [...write('done'), ...write('unknown')];
      expect(yes({ ...dapti('', both), status }), status).toEqual(['uncertain']);
    }
    // A cancel is never "failed": nothing was asked to run.
    const cancelled = [dapti(card('Crear Leads')), user(CANCEL_MESSAGE), { ...dapti(''), status: 'error' as const }];
    expect(daptiConfirmStates(cancelled)[0]).toEqual(['cancelled']);
  });

  it('reads a legacy "Quiero editar" right after the card as cancelled, and later as nothing', () => {
    const legacy = [dapti(card('Borrar respuesta')), user(EDIT_MESSAGE), dapti('¿Qué quieres cambiar?')];
    expect(daptiConfirmStates(legacy)[0]).toEqual(['cancelled']);
    const late = [dapti(card('Borrar respuesta')), user('¿Quién soy?'), dapti('Eres Ana.'), user(EDIT_MESSAGE), dapti('¿Qué?')];
    expect(daptiConfirmStates(late)[0]).toEqual(['open']);
  });

  it('turns an older unanswered card stale once a newer card comes, and keeps the newer one open', () => {
    const list = [dapti(card('Crear Leads')), user('Mejor otro nombre'), dapti(card('Crear Leads 2026'))];
    const states = daptiConfirmStates(list);
    expect(states[0]).toEqual(['stale']);
    expect(states[2]).toEqual(['open']);
  });

  it('never takes an answer given after a newer card for an older one', () => {
    const list = [dapti(card('Crear Leads')), user('Mejor otro nombre'), dapti(card('Crear Leads 2026')), user(CANCEL_MESSAGE), dapti('OK.')];
    const states = daptiConfirmStates(list);
    expect(states[0]).toEqual(['stale']);
    expect(states[2]).toEqual(['cancelled']);
  });

  it('turns an open card stale once a later turn ran a dForms write, or may have', () => {
    const ran = [dapti(card('Crear Leads')), user('Sí, créalo'), dapti('Listo.', write('done'))];
    expect(daptiConfirmStates(ran)[0]).toEqual(['stale']);
    const maybe = [dapti(card('Crear Leads')), user('Sí, créalo'), dapti('', write('unknown'))];
    expect(daptiConfirmStates(maybe)[0]).toEqual(['stale']);
    const failed = [dapti(card('Crear Leads')), user('Sí, créalo'), dapti('No pude.', write('failed'))];
    expect(daptiConfirmStates(failed)[0]).toEqual(['open']);
    const read = [dapti(card('Crear Leads')), user('¿Qué forms tengo?'), dapti('Tienes 3.', [{ name: 'dforms_list_forms', label: 'list forms', status: 'done' }])];
    expect(daptiConfirmStates(read)[0]).toEqual(['open']);
  });

  it('gives each card of one message its own state, and none to a message without cards', () => {
    const list = [user('hola'), dapti(`${card('Publicar')}\n\n${card('Borrar', 'tone: danger\n')}`), user(CANCEL_MESSAGE)];
    const states = daptiConfirmStates(list);
    expect(states[0]).toEqual([]);
    expect(states[1]).toEqual(['stale', 'cancelled']);
    expect(states[2]).toEqual([]);
  });

  it('counts only closed cards: one still streaming has no state yet', () => {
    const list = [dapti(card('Crear Leads')), user('otra cosa'), dapti('```dcb-confirm\ntitle: Borr')];
    expect(daptiConfirmStates(list)).toEqual([['open'], [], []]);
  });

  const publish = (cancel: string) => '```dcb-confirm\ntitle: Publicar QA-REL contacto\nconfirm: Publicar\ncancel: ' + cancel + '\n```';

  const discardTool = (status: DaptiChatMessage['tools'][number]['status']) => [{ name: 'dforms_discard_draft', label: 'discard', status }];

  it('records the no of a publish card as what it did: discarded, or kept as a draft', () => {
    const discarded = (text: string) => dapti(text, discardTool('done'));
    expect(daptiConfirmStates([dapti(publish('Descartar cambios')), user(DISCARD_MESSAGES.es), discarded('Descarté el borrador.')])[0]).toEqual(['discarded']);
    expect(daptiConfirmStates([dapti(publish('Discard changes')), user(DISCARD_MESSAGES.en), discarded('Draft discarded.')])[0]).toEqual(['discarded']);
    expect(daptiConfirmStates([dapti(publish('Dejar en borrador')), user(CANCEL_MESSAGE), dapti('Queda en borrador.')])[0]).toEqual(['kept']);
    expect(daptiConfirmStates([dapti(publish('Keep as draft')), user(CANCEL_MESSAGE), dapti('It stays a draft.')])[0]).toEqual(['kept']);
    // What the discard button sent before #261 (Cancelo), and before Cancelo (Quiero editar), is a discard too.
    expect(daptiConfirmStates([dapti(publish('Descartar cambios')), user(CANCEL_MESSAGE), discarded('Descarté el borrador.')])[0]).toEqual(['discarded']);
    expect(daptiConfirmStates([dapti(publish('Descartar cambios')), user(EDIT_MESSAGE), discarded('Descarté el borrador.')])[0]).toEqual(['discarded']);
  });

  it('says discarded only when the turn ran discard_draft, else a neutral answered (issue #261)', () => {
    const after = (reply: DaptiChatMessage, click = DISCARD_MESSAGES.es) => daptiConfirmStates([dapti(publish('Descartar cambios')), user(click), reply])[0];
    // The haiku bug: the turn finished, ran nothing, and said the draft stays.
    expect(after(dapti('Los cambios siguen en borrador y no se publicaron.'))).toEqual(['answered']);
    expect(after(dapti('Los cambios siguen en borrador.'), CANCEL_MESSAGE)).toEqual(['answered']);
    // The discard ran and failed: failed, never discarded. Another tool alone: answered.
    expect(after(dapti('No pude descartarlo.', discardTool('failed')))).toEqual(['failed']);
    expect(after(dapti('Listo.', [{ name: 'dforms_get_form', label: 'get', status: 'done' }]))).toEqual(['answered']);
    expect(after(dapti('Listo.', [{ name: 'dforms_get_form', label: 'get', status: 'done' }, ...discardTool('done')]))).toEqual(['discarded']);
    // Stopped after the discard ran: discarded.
    expect(after({ ...dapti('', discardTool('done')), status: 'interrupted' })).toEqual(['discarded']);
  });

  it('says a discard only once the turn that answers it finished, as a yes does', () => {
    const discard = (reply?: DaptiChatMessage) => daptiConfirmStates([dapti(publish('Descartar cambios')), user(DISCARD_MESSAGES.es), ...(reply ? [reply] : [])])[0];
    expect(discard()).toEqual(['running']);
    expect(discard({ ...dapti(''), status: 'streaming' })).toEqual(['running']);
    expect(discard(dapti('Descarté el borrador.', discardTool('done')))).toEqual(['discarded']);
    // Stopped before any change ran: not discarded.
    expect(discard({ ...dapti(''), status: 'error' })).toEqual(['failed']);
    // Stopped while the discard may have run: say so.
    expect(discard({ ...dapti(''), status: 'interrupted', tools: discardTool('unknown') })).toEqual(['uncertain']);
    // Keep as draft runs nothing: settled at the click.
    expect(daptiConfirmStates([dapti(publish('Keep as draft')), user(CANCEL_MESSAGE)])[0]).toEqual(['kept']);
  });

  it('reads the discard words as an answer only to a card whose no discards', () => {
    // After a delete card they are a typed message: the card stays open.
    const typed = [dapti(card('Borrar respuesta')), user(DISCARD_MESSAGES.es), dapti('¿Qué borrador?')];
    expect(daptiConfirmStates(typed)[0]).toEqual(['open']);
    expect(daptiConfirmReplies(typed)[1]).toBeNull();
    // After a Keep as draft card, too.
    const keep = [dapti(publish('Keep as draft')), user(DISCARD_MESSAGES.en), dapti('Which draft?')];
    expect(daptiConfirmStates(keep)[0]).toEqual(['open']);
    // After a publish card they are its discard button, in either language.
    expect(daptiConfirmReplies([dapti(publish('Discard changes')), user(DISCARD_MESSAGES.en)])[1]).toMatchObject({ kind: 'discard', card: 0 });
    expect(discardMessageFor('es')).toBe('Descarta los cambios del borrador');
    expect(discardMessageFor('en')).toBe('Discard the draft changes');
  });

  it('names which button answered each card', () => {
    const list = [dapti(publish('Descartar cambios')), user(CANCEL_MESSAGE), dapti(card('Crear Leads')), user('Confirmo: Crear form'), dapti(card('Otra'))];
    expect(daptiConfirmChoices(list)).toEqual([['discard'], [], ['confirm'], [], [null]]);
  });

  it('reads the kind of no from the label alone', () => {
    const confirm = (cancel: string) => ({ type: 'dcb-confirm', title: 't', description: '', fields: [], confirm: 'OK', cancel }) as unknown as DaptiBlock;
    expect(['Cancelar', 'Cancel', '', 'Descartar cambios', 'Discard changes', 'Dejar en borrador', 'Keep as draft'].map((l) => confirmNoKind(confirm(l)))).toEqual([
      'cancel',
      'cancel',
      'cancel',
      'discard',
      'discard',
      'keep',
      'keep',
    ]);
    // A label that only mentions the word is not that action.
    expect(['No descartar', "Don't discard", 'Editar el borrador', 'Review the draft'].map((l) => confirmNoKind(confirm(l)))).toEqual(['cancel', 'cancel', 'cancel', 'cancel']);
  });

  it('names every click of a confirm card for its bubble, and nothing else the person wrote', () => {
    const list = [
      user('Crea un form'),
      dapti(card('Crear Leads')),
      user('Confirmo: Crear form'),
      dapti('Listo.'),
      dapti(publish('Descartar cambios')),
      user(DISCARD_MESSAGES.es),
      dapti('Descarté el borrador.'),
      user('Cancelo'),
    ];
    const replies = daptiConfirmReplies(list);
    expect(replies.map((r) => r?.kind ?? null)).toEqual([null, null, 'confirm', null, null, 'discard', null, null]);
    expect(replies[2]).toMatchObject({ label: 'Crear form', card: 1 });
    expect(replies[5]).toMatchObject({ card: 4 });
  });

  it('turns a stream error saying the workspace is not Dapta\'s into "not available in this workspace", any other into an error', () => {
    const base = { ...dapti(''), status: 'streaming' as const };
    for (const error of ['workspace_not_found', 'workspace_access_denied']) {
      const r = applyDaptiEvent(base, { type: 'error', error });
      expect(r.finished).toBe(true);
      expect(r.message).toMatchObject({ status: 'unavailable', unavailableReason: 'workspace' });
    }
    expect(applyDaptiEvent(base, { type: 'error', error: 'workspace_validation_failed' }).message.status).toBe('error');
    expect(applyDaptiEvent(base, { type: 'error', message: 'boom' }).message.status).toBe('error');
  });
});
