import { getMessages, type Locale } from '@quill/shared';

/**
 * The plain-text answers of the redirect routes (`/file/<token>`, `/img/<name>`):
 * a bare tab or a broken image needs no page, only the renderer's not-found or
 * error copy in the visitor's language.
 */

/** The visitor's language from `accept-language`: Spanish when it leads, English otherwise. */
export function localeOf(req: Request): Locale {
  const accept = req.headers.get('accept-language') ?? '';
  return accept.trim().toLowerCase().startsWith('es') ? 'es' : 'en';
}

/** A plain-text answer in the visitor's language, with the route's own headers. */
export function textResponse(
  req: Request,
  status: number,
  kind: 'notFound' | 'error',
  headers: Record<string, string>,
): Response {
  const m = getMessages(localeOf(req)).renderer;
  const body =
    kind === 'notFound'
      ? `${m.notFoundTitle}\n\n${m.notFoundBody}`
      : `${m.errorTitle}\n\n${m.errorBody}`;
  return new Response(body, {
    status,
    headers: { ...headers, 'content-type': 'text/plain; charset=utf-8' },
  });
}
