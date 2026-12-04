import type { CSSProperties } from 'react';
import type { FormBranding, ResolvedFormDesign } from '@quill/engine';
import { designAttributes, resolveDesign } from '@quill/engine';
import { formThemeVars, resolveThemeMode } from '@quill/shared';
import { customFontFace, formFontStack } from './font-stacks';

/**
 * Everything the `.pf` root needs to render a form's design, computed once.
 *
 * This exists so the public page, the builder's live preview and the builder
 * canvas cannot drift apart. Before the design system there were three separate
 * opinions about what a form looked like — the renderer read the CSS, the
 * preview hand-copied one accent variable into Tailwind classes, and the canvas
 * ignored branding entirely. Any surface that spreads these props is correct by
 * construction, and a new axis reaches all three at once.
 */
export interface FormDesignProps {
  /** Inline custom properties: the color tokens plus the resolved font stack. */
  style: CSSProperties;
  /** `data-pf-*` attributes the CSS keys its overrides off. */
  attrs: Record<string, string>;
  /** An `@font-face` rule to inject, or null when the face is a curated one. */
  fontFace: string | null;
  /** The axes, already resolved — for the props CSS can't express (progress). */
  design: ResolvedFormDesign;
  /**
   * `light` / `dark` when the author fixed a background, null when the form
   * still inherits the viewer's preference. Rendered as `data-pf-theme` so the
   * lock is inspectable, and so a future rule can branch on it.
   */
  themeMode: 'light' | 'dark' | null;
}

/**
 * A URL as a quoted CSS `url()` token. Quotes + the schema's protocol check
 * keep it inside the token; a value that escaped it would be a CSS injection,
 * not just a broken image. The characters a quoted string cannot hold (`"`,
 * `\`, `)` and the C0 controls) are percent-ENCODED, never deleted: deleting
 * one could join an `http:` back together after `resolveDesign` upgraded the
 * scheme (`h"ttp://` would load over http on the https page).
 */
export function cssImageUrl(url: string): string {
  // eslint-disable-next-line no-control-regex -- the control characters are what is being encoded.
  const encoded = url.replace(/["\\)\u0000-\u001f\u007f]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  return `url("${encoded}")`;
}

export function formDesignProps(branding: FormBranding | null | undefined): FormDesignProps {
  const design = resolveDesign(branding);
  const themeMode = resolveThemeMode(branding?.background);

  // Assembled as a plain record — `CSSProperties` has no index signature, so
  // custom properties can't be assigned to it directly — and cast once at the end.
  const vars: Record<string, string> = {
    ...formThemeVars({
      background: branding?.background,
      foreground: branding?.foreground,
      primaryColor: branding?.primaryColor,
    }),
    '--pf-font': formFontStack(design.font, design.customFont?.name),
  };

  if (design.backgroundImage) {
    vars['--pf-bg-image'] = cssImageUrl(design.backgroundImage);
    vars['--pf-bg-overlay'] = `${design.backgroundOverlay}%`;
  }

  // The author's own label colour for a solid button. Only emitted when it
  // applies, so a form without it keeps exactly the style it always had.
  const btnText = branding?.buttonTextColor?.trim();
  if (design.buttonStyle === 'solid' && btnText) vars['--pf-btn-text'] = btnText;

  const style = vars as CSSProperties;

  const attrs = designAttributes(design);
  if (themeMode) attrs['data-pf-theme'] = themeMode;
  else {
    // The form fixed no colours, so it takes the dark ground it always had rather
    // than the current document's scheme.
    //
    // This is the LEGACY look, and it stays dark on purpose: every form published
    // before the dForms rebrand stored no colours, and an absent value must keep
    // meaning what it meant. A form born after the rebrand never lands here, it is
    // created carrying the dForms colours (`newFormBranding` in `@quill/engine`).
    //
    // The root layout stamps `data-theme` from the viewer's cookie on every route,
    // and a respondent has no such cookie. The only person whose cookie ever
    // applied was the AUTHOR, inside their own builder: pick Light in the sidebar
    // and the preview showed the form on paper while every visitor got it dark.
    // That is the preview lying about the published page, which is the one thing
    // it exists not to do.
    //
    // Pinning it here rather than at the route keeps the rule where the answer
    // already lives (`themeMode` is exactly "did the author decide this?") and
    // covers the preview iframe, the real public page and the profile page in one
    // place. A branded form is untouched: it pins its own colours inline.
    attrs['data-theme'] = 'dark';
  }

  return {
    style,
    attrs,
    fontFace: design.customFont ? customFontFace(design.customFont.name, design.customFont.url) : null,
    design,
    themeMode,
  };
}
