import { daptiFail, daptiJson, requireJsonBody, resolveDaptiCaller } from '@/lib/dapti/usage-route';
import { callDaptiUsage } from '@/lib/dapti/usage-server';

export const dynamic = 'force-dynamic';

/**
 * "What is Dapta?" on the limit screen: Dapti gives two extra free turns, the
 * first time of the day. `{ extraTurns: 2 }`, or `{ extraTurns: 0 }` once used.
 */
export async function POST(req: Request): Promise<Response> {
  const notJson = requireJsonBody(req);
  if (notJson) return notJson;
  const caller = await resolveDaptiCaller(req);
  if (caller instanceof Response) return caller;
  const res = await callDaptiUsage({ ...caller, call: 'what-is-dapta' });
  if (!res?.ok) {
    await res?.body?.cancel().catch(() => undefined);
    return daptiFail(502, 'DAPTI_UNAVAILABLE');
  }
  const body = (await res.json().catch(() => null)) as { extra_turns?: unknown } | null;
  const extra = typeof body?.extra_turns === 'number' && body.extra_turns > 0 ? Math.floor(body.extra_turns) : 0;
  return daptiJson({ extraTurns: extra });
}
