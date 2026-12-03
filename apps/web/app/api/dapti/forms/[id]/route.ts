import { hostFetch } from '@/lib/auth-session';
import type { FormDetail, Me } from '@/lib/admin-api';
import { daptiChatConfig } from '@/lib/dapti/config';
import { requestWorkspacePin, workspaceChanged } from '@/lib/dapti/usage-route';
import type { DaptiPreviewForm } from '@/lib/dapti/preview-form';

export const dynamic = 'force-dynamic';

const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * The form a chat turn just wrote, as the builder would open it (the pending
 * draft, else the live config), read with the person's own session. With a
 * draft pending it also carries the live config, so the preview can open on
 * what the draft changed. The chat
 * posts it into the same `/preview` frame the builder uses. Off (404) unless
 * the deployment turned the chat on.
 *
 * A tab that pins its workspace gets 409 `WORKSPACE_CHANGED` when another tab
 * switched dForms: the form is not looked for in the other workspace, where
 * it would read as deleted.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!daptiChatConfig()) return fail(404, 'NOT_FOUND');
  const { id } = await params;
  if (!FORM_ID.test(id)) return fail(400, 'BAD_REQUEST');
  const pin = requestWorkspacePin(req);
  if (pin) {
    const meRes = await hostFetch('/v1/me').catch(() => null);
    if (!meRes?.ok) return fail(meRes?.status === 401 ? 401 : 502, 'UNAVAILABLE');
    const moved = workspaceChanged((await meRes.json().catch(() => null)) as Me | null, pin);
    if (moved) return moved;
  }
  const res = await hostFetch(`/v1/forms/${encodeURIComponent(id)}`).catch(() => null);
  if (!res) return fail(502, 'UNAVAILABLE');
  if (res.status === 404) return fail(404, 'NOT_FOUND');
  if (!res.ok) return fail(res.status === 401 ? 401 : 502, 'UNAVAILABLE');
  const form = (await res.json().catch(() => null)) as FormDetail | null;
  if (!form?.id || !form.config) return fail(502, 'UNAVAILABLE');
  const body: DaptiPreviewForm = {
    id: form.id,
    name: form.name,
    slug: form.slug,
    config: form.draftConfig ?? form.config,
    hasDraft: form.draftConfig != null,
    liveConfig: form.draftConfig != null ? form.config : null,
    updatedAt: form.updatedAt,
  };
  return Response.json(body, { headers: { 'cache-control': 'no-store' } });
}
