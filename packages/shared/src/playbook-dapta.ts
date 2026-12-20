/**
 * The Dapta card of a playbook body: an invitation to try the Dapta product a
 * section just presented as an example, placed by a line of its own that is an
 * HTML comment, so any markdown reader that does not know it simply skips it:
 *
 *   <!-- dapta: <product> | <text> -->
 *
 * `product` is one of `PLAYBOOK_DAPTA_PRODUCTS` and travels as `utm_content`;
 * the text is the card's sentence, in the playbook's language. The address is
 * never part of the marker: each surface (the app's reader, the printed PDF,
 * the landing's resource hub) adds its own. Every language of a playbook has
 * the same cards in the same order.
 *
 * Exported from the package root and kept free of the catalog, like
 * `playbook-media.ts`. `scripts/playbooks.mjs` validates the markers with the
 * same grammar (it cannot import this file); `src/playbook-dapta.spec.ts`
 * holds the two together.
 */

/** Keep in step with `DAPTA_PRODUCTS` in scripts/playbooks.mjs. */
export const PLAYBOOK_DAPTA_PRODUCTS = ['whatsapp', 'voice', 'notetaker', 'flows'] as const;
export type PlaybookDaptaProduct = (typeof PLAYBOOK_DAPTA_PRODUCTS)[number];

/** One card, read. */
export interface PlaybookDaptaCard {
  product: PlaybookDaptaProduct;
  text: string;
}

// The head only: the text is cut by hand below, so no lazy group backtracks over it.
const MARKER_HEAD = /^<!--\s*dapta:\s*([a-z]+)\s*\|/;

/** The card on this line, or null when the line is not exactly one valid marker (surrounding whitespace aside). */
export function parsePlaybookDaptaMarker(line: string): PlaybookDaptaCard | null {
  const source = line.trim();
  if (!source.endsWith('-->')) return null;
  const m = MARKER_HEAD.exec(source);
  if (!m || !(PLAYBOOK_DAPTA_PRODUCTS as readonly string[]).includes(m[1]!)) return null;
  const text = source.slice(m[0].length, source.length - 3).trim();
  if (text === '' || text.includes('-->') || text.includes('<!--')) return null;
  return { product: m[1] as PlaybookDaptaProduct, text };
}
