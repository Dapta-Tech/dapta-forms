import type { RichBlock, RichInline } from '@quill/engine';

/**
 * In development only: an image on this machine served over plain http.
 *
 * The engine upgrades every http image to https (`parseRichText`), a loopback
 * host included, because on a hosted form an http loopback image would have
 * each respondent's browser call its own machine. A local dev server has no
 * https, so the upgraded loopback image would never load there: in development
 * the upgrade is undone for loopback hosts, and nowhere else.
 */
const UPGRADED_LOOPBACK_RE =
  /^https:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?\//i;

export const DEV_LOOPBACK_IMAGES = process.env.NODE_ENV === 'development';

function revert(src: string): string {
  return UPGRADED_LOOPBACK_RE.test(src) ? `http://${src.slice('https://'.length)}` : src;
}

function inline(nodes: RichInline[]): RichInline[] {
  return nodes.map((n) => {
    if (n.type === 'image') return { ...n, src: revert(n.src) };
    if ('children' in n) return { ...n, children: inline(n.children) };
    return n;
  });
}

/** The blocks with loopback images back on http, in development; unchanged otherwise. */
export function devLoopbackImages(blocks: RichBlock[], enabled = DEV_LOOPBACK_IMAGES): RichBlock[] {
  if (!enabled) return blocks;
  return blocks.map((b): RichBlock => {
    switch (b.type) {
      case 'image':
        return { ...b, src: revert(b.src) };
      case 'paragraph':
      case 'heading':
        return { ...b, children: inline(b.children) };
      case 'quote':
        return { ...b, children: devLoopbackImages(b.children, enabled) };
      case 'list':
        return { ...b, items: b.items.map((item) => devLoopbackImages(item, enabled)) };
      default:
        return b;
    }
  });
}
