import type { DaptiResumedConversation, DaptiStoredAssistantMessage, DaptiStoredMessage } from './resume';
import { daptiFetch } from './workspace-pin';

/**
 * Finding a turn the chat lost sight of: the connection dropped mid answer,
 * or the page reloaded (or the person came back to it) while Dapti worked.
 * Dapti keeps running the turn and stores it in the conversation, so the chat
 * looks for the stored reply instead of sending the question again. Nothing
 * here ever sends a message: a write must never run twice.
 */

/**
 * How often the chat looks, and for how long. A dropped stream waits a minute
 * (the person is still on the page); a reload waits longer, since the turn
 * may have just started. Tests shorten these.
 */
export const DAPTI_RECOVERY_TIMING = {
  pollMs: 3_000,
  dropWindowMs: 60_000,
  reloadWindowMs: 90_000,
};

/**
 * How long the chat waits on a silent turn, in ms. Nothing from Dapti for
 * `quietMs` and "Thinking" says it is taking longer than usual. The chat
 * stops waiting after:
 *  - `connectMs` with no response at all (the stream route gives up on Dapti
 *    after 30 s, so this only trips when the request never comes back);
 *  - `firstEventMs` with nothing after the turn's opening counter (the route
 *    answers with that first event at once, so a turn Dapti never starts
 *    working on is caught here, not after `idleMs`);
 *  - `idleMs` with no event once the turn is under way (a step on a big
 *    form takes up to a minute);
 *  - `finishMs` once Dapti sent its last event but the stream did not close
 *    (the answer is whole: the turn ends as finished).
 * A turn given up on is looked for in the stored conversation, as a dropped
 * connection is, and is never sent again by itself.
 */
export const DAPTI_STALL_TIMING = {
  quietMs: 20_000,
  connectMs: 45_000,
  firstEventMs: 60_000,
  idleMs: 120_000,
  finishMs: 5_000,
  tickMs: 1_000,
};

/**
 * How far the browser's clock may be behind Dapti's when a stored message is
 * matched by time. A question sent earlier than this before the turn is an
 * older one with the same words.
 */
export const RECOVERY_CLOCK_SKEW_MS = 60_000;

/** What the chat needs to find a turn again: the conversation (when known), the question and when it went out. */
export interface DaptiRecoveryTarget {
  conversationId: string | null;
  question: string;
  /** When the browser sent the question, in ms since the epoch. */
  sentAt: number;
}

/**
 * Where a question stands in a stored conversation. `reply`: Dapti stored its
 * answer; `pending`: the question is stored, its answer is not yet (`index`
 * is the stored question's); `missing`: the question is not stored at all.
 */
export type DaptiStoredReply =
  | { kind: 'reply'; reply: DaptiStoredAssistantMessage }
  | { kind: 'pending'; index: number }
  | { kind: 'missing' };

const flat = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The stored answer to `question`: the assistant message after the last
 * stored user message with the same words, sent no earlier than `sentAt`
 * (less the clock skew; a message with no date counts). Pure.
 */
export function storedReplyFor(messages: DaptiStoredMessage[], question: string, sentAt: number | null = null): DaptiStoredReply {
  const want = flat(question);
  if (!want) return { kind: 'missing' };
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    if (msg.role !== 'user' || flat(msg.text) !== want) continue;
    if (sentAt !== null && msg.createdAt !== null && msg.createdAt < sentAt - RECOVERY_CLOCK_SKEW_MS) return { kind: 'missing' };
    for (let j = i + 1; j < messages.length; j++) {
      const next = messages[j]!;
      if (next.role === 'user') break;
      return { kind: 'reply', reply: next };
    }
    return { kind: 'pending', index: i };
  }
  return { kind: 'missing' };
}

/** One row of the history, as `GET /api/dapti/conversations` answers it. */
export interface DaptiConversationListRow {
  conversationId: string;
  title: string | null;
  updatedAt: number | null;
}

