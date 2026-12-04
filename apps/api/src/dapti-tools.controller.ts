import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, Header, HttpCode, HttpException, Inject, Param, Post, Req } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { z } from 'zod';
import type { ServerEnv } from '@quill/config/env';
import { getAccountByExternalId, sql, type Db } from '@quill/db';
import { BackendError, findTool, parseToolArgs, type McpCall, type McpConnection } from '@quill/mcp';
import { header, type ReqLike } from './auth.provider';
import { DAPTI_SERVICE_TOKEN_HEADER, daptiManifest, type DaptiManifest, type DaptiToolGateway } from './dapti-tools';
import { defaultStaffLog, heldEmailOf, internalRouteConnection, internalRouteStaffConnection } from './mcp.backend';
import { McpController } from './mcp.controller';
import { isStaffEmail, upstreamWorkspaceIdOf } from './staff';
import { DAPTI_TOOL_GATEWAY, DB, ENV } from './tokens';

/** The routes' own errors, in one shape: `{ error: { code, message } }`. */
function refuse(status: 400 | 401 | 403 | 404, code: string, message: string): HttpException {
  return new HttpException({ error: { code, message } }, status);
}

const unauthorized = () => refuse(401, 'UNAUTHORIZED', 'Missing or invalid service token.');
const notFound = () => refuse(404, 'NOT_FOUND', 'Unknown workspace or tool.');
const notAMember = () => refuse(403, 'NOT_A_MEMBER', 'The user is not an active member of this workspace.');
const badRequest = () => refuse(400, 'BAD_REQUEST', 'Body failed validation.');

const scopeId = z.string().trim().min(1).max(128);

/** `POST /internal/dapti/tools/:name`. Unknown keys are dropped. */
const callBodySchema = z.object({
  /** The tool's arguments. Any `workspace_id` in them is ignored. */
  args: z.record(z.unknown()).optional(),
  /**
   * Who the call acts as, already verified by the caller: never taken from
   * `args`. `iam_user_email` is the email of the caller's verified identity
   * token, the only thing staff is judged on (`isStaffEmail`); any other key,
   * a boolean staff flag included, is dropped.
   */
  scope: z.object({ iam_user_id: scopeId, iam_workspace_id: scopeId, iam_user_email: z.string().trim().max(320).optional() }),
  /** The caller's trace id, reused as the audit line's request id when it is a short safe token. */
  trace_id: z.string().max(256).nullable().optional(),
});

