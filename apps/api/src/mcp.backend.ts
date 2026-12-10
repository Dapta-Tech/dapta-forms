import { createHash } from 'node:crypto';
import { HttpException, Logger } from '@nestjs/common';
import {
  PLAYBOOK_GALLERY_SLUG,
  announcementUserKey,
  findApiKeyPrincipal,
  getFormById,
  getMemberLocale,
  listPlaybookStates,
  grantStaffAccess,
  listFormCreators,
  membershipsBySubject,
  searchProjectedAccounts,
  sql,
  staffGrantsBySubject,
  StaffGrantRefused,
  type Db,
} from '@quill/db';
import {
  formatAnswerValue,
  nameFields,
  resolveOutcome,
  summarizeAnswersByStep,
  type Answers,
  type FormConfig as EngineConfig,
  type FormStep,
} from '@quill/engine';
import {
  BackendError,
  DoorRefusal,
  DoorUnavailable,
  type AnalyticsQuery,
  type CoreFormsBackend,
  type CreateFormInput,
  type DestinationWarning,
  type FormAnalytics,
  type FormDetail,
  type FormListItem,
  type FormResponseCountsView,
  type FormsScopeQuery,
  type ListFormsQuery,
  type McpCaller,
  type McpConnection,
  type McpStaffAccess,
  type PlaybookReaderState,
  type ResponseAnswer,
  type ResponsesPage,
  type ResponsesQuery,
  type StaffWorkspaceHit,
  type UpdateFormInput,
  type WhoAmI,
  normalizeWorkspaceSearch,
} from '@quill/mcp';
import type { FormsAnalyticsResponse } from '@quill/types';
import type { AdminCrudController } from './admin-crud.controller';
import type { AnalyticsController } from './analytics.controller';
import { API_KEY_PREFIX, hashApiKey } from './api-keys';
import { isKeyAllowedRoute, routeOf } from './api-key-routes';
import type { ReqLike } from './auth.provider';
import { inProcessRequest } from './in-process-principal';
import { IssuerUnavailable, type McpOAuth } from './mcp-oauth';
import { isStaffEmail, MEMBERSHIP_NOT_ACTIVE_MESSAGE, STAFF_GRANT_MAX_AGE_MS, upstreamWorkspaceIdOf } from './staff';

/**
 * forms-api's side of the MCP port (`FormsBackend` in `@quill/mcp`).
 *
 * Every tool call runs the SAME handler the REST route runs, in process, with
 * a request that carries the caller's in-process principal (see
 * `in-process-principal.ts`): the member and workspace it acts as, and for an
 * API key the key's hash. So nothing here re-states a rule: the handler
 * resolves the principal on every call (a key revoked, or a member disabled or
 * removed, mid-session stops working at once), counts a key against its 120
 * calls a minute, scopes every read and write to the principal's workspace,
 * applies the member's live role, the strict agent validation, the config
 * normalization and the brand kit, emits the product events, and adds
 * `publicUrl` and `editorUrl`. There is no second implementation to drift.
 *
 * The principal also makes a form it creates record `created_via = 'mcp'`. The
 * request carries no credential and no `x-quill-workspace` header: the
 * workspace is always the principal's.
 */

/** What the authenticator hands the backend for one caller. Never logged, never returned. */
interface ApiCallerContext {
  req: ReqLike;
}

/**
 * Every controller handler the MCP calls, by name. The single list both the
 * types below and the route check derive from: a handler can only be called
 * if it is named here, and naming it here is checked against the API-key
 * route allowlist (`keyAllowedRoutes`).
 */
export const MCP_FORM_HANDLERS = [
  'me',
  'listForms',
  'getForm',
  'createForm',
  'updateForm',
  'publishForm',
  'revertForm',
  'discardDraft',
  'formSubmissions',
] as const;
export const MCP_ANALYTICS_HANDLERS = ['formAnalytics', 'formsAnalytics'] as const;

/** The handlers the backend calls. The controllers themselves in the app; fakes in a spec. */
export interface McpHandlers {
  forms: Pick<AdminCrudController, (typeof MCP_FORM_HANDLERS)[number]>;
  analytics: Pick<AnalyticsController, (typeof MCP_ANALYTICS_HANDLERS)[number]>;
}

/**
 * The routes of `names` on `controller`, each proven callable with an API key.
 *
 * The MCP calls handlers in process, so the app-wide `ApiKeyRouteGuard` never
 * runs for it. This is the same check, made once at boot: a handler with no
 * route metadata, or whose route is not on `API_KEY_ALLOWED_ROUTES`, throws,
 * and the API refuses to start rather than let a tool reach a route a key may
 * not call over HTTP.
 *
 * It covers every in-process principal, with or without a key: the backend is
 * the only code that builds one for a handler, and it reaches handlers only
 * through `McpHandlers`, whose names are the ones checked here.
 */