/** Compare this many characters of a title with the question it came from. */
const TITLE_PREFIX = 40;

function titleMatches(title: string | null, question: string): boolean {
  const t = flat(title ?? '').replace(/…$/, '').toLowerCase();
  const q = flat(question).toLowerCase();
  const n = Math.min(t.length, q.length, TITLE_PREFIX);
  return n > 0 && t.slice(0, n) === q.slice(0, n);
}

/**
 * The conversation a first question started, when the page reloaded before
 * the stream named it: the newest dForms conversation updated since the
 * question went out whose title starts like the question (Dapti titles a
 * conversation from its first message). Null when none does. Pure.
 */
export function conversationForQuestion(rows: DaptiConversationListRow[], question: string, sentAt: number): string | null {
  const recent = rows.filter((row) => row.updatedAt === null || row.updatedAt >= sentAt - RECOVERY_CLOCK_SKEW_MS);
  const newestFirst = [...recent].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return newestFirst.find((row) => titleMatches(row.title, question))?.conversationId ?? null;
}

/** A stored reply found again, with the conversation it lives in. */
export interface DaptiRecovered {
  conversationId: string;
  conversation: DaptiResumedConversation;
  reply: DaptiStoredAssistantMessage;
}

async function readJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const res = await daptiFetch(url, { cache: 'no-store', headers: { accept: 'application/json' }, signal });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

/** One look: the stored reply, or null when it is not there (yet). */
async function lookOnce(target: DaptiRecoveryTarget, signal?: AbortSignal): Promise<DaptiRecovered | null> {
  let id = target.conversationId;
  if (!id) {
    const list = (await readJson('/api/dapti/conversations', signal)) as { conversations?: unknown } | null;
    const rows = Array.isArray(list?.conversations) ? (list.conversations as DaptiConversationListRow[]) : [];
    id = conversationForQuestion(rows, target.question, target.sentAt);
    if (!id) return null;
  }
  const body = (await readJson(`/api/dapti/conversations/${encodeURIComponent(id)}`, signal)) as DaptiResumedConversation | null;
  if (!body || !Array.isArray(body.messages)) return null;
  const found = storedReplyFor(body.messages, target.question, target.sentAt);
  return found.kind === 'reply' ? { conversationId: id, conversation: body, reply: found.reply } : null;
}

/** The chat's own route for whether Dapti is running a turn of a conversation right now. */
export const daptiStatusPath = (conversationId: string) => `/api/dapti/conversations/${encodeURIComponent(conversationId)}/status`;

/**
 * Whether Dapti says it is still running (or finishing) a turn of this
 * conversation. False when it says no, and when it could not be asked: the
 * chat then goes by the question's age alone.
 */
export async function turnStillRunning(conversationId: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const body = (await readJson(daptiStatusPath(conversationId), signal)) as { streaming?: unknown; status?: unknown } | null;
    return body?.streaming === true || body?.status === 'streaming' || body?.status === 'completing';
  } catch {
    return false;
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done);
  });
}

/**
 * Look for the stored reply now, then every `pollMs` until `windowMs` is up.
 * A window of 0 looks once ("Check again"). A failed look (offline, Dapti
 * down) counts as not found yet. Resolves to null when nothing turned up or
 * `signal` aborted; never sends the question.
 */
export async function pollStoredReply(
  target: DaptiRecoveryTarget,
  { windowMs, pollMs = DAPTI_RECOVERY_TIMING.pollMs, signal }: { windowMs: number; pollMs?: number; signal?: AbortSignal },
): Promise<DaptiRecovered | null> {
  const deadline = Date.now() + windowMs;
  for (;;) {
    if (signal?.aborted) return null;
    try {
      const found = await lookOnce(target, signal);
      if (found) return signal?.aborted ? null : found;
    } catch {
      // Offline or Dapti did not answer: look again on the next tick.
    }
    if (signal?.aborted || Date.now() + pollMs > deadline) return null;
    await sleep(pollMs, signal);
  }
}
