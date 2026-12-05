/**
 * Workspace lifecycle: create, rename, refresh the list, remember the last one
 * opened.
 *
 * Two shapes behind one service. With the identity service configured
 * (`WORKSPACE_PROJECTION` present) every write goes UPSTREAM FIRST — the
 * workspace is created or renamed there, where the rest of the Dapta estate
 * reads it — and the local rows are then re-projected. Without it (forks, the
 * dev stub, tests) the same operations act on local rows only, so the product
 * behaves identically from the outside.
 *
 * Nothing here trusts a client-supplied account id: the principal comes from
 * `AuthService.resolveHost`, and the only id a client may name (`enter`) is
 * re-checked against membership before it is remembered.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Db } from '@quill/db';
import {
  cacheDaptaPaid,
  createLocalWorkspace,
  getAccountByExternalId,
  searchProjectedAccounts,
  getAccountMember,
  getMemberIdentity,
  getMemberUpstreamRef,
  grantStaffAccess,
  humanHasCompletedOnboarding,
  listMembers,
  projectRoster,
  removeMember,
  renameAccount,
  setMemberStatus,
  sql,
  StaffGrantRefused,
  wouldOrphanWorkspace,
  type AccessGrant,
  type AccountRole,
  type MemberStatus,
  type MemberView,
  type WorkspaceRow,
  claimAccountTimezone,
  getAccountTimezone,
  setAccountTimezone,
} from '@quill/db';
import { AUTH_PROVIDER, DB, WORKSPACE_PROJECTION } from './tokens';
import type { AuthProvider, HostPrincipal, ReqLike, UpstreamIdentity } from './auth.provider';
import { AuthService, membershipFor, workspacesFor } from './auth.service';
import { apiKeyFromRequest } from './api-keys';
import { inProcessPrincipalOf } from './in-process-principal';
import { MEMBERSHIP_NOT_ACTIVE_MESSAGE, upstreamWorkspaceIdOf } from './staff';
import { assertAdmin, assertCanManageTarget, assertNotSelf, assertOwner } from './permissions';
import {
  IAM_ADMIN_ROLE_NAME,
  IAM_MEMBER_ROLE_NAME,
  IamHttpError,
  IamUnavailableError,
  paidVerdictOf,
  roleFromIam,
  userEmailOf,
  userNameOf,
} from './iam-workspaces';
import type { WorkspaceProjection } from './workspace-projection';
import { existenceOf, existenceOfError, type WorkspaceExistence } from './workspace-existence';

/** One row of `WorkspaceService.search`: a local workspace, or an estate one not yet projected. */
export interface WorkspaceSearchRow {
  /** Upstream workspace id (null for a local-only account that was never projected). */
  workspaceId: string | null;
  /** Local account id; null for an estate row (enter it through `enterEstateWorkspace`). */
  accountId: string | null;
  name: string;
  role: AccountRole;
  status: MemberStatus;
  accessGrant: AccessGrant | null;
  memberCount: number;
  /** Estate rows only: whether the workspace already has a local account (someone here opened it). */
  localExists?: boolean;
  /**
   * Staff rows matched locally by something other than the workspace name: the
   * member email or the form name that matched, so the person sees WHY this
   * workspace answered their query.
   */
  hint?: { kind: 'email' | 'form'; value: string } | null;
}

/** A workspace the identity service no longer has (deleted there, or never known to it). */
export const WORKSPACE_GONE = {
  error: 'WORKSPACE_NOT_FOUND',
  message: 'This workspace no longer exists.',
} as const;

/** The identity service could not be asked (down, slow, rate limited): try again, nothing is wrong with the request. */
const IDENTITY_UNAVAILABLE = {
  error: 'IDENTITY_UNAVAILABLE',
  message: 'The identity service is unavailable. Try again in a moment.',
} as const;

/**
 * Which of the staff search's local hits to show, from what the identity
 * service said about each (`WorkspaceExistenceChecker`):
 *
 *   - `exists`: shown;
 *   - `gone`: never shown (it would fail on entry, and Dapti with it);
 *   - `unknown` (the identity service could not answer in time): shown ONLY
 *     when hiding them would leave the whole result empty. Failing closed
 *     keeps an outage from offering ghosts next to real rows; failing open
 *     when nothing else is left keeps the search useful through an outage,
 *     and entering re-reads the workspace upstream anyway (a ghost then says
 *     WORKSPACE_NOT_FOUND, never a 500).
 */
export function pickVerifiedHits<T extends { workspaceId: string }>(
  hits: readonly T[],
  verdicts: ReadonlyMap<string, WorkspaceExistence>,
  othersShown: number,
): T[] {
  const verified = hits.filter((h) => verdicts.get(h.workspaceId) === 'exists');
  if (verified.length > 0 || othersShown > 0) return verified;
  return hits.filter((h) => (verdicts.get(h.workspaceId) ?? 'unknown') === 'unknown');
}

