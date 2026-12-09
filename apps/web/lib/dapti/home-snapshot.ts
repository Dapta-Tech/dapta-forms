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
 * goes on, and the home picks it up from `live-turn.ts` on the way back (on
 * a reload, from the in-flight marker of `conversation-store.ts`).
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

/**
 * A turn the chat lost and may still find (its "Check again" needs what only
 * that chat knew): coming back reads the stored conversation instead, which
 * may hold the answer by now. A stored question with no answer (`history`) is
 * found again from the conversation itself.
 */
function unsettled(m: DaptiChatMessage): boolean {
  return OPEN.has(m.status) || (m.status === 'lost' && m.lostBy !== 'history');
}

/** Keep (or with null, forget) what the home shows for this workspace. */
export function keepHomeSnapshot(workspace: string, snapshot: DaptiHomeSnapshot | null): void {
  if (!snapshot || !snapshot.messages.length || snapshot.messages.some(unsettled)) {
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
