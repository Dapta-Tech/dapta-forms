import { describe, expect, it } from 'vitest';
import type { DaptiChatMessage } from './chat-state';
import { privateTurnsFrom } from './private-turns';

const user = (text: string): DaptiChatMessage => ({ id: text, role: 'user', text, tools: [], status: 'done' });
const dapti = (text: string, ...tools: string[]): DaptiChatMessage => ({
  id: text,
  role: 'assistant',
  text,
  tools: tools.map((name) => ({ name, label: name, status: 'done' })),
  status: 'done',
});

describe('privateTurnsFrom', () => {
  it('hides nothing in a conversation about building a form', () => {
    expect(privateTurnsFrom([user('a'), dapti('b', 'dforms_create_form', 'dforms_get_form', 'dforms_publish_form', 'dforms_whoami')])).toBe(Infinity);
    expect(privateTurnsFrom([])).toBe(Infinity);
  });

  it.each(['dforms_list_responses', 'dforms_search_answers', 'dforms_export_responses_csv', 'dforms_list_deliveries', 'dforms_list_webhooks', 'dforms_list_notifications', 'generate_csv'])(
    'starts at the question whose answer ran %s, and stays on',
    (tool) => {
      expect(privateTurnsFrom([user('a'), dapti('b', 'dforms_list_forms'), user('c'), dapti('d', tool), user('e'), dapti('f')])).toBe(2);
    },
  );

  it('starts with the call, before its result or any text', () => {
    const running = { ...dapti('', 'dforms_get_response'), status: 'streaming' as const };
    expect(privateTurnsFrom([user('a'), running])).toBe(0);
  });

  it('hides a response card with no tool on record, and a dForms tool nobody classified', () => {
    expect(privateTurnsFrom([dapti('```dcb-responses\nrows: []\n```')])).toBe(0);
    expect(privateTurnsFrom([dapti('x', 'dforms_something_new')])).toBe(0);
  });
});
