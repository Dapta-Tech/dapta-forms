import { describe, expect, it } from 'vitest';
import { claimEmptyTurn, emptyTurnKey, emptyTurnProperties, isEmptyAnswer, noteTurnEvent, NO_TURN_FACTS } from './empty-turn';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

describe('noteTurnEvent', () => {
  it('keeps the last tool, the agent, the model variant and the stored id', () => {
    let facts = NO_TURN_FACTS;
    facts = noteTurnEvent(facts, { type: 'tool_started', data: { tool: 'dforms_get_form' } });
    facts = noteTurnEvent(facts, { type: 'tool_result', data: { tool: 'dforms_update_form', success: true } });
    facts = noteTurnEvent(facts, { type: 'final_response', content: '', agent: 'dapti-lite', model_variant: 'lite-b', message_id: 'msg-9' });
    expect(facts).toEqual({ lastTool: 'dforms_update_form', agent: 'dapti-lite', modelVariant: 'lite-b', messageId: 'msg-9' });
  });

  it('changes nothing for an event that says nothing, and never takes prose', () => {
    expect(noteTurnEvent(NO_TURN_FACTS, { type: 'llm_token', data: { token: 'Hola' } })).toBe(NO_TURN_FACTS);
    expect(noteTurnEvent(NO_TURN_FACTS, { type: 'final_response', agent: 'a free sentence with spaces' }).agent).toBeNull();
  });
});

describe('isEmptyAnswer', () => {
  it('is an answer Dapti finished with no text at all', () => {
    expect(isEmptyAnswer({ status: 'done', text: '' })).toBe(true);
    expect(isEmptyAnswer({ status: 'done', text: '  \n' })).toBe(true);
    expect(isEmptyAnswer({ status: 'done', text: 'Listo.' })).toBe(false);
    // Cut, failed or still running: another state, with its own words on screen.
    expect(isEmptyAnswer({ status: 'interrupted', text: '' })).toBe(false);
    expect(isEmptyAnswer({ status: 'error', text: '' })).toBe(false);
  });
});

describe('emptyTurnProperties', () => {
  it('names the conversation, the tool, the model, the surface and the script', () => {
    const props = emptyTurnProperties(
      { ...NO_TURN_FACTS, lastTool: 'dforms_create_form', agent: 'dapti-lite', conversationId: 'c-1', hasFiles: false },
      { surface: 'home', inScript: true },
    );
    expect(props).toEqual({
      conversation_id: 'c-1',
      last_tool: 'dforms_create_form',
      agent: 'dapti-lite',
      model_variant: null,
      has_files: false,
      surface: 'home',
      in_script: true,
    });
    expect(emptyTurnProperties({ ...NO_TURN_FACTS, conversationId: null, hasFiles: true }, { surface: 'home', inScript: false, recovered: true })).toMatchObject({
      recovered: true,
      has_files: true,
    });
  });
});

describe('claimEmptyTurn', () => {
  it('claims a turn once per tab', () => {
    const storage = new MemoryStorage() as unknown as Storage;
    const key = emptyTurnKey({ conversationId: 'c-1', messageId: 'msg-1' });
    expect(key).toBe('m:msg-1');
    expect(claimEmptyTurn(key, storage)).toBe(true);
    expect(claimEmptyTurn(key, storage)).toBe(false);
    expect(claimEmptyTurn(emptyTurnKey({ conversationId: 'c-1', at: 5 }), storage)).toBe(true);
    expect(claimEmptyTurn(emptyTurnKey({ conversationId: 'c-1', at: 5 }), storage)).toBe(false);
  });

  it('always claims a turn with no key, and one when storage is unreadable', () => {
    expect(emptyTurnKey({ conversationId: null })).toBeNull();
    expect(claimEmptyTurn(null)).toBe(true);
    const broken = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } } as unknown as Storage;
    expect(claimEmptyTurn('m:x', broken)).toBe(true);
  });
});
