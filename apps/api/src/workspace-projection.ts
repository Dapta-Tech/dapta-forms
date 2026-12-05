/**
 * Keeps the local workspace rows in step with the identity service, per person.
 *
 * `ensure()` is the whole contract: given a validated identity and its bearer,
 * make the local `account`/`member` rows agree with what the identity service
 * says about that person, at most once per TTL. Everything downstream — the
 * switcher, the header check, the role a route sees — keeps reading local
 * rows, so a request costs zero upstream calls once a session is warm.
 *
 * Failure policy: the identity service being down must not lock anyone out
 * who has been here before. A stale projection is served (with a warning);
 * only a first-ever login with nothing local behind it is refused, and it is
 * refused as 503, not 401 — the token was fine, we could not learn what it is
 * allowed to see.
 */
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Db } from '@quill/db';
import {
  getAccountByExternalId,
  hasBoundMembership,
  humanHasCompletedOnboarding,
  listWorkspacesForIdentity,
  pickHomeAccount,
  projectMemberships,
  rebindLegacyAccount,
  sql,
  type ProjectedMembership,
} from '@quill/db';
import {
  IamHttpError,
  IamUnavailableError,
  IamWorkspacesClient,
  membershipOf,
  paidVerdictOf,
  roleFromIam,
  type IamWorkspace,
} from './iam-workspaces';
import {
  maybeSeedDemoForm,
  notifyNewPerson,
  notifySignup,
  type NewPersonObserver,
  type SeedDemoEnv,
  type SignupObserver,
} from './auth.provider';
import { isStaffEmail, upstreamWorkspaceIdOf } from './staff';
import { existenceOf, existenceOfError, WorkspaceExistenceChecker } from './workspace-existence';

/** What the auth provider proved about the caller — never read from the request body. */
export interface UpstreamIdentity {
  /** The token `sub` = the identity service's user id = `member.external_id`. */
  sub: string;
  /** The person's OWN upstream account (billing layer), from the token. */
  iamAccountId: string;
  email: string | null;
  displayName: string | null;
  /** The raw bearer, forwarded upstream as-is. */
  bearer: string;
}

export interface ProjectionState {
  /** Upstream workspace id the person opened last (anywhere), or null. */
  lastWorkspace: string | null;
  /** The person's own account `feature_flags`, as last read (for read-modify-write). */
  featureFlags: Record<string, unknown> | null;
  /** True when this state was served from cache past its TTL because upstream failed. */
  degraded: boolean;
  /**
   * True when the refresh read every membership of the person from the
   * identity service, so the local active rows are exactly what it confirmed
   * (it also disabled the ones it no longer names). False when a staff
   * re-read failed or the state is degraded.
   */
  complete: boolean;
  /**
   * The local accounts the last not degraded refresh projected from what the
   * identity service answered (empty when degraded): the memberships it
   * confirmed, and only those.
   */
  confirmedAccountIds: string[];
  syncedAt: number;
}

const DEFAULT_TTL_MS = 60_000;
/** How many already-projected memberships a staff refresh re-reads upstream (in parallel). */
const STAFF_KNOWN_LIMIT = 25;

export class WorkspaceProjection {
  private readonly log = new Logger('WorkspaceProjection');
  private readonly cache = new Map<string, ProjectionState>();
  /** One upstream read per person at a time: a cold session fires several API calls at once. */
  private readonly inflight = new Map<string, Promise<ProjectionState>>();
  private readonly ttlMs: number;
  /**
   * Whether a projected workspace still exists upstream, for the staff search
   * (see `WorkspaceService.search`). Shared by every caller of this process;
   * fed by every workspace read below too.
   */
  readonly existence: WorkspaceExistenceChecker;

  constructor(
    private readonly db: Db,
    /** Public so the workspace service can write upstream with the same client. */
    readonly iam: IamWorkspacesClient,
    private readonly opts: {
      ttlMs?: number;
      seedEnv?: SeedDemoEnv;
      onSignup?: SignupObserver;
      /**
       * A person's first sign-in: no member row bound to them before this
       * refresh (staff grants aside), and this refresh created one. Once per
       * person, not per workspace. See `NewPersonObserver`.
       */
      onNewPerson?: NewPersonObserver;
      now?: () => number;
      /**
       * Email domains (lowercase, no `@`) whose people are STAFF of the
       * deployment: they may search the whole estate and enter any workspace
       * (see `WorkspaceService.enterEstateWorkspace`). Empty = nobody.
       */
      staffDomains?: readonly string[];
    } = {},
  ) {
    this.ttlMs = opts.ttlMs ?? DEFAULT_TTL_MS;
    this.existence = new WorkspaceExistenceChecker(iam, { now: opts.now });
  }

