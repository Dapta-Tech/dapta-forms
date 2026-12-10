'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { setWorkspace } from '@/lib/auth-session';
import { adminApi, ApiError, type WorkspaceSearchRow } from '@/lib/admin-api';

/**
 * Enter a different workspace.
 *
 * The choice is written into the signed session cookie and nothing else — no
 * new token is minted and no membership is granted here. The API re-derives
 * membership on every subsequent request and answers 403 if it does not hold,
 * so this action cannot widen anyone's access even if the id it is handed is
 * wrong or hostile.
 *
 * It still verifies BEFORE writing, because failing at the moment of the click
 * is far better than storing a choice that makes the next page 403 and bounce.
 * `enterWorkspace` is that check — and it also remembers the choice upstream
 * (when there is an upstream), so the Dapta app opens the same workspace next.
 *
 * It does not redirect: the browser owns the landing (`lib/workspace-switch.ts`),
 * a full navigation that replaces the page with the new workspace's home, so
 * nothing the page held for the old workspace survives. Success is `{ accountId }`.
 */
export async function switchWorkspaceAction(accountId: string): Promise<{ error?: string; accountId?: string }> {
  const id = accountId.trim();
  if (!id) return { error: 'unknown' };

  try {
    await adminApi.enterWorkspace(id);
  } catch (e) {
    unstable_rethrow(e);
    return { error: 'forbidden' };
  }

  await setWorkspace(id);
  // Every admin page is scoped to the account, so all of it is now stale.
  revalidatePath('/admin', 'layout');
  return { accountId: id };
}

/**
 * Type-to-find over the workspaces the caller may enter (the switcher's search
 * box). Own workspaces always; the deployment's staff also get the estate. A
 * failure is an empty result, never an error the menu has to explain.
 */
export async function searchWorkspacesAction(
  q: string,
): Promise<{ rows: WorkspaceSearchRow[]; staff: boolean }> {
  try {
    const res = await adminApi.searchWorkspaces(q.slice(0, 120));
    return { rows: res.rows, staff: res.staff };
  } catch (e) {
    unstable_rethrow(e);
    return { rows: [], staff: false };
  }
}

/**
 * Staff only: enter an estate workspace the caller holds no membership in. The
 * API re-reads the workspace upstream, projects it, mints the access grant and
 * remembers the choice; then this is a plain switch (no redirect either, see
 * `switchWorkspaceAction`). Success is `{ accountId }`, the local account.
 */
export async function enterEstateWorkspaceAction(workspaceId: string): Promise<{ error?: string; accountId?: string }> {
  const id = workspaceId.trim();
  if (!id) return { error: 'unknown' };
  let accountId: string;
  try {
    accountId = (await adminApi.enterEstateWorkspace(id)).accountId;
  } catch (e) {
    unstable_rethrow(e);
    // Their own membership there is disabled or pending: staff access never
    // replaces it, and the person should be told why, not just "forbidden".
    if (e instanceof ApiError && e.code === 'MEMBERSHIP_NOT_ACTIVE') return { error: 'membership_not_active' };
    // The workspace no longer exists upstream (a stale local copy the search
    // offered before it was checked): say that, not "no permission".
    if (e instanceof ApiError && e.code === 'WORKSPACE_NOT_FOUND') return { error: 'not_found' };
    if (e instanceof ApiError && e.status === 403) return { error: 'forbidden' };
    return { error: 'failed' };
  }
  await setWorkspace(accountId);
  revalidatePath('/admin', 'layout');
  return { accountId };
}

export type CreateWorkspaceState =
  | null
  /** Created and entered: the dialog lands on its home (`lib/workspace-switch.ts`). */
  | { ok: true; accountId: string; name: string }
  | { ok: false; code: 'INVALID' | 'FORBIDDEN' | 'FAILED' }
  /** The identity service refused, with its own reason (a plan limit, a rule). */
  | { ok: false; code: 'REJECTED'; message: string };

/**
 * Create a workspace and enter it (the cookie names it; the dialog then lands
 * on its home the way every switch does). Owner is the caller; with the identity
 * service configured the workspace is created THERE first (so the rest of the
 * Dapta estate sees it) and then projected here.
 */