export function keyAllowedRoutes(controller: abstract new (...args: never[]) => object, names: readonly string[]): string[] {
  return names.map((name) => {
    const handler = (controller.prototype as Record<string, unknown>)[name];
    const route = typeof handler === 'function' ? routeOf(controller, handler) : null;
    if (route === null) throw new Error(`MCP handler ${controller.name}.${name} has no route: it cannot be checked against the API-key allowlist.`);
    if (!isKeyAllowedRoute(route))
      throw new Error(`MCP handler ${controller.name}.${name} (${route}) is not on the API-key route allowlist.`);
    return route;
  });
}

/**
 * Resolve a bearer token to the MCP caller: an active key of an active member,
 * or null. A lookup only: it neither counts against the key's budget nor
 * stamps its last use, because every tool call goes through the full key path
 * again (`AuthService.resolveHost`), which does both.
 */
export async function authenticateMcpKey(db: Db, token: string): Promise<McpCaller | null> {
  if (!token.startsWith(API_KEY_PREFIX)) return null;
  const keyHash = hashApiKey(token);
  const row = await findApiKeyPrincipal(db, keyHash);
  if (!row || row.memberStatus !== 'active') return null;
  const context: ApiCallerContext = {
    req: inProcessRequest({ accountId: row.accountId, memberId: row.memberId, apiKeyHash: keyHash }),
  };
  return {
    accountId: row.accountId,
    workspaceName: row.accountName,
    memberId: row.memberId,
    role: row.role,
    credentialId: row.keyId,
    // The stored, displayed prefix of the key (see `generateApiKey`).
    label: token.slice(0, 12),
    context,
  };
}

/** The default link window (`OAUTH_LINK_MAX_AGE_DAYS`, 30 days). */
const DEFAULT_LINK_MAX_AGE_MS = 30 * 86_400_000;

/**
 * The connection of a verified sign-in that reaches no workspace yet. It
 * connects, so the chat app shows the person the next step instead of a
 * failed login (a 403 on `initialize` reaches people as the app's own error,
 * "Automatic client registration isn't supported", never as our words). It
 * acts nowhere: every tool that reads a workspace answers NO_WORKSPACE, and
 * `whoami` and `list_my_workspaces` say to open dForms once on the web. The
 * server keeps nothing between requests, so the first request after that
 * visit already acts in the person's workspaces, with no new login.
 *
 * Its `personId` is a digest of the subject (a pseudonym), so the rate-limit
 * bucket stays per sign-in and no log line or analytics event carries the
 * subject itself.
 */
function notLinkedYet(subject: string): McpConnection {
  const personId = `unlinked:${createHash('sha256').update(subject, 'utf8').digest('hex').slice(0, 24)}`;
  return { personId, email: null, label: `oauth:${personId}`, workspaces: [] };
}

/**
 * Resolve an access token to an MCP connection: the person it signs in, with
 * one caller per workspace where they may act (each acting as that member
 * through its own in-process principal). Null when the token does not verify
 * (a 401 that points at the login again), and `DoorUnavailable` (a 503) while
 * the identity provider's keys cannot be read.
 *
 * The token's subject maps to members here, in dForms' own database, the way
 * the sibling calendars product does it (`membershipsBySubject`): the members
 * whose verified web login recorded that subject, and the same person's
 * members in other workspaces, each only while a verified web request vouched
 * for it within the link window (`OAUTH_LINK_MAX_AGE_DAYS`). Any active role
 * connects; every tool call then applies that member's live role, as on the
 * web. dForms reads no identity database and holds no credential for one: the
 * link exists because the person uses the web app, and it lapses when they
 * stop, the way their web access would.
 *
 * Staff of the deployment also reach the customer workspaces they opened on
 * the web through a staff access grant within `STAFF_GRANT_MAX_AGE_MS` (a
 * day), on a request that proved them staff (`staffGrantsBySubject`), and
 * only next to an active membership of their own. Those workspaces say
 * `access: 'staff'`, are never used without being named, and are audited as
 * staff calls. There is no search over other workspaces from a sign-in:
 * staff open a customer's workspace on the web first (docs/adr/0003).
 *
 * A token that verifies but reaches nothing connects with no workspace, and
 * its tools say to open dForms on the web (`notLinkedYet`). A subject that
 * names more than one person is a `DoorRefusal` (403), never resolved by
 * guessing. Nothing is matched by email.
 *
 * Like a key, this is a lookup only, done again on every request: every tool
 * call re-reads its member through `AuthService.resolveHost`, so a member
 * disabled, removed or demoted after this point is seen on the call itself.
 */
