/**
 * Recorded shapes of Dapti's chat stream, for the unit tests and the e2e mock
 * (`qa/dapti-mock.mjs` builds the same frames). The `usage` and
 * `credits_optin_required` payloads are the ones of the Dapti-in-dForms
 * contract; the rest follow what Dapti's backend sends on every turn.
 */

export interface SseFrame {
  event?: string;
  data: unknown;
}

export function sseText(frames: SseFrame[]): string {
  return frames.map((f) => `${f.event ? `event: ${f.event}\n` : ''}data: ${JSON.stringify(f.data)}\n\n`).join('');
}

export const USAGE_FREE: SseFrame = {
  event: 'usage',
  data: { mode: 'free', free_used: 12, free_limit: 25, balance: null },
};

export const USAGE_CREDITS: SseFrame = {
  event: 'usage',
  data: { mode: 'credits', free_used: 25, free_limit: 25, balance: 6840 },
};

export const CREDITS_OPTIN: SseFrame = {
  event: 'credits_optin_required',
  data: { free_limit: 25, balance: 6840 },
};

export const CREDITS_OPTIN_NO_BALANCE: SseFrame = {
  event: 'credits_optin_required',
  data: { free_limit: 25, balance: 0 },
};

export const CREATE_FORM_ANSWER = [
  'Listo, creé el form **Leads Q1** como borrador.',
  '',
  '```dcb-card',
  'title: Leads Q1',
  'subtitle: Borrador',
  'description: 4 preguntas de contacto y presupuesto',
  'link: /admin/forms/frm_01example/edit',
  'link_label: Abrir en el builder',
  '```',
  '',
  '```dcb-select',
  'question: ¿Qué hacemos ahora?',
  'options:',
  '  - label: Publicarlo',
  '  - label: Agregar una pregunta',
  '```',
].join('\n');

/** A whole turn: usage first, a tool call, the answer in tokens, then the final answer. */
export function createFormTurn(conversationId = 'conv-1'): SseFrame[] {
  const tokens = CREATE_FORM_ANSWER.match(/[\s\S]{1,24}/g) ?? [];
  return [
    USAGE_FREE,
    { data: { type: 'tool_started', conversation_id: conversationId, data: { tool: 'dforms_create_form' } } },
    { data: { type: 'tool_result', data: { tool: 'dforms_create_form', success: true } } },
    ...tokens.map((token) => ({ data: { type: 'llm_token', data: { token } } })),
    { data: { type: 'some_future_event', data: { anything: true } } },
    { data: { type: 'final_response', conversation_id: conversationId, content: CREATE_FORM_ANSWER } },
    { data: { type: 'done' } },
  ];
}

/*
 * The allowance events of the contract, one per state the chat draws
 * (fixtures `sse-usage.json` and `sse-credits-optin.json`).
 */

/** Message 26 of 27: the "What is Dapta?" bonus raised the day's limit. */
export const USAGE_FREE_BONUS: SseFrame = {
  event: 'usage',
  data: { mode: 'free', free_used: 26, free_limit: 27, balance: null },
};

/** Used up and no credits left: "come back tomorrow". */
export const CREDITS_OPTIN_NO_CREDITS: SseFrame = CREDITS_OPTIN_NO_BALANCE;

/** Credits are on but billing did not answer: the turn runs nothing (`sse-credits-optin.json`). */
export const CREDITS_EXHAUSTED_PAYWALL: SseFrame = {
  event: 'credits_exhausted',
  data: { stop_reason: 'paywall_unavailable' },
};

/** A turn that did not run: the gate event, then `done`, with no `usage` before it. */
export function gatedTurn(gate: SseFrame): SseFrame[] {
  return [gate, { data: { type: 'done' } }];
}

/** A short turn that runs, with its `usage` first. */
export function shortTurn(usage: SseFrame, text = 'Listo.', conversationId = 'conv-1'): SseFrame[] {
  return [
    usage,
    { data: { type: 'llm_token', data: { token: text } } },
    { data: { type: 'final_response', conversation_id: conversationId, content: text } },
    { data: { type: 'done' } },
  ];
}
