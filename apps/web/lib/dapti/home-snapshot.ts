import type { DaptiChatMessage } from './chat-state';

/**
 * What the home last showed of its conversation, kept in memory for the rest
 * of the page's life (a client navigation away and back), so coming back to
 * the home draws the conversation at once instead of the empty start page
 * while the stored copy is read again. One per workspace. A reload starts
 * without it (the home then reads the stored conversation, showing it as
 * loading meanwhile).
 *
 * Only finished turns are kept: a turn still streaming when the person left
 * is found again by the in-flight marker (`conversation-store.ts`), as on a
 * reload.
 */
export interface DaptiHomeSnapshot {
  conversationId: string;
  messages: DaptiChatMessage[];
  /** The forms the conversation showed, each once, the one on screen last. */
  formIds: string[];
  previewAside: boolean;
}

const snapshots = new Map<string, DaptiHomeSnapshot>();

/** Statuses of a turn that is not over: such a conversation is never kept. */
const OPEN: ReadonlySet<DaptiChatMessage['status']> = new Set(['streaming', 'recovering', 'still_working']);

/** Keep (or with null, forget) what the home shows for this workspace. */
export function keepHomeSnapshot(workspace: string, snapshot: DaptiHomeSnapshot | null): void {
  if (!snapshot || !snapshot.messages.length || snapshot.messages.some((m) => OPEN.has(m.status))) {
    snapshots.delete(workspace);
    return;
  }
  snapshots.set(workspace, snapshot);
}

/** What the home showed of this conversation, when it is the one this tab keeps open. */
export function readHomeSnapshot(workspace: string, conversationId: string | null): DaptiHomeSnapshot | null {
  const snap = snapshots.get(workspace);
  return snap && conversationId !== null && snap.conversationId === conversationId ? snap : null;
}

/** Tests only. */
export function resetHomeSnapshotsForTests(): void {
  snapshots.clear();
}