export async function authenticateMcpConnection(
  db: Db,
  oauth: McpOAuth,
  token: string,
  opts: McpConnectionOptions = {},
): Promise<McpConnection | null> {
  const log = opts.log ?? defaultConnectionLog;
  let access;
  try {
    access = await oauth.verify(token);
  } catch (error) {
    // The identity provider's keys cannot be read and none are cached: an
    // outage, so a 503 to retry, never a 401 that would loop the login.
    if (error instanceof IssuerUnavailable) throw new DoorUnavailable('dForms cannot check this sign-in right now. Try again in a minute.');
    throw error;
  }
  if (!access) return null;
  const now = opts.now?.() ?? Date.now();
  const linkMaxAgeMs = opts.linkMaxAgeMs ?? DEFAULT_LINK_MAX_AGE_MS;
  const linkSince = now - linkMaxAgeMs;
  const [rows, grants] = await Promise.all([
    membershipsBySubject(db, access.subject, linkSince),
    staffGrantsBySubject(db, access.subject, linkSince, now - STAFF_GRANT_MAX_AGE_MS),
  ]);
  // The reason only, never the subject or the token.
  if (new Set([...rows, ...grants].map((r) => r.externalId)).size > 1) {
    log(JSON.stringify({ msg: 'mcp.oauth_refused', reason: 'ambiguous' }));
    throw new DoorRefusal('This sign-in matches more than one dForms account, so dForms will not guess which one it is. Contact support; do not retry.');
  }
  const active = rows.filter((r) => r.status === 'active');
  // Grants only next to an active membership of the person's own (a person
  // whose own memberships are all disabled reaches no customer either), and a
  // workspace the person is a member of is always entered as that member.
  const own = new Set(active.map((m) => m.accountId));
  const throughGrant = active.length > 0 ? grants.filter((g) => !own.has(g.accountId)) : [];
  const first = active[0];
  if (!first) {
    const reason = rows.length === 0 && grants.length === 0 ? 'not_linked' : 'no_active_membership';
    const connection = notLinkedYet(access.subject);
    // The digest counts distinct sign-ins and joins the audit line; it is not the subject.
    log(JSON.stringify({ msg: 'mcp.oauth_no_workspace', reason, person: connection.personId }));
    return connection;
  }
  const person: Person = { id: first.externalId, email: first.email };
  const label = `oauth:${person.id}`;
  const workspaces = [
    ...active.map((m) => memberCaller(person, label, { accountId: m.accountId, accountName: m.accountName, memberId: m.memberId, role: m.role })),
    ...throughGrant.map((g) =>
      memberCaller(person, label, { accountId: g.accountId, accountName: g.accountName, memberId: g.memberId, role: g.role }, 'staff'),
    ),
  ];
  const connection: McpConnection = { personId: person.id, email: person.email, label, workspaces };
  // Staff of the deployment, judged on THIS token: the email the issuer signed
  // into it, verified, on one of the staff domains. Only next to an active
  // membership of the person's own (as grants above), and judged again on
  // every request, so a person who stops being staff loses it on the next one.
  if (isStaffEmail(access.email, opts.staffDomains)) {
    connection.staff = staffAccessFor(db, person, access.email, label, workspaces, opts.staffLog ?? defaultStaffLog);
  }
  return connection;
}

/** Longest stored answer a leftover row carries (the summary rows' own cap); the tool cuts again for the model. */
const LEFTOVER_MAX = 2000;

/**
 * A response's answers as the owner reads them, each with the step it
 * answers: the rows the notification emails print (`summarizeAnswersByStep`:
 * the question as the respondent saw it, option labels, step order). Then
 * whatever the response stores under a key the live form does not have,
 * marked `stepRemoved`: a step deleted or renamed since, or extra data the
 * respondent's browser sent. Those print as stored (no step is left to map a
 * value to its label), so an agent never reads a response as having fewer
 * answers than it does.
 */
export function answerRows(config: EngineConfig, data: Answers): ResponseAnswer[] {
  const rows: ResponseAnswer[] = summarizeAnswersByStep(config, data).map((row) => ({
    question: row.label,
    answer: row.value,
    stepKey: row.key,
    type: row.type,
  }));
  const known = new Set((config.steps ?? []).flatMap((step) => [step.key, ...nameFields(step)]));
  for (const [key, raw] of Object.entries(data)) {
    if (known.has(key)) continue;
    const value = formatAnswerValue({ key, type: 'text' } as FormStep, raw, { separator: ', ' });
    if (!value) continue;
    rows.push({ question: key, answer: value.slice(0, LEFTOVER_MAX), stepKey: key, type: null, stepRemoved: true });
  }
  return rows;
}

