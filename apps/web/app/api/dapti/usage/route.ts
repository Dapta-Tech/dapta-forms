import type { NextRequest } from 'next/server';
import { usageFromJson } from '@/lib/dapti/usage';
import { daptiFail, daptiJson, resolveDaptiCaller } from '@/lib/dapti/usage-route';
import { callDaptiUsage, fillBalance } from '@/lib/dapti/usage-server';

export const dynamic = 'force-dynamic';

/**
 * The person's Dapti allowance today, for the chat's counter:
 * `{ usage: { mode, freeUsed, freeLimit, balance, billed?, exempt? } }`.
 *
 * `?balance=1` asks for the Dapta balance even on free messages: the screen
 * that offers credits needs it when Dapti could not read it. Off (404) unless
 * the deployment turned the chat on.
 */
export async function GET(req: NextRequest): Promise<Response> {
  const caller = await resolveDaptiCaller(req);
  if (caller instanceof Response) return caller;
  const res = await callDaptiUsage({ ...caller, call: 'usage' });
  if (!res?.ok) return daptiFail(502, 'DAPTI_UNAVAILABLE');
  const usage = usageFromJson(await res.json().catch(() => null));
  if (!usage) return daptiFail(502, 'DAPTI_UNAVAILABLE');
  // Never a balance for a person who is never billed (contract C5).
  const wantBalance = usage.billed !== false && (usage.mode === 'credits' || req.nextUrl.searchParams.get('balance') === '1');
  const balance = usage.balance === null && wantBalance ? await fillBalance(caller) : usage.balance;
  return daptiJson({ usage: { ...usage, balance } });
}
