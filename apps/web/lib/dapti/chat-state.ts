import type { DaptiStreamEvent } from './sse';

/**
 * The chat's state, as plain data, and how each stream event changes it. Pure,
 * so the whole conversation logic is tested without a browser.
 */

export type DaptiToolStatus = 'running' | 'done' | 'failed';

export interface DaptiTool {
  name: string;
  label: string;
  status: DaptiToolStatus;
}

/**
 * Where an assistant message stands. `limit`: the turn ran nothing because of
 * the allowance, either the free messages of the day are used up or the Dapta
 * credits could not be used (`limitReason`; the counter and the limit screen
 * are drawn elsewhere, `dapti-usage.tsx`); `interrupted`: the stream ended
 * before Dapti said it was done; `unavailable`: Dapti could not be reached at
 * all.
 */
export type DaptiMessageStatus = 'streaming' | 'done' | 'error' | 'interrupted' | 'limit' | 'unavailable';

/**
 * Why a `limit` turn ran nothing: `credits` when Dapti stopped it with
 * `credits_exhausted` (credits are on but could not be charged). Absent: the
 * free messages of the day are used up (`credits_optin_required`).
 */
export type DaptiLimitReason = 'credits';

export interface DaptiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  tools: DaptiTool[];
  status: DaptiMessageStatus;
  limitReason?: DaptiLimitReason;
}

/** The `usage` event of a dForms turn: free messages used today, or credits. */
export interface DaptiUsage {
  mode: 'free' | 'credits';
  freeUsed: number;
  freeLimit: number;
  balance: number | null;
}

export interface DaptiEventResult {
  message: DaptiChatMessage;
  /** The event closes the turn (Dapti will send nothing more that matters). */
  finished: boolean;
  conversationId?: string;
  usage?: DaptiUsage;
}

/** The prefix the engine gives every dForms tool (`dforms_create_form`). */
const DFORMS_TOOL_PREFIX = 'dforms_';

/** A tool's name as a person reads it: `dforms_create_form` is "create form". */
export function toolLabel(name: string, displayName?: string): string {
  if (displayName && displayName.trim()) return displayName.trim();
  const bare = name.startsWith(DFORMS_TOOL_PREFIX) ? name.slice(DFORMS_TOOL_PREFIX.length) : name;
  return bare.replace(/[_-]+/g, ' ').trim() || name;
}

function upsertTool(tools: DaptiTool[], event: DaptiStreamEvent, status: DaptiToolStatus): DaptiTool[] {
  const name = event.data?.tool ?? event.data?.tool_name;
  if (!name) return tools;
  const label = toolLabel(name, event.data?.display_name);
  const running = tools.findIndex((t) => t.name === name && t.status === 'running');
  if (running === -1) return [...tools, { name, label, status }];
  return tools.map((t, i) => (i === running ? { ...t, label: event.data?.display_name ? label : t.label, status } : t));
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** The `usage` payload, or null when it does not have the contract's shape. */
export function readUsage(event: DaptiStreamEvent): DaptiUsage | null {
  const mode = event.mode;
  const freeUsed = num(event.free_used);
  const freeLimit = num(event.free_limit);
  if ((mode !== 'free' && mode !== 'credits') || freeUsed === null || freeLimit === null) return null;
  return { mode, freeUsed, freeLimit, balance: num(event.balance) };
}

/** Apply one stream event to the assistant message it belongs to. Unknown types change nothing. */
export function applyDaptiEvent(message: DaptiChatMessage, event: DaptiStreamEvent): DaptiEventResult {
  const conversationId =
    typeof event.conversation_id === 'string' && event.conversation_id ? event.conversation_id : undefined;
  const base = { conversationId };
  switch (event.type) {
    case 'llm_token':
      return { ...base, message: { ...message, text: message.text + (event.data?.token ?? '') }, finished: false };
    case 'tool_started':
      return { ...base, message: { ...message, tools: upsertTool(message.tools, event, 'running') }, finished: false };
    case 'tool_result':
      return {
        ...base,
        message: { ...message, tools: upsertTool(message.tools, event, event.data?.success === false ? 'failed' : 'done') },
        finished: false,
      };
    case 'final_response': {
      const content = typeof event.content === 'string' && event.content ? event.content : message.text;
      return { ...base, message: { ...message, text: content, status: 'done' }, finished: true };
    }
    case 'error':
      return { ...base, message: { ...message, status: 'error' }, finished: true };
    case 'credits_optin_required':
      return { ...base, message: { ...message, status: 'limit' }, finished: true };
    case 'credits_exhausted':
      return { ...base, message: { ...message, status: 'limit', limitReason: 'credits' }, finished: true };
    case 'done':
      return {
        ...base,
        message: message.status === 'streaming' ? { ...message, status: 'done' } : message,
        finished: true,
      };
    case 'usage': {
      const usage = readUsage(event);
      return { ...base, message, finished: false, ...(usage ? { usage } : {}) };
    }
    default:
      return { ...base, message, finished: false };
  }
}

const BLANK: DaptiChatMessage = { id: '', role: 'assistant', text: '', tools: [], status: 'streaming' };

/** What an event says about the turn itself, whatever message it lands on. */
export function daptiEventMeta(event: DaptiStreamEvent): Omit<DaptiEventResult, 'message'> {
  const r = applyDaptiEvent(BLANK, event);
  return {
    finished: r.finished,
    ...(r.conversationId ? { conversationId: r.conversationId } : {}),
    ...(r.usage ? { usage: r.usage } : {}),
  };
}

/** Close a turn whose stream ended: one that never finished was cut off. */
export function settleMessage(message: DaptiChatMessage, finished: boolean): DaptiChatMessage {
  if (message.status !== 'streaming') return message;
  return { ...message, status: finished ? 'done' : 'interrupted' };
}

/**
 * The person's answer to a block in an assistant message: the text of the user
 * message right after it, or null while it is still the last word. A block
 * that has an answer is drawn as answered and can no longer be clicked.
 */
export function answerAfter(messages: DaptiChatMessage[], index: number): string | null {
  const next = messages[index + 1];
  return next?.role === 'user' ? next.text : null;
}
