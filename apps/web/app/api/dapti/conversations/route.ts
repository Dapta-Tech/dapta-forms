import {
  conversationsUrl,
  daptiHeaders,
  readConversationList,
} from '@/lib/dapti/history';
import { resolveDaptiCaller } from '@/lib/dapti/usage-route';

export const dynamic = 'force-dynamic';

/** How long the history may take before the panel says it could not load. */
const TIMEOUT_MS = 10_000;

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * The person's conversations with Dapti that were born in dForms, in this
 * workspace, for the history of the chat on the home. Off (404) unless the
 * deployment turned the chat on.
 */
export async function GET(req?: Request): Promise<Response> {
  const caller = await resolveDaptiCaller(req);
  if (caller instanceof Response) return caller;
  let res: Response;
  try {
    res = await fetch(conversationsUrl(caller), {
      headers: daptiHeaders(caller),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return fail(502, 'DAPTI_UNAVAILABLE');
  }
  if (!res.ok) return fail(res.status === 401 ? 401 : 502, 'DAPTI_UNAVAILABLE');
  const conversations = readConversationList(await res.json().catch(() => null));
  return Response.json({ conversations }, { headers: { 'cache-control': 'no-store' } });
}
