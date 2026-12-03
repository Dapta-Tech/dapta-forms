import { PUBLIC_FORM_SEGMENT } from '@quill/shared';

/**
 * A link in Dapti's answer that points at a public form (`/<code>/f/<slug>`)
 * or a public page (`/<code>/p/<slug>`) of this app: the chat draws it as a
 * chip with Open and Copy instead of inline text, so it can be tapped and
 * shared from a phone. Links to anything else, or to another host, stay
 * plain links.
 */
export interface DaptiPublicLink {
  kind: 'form' | 'page';
  /** The form's or the page's slug, the chip's label. */
  slug: string;
  /** The full address, for Open and Copy. */
  url: string;
}

const PATH = new RegExp(`^/([^/?#]+)/(${PUBLIC_FORM_SEGMENT}|p)/([^/?#]+)/?$`);

export function publicLinkOf(href: string, origin: string | null | undefined): DaptiPublicLink | null {
  if (!origin) return null;
  let url: URL;
  try {
    url = new URL(href, origin);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  const match = PATH.exec(url.pathname);
  if (!match) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(match[3]!);
  } catch {
    return null;
  }
  return { kind: match[2] === PUBLIC_FORM_SEGMENT ? 'form' : 'page', slug, url: url.toString() };
}
