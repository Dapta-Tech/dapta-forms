import { beforeEach, describe, expect, it } from 'vitest';
import type { DaptiChatMessage } from './chat-state';
import { keepHomeSnapshot, readHomeSnapshot, resetHomeSnapshotsForTests } from './home-snapshot';

const done = (id: string, role: 'user' | 'assistant', status: DaptiChatMessage['status'] = 'done'): DaptiChatMessage => ({
  id,
  role,
  text: id,
  tools: [],
  status,
});

beforeEach(() => resetHomeSnapshotsForTests());

describe('what the home last showed', () => {
  it('is read back only for the conversation the tab keeps open, per workspace', () => {
    keepHomeSnapshot('acme', { conversationId: 'c-1', messages: [done('u', 'user'), done('a', 'assistant')], formIds: ['f1'], previewAside: false });
    expect(readHomeSnapshot('acme', 'c-1')?.formIds).toEqual(['f1']);
    expect(readHomeSnapshot('acme', 'c-2')).toBeNull();
    expect(readHomeSnapshot('acme', null)).toBeNull();
    expect(readHomeSnapshot('otra', 'c-1')).toBeNull();
  });

  it('never keeps a turn still open, nor an empty conversation, and null forgets', () => {
    keepHomeSnapshot('acme', { conversationId: 'c-1', messages: [done('u', 'user'), done('a', 'assistant', 'streaming')], formIds: [], previewAside: false });
    expect(readHomeSnapshot('acme', 'c-1')).toBeNull();
    keepHomeSnapshot('acme', { conversationId: 'c-1', messages: [], formIds: [], previewAside: false });
    expect(readHomeSnapshot('acme', 'c-1')).toBeNull();
    keepHomeSnapshot('acme', { conversationId: 'c-1', messages: [done('u', 'user'), done('a', 'assistant')], formIds: [], previewAside: false });
    keepHomeSnapshot('acme', null);
    expect(readHomeSnapshot('acme', 'c-1')).toBeNull();
  });

  it('never keeps a conversation with a turn the chat lost and may still find', () => {
    const lost: DaptiChatMessage = { ...done('a', 'assistant', 'lost'), lostBy: 'stall' };
    keepHomeSnapshot('acme', { conversationId: 'c-1', messages: [done('u', 'user'), lost], formIds: [], previewAside: false });
    expect(readHomeSnapshot('acme', 'c-1')).toBeNull();
    const history: DaptiChatMessage = { ...done('a', 'assistant', 'lost'), lostBy: 'history' };
    keepHomeSnapshot('acme', { conversationId: 'c-1', messages: [done('u', 'user'), history], formIds: [], previewAside: false });
    expect(readHomeSnapshot('acme', 'c-1')).not.toBeNull();
  });
});
