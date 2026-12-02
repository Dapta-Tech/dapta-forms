import 'server-only';
import { hostFetch } from '@/lib/auth-session';
import type { Me } from '@/lib/admin-api';
import { daptiChatConfig, type DaptiChatConfig } from './config';
import { daptiAccessToken } from './usage-server';

/**
 * What the allowance routes under `/api/dapti/*` share: the JSON-only rule for
 * a write (a cross-site form post cannot send that type without a preflight
 * these routes never answer), and who and where the caller is, decided on the
 * server exactly as the stream route does.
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

export interface DaptiCaller {
  config: DaptiChatConfig;
  accessToken: string | null;
  workspaceId: string;
}

/** The caller, or the response to give when there is none (chat off, no Dapta workspace). */
export async function resolveDaptiCaller(): Promise<DaptiCaller | Response> {
  const config = daptiChatConfig();
  if (!config) return daptiFail(404, 'NOT_FOUND');
  const meRes = await hostFetch('/v1/me');
  if (!meRes.ok) return daptiFail(502, 'DAPTI_UNAVAILABLE');
  const me = (await meRes.json().catch(() => null)) as Me | null;
  const workspaceId = me?.daptaWorkspaceId;
  if (!workspaceId) return daptiFail(503, 'DAPTI_UNAVAILABLE');
  // Read after `/v1/me`: a session refreshed by that call carries the new token.
  return { config, accessToken: await daptiAccessToken(), workspaceId };
}
