import type { DaptiChatMessage } from './chat-state';
import type { DaptiStreamEvent } from './sse';

/**
 * A turn Dapti finished with no text for the person: the stream closed the
 * turn (`final_response` or `done`) and the answer is empty, often right
 * after a tool ran. The person sees steps and nothing else. Reported once per
 * turn as `forms_dapti_turn_empty` (`captureEvent` adds the prefix), so the
 * rate can be watched (4 of 1,026 turns in 14 days before this event).
 */

/** What the stream said about a turn, beyond its text, for the report. */
export interface DaptiTurnFacts {
  /** The last tool the turn ran (`dforms_create_form`), when it ran any. */
  lastTool: string | null;
  /** The agent Dapti answered with (`dapti-lite`), when an event named it. */
  agent: string | null;
  /** The model variant Dapti reported (`final_response.model_variant`), when it did. */
  modelVariant: string | null;
  /** Dapti's id for the stored answer (`final_response.message_id`), when it sent one. */
  messageId: string | null;
}

export const NO_TURN_FACTS: DaptiTurnFacts = Object.freeze({ lastTool: null, agent: null, modelVariant: null, messageId: null });

/** A short, single-token value as Dapti sends it; anything else is dropped, never reported. */
function token(v: unknown): string | null {
  return typeof v === 'string' && /^[A-Za-z0-9_.:/-]{1,100}$/.test(v.trim()) ? v.trim() : null;
}

/** The facts after one more event of the turn. The same object when the event adds nothing. */
export function noteTurnEvent(facts: DaptiTurnFacts, event: DaptiStreamEvent): DaptiTurnFacts {
  let next = facts;
  const set = (key: keyof DaptiTurnFacts, value: string | null) => {
    if (value && next[key] !== value) next = { ...next, [key]: value };
  };
  if (event.type === 'tool_pending' || event.type === 'tool_started' || event.type === 'tool_result' || event.type === 'tool_error') {
    set('lastTool', token(event.data?.tool ?? event.data?.tool_name));
  }
  set('agent', token(event.agent));
  set('modelVariant', token(event.model_variant) ?? token(event.variant) ?? token(event.model));
  if (event.type === 'final_response') set('messageId', token(event.message_id));
  return next;
}

/** Whether an answer Dapti finished says nothing to the person: no text at all. */
export function isEmptyAnswer(message: Pick<DaptiChatMessage, 'status' | 'text'>): boolean {
  return message.status === 'done' && !message.text.trim();
}

/** What `DaptiChat` hands the home for a turn that finished empty. */
export interface DaptiEmptyTurn extends DaptiTurnFacts {
  conversationId: string | null;
  /** The answer carried files or saved reports: there was something to see, though no words. */
  hasFiles: boolean;
}

/** The event's properties, beside the home's own (`device`, cohort...). */
export function emptyTurnProperties(
  turn: DaptiEmptyTurn,
  where: { surface: string; inScript: boolean; recovered?: boolean },
): Record<string, string | boolean | null> {
  return {
    conversation_id: turn.conversationId,
    last_tool: turn.lastTool,
    agent: turn.agent,
    model_variant: turn.modelVariant,
    has_files: turn.hasFiles,
    surface: where.surface,
    in_script: where.inScript,
    ...(where.recovered ? { recovered: true } : {}),
  };
}

/** The tab's list of turns already reported: a reload, or a turn found again, never reports one twice. */
const REPORTED_KEY = 'dapti:empty-turns-reported';
/** Enough for a long session; the oldest go first. */
const REPORTED_MAX = 50;

/**
 * The turn's key: Dapti's id for the answer when it sent one, else the
 * conversation and when the answer was stored, else nothing (reported, but
 * not remembered).
 */
export function emptyTurnKey(turn: { conversationId: string | null; messageId?: string | null; at?: number | null }): string | null {
  if (turn.messageId) return `m:${turn.messageId}`;
  if (turn.conversationId && typeof turn.at === 'number') return `c:${turn.conversationId}:${turn.at}`;
  return null;
}

function readReported(storage: Storage | null): string[] {
  try {
    const raw = storage?.getItem(REPORTED_KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

function tabStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * True the first time a turn is claimed in this tab, false after: the caller
 * reports only on true. A turn with no key is always claimed. Storage blocked:
 * claimed (a lost report is worse than a rare double one).
 */
export function claimEmptyTurn(key: string | null, storage: Storage | null = tabStorage()): boolean {
  if (!key) return true;
  const list = readReported(storage);
  if (list.includes(key)) return false;
  try {
    storage?.setItem(REPORTED_KEY, JSON.stringify([...list, key].slice(-REPORTED_MAX)));
  } catch {
    // Full or blocked: report anyway.
  }
  return true;
}
