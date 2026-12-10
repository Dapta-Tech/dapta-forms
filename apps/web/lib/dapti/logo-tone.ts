/**
 * Whether a logo is light (white or nearly) on a transparent background, so
 * the page draws it on a dark backdrop instead of the light checkerboard,
 * where it vanished. dapta.ai is the case that showed it: its header logo
 * (`dapta_logo.png`, 865x288) is white on transparent, about 64% of it
 * transparent and its ink at a mean luminance of 0.92, made for the site's
 * dark header. The brand card and the logo choice card drew it as an empty
 * checkerboard.
 *
 * Two readings, the better one wins:
 *  - the pixels, when the image may be read (an inline image, or a server that
 *    allows it with CORS, as dapta.ai's does): `toneOfPixels`;
 *  - the address, when it may not (`toneFromUrl`): `logo-white.png`,
 *    `logo_blanco.svg`, `negative`, `inverse`...
 *
 * Pure: the browser part (loading the image, the canvas) is `useLogoTone` in
 * `app/admin/_components/dapti/logo-backdrop.tsx`.
 */

/** Light: draw it on dark. Dark: the light checkerboard, as ever. */
export type LogoTone = 'light' | 'dark';

/** Under this alpha (of 255) a pixel is background, not ink. */
const INK_ALPHA = 32;
/** Mean luminance (0 to 1) of the ink from which a logo reads as light. */
const LIGHT_INK = 0.75;
/** The share of transparent pixels under which the image is its own background. */
const MIN_TRANSPARENT = 0.04;

/** Relative luminance of an sRGB color, 0 (black) to 1 (white). */
function luminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * The tone of a logo from its RGBA pixels (an `ImageData`'s `data`). Null when
 * it says nothing: no ink at all, or an image with (almost) no transparency,
 * which carries its own background and shows on any backdrop.
 */
export function toneOfPixels(data: ArrayLike<number>): LogoTone | null {
  let pixels = 0;
  let transparent = 0;
  let ink = 0;
  let weight = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    pixels += 1;
    const a = data[i + 3]!;
    if (a < INK_ALPHA) {
      transparent += 1;
      continue;
    }
    const w = a / 255;
    ink += luminance(data[i]!, data[i + 1]!, data[i + 2]!) * w;
    weight += w;
  }
  if (pixels === 0 || weight === 0) return null;
  if (transparent / pixels < MIN_TRANSPARENT) return null;
  return ink / weight >= LIGHT_INK ? 'light' : 'dark';
}

/** A word of the file name that says the logo is the light one. */
const LIGHT_NAME = /(?:^|[-_.\s])(?:white|blanco|blanca|light|negative|negativo|inverse|inverted|invertido|reverse|reversed|wht)(?:[-_.\s]|$)/i;
/** A word of the file name that says the logo is the dark one. */
const DARK_NAME = /(?:^|[-_.\s])(?:black|negro|negra|dark|oscuro|positive|positivo)(?:[-_.\s]|$)/i;

/**
 * The tone a logo's address names, read off its file name (never the host or
 * the query: `cdn.light.io/logo.png` is not a light logo). Null when it names
 * none, or for an inline image, which has no name.
 */
export function toneFromUrl(src: string | null | undefined): LogoTone | null {
  if (!src || /^data:/i.test(src.trim())) return null;
  let path = src;
  try {
    path = new URL(src, 'https://x.invalid').pathname;
  } catch {
    // Not a URL: read it as it is.
  }
  let name = path.split('/').pop() ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // A stray percent: the raw name.
  }
  if (LIGHT_NAME.test(name)) return 'light';
  if (DARK_NAME.test(name)) return 'dark';
  return null;
}
