import { randomUUID } from 'node:crypto';
import { Body, Controller, Get, Header, HttpCode, HttpException, Inject, Param, Post, Req } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { z } from 'zod';
import { getAccountByExternalId, sql, type Db } from '@quill/db';
import { findTool, parseToolArgs, type McpCall, type McpConnection } from '@quill/mcp';
import { header, type ReqLike } from './auth.provider';
import { DAPTI_SERVICE_TOKEN_HEADER, daptiManifest, type DaptiManifest, type DaptiToolGateway } from './dapti-tools';
import { internalRouteConnection } from './mcp.backend';
import { McpController } from './mcp.controller';
import { upstreamWorkspaceIdOf } from './staff';
import { DAPTI_TOOL_GATEWAY, DB } from './tokens';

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
  /** Who the call acts as, already verified by the caller: never taken from `args`. */
  scope: z.object({ iam_user_id: scopeId, iam_workspace_id: scopeId }),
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
 *     (`scope.iam_workspace_id`), and answer the tool result unchanged.
 *
 * With the gateway off (no `DAPTI_SERVICE_KEY`) both answer the 404 of a route
 * that does not exist, before reading anything else. So does a request from
 * outside the cluster: a path not spelled exactly in lowercase, or one carrying
 * `x-amzn-trace-id` (a load balancer forwarded it). On, the service key is
 * checked first (401), then the tool (404), the body (400), the workspace
 * (404) and the person's ACTIVE membership there (403). A staff access grant
 * is not a membership: this route never acts through one.
 *
 * The call runs through the MCP endpoint's own `FormsMcpServer.execute`, so it
 * takes the same write bucket as the person's MCP connection (per member), the
 * same 20 s timeout, the same handlers and the same audit line, marked
 * `channel: "dapti"`. The member is re-read on every handler call
 * (`AuthService.resolveHost`), and a form created here records
 * `created_via = 'chat'`.
 */
@Controller('internal/dapti')
export class DaptiToolsController {
  constructor(
    @Inject(DAPTI_TOOL_GATEWAY) private readonly gateway: DaptiToolGateway,
    @Inject(DB) private readonly db: Db,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
  ) {}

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

    const credential = await this.connectionFor(scope.iam_user_id, scope.iam_workspace_id);

    // The workspace is the pinned one. A `workspace_id` in the arguments is
    // dropped before the tool sees it, whatever it names.
    const { workspace_id: _ignored, ...rest } = parsed.data.args ?? {};
    const args = parseToolArgs(def, rest);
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
   * The person as an MCP connection with exactly one workspace, the pinned
   * one, acting as their active member there. Built from this database on
   * every call: the workspace by its identity-service id (`external_id`,
   * never a local-only account), the member by the person's id there.
   */
  private async connectionFor(iamUserId: string, iamWorkspaceId: string): Promise<McpConnection> {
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
    if (!member) throw notAMember();
    return internalRouteConnection(
      { id: iamUserId, email: member.email ?? null },
      { accountId: account.id, accountName: account.name, memberId: member.id, role: member.role },
    );
  }
}
