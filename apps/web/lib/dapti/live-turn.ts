import type { DaptiChatMessage } from './chat-state';

/**
 * A turn of the home's chat that outlives the chat on screen.
 *
 * The chat is a component of the home page: going to Forms, Submissions or
 * any other page of the dashboard takes it down. Its turn used to go with it
 * (the request was aborted, and Dapti had to finish the turn on its own in
 * the background). Now the turn's stream stays open, kept here for the rest
 * of the page's life (module memory, like `home-snapshot.ts`): coming back to
 * the home picks it up where it is, still streaming or already over, the way
 * Dapta's own app keeps a background stream.
 *
 * Only an explicit Stop, "New conversation", opening another conversation or
 * a switch to another workspace ends it from the browser. A reload or a
 * closed tab ends the page, and with it this memory: Dapti then finishes the
 * turn in the background and the home finds the stored reply (the in-flight
 * marker of `conversation-store.ts`).
 *
 * While a chat shows the turn (`attach`), every change goes to that chat.
 * While none does, the messages are folded here and everything else the turn
 * tells the chat waits, in order, for the next chat that shows it.
 */

/** What every chat that shows a turn can do: change one of its messages. */
export interface DaptiTurnView {
  patch(id: string, change: (msg: DaptiChatMessage) => DaptiChatMessage): void;
}

/** The forms the home showed beside the turn when the person left it, drawn again on the way back. */
export interface DaptiLiveTurnPreview {
  formIds: string[];
  previewAside: boolean;
}

export class DaptiLiveTurn<V extends DaptiTurnView = DaptiTurnView> {
  /** The person pressed Stop: an abort is theirs, not the turn being dropped. */
  stopped = false;
  /** The stream is over; what the chat does at the end may still wait for a chat to show it. */
  ended = false;
  /** The conversation, once Dapti names it. */
  conversationId: string | null;
  /** The chat's messages as the turn left them while no chat shows it. */
  messages: DaptiChatMessage[] = [];
  /** What the home showed beside the turn (`DaptiLiveTurnPreview`). */
  preview: DaptiLiveTurnPreview | null = null;
  private view: { readonly current: V } | null = null;
  private waiting: Array<(view: V) => void> = [];

  constructor(
    /** The dForms workspace (account id) the turn runs in; null keeps it out of the registry. */
    readonly workspace: string | null,
    readonly controller: AbortController,
    conversationId: string | null,
  ) {
    this.conversationId = conversationId;
  }

  /** A chat shows the turn now. */
  get shown(): boolean {
    return this.view !== null;
  }

  /** Change one message: on screen when a chat shows the turn, here otherwise. */
  patch(id: string, change: (msg: DaptiChatMessage) => DaptiChatMessage): void {
    if (this.view) this.view.current.patch(id, change);
    else this.messages = this.messages.map((msg) => (msg.id === id ? change(msg) : msg));
  }

  /** Tell the chat that shows the turn, or the next one to show it. */
  run(fn: (view: V) => void): void {
    if (this.view) fn(this.view.current);
    else this.waiting.push(fn);
  }

  /** A chat shows the turn: what waited for it runs now, in order. */
  attach(view: { readonly current: V }): void {
    this.view = view;
    for (const fn of this.waiting.splice(0)) {
      if (this.view !== view) break;
      fn(view.current);
    }
  }

  /** The chat that showed the turn went away, leaving these messages on screen. */
  detach(view: { readonly current: V }, messages: DaptiChatMessage[]): void {
    if (this.view !== view) return;
    this.view = null;
    this.messages = messages;
  }
}

/** One turn per workspace: the chat sends one message at a time. */
const turns = new Map<string, DaptiLiveTurn<DaptiTurnView>>();
/** Every turn kept and not seen to its end, with or without a workspace: what a new page life ends. */
const unseen = new Set<DaptiLiveTurn<DaptiTurnView>>();

/** Keep a turn for the rest of the page's life, until it is over and a chat saw it end. */
export function keepLiveTurn<V extends DaptiTurnView>(turn: DaptiLiveTurn<V>): void {
  const kept = turn as unknown as DaptiLiveTurn<DaptiTurnView>;
  unseen.add(kept);
  if (turn.workspace) turns.set(turn.workspace, kept);
}

/** The turn this workspace's chat left running (or over, its end not seen yet), or null. */
export function liveTurnFor<V extends DaptiTurnView = DaptiTurnView>(workspace: string): DaptiLiveTurn<V> | null {
  return (turns.get(workspace) as unknown as DaptiLiveTurn<V> | undefined) ?? null;
}

/** A chat saw the turn end: nothing is left to pick up. */
export function releaseLiveTurn<V extends DaptiTurnView>(turn: DaptiLiveTurn<V>): void {
  const kept = turn as unknown as DaptiLiveTurn<DaptiTurnView>;
  unseen.delete(kept);
  if (turn.workspace && turns.get(turn.workspace) === kept) turns.delete(turn.workspace);
}

/**
 * End this workspace's turn from the browser: the person left it for another
 * conversation. Its request is aborted (Dapti finishes or cancels it on its
 * side, as before) and nothing of it is picked up again.
 */
export function dropLiveTurn(workspace: string): void {
  const turn = turns.get(workspace);
  if (!turn) return;
  turns.delete(workspace);
  unseen.delete(turn);
  turn.controller.abort();
}

/** The home of another workspace: the turns of every other one are dropped (a switch starts a new conversation). */
export function dropOtherLiveTurns(workspace: string): void {
  for (const key of [...turns.keys()]) if (key !== workspace) dropLiveTurn(key);
}

/** Tests only: a new page life, which takes every open request down with it. */
export function resetLiveTurnsForTests(): void {
  for (const turn of unseen) turn.controller.abort();
  unseen.clear();
  turns.clear();
}
