import type { DaptiRecoveryTarget } from './recovery';

/**
 * What the home keeps of its chat in the tab's session storage, so a reload
 * or a back navigation reopens the same conversation: the id of the open
 * conversation and, while a turn runs, an in-flight marker (the question, the
 * conversation if known, when it went out). One pair of keys per workspace,
 * and only the current workspace's pair survives, so another workspace's
 * conversation is never reopened.
 *
 * Nothing here goes into a URL, and no respondent data is stored: only the
 * person's own question and an id.
 */

const PREFIX = 'dapti:';
const convKey = (workspace: string) => `${PREFIX}conv:${workspace}`;
const flightKey = (workspace: string) => `${PREFIX}inflight:${workspace}`;
const onboardingKey = (workspace: string) => `${PREFIX}onboarding:${workspace}`;

/** A marker older than this is a turn long over: the conversation reopens as stored. */
export const INFLIGHT_MAX_AGE_MS = 10 * 60_000;

/** A conversation id as Dapti makes them (the same rule as the chat routes). */
const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The in-flight marker of a turn. `created` counts the forms the page already
 * reported created in it, so the answer found again after a drop or a reload
 * reports only the rest.
 */
export type DaptiInflight = DaptiRecoveryTarget & { created?: number };

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  const s = storage();
  try {
    if (value === null) s?.removeItem(key);
    else s?.setItem(key, value);
  } catch {
    // Storage full or blocked: the chat still works, it just will not reopen.
  }
}

/** The open conversation of this workspace in this tab, or null. */
export function readStoredConversation(workspace: string): string | null {
  const id = storage()?.getItem(convKey(workspace)) ?? null;
  return id && CONVERSATION_ID.test(id) ? id : null;
}

/** Keep (or with null, forget) the open conversation of this workspace. */
export function storeConversation(workspace: string, conversationId: string | null): void {
  write(convKey(workspace), conversationId && CONVERSATION_ID.test(conversationId) ? conversationId : null);
}

/** The marker of a turn this workspace's chat sent and never saw end, or null. A stale or broken one is dropped. */
export function readInflight(workspace: string, now: number = Date.now()): DaptiInflight | null {
  const raw = storage()?.getItem(flightKey(workspace));
  if (!raw) return null;
  let value: Partial<DaptiInflight> | null = null;
  try {
    value = JSON.parse(raw) as Partial<DaptiInflight>;
  } catch {
    value = null;
  }
  const conversationId = value?.conversationId ?? null;
  const ok =
    value &&
    typeof value.question === 'string' &&
    value.question.trim() &&
    typeof value.sentAt === 'number' &&
    Number.isFinite(value.sentAt) &&
    now - value.sentAt <= INFLIGHT_MAX_AGE_MS &&
    (conversationId === null || (typeof conversationId === 'string' && CONVERSATION_ID.test(conversationId)));
  if (!ok) {
    write(flightKey(workspace), null);
    return null;
  }
  const created = value!.created;
  return {
    conversationId,
    question: value!.question!,
    sentAt: value!.sentAt!,
    ...(typeof created === 'number' && Number.isInteger(created) && created > 0 ? { created } : {}),
  };
}

/** Keep (or with null, clear) the in-flight marker of this workspace. */
export function storeInflight(workspace: string, inflight: DaptiInflight | null): void {
  write(flightKey(workspace), inflight ? JSON.stringify(inflight) : null);
}

/**
 * A first turn's marker learns the conversation Dapti named for it, when no
 * home is on screen to do it (the person left the home mid answer, and the
 * turn goes on: `live-turn.ts`). A marker that already names one keeps it.
 */
export function nameInflight(workspace: string, conversationId: string): void {
  const flight = readInflight(workspace);
  if (flight && !flight.conversationId && CONVERSATION_ID.test(conversationId)) storeInflight(workspace, { ...flight, conversationId });
}

const closedKey = (conversationId: string) => `${PREFIX}closed:${conversationId}`;
/** The most closed forms kept per conversation. */
const MAX_CLOSED = 50;

