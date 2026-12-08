import { normalizeHex } from './choice-preview';

/**
 * A plain name for a color ("red", "purple"), for the publish card's color row:
 * "Red to purple" reads at a glance where "#ef4444 to #7c3aed" does not. Pure,
 * so every bucket is tested without a browser.
 *
 * The names are keys of the catalog (`renders.colorNames`), never words of
 * this file: the card writes them in the card's language. A value that is not
 * a hex (a CSS name, `rgb()`, nothing) has no name, and the card falls back to
 * what it was given.
 */
export type ColorNameKey =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'brown'
  | 'black'
  | 'white'
  | 'gray';

/** Hue, saturation and lightness of `#RRGGBB`: hue in degrees, the other two from 0 to 1. */
function hsl(hex: string): { h: number; s: number; l: number } {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/** The name of a hex color, or null when the value is no hex. */
export function colorNameKey(value: string | null | undefined): ColorNameKey | null {
  const hex = normalizeHex(value ?? undefined);
  if (!hex) return null;
  const { h, s, l } = hsl(hex);
  // Too dark, too light or too grey to have a hue a person would name.
  if (l < 0.12) return 'black';
  if (l > 0.94) return 'white';
  if (s < 0.14) return l < 0.2 ? 'black' : l > 0.88 ? 'white' : 'gray';
  // An orange or a yellow this dark reads as brown.
  if (h >= 14 && h < 48 && l < 0.36) return 'brown';
  if (h < 14 || h >= 345) return 'red';
  if (h < 42) return 'orange';
  if (h < 64) return 'yellow';
  if (h < 160) return 'green';
  if (h < 192) return 'teal';
  if (h < 252) return 'blue';
  if (h < 292) return 'purple';
  return 'pink';
}
