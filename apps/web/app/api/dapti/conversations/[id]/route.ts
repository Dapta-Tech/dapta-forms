import {
  CONVERSATION_ID,
  conversationUrl,
  conversationsUrl,
  daptiHeaders,
  readConversationList,
} from '@/lib/dapti/history';
import { readConversationMessages, type DaptiResumedConversation } from '@/lib/dapti/resume';
import { resolveDaptiCaller } from '@/lib/dapti/usage-route';

export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 10_000;

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * The messages of one of the person's dForms conversations, to resume it in
 * the chat: the text, and for each answer its tool steps, the forms it showed
 * in the preview, its files and its reports (`lib/dapti/resume.ts`). Tool
 * inputs, outputs, costs and reasoning stay here. Only a conversation the
 * dForms history lists can be opened: one born in Dapta's own app stays
 * there, even when its id is known.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!CONVERSATION_ID.test(id)) return fail(400, 'BAD_REQUEST');
  const caller = await resolveDaptiCaller(req);
  if (caller instanceof Response) return caller;
  const init = { headers: daptiHeaders(caller), cache: 'no-store' as const, signal: AbortSignal.timeout(TIMEOUT_MS) };
  try {
    const listRes = await fetch(conversationsUrl(caller), init);
    if (!listRes.ok) return fail(listRes.status === 401 ? 401 : 502, 'DAPTI_UNAVAILABLE');
    const listed = readConversationList(await listRes.json().catch(() => null));
    if (!listed.some((row) => row.conversationId === id)) return fail(404, 'NOT_FOUND');

    const res = await fetch(conversationUrl(caller, id), init);
    if (res.status === 404) return fail(404, 'NOT_FOUND');
    if (!res.ok) return fail(res.status === 401 ? 401 : 502, 'DAPTI_UNAVAILABLE');
    const body: DaptiResumedConversation = {
      conversationId: id,
      messages: readConversationMessages(await res.json().catch(() => null)),
    };
    return Response.json(body, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return fail(502, 'DAPTI_UNAVAILABLE');
  }
}