/** The outcome a completed response lands in, by the live config; null when none applies. */
export function outcomeOf(config: EngineConfig, score: number | null, data: Answers): { id: string; label: string } | null {
  try {
    const outcome = resolveOutcome(config, score ?? 0, data);
    return outcome ? { id: outcome.id, label: outcome.label } : null;
  } catch {
    return null; // A stored config the engine cannot read resolves to no outcome, never a failed page.
  }
}

/** What `authenticateMcpConnection` needs beyond the token. */
export interface McpConnectionOptions {
  /** How long after a verified web login a member stays reachable (`OAUTH_LINK_MAX_AGE_DAYS`); 30 days when unset. */
  linkMaxAgeMs?: number;
  /** Where a sign-in that reaches no workspace, or is refused, is logged: one JSON line each. */
  log?: (line: string) => void;
  /** The clock (specs). */
  now?: () => number;
  /** Email domains whose people are staff of the deployment (`IAM_STAFF_DOMAINS`). Empty or unset: nobody. */
  staffDomains?: readonly string[];
  /** Where a staff call outside the person's own workspaces is logged, one JSON line each. */
  staffLog?: (line: string) => void;
}

const connectionLogger = new Logger('McpOAuth');
const defaultConnectionLog = (line: string): void => connectionLogger.log(line);

/** The person an MCP sign-in acts as: their upstream user id and the email their member carries. */
interface Person {
  id: string;
  email: string | null;
}

/** The caller for one member row of this person. */
function memberCaller(
  person: Person,
  label: string,
  m: { accountId: string; accountName: string; memberId: string; role: string; workspaceAlias?: string },
  access: 'member' | 'staff' = 'member',
  channel?: 'dapti',
): McpCaller {
  return {
    accountId: m.accountId,
    workspaceName: m.accountName,
    memberId: m.memberId,
    role: m.role,
    // One bucket per member: the same person on several clients shares it.
    credentialId: `member:${m.memberId}`,
    label,
    personId: person.id,
    ...(access === 'staff' ? { access } : {}),
    ...(m.workspaceAlias !== undefined ? { workspaceAlias: m.workspaceAlias } : {}),
    context: {
      req: inProcessRequest({ accountId: m.accountId, memberId: m.memberId, ...(channel ? { channel } : {}) }),
    } satisfies ApiCallerContext,
  };
}

/**
 * The connection the internal tool routes act as (`dapti-tools.controller.ts`):
 * one person with exactly one workspace, the one the caller verified, as the
 * person's active member there (the route found it). Built here, like every
 * in-process principal, so the boot check on `McpHandlers` covers what it can
 * reach. Its calls are marked `channel: 'dapti'` (a form it creates records
 * `created_via = 'chat'`), and it takes the same write bucket as an MCP
 * connection of the same member.
 *
 * `m.workspaceAlias` is the identity service's id of the workspace, the one
 * the caller verified and knows it by (`account.external_id`, read from this
 * database, never from an argument): a `workspace_id` naming it reaches this
 * member, and every result and workspace list shows it, so the assistant sees
 * one workspace under one id.
 */
export function internalRouteConnection(
  person: { id: string; email: string | null },
  m: { accountId: string; accountName: string; memberId: string; role: string; workspaceAlias?: string },
  opts: { isStaff?: boolean } = {},
): McpConnection {
  const label = `dapti:${person.id}`;
  return {
    personId: person.id,
    email: person.email,
    label,
    workspaces: [memberCaller(person, label, m, 'member', 'dapti')],
    // Reported only (results say `staff: true`); a member connection never searches or enters other workspaces.
    ...(opts.isStaff ? { isStaff: true } : {}),
  };
}

/**
 * The connection the internal tool routes act as for STAFF of the deployment
 * (the caller judged the verified email with `isStaffEmail`) in a workspace
 * where the person holds no active membership. It carries no workspace of its
 * own and a `staff` access scoped to that one workspace, so it enters exactly
 * as the MCP door's `staffAccessFor(...).enter` does: only when a tool that
 * acts in a workspace runs there (`resolveWorkspace`, after its arguments
 * parsed), through the `admin` row `grantStaffAccess` mints or finds
 * (`access_grant = 'staff'`). A tool that acts in no workspace, or a call
 * with invalid arguments, writes no row and logs no entry. Its calls are
 * marked `access: 'staff'` and `channel: 'dapti'`, the entry is logged as
 * `mcp.staff_access` with `channel: 'dapti'`, and `list_my_workspaces` says
 * `staff: true`.
 *
 * `person.email` is the email dForms already holds for the person (or null),
 * never the caller's scope email: it is what a minted grant row carries.
 *
 * Checked up front, before any tool runs (both read only):
 *   - null when `accountId` is not an account staff may enter
 *     (`grantableAccount`): local-only, or never projected.
 *   - throws `MEMBERSHIP_NOT_ACTIVE` when the person holds a membership of
 *     their own there that is not active (disabled, removed, an invitation).
 */
