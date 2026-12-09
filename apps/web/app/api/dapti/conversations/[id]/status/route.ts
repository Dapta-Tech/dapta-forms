import { CONVERSATION_ID, conversationStatusUrl, daptiHeaders } from '@/lib/dapti/history';
import { daptiFail, daptiJson, resolveDaptiCaller } from '@/lib/dapti/usage-route';

export const dynamic = 'force-dynamic';

/** Short: the chat only asks it once, before deciding whether to wait. */
const TIMEOUT_MS = 5_000;

/** What the browser gets: whether Dapti is running (or finishing) a turn of the conversation. */
interface DaptiConversationStatus {
  conversationId: string;
  streaming: boolean;
  /** `streaming`, `completing`, or null when no turn runs. */
  status: 'streaming' | 'completing' | null;
}

/**
 * Whether Dapti is still running a turn of one of the person's conversations,
 * for a conversation opened from the history that ends on a question with no
 * stored answer: the chat waits for the reply instead of saying there is
 * none. Same caller, token and surface key as every chat route; the browser
 * never talks to Dapti. Only a yes or no leaves the route: Dapti checks the
 * conversation belongs to the workspace, and one it does not know (or a
 * failure) reads as nothing running, never as an error the chat must show.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  if (!CONVERSATION_ID.test(id)) return daptiFail(400, 'BAD_REQUEST');
  const caller = await resolveDaptiCaller(req);
  if (caller instanceof Response) return caller;
  const idle: DaptiConversationStatus = { conversationId: id, streaming: false, status: null };
  try {
    const res = await fetch(conversationStatusUrl(caller, id), {
      headers: daptiHeaders(caller),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401) return daptiFail(401, 'DAPTI_UNAVAILABLE');
    if (!res.ok) return daptiJson(idle);
    const body = (await res.json().catch(() => null)) as { streaming?: unknown; status?: unknown } | null;
    const status = body?.status === 'streaming' || body?.status === 'completing' ? body.status : null;
    return daptiJson({ conversationId: id, streaming: body?.streaming === true || status !== null, status } satisfies DaptiConversationStatus);
  } catch {
    return daptiJson(idle);
  }
}
