import { hostFetch } from '@/lib/auth-session';
import type { FormDetail } from '@/lib/admin-api';
import { daptiChatConfig } from '@/lib/dapti/config';
import type { DaptiPreviewForm } from '@/lib/dapti/preview-form';

export const dynamic = 'force-dynamic';

const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

/**
 * The form a chat turn just wrote, as the builder would open it (the pending
 * draft, else the live config), read with the person's own session. The chat
 * posts it into the same `/preview` frame the builder uses. Off (404) unless
 * the deployment turned the chat on.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  if (!daptiChatConfig()) return fail(404, 'NOT_FOUND');
  const { id } = await params;
  if (!FORM_ID.test(id)) return fail(400, 'BAD_REQUEST');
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
    updatedAt: form.updatedAt,
  };
  return Response.json(body, { headers: { 'cache-control': 'no-store' } });
}