/** The forms the person closed in the preview during this conversation (this tab), oldest first. */
export function readClosedForms(conversationId: string | null): string[] {
  if (!conversationId || !CONVERSATION_ID.test(conversationId)) return [];
  try {
    const list = JSON.parse(storage()?.getItem(closedKey(conversationId)) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && CONVERSATION_ID.test(id)).slice(-MAX_CLOSED) : [];
  } catch {
    return [];
  }
}

/** Keep the forms the person closed in this conversation: the preview never opens them again on its own. */
export function storeClosedForms(conversationId: string | null, formIds: readonly string[]): void {
  if (!conversationId || !CONVERSATION_ID.test(conversationId)) return;
  write(closedKey(conversationId), formIds.length ? JSON.stringify(formIds.slice(-MAX_CLOSED)) : null);
}

/** Forget this workspace's conversation and marker ("New conversation", the first `?start=chat`). */
export function forgetConversation(workspace: string): void {
  storeConversation(workspace, null);
  storeInflight(workspace, null);
}

/**
 * Whether this arrival from the onboarding wizard may start the chat empty:
 * true the first time per workspace in the tab, false after. The page can
 * mount again with the arrival still in its props (a reload before the address
 * dropped it, a back navigation the router restores from its cache), and that
 * must reopen the chat the person started, not wipe it and its running turn.
 * Without storage it is always true: there is nothing kept to wipe.
 */
export function claimOnboardingStart(workspace: string): boolean {
  const s = storage();
  if (!s) return true;
  try {
    if (s.getItem(onboardingKey(workspace))) return false;
    s.setItem(onboardingKey(workspace), '1');
  } catch {
    // Blocked storage: nothing was kept to wipe either.
  }
  return true;
}

/** Drop the keys every other workspace left in this tab: a switch never reopens their chat. */
export function forgetOtherWorkspaces(workspace: string): void {
  const s = storage();
  if (!s) return;
  const keep = new Set([convKey(workspace), flightKey(workspace)]);
  const stale: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const key = s.key(i);
    if (key && (key.startsWith(`${PREFIX}conv:`) || key.startsWith(`${PREFIX}inflight:`)) && !keep.has(key)) stale.push(key);
  }
  stale.forEach((key) => write(key, null));
}

/**
 * Whether the home will look for a conversation on mount: one is kept open in
 * this tab, or a turn was left mid answer. Read while rendering, so the first
 * paint of a home the person comes back to is the conversation's (loading),
 * never the empty start page. A stale marker or a conversation the history no
 * longer has is only found out by the read itself: the start page shows then.
 */
export function hasConversationToRestore(workspace: string): boolean {
  return readStoredConversation(workspace) !== null || readInflight(workspace) !== null;
}

/**
 * The class the admin layout puts on `<html>` before the first paint of a
 * reload of the home with a conversation kept in the tab (`restoreProbeScript`):
 * the empty start page the server drew stays hidden (globals.css) until the
 * home hydrates and draws the conversation. The home takes it off.
 */
export const RESTORING_CLASS = 'dapti-restoring';

/**
 * The inline script that sets `RESTORING_CLASS`, as the admin layout renders
 * it: on the home only, when this tab keeps a conversation (or a turn in
 * flight) for this workspace, and not on an arrival from the wizard (that one
 * starts empty). Only the account id is put in it, as a JSON string with `<`
 * escaped; the session storage keys are the ones above.
 */
export function restoreProbeScript(workspace: string): string {
  const id = JSON.stringify(workspace).replace(/</g, '\\u003c');
  return (
    `try{if(location.pathname==='/admin'&&!/[?&]start=chat(&|$)/.test(location.search)){` +
    `var s=window.sessionStorage,a=${id};` +
    `if(s.getItem(${JSON.stringify(PREFIX + 'conv:')}+a)||s.getItem(${JSON.stringify(PREFIX + 'inflight:')}+a))` +
    `document.documentElement.classList.add(${JSON.stringify(RESTORING_CLASS)})}}catch(e){}`
  );
}