/** The human-readable `message` of an identity-service error body, when it has one. */
function upstreamReason(body: string): string | null {
  try {
    const j = JSON.parse(body) as { message?: unknown; error?: unknown };
    const m = Array.isArray(j.message)
      ? j.message.filter((x): x is string => typeof x === 'string').join('; ')
      : j.message;
    if (typeof m === 'string' && m.trim()) return m.trim().slice(0, 300);
    if (typeof j.error === 'string' && j.error.trim()) return j.error.trim().slice(0, 300);
  } catch {
    /* not JSON */
  }
  return null;
}

@Injectable()
export class WorkspaceService {
  private readonly log = new Logger('WorkspaceService');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(AUTH_PROVIDER) private readonly provider: AuthProvider,
    @Inject(AuthService) private readonly auth: AuthService,
    @Optional() @Inject(WORKSPACE_PROJECTION) private readonly projection: WorkspaceProjection | null = null,
  ) {}

  /**
   * The caller's upstream identity when this deployment has one, else null.
   * An API key has none: it is not a session the identity service issued, so
   * it is never forwarded there (GET /v1/me asks `isStaff` with a key too).
   * Neither has an MCP tool call: its in-process request carries no session.
   */
  private async upstream(req: ReqLike): Promise<UpstreamIdentity | null> {
    if (!this.projection || !this.provider.resolveUpstream) return null;
    if (apiKeyFromRequest(req) !== null || inProcessPrincipalOf(req) !== null) return null;
    return this.provider.resolveUpstream(req);
  }

  /** Force a re-read from the identity service (when there is one), then list. */
  async refresh(req: ReqLike): Promise<WorkspaceRow[]> {
    const up = await this.upstream(req);
    if (up && this.projection) await this.projection.ensure(up, { force: true });
    return this.auth.listWorkspaces(req);
  }

  /**
   * Create a workspace with the caller as its owner. Upstream first when there
   * is an upstream: it is created under the caller's OWN account (the billing
   * layer the token names), never under whichever workspace they happen to be
   * viewing — that would put it on someone else's plan.
   */
  async create(req: ReqLike, input: { name: string }): Promise<{ accountId: string }> {
    const name = input.name.trim();
    if (!name) throw new BadRequestException({ error: 'BAD_REQUEST', message: 'A name is required.' });

    const p = await this.auth.resolveHost(req);
    const up = await this.upstream(req);

    if (up && this.projection) {
      let created: { id?: string } | { data?: { id?: string } } | undefined;
      try {
        created = (await this.projection.iam.createWorkspace(up.bearer, {
          name,
          account_id: up.iamAccountId,
        })) as typeof created;
      } catch (err) {
        if (err instanceof IamHttpError && err.status === 403) {
          throw new ForbiddenException({
            error: 'WORKSPACE_CREATE_FORBIDDEN',
            message: 'Your account cannot create workspaces.',
          });
        }
        // Any other refusal (a plan limit, a validation rule, a duplicate):
        // hand the identity service's own reason to the person instead of a
        // bare 500 that reads as "try again" and never gets better.
        if (err instanceof IamHttpError) {
          this.log.warn(`IAM workspace create refused (${err.status}) for ${up.sub}: ${err.body}`);
          // No usable upstream reason: send the code alone and let the web
          // fall back to its own localized copy, instead of an API-authored
          // English sentence rendered verbatim for every locale.
          const reason = upstreamReason(err.body);
          throw new BadRequestException(
            reason
              ? { error: 'WORKSPACE_CREATE_REJECTED', message: reason }
              : { error: 'WORKSPACE_CREATE_REJECTED' },
          );
        }
        throw err;
      }
      const wsId =
        (created && 'id' in created && typeof created.id === 'string' && created.id) ||
        (created && 'data' in created && created.data && typeof created.data.id === 'string' && created.data.id) ||
        null;
      // Refresh the caller's list best-effort FIRST, then project THIS
      // workspace directly (re-read upstream so the owner row and name are the
      // identity service's, not the create echo). The direct projection is
      // what makes create robust: a refresh that degrades (one known
      // workspace not answering, the list lagging) must not turn a successful
      // create into "not visible". The ORDER is load-bearing: the refresh
      // prunes against the upstream list, and when that list lags it does not
      // name the new workspace yet — run after projectOne it would disable
      // the very row projectOne just wrote, and the person would be bounced
      // out of the workspace they just created. projectOne last revives
      // whatever the lagging refresh disagreed about.
      await this.projection.ensure(up, { force: true }).catch(() => undefined);
      if (wsId) {
        try {
          const ws = await this.projection.iam.getWorkspace(up.bearer, wsId);
          await this.projection.projectOne(up, ws);
        } catch (err) {
          // Only upstream faults degrade to "not visible" below; a local DB
          // fault is ours and must surface as the 500 it is.
          if (!(err instanceof IamHttpError) && !(err instanceof IamUnavailableError)) throw err;
          this.log.warn(`created workspace ${wsId} could not be re-read upstream: ${String(err)}`);
        }
      }
      const local = wsId ? await getAccountByExternalId(this.db, wsId) : null;
      if (!local) {
        // Created upstream but not visible in the caller's memberships yet — a
        // consistency lag upstream. Surface it rather than pretend.
        throw new BadRequestException({
          error: 'WORKSPACE_NOT_VISIBLE',
          message: 'The workspace was created but is not visible yet. Try refreshing.',
        });
      }
      await this.projection.rememberLastWorkspace(up, local.id);
      return { accountId: local.id };
    }

    // Local-only path.
    const identity = await getMemberIdentity(this.db, p.accountId, p.memberId);
    const inherit = identity?.externalId
      ? await humanHasCompletedOnboarding(this.db, identity.externalId)
      : await this.accountCompletedOnboarding(p.accountId);
    const res = await createLocalWorkspace(
      this.db,
      {
        externalId: identity?.externalId ?? null,
        email: identity?.email ?? null,
        displayName: await this.displayNameOf(p),
      },
      { name, inheritOnboarding: inherit },
    );
    return { accountId: res.accountId };
  }

  /** Rename the workspace the caller is acting in (admin/owner). */
  async rename(req: ReqLike, input: { name: string }): Promise<{ accountId: string; name: string }> {
    const name = input.name.trim();
    if (!name) throw new BadRequestException({ error: 'BAD_REQUEST', message: 'A name is required.' });
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);

    const up = await this.upstream(req);
    if (up && this.projection) {
      const row = await this.db.get<{ external_id: string | null }>(
        sql`SELECT external_id FROM account WHERE id = ${p.accountId} LIMIT 1`,
      );
      const wsId = row?.external_id ?? null;
      if (wsId && !wsId.startsWith('local:') && !wsId.startsWith('dev:') && !wsId.startsWith('legacy:')) {
        await this.projection.iam.updateWorkspace(up.bearer, wsId, { name });
        this.projection.invalidate(up.sub);
      }
    }
    await renameAccount(this.db, p.accountId, name);
    return { accountId: p.accountId, name };
  }

  /**
   * Set the workspace's timezone (admin/owner), a LOCAL fact: the identity
   * service has no notion of a zone, so nothing goes upstream. `onlyIfUnset`
   * is the dashboard's write-once seed from the first admin's browser: it
   * applies only while the column is still NULL and reports whether it did.
   */
  async setTimezone(
    req: ReqLike,
    input: { timezone: string | null; onlyIfUnset?: boolean },
  ): Promise<{ accountId: string; timezone: string | null; applied: boolean }> {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    if (input.onlyIfUnset) {
      const applied = input.timezone != null && (await claimAccountTimezone(this.db, p.accountId, input.timezone));
      return { accountId: p.accountId, timezone: await getAccountTimezone(this.db, p.accountId), applied };
    }
    await setAccountTimezone(this.db, p.accountId, input.timezone);
    return { accountId: p.accountId, timezone: input.timezone, applied: true };
  }

  /**
   * The caller is about to open `accountId`. Verifies membership (from the
   * home identity, exactly like the header check: a staff access grant counts
   * only while the person is staff now) and remembers the choice upstream so
   * the Dapta app opens the same workspace next time.
   */
  async enter(req: ReqLike, accountId: string): Promise<{ ok: true }> {
    const home = await this.provider.resolveHost(req);
    const identity = await getMemberIdentity(this.db, home.accountId, home.memberId);
    const membership = identity ? await membershipFor(this.db, identity, accountId, home.staff === true) : null;
    if (!membership) {
      throw new ForbiddenException({
        error: 'WORKSPACE_FORBIDDEN',
        message: 'You are not a member of that workspace.',
      });
    }
    const up = await this.upstream(req);
    if (up && this.projection) await this.projection.rememberLastWorkspace(up, accountId);
    return { ok: true };
  }

  /**
   * Every workspace the caller can enter: the projection, never upstream
   * directly. Staff access grants only while the person is staff now.
   */
  async list(req: ReqLike): Promise<WorkspaceRow[]> {
    const home = await this.provider.resolveHost(req);
    const identity = await getMemberIdentity(this.db, home.accountId, home.memberId);
    return identity ? workspacesFor(this.db, identity, home.staff === true) : [];
  }

  // --- Staff: the whole estate ----------------------------------------------

  /** True when the caller's email domain is one the deployment lists as staff (identity-backed only). */
  async isStaff(req: ReqLike): Promise<boolean> {
    const up = await this.upstream(req);
    return !!(up && this.projection && this.projection.isStaff(up.email));
  }

  /**
   * Type-to-find over the workspaces the caller may enter.
   *
   * For everyone: their own list (the projection), filtered by name. For the
   * deployment's STAFF, additionally the whole estate as the identity service
   * answers its search (the same call the Dapta app's sidebar makes), so a
   * workspace they never opened here is one keystroke away. Rows carry the
   * local `accountId` when the caller already holds a row there (a membership
   * or an earlier grant); otherwise `null`, and entering it goes through
   * `enterEstateWorkspace`, which mints the grant.
   */
  async search(
    req: ReqLike,
    input: { query: string; page?: number; limit?: number },
  ): Promise<{ rows: WorkspaceSearchRow[]; staff: boolean; total: number; totalPages: number; page: number }> {
    const q = input.query.trim().toLowerCase();
    const mine = await this.list(req);
    const mineFiltered = q ? mine.filter((w) => w.accountName.toLowerCase().includes(q)) : mine;
    const own: WorkspaceSearchRow[] = mineFiltered.map((w) => ({
      workspaceId: w.workspaceId,
      accountId: w.accountId,
      name: w.accountName,
      role: w.role,
      status: w.status,
      accessGrant: w.accessGrant,
      memberCount: w.memberCount,
    }));

    const up = await this.upstream(req);
    if (!up || !this.projection || !this.projection.isStaff(up.email)) {
      return { rows: own, staff: false, total: own.length, totalPages: 1, page: 1 };
    }

    // Staff: two sources, in parallel. (1) The accounts THIS database already
    // projected, matched by workspace name, member email or form name: the
    // identity service knows workspaces by name only, and staff rarely hold
    // the name; they hold a form link or the customer's address. (2) The
    // estate page from upstream (name match). Both minus what the own list
    // already shows, never a workspace twice. Own rows first: they are the
    // ones the person actually works in; then the local hits (Forms users,
    // the ones staff come here for); then the rest of the estate.
    //
    // A local hit is only what this database remembers: the workspace may be
    // gone upstream (deleted there, or projected from another identity
    // service this deployment pointed at before). Each one is checked against
    // the identity service (batched, cached, capped, bounded by a deadline)
    // while the estate page loads, and only the ones it still has are shown
    // (`pickVerifiedHits` decides what an unanswered check means). The own
    // list is not re-checked here: the projection already confirms it on
    // every refresh, and legacy forms-only accounts are never in this source.
    const projection = this.projection;
    const firstPage = !input.page || input.page <= 1;
    const ownIds = new Set<string>();
    for (const w of mineFiltered) if (w.workspaceId) ownIds.add(w.workspaceId);
    const [verifiedLocal, page] = await Promise.all([
      (async () => {
        if (!firstPage || !q) return { hits: [], verdicts: new Map<string, WorkspaceExistence>() };
        const hits = (await searchProjectedAccounts(this.db, q, { limit: input.limit })).filter(
          (h) => !ownIds.has(h.workspaceId),
        );
        const verdicts = await projection.existence.check(
          up.bearer,
          hits.map((h) => h.workspaceId),
        );
        return { hits, verdicts };
      })(),
      projection.iam.searchWorkspaces(up.bearer, { query: q, page: input.page, limit: input.limit }).catch((err) => {
        // The estate page is one source of two: an identity service that is
        // down or slow must not take the own rows and the local hits with it.
        if (!(err instanceof IamUnavailableError)) throw err;
        this.log.warn(`staff estate search degraded (identity service unavailable): ${err.message}`);
        return null;
      }),
    ]);
    const pageRows = page?.rows ?? [];
    // What the estate page returned exists upstream: a local hit it also
    // names needs no check of its own (and the next search reuses it).
    const verdicts = new Map(verifiedLocal.verdicts);
    for (const ws of pageRows) {
      const verdict = existenceOf(ws);
      projection.existence.record(ws.id, verdict);
      if (verdicts.has(ws.id)) verdicts.set(ws.id, verdict);
    }
    const seen = new Set<string>(ownIds);
    const pageNew = pageRows.filter((ws) => !seen.has(ws.id));
    const localHits = pickVerifiedHits(
      verifiedLocal.hits,
      verdicts,
      (firstPage ? own.length : 0) + pageNew.length,
    );
    const estate: WorkspaceSearchRow[] = [];
    for (const hit of localHits) {
      if (seen.has(hit.workspaceId)) continue;
      seen.add(hit.workspaceId);
      estate.push({
        workspaceId: hit.workspaceId,
        accountId: null,
        name: hit.name,
        role: 'admin',
        status: 'active',
        accessGrant: 'staff',
        memberCount: hit.memberCount,
        localExists: true,
        hint: hit.hint,
      });
    }
    for (const ws of pageRows) {
      if (seen.has(ws.id)) continue;
      seen.add(ws.id);
      const local = await getAccountByExternalId(this.db, ws.id);
      estate.push({
        workspaceId: ws.id,
        accountId: null,
        name: ws.name,
        role: 'admin',
        status: 'active',
        accessGrant: 'staff',
        memberCount: (ws.users ?? []).filter((u) => u.is_active !== false).length,
        localExists: !!local,
      });
    }
    const rows = [...(firstPage ? own : []), ...estate];
    return {
      rows,
      staff: true,
      total: page ? page.total : rows.length,
      totalPages: page ? page.totalPages : 1,
      page: page ? page.page : 1,
    };
  }

  /**
   * A STAFF caller is about to open an estate workspace they hold no upstream
   * membership in. The workspace is re-read upstream (never trusted from the
   * client), projected locally if unseen (no onboarding stamp, no demo form,
   * no signup event) and the caller gets an `admin` row marked
   * `access_grant = 'staff'`. A caller who DOES hold a membership there is
   * simply projected as such. Returns the local account id to switch into.
   */
  async enterEstateWorkspace(req: ReqLike, workspaceId: string): Promise<{ accountId: string }> {
    const up = await this.upstream(req);
    if (!up || !this.projection) {
      throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Requires the identity service.' });
    }
    if (!this.projection.isStaff(up.email)) {
      throw new ForbiddenException({ error: 'WORKSPACE_FORBIDDEN', message: 'You are not a member of that workspace.' });
    }
    let ws;
    try {
      ws = await this.projection.iam.getWorkspace(up.bearer, workspaceId);
    } catch (err) {
      this.projection.existence.record(workspaceId, existenceOfError(err));
      // Gone upstream (deleted there, or never known to the identity service
      // this deployment points to): say so, the row the person picked was a
      // stale local copy. Not "you are not a member", which reads as access.
      if (err instanceof IamHttpError && err.status === 404) throw new NotFoundException(WORKSPACE_GONE);
      if (err instanceof IamHttpError && err.status === 403) {
        throw new ForbiddenException({ error: 'WORKSPACE_FORBIDDEN', message: 'You are not a member of that workspace.' });
      }
      if (err instanceof IamUnavailableError) throw new ServiceUnavailableException(IDENTITY_UNAVAILABLE);
      throw err;
    }
    const verdict = existenceOf(ws);
    this.projection.existence.record(workspaceId, verdict);
    // A 200 that carries no workspace says nothing about it (the existence
    // check reads it as `unknown` too): not "no longer exists".
    if (verdict === 'unknown') throw new ServiceUnavailableException(IDENTITY_UNAVAILABLE);
    if (verdict === 'gone') throw new NotFoundException(WORKSPACE_GONE);
    const identity = { externalId: up.sub, email: up.email, displayName: up.displayName };
    const me = (ws.users ?? []).find((u) => u.user_id === up.sub);
    let accountId: string;
    if (me && me.is_active !== false) {
      // A real membership upstream: project it as such, no grant needed. This
      // ONE workspace, directly: a staff refresh does not read the estate, so
      // a membership in someone else's account is not found any other way.
      await this.projection.projectOne(up, ws);
      const local = await getAccountByExternalId(this.db, ws.id);
      if (!local) throw new BadRequestException({ error: 'WORKSPACE_NOT_VISIBLE', message: 'Try refreshing.' });
      accountId = local.id;
    } else {
      try {
        accountId = (
          await grantStaffAccess(this.db, identity, {
            workspaceId: ws.id,
            workspaceName: ws.name,
            iamAccountId: ws.account_id ?? null,
            paid: paidVerdictOf(ws),
          })
        ).accountId;
      } catch (err) {
        // A membership of theirs that is not active (disabled by the owner,
        // or still an invitation): staff access never replaces it.
        if (err instanceof StaffGrantRefused) {
          throw new ForbiddenException({ error: err.code, message: MEMBERSHIP_NOT_ACTIVE_MESSAGE });
        }
        throw err;
      }
      this.log.log(`staff grant: ${up.email ?? up.sub} entered workspace ${ws.id} as admin`);
    }
    await this.projection.rememberLastWorkspace(up, accountId);
    return { accountId };
  }

  // --- Members via the identity service ------------------------------------

  /** True when this deployment routes member management upstream. */
  async hasUpstream(req: ReqLike): Promise<boolean> {
    return (await this.upstream(req)) !== null;
  }

  /** The upstream workspace id behind a local account, or null when it has none. */
  private async upstreamWorkspaceId(accountId: string): Promise<string | null> {
    const row = await this.db.get<{ external_id: string | null }>(
      sql`SELECT external_id FROM account WHERE id = ${accountId} LIMIT 1`,
    );
    return upstreamWorkspaceIdOf(row?.external_id);
  }

  /**
   * The roster, re-projected from the upstream workspace's `users[]` first so an
   * admin sees who is REALLY in (someone added or removed from the Dapta app
   * shows up here without a login of their own).
   */
  async roster(req: ReqLike): Promise<MemberView[]> {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const up = await this.upstream(req);
    const wsId = up ? await this.upstreamWorkspaceId(p.accountId) : null;
    if (up && this.projection && wsId) {
      try {
        const ws = await this.projection.iam.getWorkspace(up.bearer, wsId);
        // The detail names the owning account's status: refresh the cached
        // paid verdict while it is in hand (nothing when it carries none).
        const paid = paidVerdictOf(ws);
        if (paid !== null) await cacheDaptaPaid(this.db, p.accountId, paid);
        await projectRoster(
          this.db,
          p.accountId,
          (ws.users ?? []).map((u) => ({
            externalId: u.user_id,
            email: userEmailOf(u),
            displayName: userNameOf(u),
            role: roleFromIam(u),
            active: u.is_active !== false,
            workspaceUserId: u.id,
          })),
        );
      } catch (err) {
        // A roster read that fails upstream still shows what is local.
        this.logWarn(`roster sync failed for ${p.accountId}: ${String(err)}`);
      }
    }
    return listMembers(this.db, p.accountId);
  }

  /**
   * The upstream role id behind one of our roles, resolved by NAME (ids differ
   * per environment): admin → `workspace_admin`, member → `workspace_editor`.
   * `owner` is not a role upstream but a membership TYPE, and nothing this
   * product calls can transfer it → 409.
   *
   * The upstream applies its own authorization: a 401/403 while reading the
   * catalog is THEM refusing the caller (→ 403 here); any other failure — the
   * role missing, a 4xx, the service unreachable — is "this role cannot be
   * resolved right now" (→ 409 `ROLE_UNAVAILABLE`), never a crash.
   */
  private async upstreamRoleId(bearer: string, wsId: string, role: 'admin' | 'member'): Promise<string> {
    const name = role === 'admin' ? IAM_ADMIN_ROLE_NAME : IAM_MEMBER_ROLE_NAME;
    let id: string | null;
    try {
      id = await this.projection!.iam.roleIdByName(bearer, name, wsId);
    } catch (err) {
      if (err instanceof IamHttpError && (err.status === 401 || err.status === 403)) {
        throw new ForbiddenException({ error: 'FORBIDDEN', message: 'The identity service refused this change.' });
      }
      if (err instanceof IamHttpError || err instanceof IamUnavailableError) {
        this.logWarn(`role catalog read failed for ${wsId}: ${String(err)}`);
        id = null;
      } else {
        throw err;
      }
    }
    if (!id) {
      throw new ConflictException({
        error: 'ROLE_UNAVAILABLE',
        message: `The ${role} role is not available upstream.`,
      });
    }
    return id;
  }

  /**
   * Invite by email through the identity service. The invitation, its email,
   * and its acceptance all live upstream; the person appears in the roster
   * once they accept (next roster read). Admin → the upstream `workspace_admin`
   * role; member → `workspace_editor`, so what the invitee lands with is what
   * the inviter picked, in both apps.
   */
  async inviteUpstream(
    req: ReqLike,
    input: { email: string; role?: 'admin' | 'member' },
  ): Promise<MemberView> {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const up = await this.upstream(req);
    const wsId = await this.upstreamWorkspaceId(p.accountId);
    if (!up || !this.projection || !wsId) {
      throw new ConflictException({ error: 'NO_UPSTREAM', message: 'This workspace has no identity service behind it.' });
    }
    const email = input.email.trim().toLowerCase();
    // Admin MUST carry the admin role (an admin invite that lands as a plain
    // member is a silent privilege mismatch). Member SHOULD carry the editor
    // role; when the catalog cannot be read the invitation still goes out with
    // the workspace's default, as it did before the editor role was sent.
    let roleId: string | undefined;
    if (input.role === 'admin') {
      roleId = await this.upstreamRoleId(up.bearer, wsId, 'admin');
    } else {
      try {
        roleId = await this.upstreamRoleId(up.bearer, wsId, 'member');
      } catch (err) {
        if (!(err instanceof ConflictException)) throw err;
        this.logWarn(`member invite for ${wsId} sent without role_id: editor role unavailable`);
      }
    }
    try {
      const inv = await this.projection.iam.createInvitation(up.bearer, {
        invited_email: email,
        workspace_id: wsId,
        ...(roleId ? { role_id: roleId } : {}),
      });
      // Shaped like a roster row so the caller's contract does not fork: the
      // invitation is `invited` until upstream turns it into a membership.
      return {
        id: inv?.id ? `invitation:${inv.id}` : `invitation:${email}`,
        email,
        displayName: null,
        handle: null,
        avatarUrl: null,
        role: input.role === 'admin' ? 'admin' : 'member',
        status: 'invited',
        createdAt: Date.now(),
        accessGrant: null,
      };
    } catch (err) {
      // 409, or a 400 whose body says "already": the address is taken. Any
      // other 400 is the upstream refusing the payload (the role, the address
      // shape) and is reported as such — a retry with the same input will
      // not help, and "already a member" would be a lie.
      if (err instanceof IamHttpError && err.status === 409) {
        throw new ConflictException({ error: 'EMAIL_TAKEN', message: 'That address is already invited or a member.' });
      }
      if (err instanceof IamHttpError && err.status === 400) {
        if (/already|exist|duplicate|invited|member/i.test(err.body)) {
          throw new ConflictException({ error: 'EMAIL_TAKEN', message: 'That address is already invited or a member.' });
        }
        throw new BadRequestException({ error: 'INVALID', message: 'The identity service refused that invitation.' });
      }
      throw err;
    }
  }

  /** Pending invitations, from upstream. Empty when there is no upstream. */
  async listInvitations(req: ReqLike): Promise<Array<{ id: string; email: string; status: string; createdAt: string | null; expiresAt: string | null }>> {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const up = await this.upstream(req);
    const wsId = up ? await this.upstreamWorkspaceId(p.accountId) : null;
    if (!up || !this.projection || !wsId) return [];
    const rows = await this.projection.iam.listInvitations(up.bearer, wsId, 'PENDING');
    return rows.map((r) => ({
      id: r.id,
      email: r.invited_email,
      status: r.status,
      createdAt: r.created_at ?? null,
      expiresAt: r.expires_at ?? null,
    }));
  }

  async resendInvitation(req: ReqLike, invitationId: string): Promise<{ ok: true }> {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    const up = await this.upstream(req);
    const wsId = up ? await this.upstreamWorkspaceId(p.accountId) : null;
    if (!up || !this.projection || !wsId) {
      throw new ConflictException({ error: 'NO_UPSTREAM', message: 'This workspace has no identity service behind it.' });
    }
    // Scope: only an invitation of THIS workspace may be resent from here.
    const mine = await this.projection.iam.listInvitations(up.bearer, wsId, 'PENDING');
    if (!mine.some((i) => i.id === invitationId)) {
      throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
    }
    await this.projection.iam.resendInvitation(up.bearer, invitationId);
    return { ok: true };
  }

  /**
   * Change a member upstream: promote (assign `workspace_admin`), demote (assign
   * `workspace_editor` — roles are replaced, so this is how "member" is said),
   * enable/disable. Ownership is a membership TYPE upstream, not a role, and
   * nothing this product calls transfers it → 409.
   */
  async updateMemberUpstream(
    req: ReqLike,
    memberId: string,
    input: { role?: 'owner' | 'admin' | 'member'; status?: 'active' | 'invited' | 'disabled' },
  ): Promise<MemberView> {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    assertNotSelf(p, memberId);
    const target = await getAccountMember(this.db, p.accountId, memberId);
    if (!target) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Not found.' });
    assertCanManageTarget(p, target, { toRole: input.role });
    const up = await this.upstream(req);
    const wsId = up ? await this.upstreamWorkspaceId(p.accountId) : null;
    const ref = await getMemberUpstreamRef(this.db, p.accountId, memberId);
    if (!up || !this.projection || !wsId || !ref?.workspaceUserId) {
      throw new ConflictException({ error: 'NO_UPSTREAM', message: 'This member is not managed by the identity service.' });
    }
    // The last-owner guard runs BEFORE anything is written upstream: an
    // upstream write that then 409s locally would leave the two disagreeing.
    const demoting = input.role !== undefined && input.role !== 'owner' && target.role === 'owner';
    const disabling = input.status !== undefined && input.status !== 'active' && target.role === 'owner';
    if ((demoting || disabling) && (await wouldOrphanWorkspace(this.db, p.accountId, memberId))) {
      throw new ConflictException({ error: 'LAST_OWNER', message: 'A workspace must keep at least one owner.' });
    }
    if (input.role !== undefined && input.role !== target.role) {
      if (input.role === 'owner' || target.role === 'owner') {
        // OWNER is the membership type upstream; there is no call that changes it.
        throw new ConflictException({
          error: 'NOT_SUPPORTED_UPSTREAM',
          message: 'Ownership is transferred from the Dapta app.',
        });
      }
      const roleId = await this.upstreamRoleId(up.bearer, wsId, input.role);
      try {
        await this.projection.iam.assignRole(up.bearer, ref.workspaceUserId, roleId);
      } catch (err) {
        // The upstream applies its own authorization: a 401/403 is THEM
        // refusing the caller; any other 4xx is them refusing THIS role for
        // THIS membership. Surface both as such, not as a crash.
        if (err instanceof IamHttpError && (err.status === 401 || err.status === 403)) {
          throw new ForbiddenException({ error: 'FORBIDDEN', message: 'The identity service refused this change.' });
        }
        if (err instanceof IamHttpError && err.status >= 400 && err.status < 500) {
          throw new ConflictException({ error: 'ROLE_UNAVAILABLE', message: `The ${input.role} role was refused upstream.` });
        }
        throw err;
      }
    }
    if (input.status !== undefined && input.status !== target.status) {
      if (input.status === 'invited') {
        throw new BadRequestException({ error: 'BAD_REQUEST', message: 'Cannot set a member back to invited.' });
      }
      await this.projection.iam.setWorkspaceUserActive(up.bearer, ref.workspaceUserId, input.status === 'active');
      // A key follows its member: once the identity service has taken the
      // disable, apply it here too, which revokes their API keys in the same
      // transaction. Waiting for the roster re-read below would leave the keys
      // working whenever that read fails or still lags behind the write.
      if (input.status !== 'active') await setMemberStatus(this.db, p.accountId, memberId, input.status);
    }
    if (ref.externalId) this.projection.invalidate(ref.externalId);
    await this.roster(req);
    return (await getAccountMember(this.db, p.accountId, memberId)) ?? target;
  }

  /**
   * Remove a member upstream, then locally. Idempotent. OWNER-only, the same
   * rule the Dapta app applies (an admin may invite, promote, demote and
   * disable, but not remove) — kept identical so a person managing a workspace
   * from either app meets the same door. The one exception is a row that is
   * still `invited` (a pre-0015 local invitation nobody accepted): retracting
   * an invitation is the inviter's call, so an admin may.
   */
  async removeMemberUpstream(req: ReqLike, memberId: string): Promise<{ ok: true }> {
    const p = await this.auth.resolveHost(req);
    assertAdmin(p);
    assertNotSelf(p, memberId);
    const target = await getAccountMember(this.db, p.accountId, memberId);
    if (!target) {
      assertOwner(p); // an unknown id is a "remove" in intent; hold it to the owner rule
      return { ok: true };
    }
    if (target.status !== 'invited') assertOwner(p);
    assertCanManageTarget(p, target);
    if (await wouldOrphanWorkspace(this.db, p.accountId, memberId)) {
      throw new ConflictException({ error: 'LAST_OWNER', message: 'A workspace must keep at least one owner.' });
    }
    const up = await this.upstream(req);
    const ref = await getMemberUpstreamRef(this.db, p.accountId, memberId);
    if (up && this.projection && ref?.workspaceUserId) {
      try {
        await this.projection.iam.removeWorkspaceUser(up.bearer, ref.workspaceUserId);
      } catch (err) {
        if (!(err instanceof IamHttpError && err.status === 404)) throw err;
      }
      if (ref.externalId) this.projection.invalidate(ref.externalId);
    } else if (up && this.projection && ref?.externalId) {
      // Known to the identity service (has a subject) but we hold no upstream
      // membership id to remove: a local delete would be undone by their next
      // login. Refuse rather than pretend.
      throw new ConflictException({ error: 'NO_UPSTREAM', message: 'This member is not managed by the identity service.' });
    }
    const res = await removeMember(this.db, p.accountId, memberId);
    if (!res.ok) throw new ConflictException({ error: res.reason, message: res.message ?? 'Conflict.' });
    return { ok: true };
  }

  private logWarn(message: string): void {
    this.log.warn(message);
  }

  private async accountCompletedOnboarding(accountId: string): Promise<boolean> {
    const r = await this.db.get<{ id: string }>(
      sql`SELECT id FROM account WHERE id = ${accountId} AND onboarding_completed_at IS NOT NULL LIMIT 1`,
    );
    return !!r;
  }

  private async displayNameOf(p: HostPrincipal): Promise<string | null> {
    const r = await this.db.get<{ display_name: string | null }>(
      sql`SELECT display_name FROM member WHERE id = ${p.memberId} AND account_id = ${p.accountId} LIMIT 1`,
    );
    return r?.display_name ?? null;
  }
}
