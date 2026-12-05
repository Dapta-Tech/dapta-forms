/**
 * Staff entering a workspace of the whole deployment: what the cards are
 * handed back when the API refuses. A membership of their own that is not
 * active (disabled by the owner, or still an invitation) is its own answer,
 * so the person is told why instead of a bare "no permission".
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const enterEstateWorkspace = vi.fn();
const enterWorkspace = vi.fn();
const createWorkspace = vi.fn();
const nav = vi.hoisted(() => ({ redirect: vi.fn() }));
const session = vi.hoisted(() => ({ setWorkspace: vi.fn() }));

vi.mock('@/lib/admin-api', () => {
  class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly code?: string,
    ) {
      super(message);
    }
  }
  return {
    ApiError,
    adminApi: {
      enterEstateWorkspace: (...a: unknown[]) => enterEstateWorkspace(...a),
      enterWorkspace: (...a: unknown[]) => enterWorkspace(...a),
      createWorkspace: (...a: unknown[]) => createWorkspace(...a),
    },
  };
});
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: nav.redirect, unstable_rethrow: vi.fn() }));
vi.mock('@/lib/auth-session', () => session);

import { ApiError } from '@/lib/admin-api';
import { createWorkspaceAction, enterEstateWorkspaceAction, switchWorkspaceAction } from './workspace-actions';

describe('enterEstateWorkspaceAction', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says when their own membership there is not active', async () => {
    enterEstateWorkspace.mockRejectedValue(new ApiError(403, 'not active', 'MEMBERSHIP_NOT_ACTIVE'));
    await expect(enterEstateWorkspaceAction('ws-1')).resolves.toEqual({ error: 'membership_not_active' });
  });

  it('keeps every other 403 a plain forbidden', async () => {
    enterEstateWorkspace.mockRejectedValueOnce(new ApiError(403, 'no', 'WORKSPACE_FORBIDDEN'));
    await expect(enterEstateWorkspaceAction('ws-1')).resolves.toEqual({ error: 'forbidden' });
  });

  it('says when the workspace no longer exists upstream (a stale local copy)', async () => {
    enterEstateWorkspace.mockRejectedValueOnce(new ApiError(404, 'gone', 'WORKSPACE_NOT_FOUND'));
    await expect(enterEstateWorkspaceAction('ws-1')).resolves.toEqual({ error: 'not_found' });
  });

  it('a failure that is not a refusal (identity service down, network) is not called a permission problem', async () => {
    enterEstateWorkspace.mockRejectedValueOnce(new ApiError(503, 'down', 'IDENTITY_UNAVAILABLE'));
    await expect(enterEstateWorkspaceAction('ws-1')).resolves.toEqual({ error: 'failed' });
    enterEstateWorkspace.mockRejectedValueOnce(new Error('network'));
    await expect(enterEstateWorkspaceAction('ws-1')).resolves.toEqual({ error: 'failed' });
  });
});

/**
 * A switch no longer redirects from the server: the browser owns the landing
 * (a full navigation that replaces the page, lib/workspace-switch.ts), so a
 * success answers with the account the cookie now names.
 */
describe('switching answers instead of redirecting', () => {
  beforeEach(() => vi.clearAllMocks());

  it('switchWorkspaceAction writes the cookie and answers the account', async () => {
    enterWorkspace.mockResolvedValue({ ok: true });
    await expect(switchWorkspaceAction(' acc-2 ')).resolves.toEqual({ accountId: 'acc-2' });
    expect(session.setWorkspace).toHaveBeenCalledWith('acc-2');
    expect(nav.redirect).not.toHaveBeenCalled();
  });

  it('switchWorkspaceAction refused writes nothing', async () => {
    enterWorkspace.mockRejectedValue(new ApiError(403, 'no', 'WORKSPACE_FORBIDDEN'));
    await expect(switchWorkspaceAction('acc-2')).resolves.toEqual({ error: 'forbidden' });
    expect(session.setWorkspace).not.toHaveBeenCalled();
  });

  it('enterEstateWorkspaceAction answers the local account it entered', async () => {
    enterEstateWorkspace.mockResolvedValue({ accountId: 'acc-9' });
    await expect(enterEstateWorkspaceAction('ws-9')).resolves.toEqual({ accountId: 'acc-9' });
    expect(session.setWorkspace).toHaveBeenCalledWith('acc-9');
    expect(nav.redirect).not.toHaveBeenCalled();
  });

  it('createWorkspaceAction answers the new account and its name', async () => {
    createWorkspace.mockResolvedValue({ accountId: 'acc-new' });
    const form = new FormData();
    form.set('name', ' Ventas ');
    await expect(createWorkspaceAction(null, form)).resolves.toEqual({ ok: true, accountId: 'acc-new', name: 'Ventas' });
    expect(session.setWorkspace).toHaveBeenCalledWith('acc-new');
    expect(nav.redirect).not.toHaveBeenCalled();
  });
});
