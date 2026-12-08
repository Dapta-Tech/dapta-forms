import { hostFetch } from '@/lib/auth-session';
import { daptiChatConfig } from '@/lib/dapti/config';
import { daptiFail, daptiJson, requireJsonBody, resolveDaptiCaller } from '@/lib/dapti/usage-route';

export const dynamic = 'force-dynamic';

/**
 * The chat showed its memory note ("Dapti remembers your name..."): store it
 * against the person, so it never shows again, in any workspace or browser.
 * Not without a Dapta workspace: the home never shows the note there, so it
 * is not stored as seen either.
 */
export async function POST(req: Request): Promise<Response> {
  if (!daptiChatConfig()) return daptiFail(404, 'NOT_FOUND');
  const notJson = requireJsonBody(req);
  if (notJson) return notJson;
  const caller = await resolveDaptiCaller(req);
  if (caller instanceof Response) return caller;
  const res = await hostFetch('/v1/me/notices/dapti-memory', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  await res.body?.cancel().catch(() => undefined);
  return res.ok ? daptiJson({ ok: true }) : daptiFail(502, 'NOT_STORED');
}
