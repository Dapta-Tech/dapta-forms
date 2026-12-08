import { daptiFail, daptiJson, requireJsonBody, resolveDaptiCaller } from '@/lib/dapti/usage-route';
import { callDaptiUsage } from '@/lib/dapti/usage-server';

export const dynamic = 'force-dynamic';

/**
 * The person says yes to Dapta credits once their free messages run out.
 * Dapti stores it once per person; from then on it uses credits on its own.
 * `{ ok: true }` once stored.
 */
export async function POST(req: Request): Promise<Response> {
  const notJson = requireJsonBody(req);
  if (notJson) return notJson;
  const caller = await resolveDaptiCaller(req);
  if (caller instanceof Response) return caller;
  const res = await callDaptiUsage({ ...caller, call: 'credits-consent' });
  await res?.body?.cancel().catch(() => undefined);
  if (!res?.ok) return daptiFail(502, 'DAPTI_UNAVAILABLE');
  return daptiJson({ ok: true });
}
