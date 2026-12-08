import { hostFetch } from '@/lib/auth-session';
import type { Me } from '@/lib/admin-api';

export const dynamic = 'force-dynamic';

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * The workspace dForms is on right now, as the shared cookie names it:
 * `{ accountId, name }`. A tab compares it with the workspace its page was
 * drawn for when it comes back into view, so a switch made in another tab is
 * seen before the next chat message, not after it. Read with the person's
 * own session; nothing else of `/v1/me` leaves the server.
 */
export async function GET(): Promise<Response> {
  const res = await hostFetch('/v1/me').catch(() => null);
  if (!res?.ok) return fail(res?.status === 401 ? 401 : 502, 'UNAVAILABLE');
  const me = (await res.json().catch(() => null)) as Me | null;
  if (!me?.accountId) return fail(502, 'UNAVAILABLE');
  return Response.json({ accountId: me.accountId, name: me.accountName ?? '' }, { headers: { 'cache-control': 'no-store' } });
}
