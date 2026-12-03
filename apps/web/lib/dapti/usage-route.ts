import 'server-only';
import { hostFetch } from '@/lib/auth-session';
import type { Me } from '@/lib/admin-api';
import { daptiChatConfig, type DaptiChatConfig } from './config';
import { daptiAccessToken } from './usage-server';

/**
 * What the chat's routes under `/api/dapti/*` share: the JSON-only rule for a
 * write (a cross-site form post cannot send that type without a preflight
 * these routes never answer), and who and where the caller is, decided on the
 * server exactly as the stream route does. One resolver for the allowance
 * routes and the history ones, so they all answer the same when there is no
 * caller.
 */

export function daptiFail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

export function daptiJson(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

/** A 415 for a write that is not JSON, else null. */
export function requireJsonBody(req: Request): Response | null {
  return (req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')
    ? null
    : daptiFail(415, 'UNSUPPORTED_MEDIA_TYPE');
}

/** Who is asking and where, as Dapti needs it. */
export interface DaptiCaller {
  config: DaptiChatConfig;
  /** The person's IAM token; null for the local dev provider, which has none. */
  accessToken: string | null;
  /** The identity service's workspace id (`/v1/me` `daptaWorkspaceId`), never the local account id. */
  workspaceId: string;
}

/**
 * The caller, or the response to give when there is none: 404 with the chat
 * off, 502 when the dForms API cannot be reached or fails, 503 for a
 * workspace with no Dapta workspace.
 */
export async function resolveDaptiCaller(): Promise<DaptiCaller | Response> {
  const config = daptiChatConfig();
  if (!config) return daptiFail(404, 'NOT_FOUND');
  // `/v1/me` first: an expired session is refreshed here, so the token read
  // after it is the fresh one.
  const meRes = await hostFetch('/v1/me').catch(() => null);
  if (!meRes?.ok) return daptiFail(502, 'DAPTI_UNAVAILABLE');
  const me = (await meRes.json().catch(() => null)) as Me | null;
  const workspaceId = me?.daptaWorkspaceId;
  if (!workspaceId) return daptiFail(503, 'DAPTI_UNAVAILABLE');
  return { config, accessToken: await daptiAccessToken(), workspaceId };
}