export async function internalRouteStaffConnection(
  db: Db,
  person: { id: string; email: string | null },
  accountId: string,
  log: (line: string) => void = defaultStaffLog,
): Promise<McpConnection | null> {
  const account = await grantableAccount(db, accountId);
  if (!account || account.id !== accountId) return null;
  const held = await db.get<{ access_grant: string | null }>(
    sql`SELECT access_grant FROM member WHERE account_id = ${account.id} AND external_id = ${person.id} LIMIT 1`,
  );
  if (held && held.access_grant === null) throw membershipNotActive();
  const label = `dapti:${person.id}`;
  // Either id of the one pinned account, ignoring case: the tools lower-case
  // every workspace_id they compare, and this can only ever match that account.
  const pinned = (id: string): boolean => {
    const wanted = id.trim().toLowerCase();
    return wanted === account.id.toLowerCase() || wanted === account.workspaceId.toLowerCase();
  };
  const staff: McpStaffAccess = {
    // The only workspace these routes act in: listed when its name matches.
    async search(query) {
      const q = query.trim().toLowerCase();
      const needle = normalizeWorkspaceSearch(query);
      const name = account.name.toLowerCase();
      const hit = name.includes(q) || (needle !== '' && normalizeWorkspaceSearch(account.name).includes(needle));
      if (!hit) return [];
      return [
        { id: account.workspaceId, localId: account.id, name: account.name, accountName: null, role: 'admin', access: 'staff', matchedOn: 'name' },
      ];
    },
    async enter(workspaceId) {
      if (!pinned(workspaceId)) return null;
      return enterThroughStaffGrant(db, person, null, label, account, log, 'dapti');
    },
    // One workspace only: results never offer a search for another.
    pinned: true,
  };
  return { personId: person.id, email: person.email, label, workspaces: [], staff };
}

/**
 * The email dForms already holds for a person, from a membership of their
 * own (never a staff grant row), or null. Prefers an active one, then the
 * oldest.
 */
export async function heldEmailOf(db: Db, personId: string): Promise<string | null> {
  const row = await db.get<{ email: string | null }>(
    sql`SELECT email FROM member
        WHERE external_id = ${personId} AND access_grant IS NULL AND email IS NOT NULL
        ORDER BY (status = 'active') DESC, created_at ASC, id ASC LIMIT 1`,
  );
  return row?.email ?? null;
}

const staffLogger = new Logger('McpStaffAccess');
/** Where a staff entry is logged when no sink is given: one JSON line each. */
export const defaultStaffLog = (line: string): void => staffLogger.log(line);

/** Ids are stored lowercase UUIDs; an upper-case copy names the same workspace. */
const UUID_SHAPED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Staff named a workspace where their own membership is not active: never turned into a grant. */
function membershipNotActive(): BackendError {
  return new BackendError(403, 'MEMBERSHIP_NOT_ACTIVE', MEMBERSHIP_NOT_ACTIVE_MESSAGE);
}

/** A local account staff may be granted into: one the identity service owns and the projection has confirmed. */
interface GrantableAccount {
  id: string;
  workspaceId: string;
  name: string;
  iamAccountId: string | null;
}

/**
 * The account `id` names (its local id or the identity service's workspace
 * id), when staff may enter it: owned by the identity service (never a
 * local-only `dev:`/`local:`/`legacy:` account) and projected from it at
 * least once (`synced_at`), so it is a real workspace someone opened dForms
 * in. Read from this database only.
 */
async function grantableAccount(db: Db, id: string): Promise<GrantableAccount | null> {
  const row = await db.get<{ id: string; external_id: string | null; name: string; iam_account_id: string | null }>(
    sql`SELECT id, external_id, name, iam_account_id FROM account
        WHERE (id = ${id} OR external_id = ${id}) AND synced_at IS NOT NULL LIMIT 1`,
  );
  const workspaceId = row ? upstreamWorkspaceIdOf(row.external_id) : null;
  if (!row || !workspaceId) return null;
  return { id: row.id, workspaceId, name: row.name, iamAccountId: row.iam_account_id ?? null };
}

