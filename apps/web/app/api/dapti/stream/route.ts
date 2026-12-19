import type { NextRequest } from 'next/server';
import { getSession, hostFetch } from '@/lib/auth-session';
import type { FormDetail, Me } from '@/lib/admin-api';
import { daptiChatConfig } from '@/lib/dapti/config';
import { daptiContextFor, safeTimeZone, type DaptiPage } from '@/lib/dapti/context';
import { guardDformsTurn } from '@/lib/dapti/surface-guard';
import { buildDaptiStreamRequest, isTooLongQuestion, parseDaptiChatInput } from '@/lib/dapti/upstream';
import { requestWorkspacePin, workspaceChanged } from '@/lib/dapti/usage-route';
import { DAPTI_NOT_IN_WORKSPACE, isNotInWorkspaceEvent } from '@/lib/dapti/workspace-pin';
import { whatIsDaptaRules } from '@/lib/dapti/usage';

export const dynamic = 'force-dynamic';

/**
 * One chat message to Dapti, streamed back as Dapti's own server-sent events.
 *
 * The browser only ever talks to this same-origin route. It sends the message
 * and the form it has open; everything else is decided here, on the server:
 * who the person is (their IAM token, from the httpOnly session cookie), which
 * workspace (the identity service's id, from `/v1/me`), the dForms surface key
 * and the `context_injection`. None of it is ever written into the response, so
 * the token and the key cannot reach the browser.
 *
 * The browser names the workspace its tab shows (`workspaceId`): when another
 * tab switched dForms since, the turn is refused with 409 `WORKSPACE_CHANGED`
 * and the workspace dForms is on now (`lib/dapti/workspace-pin.ts`).
 *
 * A question past `MAX_QUESTION_CHARS` answers 413 `TOO_LONG`.
 *
 * A workspace with no Dapta workspace behind it (a local-only account, or one
 * retired because the identity service no longer has it) answers 503
 * `DAPTI_NOT_IN_WORKSPACE`: Dapti cannot run there at all, and the chat says
 * so instead of "try again later". The same answer when Dapti itself refuses
 * the workspace: a 403 before the stream (the person is not a member), or a
 * turn whose only event is `error` with `workspace_not_found` or
 * `workspace_access_denied` (a workspace Dapta no longer knows, a ghost one).
 * Those codes never reach the browser.
 *
 * Off (404) unless the deployment turned the chat on (`lib/dapti/config.ts`).
 * Every failure to reach Dapti answers a JSON error, which the chat shows as
 * "Dapti is not available, keep going in the builder".
 */

/** How long Dapti may take to start answering before the turn counts as failed. */
const CONNECT_TIMEOUT_MS = 30_000;

function fail(status: number, error: string): Response {
  return Response.json({ error }, { status, headers: { 'cache-control': 'no-store' } });
}

/** What Dapti's own auth answers a person who is not a member of the workspace (`require_auth`). */
const NOT_A_MEMBER = 'User does not have access to this workspace';

/** Whether a 403 body from Dapti says the workspace is why: its code (`detail.error` or `error`) or its auth's member line. */
function isWorkspaceRefusal(text: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return false;
  }
  const b = body as { error?: unknown; detail?: unknown } | null;
  const detail = b?.detail;
  if (detail === NOT_A_MEMBER) return true;
  return isNotInWorkspaceEvent({ error: b?.error }) || (!!detail && typeof detail === 'object' && isNotInWorkspaceEvent({ error: (detail as { error?: unknown }).error }));
}

/** The status a person reads for the form: anything waiting to be published, or never live, is a draft. */
function formStatus(form: FormDetail): 'draft' | 'published' {
  const liveSteps = Array.isArray(form.config?.steps) ? form.config.steps.length : 0;
  return form.draftConfig || liveSteps === 0 ? 'draft' : 'published';
}

async function pageFor(formId: string | null): Promise<DaptiPage> {
  if (!formId) return { kind: 'home' };
  const res = await hostFetch(`/v1/forms/${encodeURIComponent(formId)}`).catch(() => null);
  if (!res?.ok) return { kind: 'home' };
  const form = (await res.json().catch(() => null)) as FormDetail | null;
  if (!form?.id) return { kind: 'home' };
  return { kind: 'form', id: form.id, name: form.name, status: formStatus(form) };
}

