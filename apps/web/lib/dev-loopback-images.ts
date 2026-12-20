import type { RichBlock, RichInline } from '@quill/engine';

/**
 * How a description's images are drawn on this page.
 *
 * The engine upgrades every http image to https (`parseRichText`), a loopback
 * host included, because on a hosted form an http image is mixed content and
 * an http loopback image would have each respondent's browser call its own
 * machine. Two kinds of image need the scheme back:
 *
 * - The deployment's own uploads (`/img/<uuid>.<ext>`). Their link carries
 *   `PUBLIC_APP_URL`'s scheme, and a self-host served over plain http has no
 *   https endpoint to upgrade to. They are drawn scheme-relative
 *   (`//host/img/...`), so they follow the page: https on an https page (still
 *   no mixed content), http on an http-only deployment.
 * - In development only, loopback hosts: a local dev server has no https.
 *
 * Every other image stays on https.
 */
const UPGRADED_LOOPBACK_RE =
  /^https:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?\//i;

/** An uploaded image's permanent link: the name shape `FORM_IMAGE_NAME_RE` checks in the API. */
const OWN_IMAGE_RE =
  /^https:(\/\/[^/?#\s]+\/img\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpg|webp|gif))$/;

export const DEV_LOOPBACK_IMAGES = process.env.NODE_ENV === 'development';

function displaySrc(src: string, dev: boolean): string {
  const own = OWN_IMAGE_RE.exec(src);
  if (own) return own[1]!;
  if (dev && UPGRADED_LOOPBACK_RE.test(src)) return `http://${src.slice('https://'.length)}`;
  return src;
}

/**
 * Back from a drawn src to a stored one: a scheme-relative own image is
 * stored on https, which is what the engine would upgrade it to anyway.
 */
export function storedImageSrc(src: string): string {
  return src.startsWith('//') ? `https:${src}` : src;
}

function inline(nodes: RichInline[], dev: boolean): RichInline[] {
  return nodes.map((n) => {
    if (n.type === 'image') return { ...n, src: displaySrc(n.src, dev) };
    if ('children' in n) return { ...n, children: inline(n.children, dev) };
    return n;
  });
}

/** The blocks with each image on the scheme this page can load it over. */
export function displayImages(blocks: RichBlock[], dev = DEV_LOOPBACK_IMAGES): RichBlock[] {
  return blocks.map((b): RichBlock => {
    switch (b.type) {
      case 'image':
        return { ...b, src: displaySrc(b.src, dev) };
      case 'paragraph':
      case 'heading':
        return { ...b, children: inline(b.children, dev) };
      case 'quote':
        return { ...b, children: displayImages(b.children, dev) };
      case 'list':
        return { ...b, items: b.items.map((item) => displayImages(item, dev)) };
      default:
        return b;
    }
  });
}