/**
 * What a staff person can do beyond their own workspaces over a sign-in, the
 * way the web app's switcher lets them (`WorkspaceService.search` and
 * `enterEstateWorkspace`), read from this database only: no identity
 * database, no credential that reads other people (docs/adr/0004).
 *
 *   - `search`: the accounts dForms already knows (by workspace name, a
 *     member's email or a form's name), only those `enter` would take. Named
 *     by the identity service's workspace id, the id the web uses too.
 *   - `enter`: either id. A workspace of the person's own is entered as that
 *     member. A membership there that is not active (disabled, removed or an
 *     invitation) is never replaced: MEMBERSHIP_NOT_ACTIVE. Otherwise the
 *     person acts as the `admin` row `grantStaffAccess` mints or finds, with
 *     `access_grant = 'staff'`, exactly as the web does. Every entry is
 *     logged as a staff call.
 *
 * The connection is rebuilt on every request, so this exists only while the
 * request's token proves the person staff.
 */
function staffAccessFor(
  db: Db,
  person: Person,
  tokenEmail: string | null,
  label: string,
  own: McpCaller[],
  log: (line: string) => void,
): McpStaffAccess {
  return {
    async search(query, limit) {
      // This door holds no bearer to ask the identity service whether a hit
      // still exists there (docs/adr/0004): what it filters is what this
      // database knows. A local-only or parked (`legacy:`) account is never a
      // hit, so a workspace the cleanup script parked as gone upstream
      // (`apps/api/src/cli/ghost-workspaces.ts`) is never offered, and
      // `grantableAccount` refuses it on entry.
      const hits = await searchProjectedAccounts(db, query.trim().toLowerCase(), { limit });
      const out: StaffWorkspaceHit[] = [];
      for (const hit of hits) {
        const account = await grantableAccount(db, hit.id);
        if (!account) continue;
        // The person's own workspaces are told apart by `localId` (the tool lists them as members).
        out.push({
          id: account.workspaceId,
          localId: account.id,
          name: account.name,
          accountName: null,
          role: 'admin',
          access: 'staff',
          matchedOn: hit.hint?.kind === 'email' ? 'member_email' : hit.hint?.kind === 'form' ? 'form_name' : 'name',
        });
      }
      return out.slice(0, limit);
    },

    async enter(workspaceId) {
      const raw = workspaceId.trim();
      const id = UUID_SHAPED.test(raw) ? raw.toLowerCase() : raw;
      const account = await grantableAccount(db, id);
      if (!account) return null;
      // Named by the identity service's id, but a workspace of their own: as that member.
      const mine = own.find((w) => w.accountId === account.id);
      if (mine) return mine;
      return enterThroughStaffGrant(db, person, tokenEmail, label, account, log, 'mcp');
    },
  };
}

/**
 * Staff entry into `account`, where the person is not acting as an active
 * member of their own: shared by the MCP door (`staffAccessFor(...).enter`,
 * channel `mcp`) and the internal tool routes (`internalRouteStaffConnection`,
 * channel `dapti`), so both apply one rule. A membership of the person's own
 * there that is not active is never replaced (MEMBERSHIP_NOT_ACTIVE).
 * Otherwise the person acts as the active `admin` grant row, reused or minted
 * by `grantStaffAccess`, and the entry is logged as `mcp.staff_access` with
 * the channel it came through.
 */
async function enterThroughStaffGrant(
  db: Db,
  person: Person,
  tokenEmail: string | null,
  label: string,
  account: GrantableAccount,
  log: (line: string) => void,
  channel: 'mcp' | 'dapti',
): Promise<McpCaller> {
  const held = await db.get<{ id: string; status: string; access_grant: string | null }>(
    sql`SELECT id, status, access_grant FROM member WHERE account_id = ${account.id} AND external_id = ${person.id} LIMIT 1`,
  );
  // A membership of the person's own that is not active stays as it is:
  // a member the owner disabled stays disabled, an invitation stays one.
  if (held && held.access_grant === null) throw membershipNotActive();
  let memberId: string;
  let granted = false;
  if (held && held.status === 'active' && held.access_grant === 'staff') {
    memberId = held.id;
  } else {
    try {
      ({ memberId } = await grantStaffAccess(
        db,
        { externalId: person.id, email: tokenEmail ?? person.email, displayName: null },
        { workspaceId: account.workspaceId, workspaceName: account.name, iamAccountId: account.iamAccountId },
      ));
    } catch (error) {
      // A membership appeared between the read above and the grant.
      if (error instanceof StaffGrantRefused) throw membershipNotActive();
      throw error;
    }
    granted = true;
  }
  log(
    JSON.stringify({
      msg: 'mcp.staff_access',
      channel,
      via: 'staff_grant',
      personId: person.id,
      accountId: account.id,
      memberId,
      workspaceId: account.workspaceId,
      granted,
    }),
  );
  return memberCaller(
    person,
    label,
    { accountId: account.id, accountName: account.name, memberId, role: 'admin' },
    'staff',
    channel === 'dapti' ? 'dapti' : undefined,
  );
}

