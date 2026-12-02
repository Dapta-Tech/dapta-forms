import {
  CONVERSATION_ID,
  conversationUrl,
  conversationsUrl,
  daptiHeaders,
  readConversationList,
  readConversationMessages,
  resolveDaptiCaller,
} from '@/lib/dapti/history';

export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 10_000;

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * The messages of one of the person's dForms conversations, to resume it in
 * the chat. Only a conversation the dForms history lists can be opened here:
 * one born in Dapta's own app stays there, even when its id is known.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!CONVERSATION_ID.test(id)) return fail(400, 'BAD_REQUEST');
  const caller = await resolveDaptiCaller();
  if ('status' in caller) return fail(caller.status, caller.status === 404 ? 'NOT_FOUND' : 'DAPTI_UNAVAILABLE');
  const init = { headers: daptiHeaders(caller), cache: 'no-store' as const, signal: AbortSignal.timeout(TIMEOUT_MS) };
  try {
    const listRes = await fetch(conversationsUrl(caller), init);
    if (!listRes.ok) return fail(listRes.status === 401 ? 401 : 502, 'DAPTI_UNAVAILABLE');
    const listed = readConversationList(await listRes.json().catch(() => null));
    if (!listed.some((row) => row.conversationId === id)) return fail(404, 'NOT_FOUND');

    const res = await fetch(conversationUrl(caller, id), init);
    if (res.status === 404) return fail(404, 'NOT_FOUND');
    if (!res.ok) return fail(res.status === 401 ? 401 : 502, 'DAPTI_UNAVAILABLE');
    const messages = readConversationMessages(await res.json().catch(() => null));
    return Response.json({ conversationId: id, messages }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return fail(502, 'DAPTI_UNAVAILABLE');
  }
}