  /** Whether this email belongs to the deployment's staff (by domain): the one rule, `isStaffEmail`. */
  isStaff(email: string | null | undefined): boolean {
    return isStaffEmail(email, this.opts.staffDomains);
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  /** Forget the cached state for one person (after a write that changed it). */
  invalidate(sub: string): void {
    this.cache.delete(sub);
  }

  /**
   * Refresh the projection for this person unless it was refreshed within the
   * TTL. `force` bypasses the TTL (after a create/invite/switch, and when the
   * switcher opens).
   */
  async ensure(id: UpstreamIdentity, opts: { force?: boolean } = {}): Promise<ProjectionState> {
    const cached = this.cache.get(id.sub);
    const now = this.now();
    if (cached && !opts.force && now - cached.syncedAt < this.ttlMs) return cached;
    const pending = this.inflight.get(id.sub);
    if (pending && !opts.force) return pending;
    const run = this.refresh(id, cached, now).finally(() => {
      if (this.inflight.get(id.sub) === run) this.inflight.delete(id.sub);
    });
    this.inflight.set(id.sub, run);
    return run;
  }

  private async refresh(
    id: UpstreamIdentity,
    cached: ProjectionState | undefined,
    now: number,
  ): Promise<ProjectionState> {
    let workspaces: IamWorkspace[];
    // Workspace ids that answered and affirmatively no longer name the person.
    let revoked: string[] = [];
    // Workspace ids that are gone upstream altogether (404, or inactive).
    let gone: string[] = [];
    // Whether a membership the upstream stopped naming may be disabled below.
    // False only when the staff path could not re-read one of the person's
    // known workspaces: then "not in the list" proves nothing.
    let pruneMissing = true;
    let featureFlags: Record<string, unknown> | null = null;
    try {
      const [account, mine] = await Promise.all([
        this.iam.getAccount(id.bearer, id.iamAccountId).catch((err) => {
          // The person's account row is nice-to-have (last_workspace); a
          // failure there must not fail the workspace list.
          if (err instanceof IamUnavailableError) throw err;
          this.log.warn(`IAM account read failed for ${id.iamAccountId}: ${String(err)}`);
          return null;
        }),
        this.isStaff(id.email)
          ? this.staffMemberships(id)
          : this.iam
              .listMyWorkspaces(id.bearer, id.sub)
              .then((wss) => ({ workspaces: wss, revoked: [] as string[], gone: [] as string[], complete: true })),
      ]);
      workspaces = mine.workspaces;
      revoked = mine.revoked;
      gone = mine.gone;
      pruneMissing = mine.complete;
      featureFlags =
        account?.feature_flags && typeof account.feature_flags === 'object' ? account.feature_flags : null;
    } catch (err) {
      if (!(err instanceof IamUnavailableError)) throw err;
      if (cached) {
        this.log.warn(`IAM unavailable; serving stale projection for ${id.sub}: ${err.message}`);
        return { ...cached, degraded: true, complete: false, confirmedAccountIds: [] };
      }
      const local = await pickHomeAccount(this.db, id.sub, null);
      if (local) {
        this.log.warn(`IAM unavailable; serving local rows for ${id.sub}: ${err.message}`);
        const state: ProjectionState = {
          lastWorkspace: null,
          featureFlags: null,
          degraded: true,
          complete: false,
          confirmedAccountIds: [],
          syncedAt: now,
        };
        // Do NOT cache a degraded state past this call: retry upstream next time.
        return state;
      }
      throw new ServiceUnavailableException({
        error: 'IDENTITY_UNAVAILABLE',
        message: 'The identity service is unavailable. Try again in a moment.',
      });
    }

    const lastWorkspace =
      typeof featureFlags?.last_workspace === 'string' ? (featureFlags.last_workspace as string) : null;

    // Read before anything below writes a row (the legacy rebind included):
    // a person with no bound member row yet is new on this refresh. Asked
    // only when someone observes new people.
    const knownBefore = this.opts.onNewPerson ? await hasBoundMembership(this.db, id.sub) : true;

    await this.rebindLegacy(id, workspaces, lastWorkspace);

    const memberships: ProjectedMembership[] = workspaces.map((ws) => {
      const me = membershipOf(ws, id.sub);
      return {
        workspaceId: ws.id,
        workspaceName: ws.name,
        iamAccountId: ws.account_id ?? null,
        workspaceUserId: me?.id ?? null,
        role: me ? roleFromIam(me) : 'owner',
        active: me ? me.is_active !== false : true,
        // The paid verdict this read carried, cached on the workspace for the
        // attribution switch. Null (no field upstream) writes nothing.
        paid: paidVerdictOf(ws),
      };
    });
    for (const wsId of revoked) {
      memberships.push({
        workspaceId: wsId,
        workspaceName: '',
        iamAccountId: null,
        workspaceUserId: null,
        role: 'member',
        active: false,
      });
    }
    for (const wsId of gone) {
      memberships.push({
        workspaceId: wsId,
        workspaceName: '',
        iamAccountId: null,
        workspaceUserId: null,
        role: 'member',
        active: false,
        gone: true,
      });
    }

    const inheritOnboarding = await humanHasCompletedOnboarding(this.db, id.sub);
    const result = await projectMemberships(
      this.db,
      { externalId: id.sub, email: id.email, displayName: id.displayName },
      memberships,
      { inheritOnboarding, now, pruneMissing },
    );

    for (const c of result.created) {
      // An access grant is not a person joining: no demo form, no signup event.
      if (c.accessGrant) continue;
      // "First member" counts REAL memberships: an account a staff grant
      // created ahead of its owner still gets the owner's demo form.
      if (c.role === 'owner' && c.isFirstMember && this.opts.seedEnv) {
        // No demo form in a workspace whose upstream ACCOUNT still has a
        // pre-0015 local row: that row holds the owner's real forms and must be
        // able to absorb this account on the owner's next login (see
        // rebindLegacyAccount) — a seeded form here would block the absorb.
        const row = await this.db.get<{ external_id: string | null }>(
          sql`SELECT external_id FROM account WHERE id = ${c.accountId} LIMIT 1`,
        );
        const ws = workspaces.find((w) => w.id === row?.external_id);
        const legacyBlocked = ws?.account_id ? !!(await getAccountByExternalId(this.db, ws.account_id)) : false;
        if (!legacyBlocked) await maybeSeedDemoForm(this.db, c.accountId, this.opts.seedEnv, this.log);
      }
      notifySignup(this.opts.onSignup, this.log, {
        accountId: c.accountId,
        memberId: c.memberId,
        email: id.email,
        role: c.role,
        isFirstMember: c.isFirstMember,
        fromInvite: false,
      });
    }

    // Once per person: the first real membership this refresh created stands
    // for them (an access grant is not a person joining).
    const joined = knownBefore ? undefined : result.created.find((c) => !c.accessGrant);
    if (joined) {
      await notifyNewPerson(this.opts.onNewPerson, this.log, {
        accountId: joined.accountId,
        memberId: joined.memberId,
        email: id.email,
      });
    }

    const state: ProjectionState = {
      lastWorkspace,
      featureFlags,
      degraded: false,
      complete: pruneMissing,
      // Every account here came from what the identity service answered, even
      // when a staff re-read failed (that only stops pruning).
      confirmedAccountIds: [...new Set(result.accountIds)],
      syncedAt: now,
    };
    this.cache.set(id.sub, state);
    return state;
  }

  /**
   * Where this person lands: the workspace they opened last (in either app),
   * if they are still a member of it; else their most recently seen local
   * membership; else null (nothing upstream, nothing local). A staff access
   * grant counts only while the person is staff now: someone who stopped
   * being staff never lands in a workspace they reached through a grant.
   */
  async home(id: UpstreamIdentity, state: ProjectionState): Promise<{ accountId: string; memberId: string } | null> {
    return pickHomeAccount(this.db, id.sub, state.lastWorkspace, { includeGrants: this.isStaff(id.email) });
  }

  /**
   * Record that this person opened a workspace — upstream, so the Dapta app
   * opens the same one next. Best-effort: a failure here is logged and costs
   * the switch nothing.
   */
  async rememberLastWorkspace(id: UpstreamIdentity, accountId: string): Promise<void> {
    const row = await this.db.get<{ external_id: string | null }>(
      sql`SELECT external_id FROM account WHERE id = ${accountId} LIMIT 1`,
    );
    // Only an upstream workspace: never a local-only or parked (`legacy:`) id.
    const workspaceId = upstreamWorkspaceIdOf(row?.external_id);
    if (!workspaceId) return;
    const cached = this.cache.get(id.sub);
    if (cached?.lastWorkspace === workspaceId) return;
    try {
      await this.iam.setLastWorkspace(id.bearer, id.iamAccountId, workspaceId, cached?.featureFlags ?? null);
      if (cached) {
        cached.lastWorkspace = workspaceId;
        cached.featureFlags = { ...(cached.featureFlags ?? {}), last_workspace: workspaceId };
      }
    } catch (err) {
      this.log.warn(`last_workspace write failed for ${id.sub}: ${String(err)}`);
    }
  }

  /**
   * Project ONE upstream workspace the person is a real member of, without
   * touching any other row (no pruning). Used when staff enter an estate
   * workspace that turns out to name them: their refresh no longer reads the
   * estate (see `staffMemberships`), so a membership in someone else's account
   * that was never projected is found exactly here, and from then on it is a
   * known row the refresh re-reads.
   */
  async projectOne(id: UpstreamIdentity, ws: IamWorkspace): Promise<void> {
    const me = membershipOf(ws, id.sub);
    const inheritOnboarding = await humanHasCompletedOnboarding(this.db, id.sub);
    await projectMemberships(
      this.db,
      { externalId: id.sub, email: id.email, displayName: id.displayName },
      [
        {
          workspaceId: ws.id,
          workspaceName: ws.name,
          iamAccountId: ws.account_id ?? null,
          workspaceUserId: me?.id ?? null,
          role: me ? roleFromIam(me) : 'owner',
          active: me ? me.is_active !== false : true,
          paid: paidVerdictOf(ws),
        },
      ],
      { inheritOnboarding, now: this.now(), pruneMissing: false },
    );
    this.invalidate(id.sub);
  }

  /**
   * The memberships of one of the deployment's STAFF, without reading the
   * estate. To a staff token the unscoped upstream search answers with every
   * workspace there is, and paging through all of it on every refresh (every
   * TTL, every switcher open) is what made each staff request take tens of
   * seconds. Instead:
   *
   *   1. the workspaces of the person's OWN upstream account (the search,
   *      scoped with `accountId`: a page or two), and
   *   2. every other workspace this database already knows them in (a
   *      membership projected earlier, or a staff grant), re-read one by one,
   *      in parallel, so a membership revoked upstream is still disabled and
   *      a grant whose workspace now names them becomes the real membership.
   *
   * What this cannot see: a membership in someone ELSE's account that was never
   * projected here. Staff reach those through the estate search, and entering
   * one re-reads it upstream and projects the real membership when there is
   * one (`enterEstateWorkspace`), so it joins the list from then on.
   *
   * `complete` is false when one of the re-reads failed for a reason other than
   * "gone" (404): the caller then skips pruning, because a workspace absent
   * from this list might simply not have answered. Only the own-account list
   * failing makes the refresh fail (and degrade to the local copy).
   *
   * `gone` lists the workspaces that no longer exist upstream at all (404, or
   * returned inactive): the person's rows there are disabled, staff access
   * grants included, so a workspace deleted upstream (or never known to this
   * identity service) drops out of their list. Only ids the identity service
   * could own are re-read: a local-only (`local:`/`dev:`/`legacy:`) account
   * has no upstream workspace, and its 404 would mean nothing.
   */
  private async staffMemberships(
    id: UpstreamIdentity,
  ): Promise<{ workspaces: IamWorkspace[]; revoked: string[]; gone: string[]; complete: boolean }> {
    const own = await this.iam.listAccountWorkspaces(id.bearer, id.sub, id.iamAccountId);
    for (const ws of own) this.existence.record(ws.id, existenceOf(ws));
    const seen = new Set(own.map((w) => w.id));
    const known = (await listWorkspacesForIdentity(this.db, { externalId: id.sub, email: id.email }))
      .filter((r) => !!upstreamWorkspaceIdOf(r.workspaceId) && !seen.has(r.workspaceId as string))
      // A pre-0015 row carries the upstream ACCOUNT id, not a workspace; the
      // legacy rebind below handles it, a workspace read would only 404.
      .filter((r) => r.workspaceId !== id.iamAccountId)
      .map((r) => r.workspaceId as string);
    if (known.length > STAFF_KNOWN_LIMIT) {
      this.log.warn(`staff ${id.sub} holds ${known.length} projected memberships; re-reading the first ${STAFF_KNOWN_LIMIT}`);
    }
    const reads = await Promise.all(
      known.slice(0, STAFF_KNOWN_LIMIT).map((wsId) =>
        this.iam.getWorkspace(id.bearer, wsId).then(
          (ws): { wsId: string; ws: IamWorkspace | null; failed: boolean; gone: boolean } => {
            this.existence.record(wsId, existenceOf(ws));
            return { wsId, ws, failed: false, gone: false };
          },
          (err: unknown) => {
            this.existence.record(wsId, existenceOfError(err));
            // Gone upstream: a real "not yours any more", and the workspace
            // itself no longer exists (its grant goes too).
            if (err instanceof IamHttpError && err.status === 404) return { wsId, ws: null, failed: false, gone: true };
            // Anything else, a 5xx included, is THIS row not answering, not
            // the identity service being down: the own-account list above
            // already answered. One broken workspace must not degrade the
            // whole refresh (which would freeze the list at its local copy
            // and hide every workspace created or joined since).
            this.log.warn(`staff workspace re-read failed for ${wsId}: ${String(err)}`);
            return { wsId, ws: null, failed: true, gone: false };
          },
        ),
      ),
    );
    let complete = known.length <= STAFF_KNOWN_LIMIT;
    // Workspaces that answered and affirmatively do NOT name the person any
    // more (revoked, or the workspace was closed): reported as inactive
    // memberships, which projectMemberships disables on the spot. Mere
    // absence is not enough once refreshes stop reading the whole estate,
    // and the prune pass deliberately spares young rows.
    const revoked: string[] = [];
    const gone: string[] = [];
    for (const r of reads) {
      if (r.failed) complete = false;
      if (r.gone) {
        if (!seen.has(r.wsId)) gone.push(r.wsId);
        seen.add(r.wsId);
        continue;
      }
      const ws = r.ws;
      if (!ws || typeof ws.id !== 'string' || seen.has(ws.id)) continue;
      seen.add(ws.id);
      if (ws.is_active === false) {
        // Closed upstream: not theirs any more (as before), and its grant goes too.
        revoked.push(ws.id);
        gone.push(ws.id);
        continue;
      }
      const me = membershipOf(ws, id.sub);
      if (me || ws.isOwner === true) own.push(ws);
      else revoked.push(ws.id);
    }
    return { workspaces: own, revoked, gone, complete };
  }

  /**
   * Pre-0015 rows: `account.external_id` held the person's upstream ACCOUNT id.
   * Bind that row to the upstream workspace it should mean — the last one they
   * opened if it belongs to that account, else the first of that account's.
   */
  private async rebindLegacy(id: UpstreamIdentity, workspaces: IamWorkspace[], lastWorkspace: string | null) {
    const legacy = await getAccountByExternalId(this.db, id.iamAccountId);
    if (!legacy) return;
    // Only workspaces that hang from the person's own account can absorb their
    // legacy row; a workspace someone else owns is not where their forms live.
    const own = workspaces.filter((w) => w.account_id === id.iamAccountId);
    if (own.length === 0) {
      this.log.warn(`legacy account ${legacy.id} for ${id.iamAccountId}: no upstream workspace of that account is visible; left as is`);
      return;
    }
    const target = own.find((w) => w.id === lastWorkspace) ?? own[0]!;
    const res = await rebindLegacyAccount(this.db, {
      iamAccountId: id.iamAccountId,
      workspaceId: target.id,
      workspaceName: target.name,
    });
    if (res?.parkedLegacyId) {
      this.log.error(
        `legacy account ${res.parkedLegacyId} could not absorb workspace ${target.id} (projected account ${res.accountId} already has forms); parked`,
      );
    } else if (res) {
      this.log.log(`legacy account ${res.accountId} rebound to upstream workspace ${target.id}`);
    }
  }
}