export function reqOf(caller: McpCaller): ReqLike {
  const ctx = caller.context as ApiCallerContext | undefined;
  if (!ctx?.req) throw new Error('MCP caller without a request context');
  return ctx.req;
}

/** A Nest HTTP error as the port's `BackendError`; anything else is rethrown as is. */
export function toBackendError(error: unknown): unknown {
  if (!(error instanceof HttpException)) return error;
  const status = error.getStatus();
  const body = error.getResponse();
  const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const code = typeof record.error === 'string' ? record.error : status === 404 ? 'NOT_FOUND' : 'ERROR';
  const message = typeof record.message === 'string' ? record.message : error.message;
  const issues = Array.isArray(record.issues)
    ? (record.issues as Array<Record<string, unknown>>).map((i) => ({
        path: String(i.path ?? ''),
        message: String(i.message ?? ''),
        code: String(i.code ?? ''),
      }))
    : [];
  const details: Record<string, unknown> = {};
  if (typeof record.updatedAt === 'number') details.updatedAt = record.updatedAt;
  if (typeof record.retryAfterSec === 'number') details.retryAfterSec = record.retryAfterSec;
  if (typeof record.integrationsUrl === 'string') details.integrationsUrl = record.integrationsUrl;
  if (typeof record.unavailable === 'boolean') details.unavailable = record.unavailable;
  return new BackendError(status, code, message, issues, details);
}

/** Run a handler call, turning its HTTP errors into the port's. */
export async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toBackendError(error);
  }
}

type FormViewLike = {
  id: string;
  name: string;
  slug: string;
  folderId?: string | null;
  hasDraft?: boolean;
  draftConfig?: unknown;
  config?: unknown;
  publishedAt?: number | null;
  previousPublishedAt?: number | null;
  createdAt: number;
  updatedAt: number;
  publicUrl: string | null;
  editorUrl: string | null;
};

function listItemOf(f: FormViewLike): FormListItem {
  return {
    id: f.id,
    name: f.name,
    slug: f.slug,
    folderId: f.folderId ?? null,
    hasDraft: f.hasDraft ?? f.draftConfig != null,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    publicUrl: f.publicUrl,
    editorUrl: f.editorUrl,
  };
}

export function detailOf(f: FormViewLike): FormDetail {
  return {
    ...listItemOf(f),
    config: f.config ?? null,
    draftConfig: f.draftConfig ?? null,
    publishedAt: f.publishedAt ?? null,
    previousPublishedAt: f.previousPublishedAt ?? null,
  };
}

export class ApiFormsBackend implements CoreFormsBackend {
  constructor(
    private readonly db: Db,
    private readonly handlers: () => McpHandlers,
  ) {}

  whoami(caller: McpCaller): Promise<WhoAmI> {
    return run(async () => {
      const me = await this.handlers().forms.me(reqOf(caller));
      if (!me) {
        // In the terms of the credential: a signed-in person has no key to replace.
        if (caller.personId) throw new BackendError(401, 'MEMBER_NOT_ACTIVE', 'You are no longer an active member of this workspace.');
        throw new BackendError(401, 'INVALID_API_KEY', 'This API key is not valid.');
      }
      return {
        accountId: me.accountId,
        accountName: me.accountName,
        accountCode: me.accountCode,
        memberId: me.memberId,
        displayName: me.displayName,
        email: me.email,
        role: me.role,
        status: me.status,
        timezone: me.timezone,
        locale: me.locale ?? null,
      };
    });
  }

  /**
   * The member's dForms language and the playbooks this person opened, as the
   * in-app gallery keys them (per person, `announcementUserKey`; ADR 0006).
   * Read only: the MCP never marks a playbook opened.
   */
  playbookState(caller: McpCaller): Promise<PlaybookReaderState> {
    return run(async () => {
      const [locale, userId] = await Promise.all([
        getMemberLocale(this.db, caller.accountId, caller.memberId),
        announcementUserKey(this.db, caller.accountId, caller.memberId),
      ]);
      const rows = await listPlaybookStates(this.db, userId);
      return { locale, opened: rows.filter((r) => r.playbookSlug !== PLAYBOOK_GALLERY_SLUG).map((r) => r.playbookSlug) };
    });
  }

