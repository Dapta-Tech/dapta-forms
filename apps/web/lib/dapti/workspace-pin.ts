/**
 * The workspace a tab's chat works in. The chosen workspace lives in one
 * cookie that every tab shares, so a switch in another tab moves it under a
 * chat that is already open. The tab pins the workspace its page was drawn
 * for on every call to `/api/dapti/*`, and the routes refuse a call whose pin
 * is not the workspace dForms is on now (409 `WORKSPACE_CHANGED`), naming
 * that one, instead of acting there. Nothing here authorizes anything: the
 * routes still read who and where from the person's own session.
 *
 * Shared by the browser and the routes, so it imports nothing of either.
 */

/** The header the tab's id travels in, on every chat call but the stream (its body carries it). */
export const DAPTI_WORKSPACE_HEADER = 'x-dapti-workspace';

/** The error of a call made from a tab whose workspace is no longer the one dForms is on. */
export const WORKSPACE_CHANGED = 'WORKSPACE_CHANGED';

/**
 * The error of a turn in a workspace with no Dapta workspace behind it (a
 * local-only account, or one retired because the identity service no longer
 * has it): Dapti cannot run there at all, so the chat says so instead of
 * "not available right now".
 */
export const DAPTI_NOT_IN_WORKSPACE = 'DAPTI_NOT_IN_WORKSPACE';

/** Whether an error body says Dapti cannot run in this workspace. */
export function isNotInWorkspace(body: unknown): boolean {
  return !!body && typeof body === 'object' && (body as { error?: unknown }).error === DAPTI_NOT_IN_WORKSPACE;
}

/**
 * The codes Dapti's own backend sends, as the first and only `error` event of
 * a turn, when it cannot run in the workspace it was given: the workspace is
 * not one Dapta knows (`workspace_not_found`, a workspace retired upstream or
 * a ghost one) or the person is not a member of it (`workspace_access_denied`).
 * Both mean what `DAPTI_NOT_IN_WORKSPACE` means: trying again will not help.
 * A failure to check (`workspace_validation_failed`) is not one of them.
 */
const UPSTREAM_NOT_IN_WORKSPACE: ReadonlySet<string> = new Set(['workspace_not_found', 'workspace_access_denied']);

/** Whether a stream event (or its payload) is Dapti saying it cannot run in this workspace. */
export function isNotInWorkspaceEvent(event: unknown): boolean {
  if (!event || typeof event !== 'object') return false;
  const e = event as { type?: unknown; error?: unknown };
  if (e.type !== undefined && e.type !== 'error') return false;
  return (typeof e.error === 'string' && UPSTREAM_NOT_IN_WORKSPACE.has(e.error)) || e.error === DAPTI_NOT_IN_WORKSPACE;
}

/** A dForms workspace as the person reads it. */
export interface DaptiWorkspace {
  accountId: string;
  name: string;
}

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** A pin as the routes accept it: an id, or null for none (and for anything that is not one). */
export function readWorkspacePin(value: unknown): string | null {
  return typeof value === 'string' && ACCOUNT_ID.test(value) ? value : null;
}

/** The workspace a 409 names, or null when the body is not one. */
export function readWorkspaceChanged(body: unknown): DaptiWorkspace | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { error?: unknown; current?: { accountId?: unknown; name?: unknown } | null };
  if (b.error !== WORKSPACE_CHANGED) return null;
  const accountId = readWorkspacePin(b.current?.accountId);
  if (!accountId) return null;
  return { accountId, name: typeof b.current?.name === 'string' ? b.current.name : '' };
}

/** The workspace dForms is on, as `GET /api/workspace/current` answers it, or null. */
export function readCurrentWorkspace(body: unknown): DaptiWorkspace | null {
  const b = body as { accountId?: unknown; name?: unknown } | null;
  const accountId = readWorkspacePin(b?.accountId);
  if (!accountId) return null;
  return { accountId, name: typeof b?.name === 'string' ? b.name : '' };
}

/**
 * The workspace this tab's page was drawn for. One page holds one home, keyed
 * by workspace: the home pins it as it mounts and lets it go as it leaves.
 */
let tabWorkspace: string | null = null;

/** Pin the tab to a workspace; the returned function lets it go (only if it is still that one). */
export function pinDaptiWorkspace(accountId: string): () => void {
  tabWorkspace = readWorkspacePin(accountId);
  const pinned = tabWorkspace;
  return () => {
    if (tabWorkspace === pinned) tabWorkspace = null;
  };
}

/** The tab's workspace, or null when no home pinned one. */
export function daptiTabWorkspace(): string | null {
  return tabWorkspace;
}

/** `fetch` for the chat's own routes: the same call, with the tab's workspace pinned. */
export function daptiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const pin = tabWorkspace;
  if (!pin) return fetch(input, init);
  const headers = new Headers(init.headers);
  headers.set(DAPTI_WORKSPACE_HEADER, pin);
  return fetch(input, { ...init, headers });
}