export async function POST(req: NextRequest): Promise<Response> {
  const config = daptiChatConfig();
  if (!config) return fail(404, 'NOT_FOUND');
  // A JSON body only: a cross-site form post cannot send this type without a
  // preflight this route never answers.
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return fail(415, 'UNSUPPORTED_MEDIA_TYPE');
  }
  const raw: unknown = await req.json().catch(() => null);
  // A question past the limit is refused for its length, not as a bad
  // request: the chat says why instead of "Dapti is not available".
  if (isTooLongQuestion(raw)) return fail(413, 'TOO_LONG');
  const input = parseDaptiChatInput(raw);
  if (!input) return fail(400, 'BAD_REQUEST');

  // Who and where, from the API with the person's own session (an expired one
  // is refreshed once, as every server action does).
  const meRes = await hostFetch('/v1/me');
  if (!meRes.ok) return fail(502, 'DAPTI_UNAVAILABLE');
  const me = (await meRes.json().catch(() => null)) as Me | null;
  // An unreadable answer says nothing about the workspace: not "not here".
  if (!me) return fail(502, 'DAPTI_UNAVAILABLE');
  // The tab's workspace, not only the shared cookie's: a turn sent from a tab
  // that another tab moved to another workspace is refused, naming that one,
  // before anything is read or written there.
  const moved = workspaceChanged(me, input.workspaceId ?? requestWorkspacePin(req));
  if (moved) return moved;
  const workspaceId = me?.daptaWorkspaceId;
  if (!workspaceId) return fail(503, DAPTI_NOT_IN_WORKSPACE);

  // Times follow the workspace zone, as the admin pages do. The browser's zone
  // stands in only for a workspace that never set one.
  const workspaceZone = safeTimeZone(me?.timezone);
  const page = await pageFor(input.formId);
  const session = await getSession();
  const request = buildDaptiStreamRequest({
    config,
    accessToken: session?.provider === 'workos' ? session.accessToken : null,
    workspaceId,
    input: { ...input, timezone: workspaceZone ?? input.timezone },
    context: daptiContextFor(page, input.whatIsDapta ? whatIsDaptaRules(input.whatIsDapta) : [], workspaceZone, input.onboarding ?? null, input.suggestion ?? null, input.device ?? null),
  });

  // The browser leaving cancels the turn upstream; a Dapti that never starts
  // answering is given up on. The timer stops once the first event arrives:
  // the answer itself may stream for minutes.
  const upstreamAbort = new AbortController();
  const onClientGone = () => upstreamAbort.abort();
  req.signal.addEventListener('abort', onClientGone, { once: true });
  const timer = setTimeout(() => upstreamAbort.abort(), CONNECT_TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(request.url, { ...request.init, cache: 'no-store', signal: upstreamAbort.signal });
  } catch {
    clearTimeout(timer);
    return fail(502, 'DAPTI_UNAVAILABLE');
  }
  if (!upstream.ok || !upstream.body) {
    clearTimeout(timer);
    // A 403 counts only when it says the workspace is the reason: any other
    // (a key, a firewall) stays "not available right now", with Try again.
    const refused = upstream.status === 403 && isWorkspaceRefusal(await upstream.text().catch(() => ''));
    await upstream.body?.cancel().catch(() => undefined);
    if (refused) return fail(503, DAPTI_NOT_IN_WORKSPACE);
    return fail(upstream.status === 401 ? 401 : 502, 'DAPTI_UNAVAILABLE');
  }

  // Contract C5: a dForms turn starts with `usage`, a gate event or `error`.
  // Anything else first means Dapti did not see this as a dForms turn (a wrong
  // or missing surface key) and would bill it as a normal one with no counter,
  // so the turn is cancelled upstream and the chat shows Dapti as unavailable.
  const guarded = await guardDformsTurn(upstream.body).finally(() => clearTimeout(timer));
  if (!guarded) {
    upstreamAbort.abort();
    return fail(502, 'DAPTI_UNAVAILABLE');
  }
  // Dapti refused the workspace before running anything: the same answer as
  // a workspace with no Dapta workspace at all, never a raw code in the chat.
  if (isNotInWorkspaceEvent(guarded.first)) {
    await guarded.stream.cancel().catch(() => undefined);
    upstreamAbort.abort();
    return fail(503, DAPTI_NOT_IN_WORKSPACE);
  }

  // Dapti's events, byte for byte, and none of its headers.
  return new Response(guarded.stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store, no-transform',
      'x-accel-buffering': 'no',
    },
  });
}