  listForms(caller: McpCaller, query: ListFormsQuery = {}): Promise<FormListItem[]> {
    return run(async () => {
      // In parallel: the counts are only used once the route has resolved the
      // caller (it throws otherwise), and they read the same workspace.
      const [forms, creators] = await Promise.all([
        this.handlers().forms.listForms(reqOf(caller), {
          ...(query.counts ? { counts: '1' } : {}),
          ...(query.from !== undefined ? { from: query.from } : {}),
          ...(query.to !== undefined ? { to: query.to } : {}),
          ...(query.timeZone !== undefined ? { tz: query.timeZone } : {}),
          ...(query.sort === 'responses' ? { sort: 'responses' } : {}),
        }),
        listFormCreators(this.db, caller.accountId),
      ]);
      return forms.map((f) => {
        const responses = (f as { responses?: FormResponseCountsView }).responses;
        return {
          ...listItemOf(f),
          // The route counts the live steps of each form already (FormSummary).
          liveStepCount: (f as { liveStepCount?: number }).liveStepCount ?? null,
          createdBy: creators.get(f.id) ?? null,
          ...(responses ? { responses } : {}),
        };
      });
    });
  }

  getForm(caller: McpCaller, formId: string): Promise<FormDetail> {
    return run(async () => detailOf(await this.handlers().forms.getForm(reqOf(caller), formId)));
  }

  createForm(caller: McpCaller, input: CreateFormInput): Promise<FormDetail> {
    return run(async () => {
      const out = await this.handlers().forms.createForm(reqOf(caller), input);
      // The route's own destination warnings. An MCP call is an agent, so a
      // provider that is not connected was refused already; what is left is a
      // spreadsheet entry with no sheet or no headed column yet.
      const warnings = (out as { warnings?: DestinationWarning[] }).warnings;
      return { ...detailOf(out), ...(warnings?.length ? { destinationWarnings: warnings } : {}) };
    });
  }

  updateForm(caller: McpCaller, formId: string, input: UpdateFormInput): Promise<FormDetail> {
    return run(async () => detailOf(await this.handlers().forms.updateForm(reqOf(caller), formId, input)));
  }

  publishForm(caller: McpCaller, formId: string, expectedUpdatedAt?: number): Promise<FormDetail> {
    return run(async () =>
      detailOf(
        await this.handlers().forms.publishForm(
          reqOf(caller),
          formId,
          expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt },
        ),
      ),
    );
  }

  revertForm(caller: McpCaller, formId: string): Promise<FormDetail> {
    return run(async () => detailOf(await this.handlers().forms.revertForm(reqOf(caller), formId)));
  }

  discardDraft(caller: McpCaller, formId: string, expectedUpdatedAt?: number): Promise<FormDetail> {
    return run(async () =>
      detailOf(
        await this.handlers().forms.discardDraft(
          reqOf(caller),
          formId,
          expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt },
        ),
      ),
    );
  }

  /**
   * A page through the submissions route (key resolution, account scope and
   * filters exactly as the table), then each response's answers rendered as
   * the owner reads them (`answerRows`), and a completed response's outcome
   * by the live config.
   */
  listResponses(caller: McpCaller, formId: string, query: ResponsesQuery): Promise<ResponsesPage> {
    return run(async () => {
      const page = await this.handlers().forms.formSubmissions(reqOf(caller), formId, {
        ...(query.status && query.status !== 'all' ? { status: query.status } : {}),
        ...(query.from !== undefined ? { from: query.from } : {}),
        ...(query.to !== undefined ? { to: query.to } : {}),
        limit: String(query.limit),
        offset: String(query.offset),
      });
      // The route above already proved the form is this caller's.
      const form = await getFormById(this.db, caller.accountId, formId);
      const config = (form?.config ?? { version: 1, steps: [] }) as EngineConfig;
      return {
        items: page.items.map((s) => ({
          id: s.id,
          completedAt: s.completedAt ?? null,
          startedAt: s.startedAt ?? null,
          partialAt: s.partialAt ?? null,
          score: s.score ?? null,
          outcome: s.completedAt != null ? outcomeOf(config, s.score ?? null, (s.data ?? {}) as Answers) : null,
          answers: answerRows(config, (s.data ?? {}) as Answers),
        })),
        total: page.total,
        limit: page.limit,
        offset: page.offset,
      };
    });
  }

  formsAnalytics(caller: McpCaller, query: FormsScopeQuery & AnalyticsQuery): Promise<FormsAnalyticsResponse> {
    return run(() =>
      this.handlers().analytics.formsAnalytics(
        reqOf(caller),
        query.formIds?.join(','),
        query.folderId,
        query.from,
        query.to,
        query.timeZone,
        String(query.limit),
        String(query.offset),
      ),
    );
  }

  formAnalytics(caller: McpCaller, formId: string, query: AnalyticsQuery): Promise<FormAnalytics> {
    return run(async () => {
      const a = await this.handlers().analytics.formAnalytics(reqOf(caller), formId, query.from, query.to, query.timeZone);
      return {
        ...a,
        trends: a.trends ?? [],
        range: { from: a.range.from ?? null, to: a.range.to ?? null, timeZone: a.range.timeZone ?? 'UTC' },
      };
    });
  }
}
