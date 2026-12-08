import { getSession } from '@/lib/auth-session';
import { daptiChatEnabled } from '@/lib/dapti/config';
import {
  cleanHandoffPrompt,
  daptaAppUrl,
  handoffCallerKey,
  handoffRateLimit,
  handoffUrl,
  storeHandoffPrompt,
} from '@/lib/dapti/handoff-server';
import { daptiFail, daptiJson, requireJsonBody } from '@/lib/dapti/usage-route';

export const dynamic = 'force-dynamic';

/**
 * "Do it with Dapti": `{ prompt }` in, `{ url }` out, a Dapta link that starts
 * Dapti there with the request already sent (`lib/dapti/handoff-server.ts`).
 * When the request could not be stored, `{ url, fallback: true }` with the
 * Dapta app alone: the browser opens it and copies the request.
 *
 * JSON only, for a signed-in person, at most 10 calls a minute each. Off
 * (404) where the chat is off or there is no Dapta app to open.
 */
export async function POST(req: Request): Promise<Response> {
  const notJson = requireJsonBody(req);
  if (notJson) return notJson;
  const app = daptaAppUrl();
  if (!daptiChatEnabled() || !app) return daptiFail(404, 'NOT_FOUND');
  const session = await getSession();
  if (!session) return daptiFail(401, 'UNAUTHENTICATED');

  const body = (await req.json().catch(() => null)) as { prompt?: unknown } | null;
  const prompt = cleanHandoffPrompt(body?.prompt);
  if (!prompt) return daptiFail(400, 'INVALID_PROMPT');

  if (!handoffRateLimit.take(handoffCallerKey(session))) {
    return Response.json({ error: 'RATE_LIMITED' }, { status: 429, headers: { 'cache-control': 'no-store', 'retry-after': '60' } });
  }

  const token = await storeHandoffPrompt(prompt);
  return token ? daptiJson({ url: handoffUrl(app, token) }) : daptiJson({ url: app.toString(), fallback: true });
}
