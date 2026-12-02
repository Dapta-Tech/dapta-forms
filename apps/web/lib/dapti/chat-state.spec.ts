import { describe, expect, it } from 'vitest';
import { answerAfter, applyDaptiEvent, daptiEventMeta, settleMessage, toolLabel, type DaptiChatMessage } from './chat-state';
import { parseSseChunk } from './sse';
import { CREATE_FORM_ANSWER, CREDITS_EXHAUSTED_PAYWALL, CREDITS_OPTIN, USAGE_CREDITS, createFormTurn, gatedTurn, sseText } from './fixtures';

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
    expect(message.tools).toEqual([{ name: 'dforms_create_form', label: 'create form', status: 'done' }]);
  });

  it('marks a failed tool', () => {
    let m = applyDaptiEvent(blank(), { type: 'tool_started', data: { tool_name: 'dforms_publish_form', display_name: 'Publish' } }).message;
    m = applyDaptiEvent(m, { type: 'tool_result', data: { tool_name: 'dforms_publish_form', success: false } }).message;
    expect(m.tools).toEqual([{ name: 'dforms_publish_form', label: 'Publish', status: 'failed' }]);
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
