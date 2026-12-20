import { getMessages, type Locale } from '@quill/shared';
import { serverApiUrl } from '@/lib/api-url';

/**
 * The permanent link of an image a form author placed in a question
 * (`/img/<uuid>.<ext>`), resolved at load time.
 *
 * Respondents load it anonymously, on the form's own page and on any site that
 * embeds the form, so there is no session here. This handler asks the API for
 * a fresh short-lived signed URL and sends the browser there with a 302; the
 * bucket stays private and nothing stored ever holds a URL that expires.
 *
 * Unlike `/file/<token>`, the redirect may be cached: the name is a random id
 * whose object never changes, it is not a secret, and a form with several
 * images would otherwise cost one API call per image per page view. The API
 * says for how long (half the signed URL's life), so a cached redirect never
 * outlives its target.
 *
 * `img` is a reserved public slug (`RESERVED_PUBLIC_SLUGS`), so no account can
 * take it as its code and have its pages shadowed by this static segment.
 */

/** The API's own check, repeated so a junk path costs no API call. */
const NAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|gif)$/;

/** Never sent on as a referrer: the next hop is the storage host, and it needs nothing from here. */
const BASE_HEADERS = {
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex',
} as const;

/** A cached redirect may never be reused past this, whatever the API says. */
const MAX_CACHE_SEC = 1800;

function localeOf(req: Request): Locale {
  const accept = req.headers.get('accept-language') ?? '';
  return accept.trim().toLowerCase().startsWith('es') ? 'es' : 'en';
}

/** A plain-text miss, never cached: a transient failure must not stick. */
function textResponse(
  req: Request,
  status: number,
  kind: 'notFound' | 'error',
  extra: Record<string, string> = {},
): Response {
  const m = getMessages(localeOf(req)).renderer;
  const body =
    kind === 'notFound'
      ? `${m.notFoundTitle}\n\n${m.notFoundBody}`
      : `${m.errorTitle}\n\n${m.errorBody}`;
  return new Response(body, {
    status,
    headers: {
      ...BASE_HEADERS,
      'cache-control': 'no-store',
      'content-type': 'text/plain; charset=utf-8',
      ...extra,
    },
  });
}

export async function GET(
  req: Request,
  ctx: { params: Promise<{ name: string }> },
): Promise<Response> {
  const { name } = await ctx.params;
  if (!name || !NAME_RE.test(name)) return textResponse(req, 404, 'notFound');

  // The visitor's chain, verbatim, so the API's per-IP rate limit buckets the
  // visitor and not this server (see `lib/forwarded-for.ts`).
  const xff = req.headers.get('x-forwarded-for');
  let upstream: Response;
  try {
    upstream = await fetch(`${serverApiUrl}/v1/public/images/${encodeURIComponent(name)}`, {
      cache: 'no-store',
      redirect: 'manual',
      headers: xff ? { 'x-forwarded-for': xff } : {},
    });
  } catch {
    return textResponse(req, 503, 'error');
  }

  if (upstream.status === 404) return textResponse(req, 404, 'notFound');
  if (upstream.status === 429) {
    const retry = upstream.headers.get('retry-after');
    return textResponse(req, 429, 'error', retry ? { 'retry-after': retry } : {});
  }
  if (!upstream.ok) return textResponse(req, 503, 'error');

  let body: { url?: unknown; maxAgeSec?: unknown };
  try {
    body = (await upstream.json()) as { url?: unknown; maxAgeSec?: unknown };
  } catch {
    return textResponse(req, 503, 'error');
  }
  const target = body.url;
  if (typeof target !== 'string' || !/^https?:\/\//i.test(target))
    return textResponse(req, 503, 'error');

  const maxAge =
    typeof body.maxAgeSec === 'number' && Number.isFinite(body.maxAgeSec)
      ? Math.min(MAX_CACHE_SEC, Math.max(0, Math.floor(body.maxAgeSec)))
      : 0;
  return new Response(null, {
    status: 302,
    headers: {
      ...BASE_HEADERS,
      'cache-control': maxAge > 0 ? `public, max-age=${maxAge}` : 'no-store',
      location: target,
    },
  });
}
