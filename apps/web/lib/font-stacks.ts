import type { FormFont } from '@quill/engine';

/**
 * The `font-family` stacks of the curated faces, and the rule for an author's
 * own face, apart from `lib/fonts.ts` so a component can name a face without
 * loading `next/font` (whose loaders only run in a Next build): the faces
 * themselves are declared there, on `<html>`, and these stacks point at their
 * CSS variables.
 */

const SANS_FALLBACK = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const SERIF_FALLBACK = 'ui-serif, Georgia, "Times New Roman", serif';

/**
 * The `font-family` value for each curated face. `custom` is absent on purpose:
 * its family name comes from the author's config, so the caller builds that
 * stack itself (see `formFontStack`).
 */
const CURATED_STACKS: Record<Exclude<FormFont, 'custom'>, string> = {
  figtree: `var(--font-figtree), Figtree, ${SANS_FALLBACK}`,
  poppins: `var(--font-poppins), Poppins, ${SANS_FALLBACK}`,
  inter: `var(--font-inter), Inter, ${SANS_FALLBACK}`,
  'dm-sans': `var(--font-dm-sans), "DM Sans", ${SANS_FALLBACK}`,
  'space-grotesk': `var(--font-space-grotesk), "Space Grotesk", ${SANS_FALLBACK}`,
  manrope: `var(--font-manrope), Manrope, ${SANS_FALLBACK}`,
  'work-sans': `var(--font-work-sans), "Work Sans", ${SANS_FALLBACK}`,
  fraunces: `var(--font-fraunces), Fraunces, ${SERIF_FALLBACK}`,
  playfair: `var(--font-playfair), "Playfair Display", ${SERIF_FALLBACK}`,
};

/**
 * The CSS `font-family` a resolved design should render with.
 *
 * A custom face is quoted and given the same fallback chain as the curated ones,
 * so a font file that 404s degrades to a system sans rather than to an unstyled
 * serif. `resolveDesign` has already guaranteed that `custom` implies a complete
 * `customFont`, so there is no half-configured case to handle here.
 */
export function formFontStack(font: FormFont, customName?: string | null): string {
  if (font === 'custom') {
    const name = customName?.trim();
    // The same name the `@font-face` rule declares (`customFontFace`), or the face never applies.
    const family = name ? fontFamilyName(name) : '';
    return family ? `"${family}", ${SANS_FALLBACK}` : CURATED_STACKS.figtree;
  }
  return CURATED_STACKS[font];
}

/**
 * The `@font-face` rule for an author-supplied face, or null when there isn't
 * one. `font-display: swap` keeps the form readable while the file loads: a
 * form that renders invisible text until a third-party font arrives is worse
 * than one that reflows.
 */
export function customFontFace(name: string, url: string): string {
  // The family name is quoted and its own quotes stripped; the URL is quoted and
  // validated as http(s) by the schema. Both sinks are inside a CSS string, so
  // neither can terminate the rule and inject a new one. A line break or other
  // control character would end the string as a bad token and let a `}` close
  // the rule, so those go too, with braces, `;` and `<` (a `</style>`).
  const family = fontFamilyName(name);
  const src = printable(url).replace(/["\\){};<>\s]/g, '');
  return `@font-face{font-family:"${family}";src:url("${src}");font-display:swap;}`;
}

/**
 * An author's family name as both the stack and the `@font-face` rule write
 * it: no quotes, backslashes, braces, `;`, `<`, `>` or control characters.
 */
function fontFamilyName(name: string): string {
  return printable(name).replace(/["\\{};<>]/g, '').trim();
}

/** The text without control characters (U+0000 to U+001F and U+007F). */
function printable(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code > 0x1f && code !== 0x7f) out += ch;
  }
  return out;
}
