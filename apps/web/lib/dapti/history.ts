import 'server-only';
import type { DaptiCaller } from './usage-route';

/**
 * The conversation history of the chat on the home: the person's conversations
 * that were born in dForms, and the messages of one of them to resume it.
 * Same rule as the stream route: the browser asks this app, and only this
 * app's server holds the token and the surface key Dapti wants. Who and where
 * the caller is comes from the one resolver every chat route shares
 * (`resolveDaptiCaller` in `usage-route.ts`); what a resumed conversation
 * carries is read in `resume.ts`.
 */

/** The headers of every call to Dapti: the person's token, the surface key, the platform. */
export function daptiHeaders(caller: DaptiCaller): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/json',
    'x-dforms-surface-key': caller.config.surfaceKey,
    'x-client-platform': 'dforms',
  };
  if (caller.accessToken) headers.authorization = `Bearer ${caller.accessToken}`;
  return headers;
}

const base = (caller: DaptiCaller) =>
  `${caller.config.apiUrl}/dapti/workspaces/${encodeURIComponent(caller.workspaceId)}/conversations`;

/** The list of the person's dForms conversations in this workspace (contract C7; rows carry no last message). */
export function conversationsUrl(caller: DaptiCaller): string {
  return `${base(caller)}?surface=dforms`;
}

/** One conversation with its messages. */
export function conversationUrl(caller: DaptiCaller, conversationId: string): string {
  return `${base(caller)}/${encodeURIComponent(conversationId)}`;
}

/**
 * Whether Dapti runs a turn of the conversation right now: `{ conversation_id,
 * streaming, status }`, `status` being `streaming`, `completing` (the browser
 * left and Dapti finishes the turn on its own) or null. Dapti checks that the
 * conversation belongs to the workspace.
 */
export function conversationStatusUrl(caller: DaptiCaller, conversationId: string): string {
  return `${conversationUrl(caller, conversationId)}/status`;
}

/** A conversation id as Dapti makes them, and as the chat route accepts them. */
export const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** One row of the history, as the browser gets it. */
export interface DaptiConversationRow {
  conversationId: string;
  /** Dapti derives it from the first message; null when it could not. */
  title: string | null;
  /** Epoch-ms, or null when Dapti sent no readable date. */
  updatedAt: number | null;
}

function text(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const flat = v.replace(/\s+/g, ' ').trim();
  if (!flat) return null;
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/**
 * Dapti's list as the history shows it: dForms conversations only, newest
 * first. The `channel` is checked here too, so a backend that ignored
 * `surface=dforms` still cannot put a conversation from another place in it.
 */
export function readConversationList(body: unknown): DaptiConversationRow[] {
  const list = (body as { conversations?: unknown } | null)?.conversations;
  if (!Array.isArray(list)) return [];
  const rows: DaptiConversationRow[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    if (row.channel !== 'dforms') continue;
    const id = row.conversation_id;
    if (typeof id !== 'string' || !CONVERSATION_ID.test(id)) continue;
    const at = typeof row.updated_at === 'string' ? Date.parse(row.updated_at) : NaN;
    rows.push({
      conversationId: id,
      title: text(row.title, 80),
      updatedAt: Number.isFinite(at) ? at : null,
    });
  }
  return rows.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}
