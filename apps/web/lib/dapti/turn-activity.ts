/**
 * Whether Dapti is answering right now, for what must not interrupt it: the
 * shell's announcement pop-up waits while a turn runs (from the moment the
 * person sends a message to the end of the answer, a recovery included) and
 * for a short beat after it, so it never lands on an answer being written or
 * one that just arrived. Every workspace, every account age.
 *
 * Held in memory for the page's life. The chat (`dapti-chat.tsx`) reports its
 * turns here; a turn that keeps running after the chat went away (another
 * page, `lib/dapti/live-turn.ts`) is reported until it ends.
 */

/** The beat after a turn ends before a pop-up may open. */
export const DAPTI_TURN_SETTLE_MS = 2_000;

const active = new Set<string>();
let lastActiveAt = Number.NEGATIVE_INFINITY;

/** A chat's turn started (true) or ended (false). `id` tells chats apart. */
export function markDaptiTurn(id: string, busy: boolean, now = Date.now()): void {
  if (busy) {
    active.add(id);
    lastActiveAt = now;
    return;
  }
  if (active.delete(id)) lastActiveAt = now;
}

/** Dapti is answering, or finished less than `DAPTI_TURN_SETTLE_MS` ago. */
export function daptiTurnHolds(now = Date.now()): boolean {
  return active.size > 0 || now - lastActiveAt < DAPTI_TURN_SETTLE_MS;
}

/** Tests only: a new page life. */
export function resetDaptiTurnsForTests(): void {
  active.clear();
  lastActiveAt = Number.NEGATIVE_INFINITY;
}