export async function createWorkspaceAction(
  _prev: CreateWorkspaceState,
  formData: FormData,
): Promise<CreateWorkspaceState> {
  const name = String(formData.get('name') ?? '').trim();
  if (!name || name.length > 80) return { ok: false, code: 'INVALID' };

  let accountId: string;
  try {
    const res = await adminApi.createWorkspace(name);
    accountId = res.accountId;
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ApiError) {
      if (e.status === 403) return { ok: false, code: 'FORBIDDEN' };
      // Upstream said no and said why: show that, it is the only actionable
      // text. Without a reason (ApiError falls back to the code itself), the
      // dialog's own localized copy is better than echoing a code.
      if (e.code === 'WORKSPACE_CREATE_REJECTED') {
        return e.message && e.message !== e.code
          ? { ok: false, code: 'REJECTED', message: e.message }
          : { ok: false, code: 'FAILED' };
      }
      // Created upstream, not visible yet: not the name's fault.
      if (e.code === 'WORKSPACE_NOT_VISIBLE') return { ok: false, code: 'FAILED' };
      if (e.status === 400) return { ok: false, code: 'INVALID' };
    }
    return { ok: false, code: 'FAILED' };
  }

  await setWorkspace(accountId);
  revalidatePath('/admin', 'layout');
  return { ok: true, accountId, name };
}

/**
 * Re-read the workspace list from the identity service (when there is one) —
 * fired when the switcher opens, so a workspace created or joined in the Dapta
 * app shows up without waiting for the TTL.
 */
export async function refreshWorkspacesAction(): Promise<{ ok: boolean }> {
  try {
    await adminApi.refreshWorkspaces();
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
  revalidatePath('/admin', 'layout');
  return { ok: true };
}

export type RenameWorkspaceState =
  | null
  | { ok: true }
  | { ok: false; code: 'INVALID' | 'FORBIDDEN' | 'FAILED' };

/**
 * Rename a workspace (admin/owner; the API is the real gate). The form may name
 * the workspace with a hidden `accountId` — Account settings manages any
 * workspace by id without switching into it; absent, the current one.
 */
export async function renameWorkspaceAction(
  _prev: RenameWorkspaceState,
  formData: FormData,
): Promise<RenameWorkspaceState> {
  const name = String(formData.get('name') ?? '').trim();
  const accountId = String(formData.get('accountId') ?? '').trim();
  if (!name || name.length > 80) return { ok: false, code: 'INVALID' };
  try {
    await adminApi.renameWorkspace(name, accountId ? { workspace: accountId } : undefined);
  } catch (e) {
    unstable_rethrow(e);
    if (e instanceof ApiError) {
      if (e.status === 403) return { ok: false, code: 'FORBIDDEN' };
      if (e.status === 400) return { ok: false, code: 'INVALID' };
    }
    return { ok: false, code: 'FAILED' };
  }
  revalidatePath('/admin', 'layout');
  return { ok: true };
}

/** Outcome of a timezone write, machine-readable so the client can localize. */
export type WorkspaceTimezoneState = { ok: true; timezone: string | null } | { ok: false };

/**
 * Set the workspace's timezone (admin/owner), for the settings page and the
 * submissions dropdown. `accountId` names the workspace so Account settings
 * can change any workspace the caller administers without switching into it.
 */
export async function setWorkspaceTimezoneAction(
  accountId: string,
  timezone: string | null,
): Promise<WorkspaceTimezoneState> {
  try {
    const res = await adminApi.setWorkspaceTimezone({ timezone }, { workspace: accountId });
    revalidatePath('/admin', 'layout');
    return { ok: true, timezone: res.timezone };
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
}

/**
 * The write-once seed: the first admin's browser offers its zone, and the API
 * keeps it only while the workspace has none. `applied` tells the caller
 * whether THIS call was the one that set it (and so whether to say so).
 */
export async function claimWorkspaceTimezoneAction(
  timezone: string,
): Promise<{ applied: boolean; timezone: string | null }> {
  try {
    const res = await adminApi.setWorkspaceTimezone({ timezone, onlyIfUnset: true });
    // No revalidatePath here: the caller decides when to redraw. This claim
    // lands on the first dashboard load after the wizard, where the onboarding
    // script has already dropped its parameters from the address with
    // history.replaceState. A revalidation sent from that page carries the old
    // address, Next cannot match the tree it gets back, and it falls back to a
    // full page reload in the middle of the script.
    return { applied: res.applied, timezone: res.timezone };
  } catch (e) {
    unstable_rethrow(e);
    return { applied: false, timezone: null };
  }
}
