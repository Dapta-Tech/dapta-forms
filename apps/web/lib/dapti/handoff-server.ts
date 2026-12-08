import 'server-only';
import { createHash } from 'node:crypto';
import type { Session } from '@/lib/auth-session';

/**
 * The server half of "Do it with Dapti": a request the person wrote in the
 * dForms chat becomes a link that starts Dapti in the Dapta app with that
 * request already sent.
 *
 * The identity service keeps short texts for exactly this (`POST
 * {IAM_BASE_URL}/prompt`, public, single use, short lived) and gives back an
 * opaque token; the Dapta app reads `?prompt_token=` on its home and sends the
 * text to Dapti. Only the token travels in the link. The person's own
 * credential is never sent there and never reaches the browser.
 *
 * Read at request time, so a deployment turns it on or off without a rebuild:
 *  - `NEXT_PUBLIC_PLATFORM_URL`: the Dapta app (the same one the chat links for
 *    Dapti's memory). Unset: there is no Dapta to open, the route is off.
 *  - `IAM_BASE_URL`: the identity service. Unset: the link is the Dapta app
 *    alone and the browser copies the request for the person to paste.
 */

type Env = Record<string, string | undefined>;

/** The longest request handed over, in characters. */
export const HANDOFF_PROMPT_MAX = 2000;

const TIMEOUT_MS = 4000;

function httpUrl(raw: string | undefined): URL | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const url = new URL(v);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/** The Dapta app's home origin, or null when this deployment has no Dapta app. */
export function daptaAppUrl(env: Env = process.env): URL | null {
  const url = httpUrl(env.NEXT_PUBLIC_PLATFORM_URL);
  return url ? new URL('/', url) : null;
}

/**
 * The request as it is handed over: trimmed, without control characters
 * (line breaks and tabs stay), and at most `HANDOFF_PROMPT_MAX` characters.
 * Empty when there is nothing left.
 */
export function cleanHandoffPrompt(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  const chars = Array.from(text);
  return chars.length > HANDOFF_PROMPT_MAX ? chars.slice(0, HANDOFF_PROMPT_MAX).join('').trim() : text;
}

/** What the identity service answers as a token: a UUID, nothing else is put in a link. */
const PROMPT_TOKEN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * Store the request and get its token, or null when the identity service is
 * not configured or did not give one. Never throws.
 */
export async function storeHandoffPrompt(prompt: string, env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const iam = httpUrl(env.IAM_BASE_URL);
  if (!iam) return null;
  try {
    const res = await fetchImpl(`${iam.toString().replace(/\/+$/, '')}/prompt`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ text: prompt }),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return null;
    }
    const body = (await res.json().catch(() => null)) as { prompt_token?: unknown } | null;
    const token = body?.prompt_token;
    return typeof token === 'string' && PROMPT_TOKEN.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** The link that opens Dapti in the Dapta app with the stored request. */
export function handoffUrl(app: URL, token: string): string {
  const url = new URL('/home', app);
  url.searchParams.set('prompt_token', token);
  return url.toString();
}

/**
 * Who is asking, for the rate limit only: the person's id from the platform
 * token (`sub`, decoded and not verified: the token comes from our own signed
 * session cookie, and this value grants nothing), else a digest of the session.
 */
export function handoffCallerKey(session: Session): string {
  if (session.provider === 'local') return `local:${session.email}`;
  const payload = session.accessToken.split('.')[1];
  if (payload) {
    try {
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown };
      if (typeof claims.sub === 'string' && claims.sub) return `sub:${claims.sub}`;
    } catch {
      // Not a JWT: fall through to the digest.
    }
  }
  return `token:${createHash('sha256').update(session.sessionId ?? session.accessToken).digest('base64url').slice(0, 32)}`;
}

/**
 * A sliding window per person, in this process: at most `limit` calls in
 * `windowMs`. One process only, so a person may get a few more across pods;
 * enough to keep the button from filling the identity service.
 */
export function createRateLimit(limit: number, windowMs: number) {
  const calls = new Map<string, number[]>();
  return {
    /** Count one call now; false when the person is over the limit (the call is not counted). */
    take(key: string, now: number = Date.now()): boolean {
      const recent = (calls.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= limit) {
        calls.set(key, recent);
        return false;
      }
      recent.push(now);
      calls.set(key, recent);
      if (calls.size > 10_000) {
        for (const [k, times] of calls) if (!times.some((t) => now - t < windowMs)) calls.delete(k);
      }
      return true;
    },
    reset() {
      calls.clear();
    },
  };
}

export const HANDOFF_LIMIT = 10;
export const HANDOFF_WINDOW_MS = 60_000;

/** The one limiter of this process for the handoff route. */
export const handoffRateLimit = createRateLimit(HANDOFF_LIMIT, HANDOFF_WINDOW_MS);