/** Ids are stored lowercase UUIDs; an upper-case copy names the same workspace. */
const UUID_SHAPED = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A request id the audit line can carry as is (the MCP endpoint's rule for `x-request-id`). */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{8,64}$/;

/**
 * The only spellings of these routes this service answers: lowercase, as the
 * in-cluster caller sends them. Express matches routes ignoring case, so
 * without this `/INTERNAL/dapti/tools` would reach the handler while an edge
 * rule that hides `/internal` (case-sensitive) lets it through.
 */
const IN_CLUSTER_PATH = /^\/internal\/dapti\/tools(?:\/[^/]+)?\/?$/;

/**
 * Set by an AWS load balancer on every request it forwards. A call through the
 * cluster's own Service never carries it, so its presence means the request
 * came from outside, whatever the ingress rules say.
 */
const LOAD_BALANCER_TRACE_HEADER = 'x-amzn-trace-id';

type InternalReq = ReqLike & { method?: string; url?: string; originalUrl?: string };

/** The answer of a route that does not exist, word for word as Nest gives it. */
function noSuchRoute(req: { method?: string; url?: string }): HttpException {
  const path = (req.url ?? '').split('?')[0];
  return new HttpException({ message: `Cannot ${req.method ?? 'GET'} ${path}`, error: 'Not Found', statusCode: 404 }, 404);
}

/**
 * `/internal/dapti/*`: the MCP tools for an in-app assistant that calls them
 * server to server (see `dapti-tools.ts` for the port, and why).
 *
 *   - `GET  /internal/dapti/tools`: the manifest (every tool of the catalog,
 *     its input schema, annotations and how the assistant classes it).
 *   - `POST /internal/dapti/tools/:name`: run one tool as the active member
 *     the person (`scope.iam_user_id`) holds in the workspace
 *     (`scope.iam_workspace_id`), or, for staff of the deployment, through a
 *     staff access grant there, and answer the tool result unchanged.
 *
 * With the gateway off (no `DAPTI_SERVICE_KEY`) both answer the 404 of a route
 * that does not exist, before reading anything else. So does a request from
 * outside the cluster: a path not spelled exactly in lowercase, or one carrying
 * `x-amzn-trace-id` (a load balancer forwarded it). On, the service key is
 * checked first (401), then the tool (404), the body (400), the workspace
 * (404) and who the person is there (403):
 *
 *   1. An ACTIVE membership of their own (`access_grant IS NULL`) always
 *      wins, staff or not: the call acts as that member.
 *   2. Otherwise, staff of the deployment (`scope.iam_user_email` on one of
 *      `IAM_STAFF_DOMAINS`, judged on every call, never a flag) enter
 *      exactly as over the MCP door (docs/adr/0004 and 0007): only a
 *      workspace the identity service owns and the projection confirmed
 *      (else 404), never over a membership of their own that is not active
 *      (403), as the `admin` grant row (`access_grant = 'staff'`) reused or
 *      minted. Like the MCP door's `staff.enter`, the grant is entered only
 *      when a tool that acts in a workspace runs, after its arguments
 *      parsed: a tool that acts in no workspace, or invalid arguments, write
 *      no row and log nothing. The entry is logged as `mcp.staff_access`
 *      with `channel: "dapti"`, every such call's audit line says
 *      `via: "staff_grant"`, and the row carries the email dForms already
 *      holds for the person, never the scope's.
 *   3. Anyone else: 403 `NOT_A_MEMBER`.
 *
 * The call runs through the MCP endpoint's own `FormsMcpServer.execute`, so it
 * takes the same write bucket as the person's MCP connection (per member, the
 * grant row for staff), the same 20 s timeout, the same handlers and the same
 * audit line, marked `channel: "dapti"`. The member is re-read on every
 * handler call (`AuthService.resolveHost`), and a form created here records
 * `created_via = 'chat'`.
 */
@Controller('internal/dapti')
export class DaptiToolsController {
  constructor(
    @Inject(DAPTI_TOOL_GATEWAY) private readonly gateway: DaptiToolGateway,
    @Inject(DB) private readonly db: Db,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(ENV) private readonly env: ServerEnv,
  ) {}

  /** Where a staff entry is logged (`mcp.staff_access`, one JSON line each). A field so specs can read it. */
  staffLogSink: (line: string) => void = defaultStaffLog;

  @Get('tools')
  @Header('Cache-Control', 'no-store')
  manifest(@Req() req: InternalReq): DaptiManifest {
    this.admit(req);
    return daptiManifest();
  }

  @Post('tools/:name')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async call(@Req() req: InternalReq, @Param('name') name: string, @Body() body: unknown) {
    this.admit(req);
    const def = findTool(name);
    if (!def) throw notFound();
    const parsed = callBodySchema.safeParse(body);
    if (!parsed.success) throw badRequest();
    const { scope, trace_id: traceId } = parsed.data;

    const { credential, pinned } = await this.connectionFor(scope.iam_user_id, scope.iam_workspace_id, scope.iam_user_email);

    // The workspace is the pinned one. A `workspace_id` in the arguments is
    // dropped before the tool sees it, whatever it names. A call to a tool
    // that acts in a workspace names the pinned one itself, by the identity
    // service's id the caller knows it by, member and staff alike: every
    // result (whoami included) echoes the id that was named, so the assistant
    // never sees the same workspace under a second id. A member's connection
    // answers to that id (its alias); staff act there only through a staff
    // grant, never used unless named, entered when that tool runs.
    const { workspace_id: _ignored, ...rest } = parsed.data.args ?? {};
    const named = def.workspace !== 'none' ? { ...rest, workspace_id: pinned } : rest;
    const args = parseToolArgs(def, named);
    if (!args.ok) return { isError: true, content: [{ type: 'text' as const, text: args.failure.render() }] };

    const call: McpCall = {
      requestId: traceId && SAFE_REQUEST_ID.test(traceId) ? traceId : randomUUID(),
      protocolVersion: 'internal',
      credential,
      client: { name: 'dapti' },
      channel: 'dapti',
    };
    return this.moduleRef.get(McpController, { strict: false }).server.execute(def, args.args, call);
  }

  /**
   * 404 with the gateway off, and 404 for a request that did not come from
   * inside the cluster (any path not spelled exactly in lowercase, or a
   * request a load balancer forwarded), before the key is read: these routes
   * must not exist from outside, whatever the ingress does. Then 401 without
   * the right key.
   */
  private admit(req: InternalReq): void {
    if (!this.gateway.enabled) throw noSuchRoute(req);
    const rawPath = (req.originalUrl ?? req.url ?? '').split('?')[0] ?? '';
    if (!IN_CLUSTER_PATH.test(rawPath)) throw noSuchRoute(req);
    if (header(req, LOAD_BALANCER_TRACE_HEADER) !== undefined) throw noSuchRoute(req);
    if (!this.gateway.authorize(header(req, DAPTI_SERVICE_TOKEN_HEADER))) throw unauthorized();
  }

  /**
   * The person as an MCP connection reaching exactly one workspace, the
   * pinned one: as their active member there or, for staff, through a staff
   * access grant entered when a tool acts there. `pinned` is the id a call
   * names it by: the identity service's (`external_id`, lower cased when
   * UUID shaped), which the member's connection answers to as its alias and
   * the staff entry accepts. Built from this database on every call: the
   * workspace by that id (never a local-only account), the member by the
   * person's id there. This route never projects an account.
   */
  private async connectionFor(
    iamUserId: string,
    iamWorkspaceId: string,
    iamUserEmail: string | undefined,
  ): Promise<{ credential: McpConnection; pinned: string }> {
    const workspaceId = UUID_SHAPED.test(iamWorkspaceId) ? iamWorkspaceId.toLowerCase() : iamWorkspaceId;
    if (!upstreamWorkspaceIdOf(workspaceId)) throw notFound();
    const account = await getAccountByExternalId(this.db, workspaceId);
    if (!account) throw notFound();
    const member = await this.db.get<{ id: string; role: string; email: string | null }>(
      sql`SELECT id, role, email FROM member
          WHERE account_id = ${account.id} AND external_id = ${iamUserId}
            AND status = 'active' AND access_grant IS NULL
          ORDER BY created_at ASC, id ASC LIMIT 1`,
    );
    if (!member) return { credential: await this.staffConnectionFor(iamUserId, account.id, iamUserEmail), pinned: workspaceId };
    const credential = internalRouteConnection(
      { id: iamUserId, email: member.email ?? null },
      { accountId: account.id, accountName: account.name, memberId: member.id, role: member.role, workspaceAlias: workspaceId },
      // Staff acting as a member of their own: results say so (`staff: true`), nothing more.
      { isStaff: Boolean(iamUserEmail && isStaffEmail(iamUserEmail, this.env.IAM_STAFF_DOMAINS)) },
    );
    return { credential, pinned: workspaceId };
  }

  /**
   * A person with no active membership in the workspace: staff enter through
   * the staff grant (the MCP door's own entry), anyone else is refused.
   * Judged on the verified email alone, again on every call, so a person who
   * stops being staff loses access on the next one. That email only judges:
   * the connection, and any grant row it mints, carry the email dForms
   * already holds for the person.
   */
  private async staffConnectionFor(iamUserId: string, accountId: string, iamUserEmail: string | undefined): Promise<McpConnection> {
    if (!iamUserEmail || !isStaffEmail(iamUserEmail, this.env.IAM_STAFF_DOMAINS)) throw notAMember();
    try {
      const connection = await internalRouteStaffConnection(
        this.db,
        { id: iamUserId, email: await heldEmailOf(this.db, iamUserId) },
        accountId,
        (line) => this.staffLogSink(line),
      );
      if (!connection) throw notFound();
      return connection;
    } catch (error) {
      // A membership of their own that is not active is never replaced by a grant.
      if (error instanceof BackendError && error.code === 'MEMBERSHIP_NOT_ACTIVE') throw notAMember();
      throw error;
    }
  }
}
