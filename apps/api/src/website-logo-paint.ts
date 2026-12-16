/**
 * What a logo is painted with, for the website branding reader
 * (`website-branding.ts`): whether its mark is light or dark, so whoever shows
 * it can pick a background it stands out on, and its main brand colour.
 *
 * Read from the first bytes the reader already fetched to check the image: a
 * PNG is inflated as far as those bytes go and an SVG's paints are listed. No
 * image library. JPEG, WebP and AVIF are not decoded: null, nothing is
 * guessed from them, and whoever shows the logo has to look at it.
 */
import { constants, inflateSync } from 'node:zlib';

/** `light` is hard to see on a white background, `dark` on a black one. */
export type LogoTone = 'light' | 'dark';

export interface LogoPaint {
  tone: LogoTone | null;
  /** The main colour of the mark (`#rrggbb`), or null when it is only black, white and greys. */
  color: string | null;
}

/** Rows of a PNG are read until this many bytes of them. */
const MAX_PIXEL_BYTES = 8_000_000;
/** An image that inflates to more than this is not read: a few bytes can claim a huge one. */
const MAX_INFLATED_BYTES = 32_000_000;
/** Pixels looked at, spread evenly over the rows read. */
const MAX_SAMPLES = 40_000;

interface Sample {
  r: number;
  g: number;
  b: number;
  weight: number;
}

function luminance(r: number, g: number, b: number): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** Saturated enough, and neither near white nor near black, to be a colour of the brand. */
function chromatic(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max - min >= 40 && max >= 60;
}

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** The tone and main colour of a set of painted samples. */
function paintOf(samples: Sample[]): LogoPaint {
  let total = 0;
  let white = 0;
  let black = 0;
  let pale = 0;
  let chroma = 0;
  const buckets = new Map<number, { weight: number; exact: Map<string, number> }>();
  for (const { r, g, b, weight } of samples) {
    total += weight;
    const l = luminance(r, g, b);
    if (l > 0.475) pale += weight;
    if (chromatic(r, g, b)) {
      chroma += weight;
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const bucket = buckets.get(key) ?? { weight: 0, exact: new Map<string, number>() };
      bucket.weight += weight;
      const h = hex(r, g, b);
      bucket.exact.set(h, (bucket.exact.get(h) ?? 0) + weight);
      buckets.set(key, bucket);
    } else if (l > 0.7) white += weight;
    else if (l < 0.1) black += weight;
  }
  if (!total) return { tone: null, color: null };
  // The white (or black) part of a logo is usually its lettering: it decides
  // the tone even next to a coloured mark, which shows on either background.
  // White inside a coloured badge is seen on any background: no tone.
  const badge = white > black && chroma > total * 0.6;
  const tone: LogoTone | null = badge ? null : white + black > total * 0.08 ? (white > black ? 'light' : 'dark') : pale > total / 2 ? 'light' : 'dark';
  let color: string | null = null;
  if (chroma > total * 0.06) {
    const top = [...buckets.values()].reduce((best, b) => (b.weight > best.weight ? b : best));
    color = [...top.exact.entries()].reduce((best, e) => (e[1] > best[1] ? e : best))[0];
  }
  return { tone, color };
}

// --- PNG ------------------------------------------------------------------------

type Rgba = [number, number, number, number];

interface PngPixels {
  /** RGBA samples spread over the rows read. */
  all: Rgba[];
  /** Every pixel of the border of the rows read: the first and last row, the first and last column. */
  edge: Rgba[];
}

/** The pixels of a PNG's first rows as RGBA samples, or null for one this does not read (broken). */
function pngSamples(b: Buffer): PngPixels | null {
  if (b.length < 33) return null;
  const width = b.readUInt32BE(16);
  const height = b.readUInt32BE(20);
  const depth = b[24]!;
  const type = b[25]!;
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!channels || !width || !height || width > 20_000 || ![1, 2, 4, 8, 16].includes(depth)) return null;
  if (depth < 8 && type !== 0 && type !== 3) return null;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= b.length; ) {
    const len = b.readUInt32BE(at);
    const name = b.toString('latin1', at + 4, at + 8);
    const data = b.subarray(at + 8, Math.min(at + 8 + len, b.length));
    if (name === 'PLTE') palette = data;
    else if (name === 'tRNS') trns = data;
    else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    at += 12 + len;
  }
  if (!idat.length || (type === 3 && !palette)) return null;
  const stride = Math.ceil((width * channels * depth) / 8);
  let raw: Buffer;
  try {
    // The bytes may stop mid image: what is there is inflated.
    raw = inflateSync(Buffer.concat(idat), { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: MAX_INFLATED_BYTES });
  } catch {
    return null;
  }
  // An interlaced image starts with a small copy of itself: one pixel in 64.
  if (b[28]) {
    const w = Math.ceil(width / 8);
    return rowSamples(raw, { width: w, height: Math.ceil(height / 8), stride: Math.ceil((w * channels * depth) / 8), depth, type, channels, palette, trns });
  }
  return rowSamples(raw, { width, height, stride, depth, type, channels, palette, trns });
}

interface Rows {
  width: number;
  height: number;
  /** Bytes of a row, without its filter byte. */
  stride: number;
  depth: number;
  type: number;
  channels: number;
  palette: Buffer | null;
  trns: Buffer | null;
}

/** Undoes the filters of the rows there are and samples their pixels. */
function rowSamples(raw: Buffer, { width, height, stride, depth, type, channels, palette, trns }: Rows): PngPixels | null {
  const rows = Math.min(height, Math.floor(Math.min(raw.length, MAX_PIXEL_BYTES) / (stride + 1)));
  if (!rows) return null;
  const bpp = Math.max(1, (channels * depth) >> 3);
  const px = Buffer.alloc(rows * stride);
  for (let y = 0; y < rows; y++) {
    const filter = raw[y * (stride + 1)]!;
    const from = y * (stride + 1) + 1;
    const to = y * stride;
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? px[to + i - bpp]! : 0;
      const up = y ? px[to + i - stride]! : 0;
      const corner = y && i >= bpp ? px[to + i - stride - bpp]! : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - corner);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      } else if (filter !== 0) return null;
      px[to + i] = raw[from + i]! + add;
    }
  }
  const wide = depth === 16 ? 2 : 1;
  const pixel = (x: number, y: number): Rgba => {
    const row = y * stride;
    if (depth < 8) {
      const v = (px[row + ((x * depth) >> 3)]! >> (8 - depth - ((x * depth) & 7))) & ((1 << depth) - 1);
      if (type === 3) return [palette![v * 3] ?? 0, palette![v * 3 + 1] ?? 0, palette![v * 3 + 2] ?? 0, trns?.[v] ?? 255];
      const g = Math.round((v * 255) / ((1 << depth) - 1));
      return [g, g, g, 255];
    }
    const at = row + x * channels * wide;
    const c = (i: number) => px[at + i * wide]!;
    if (type === 3) return [palette![c(0) * 3] ?? 0, palette![c(0) * 3 + 1] ?? 0, palette![c(0) * 3 + 2] ?? 0, trns?.[c(0)] ?? 255];
    if (type === 0) return [c(0), c(0), c(0), 255];
    if (type === 4) return [c(0), c(0), c(0), c(1)];
    return [c(0), c(1), c(2), type === 6 ? c(3) : 255];
  };
  const step = Math.max(1, Math.floor((rows * width) / MAX_SAMPLES));
  const all: Rgba[] = [];
  for (let n = 0; n < rows * width; n += step) all.push(pixel(n % width, Math.floor(n / width)));
  // The border, a few thousand pixels at most: what a box is painted with shows there.
  const edge: Rgba[] = [];
  const across = Math.max(1, Math.floor(width / 2000));
  const down = Math.max(1, Math.floor(rows / 2000));
  for (let x = 0; x < width; x += across) edge.push(pixel(x, 0), pixel(x, rows - 1));
  for (let y = 0; y < rows; y += down) edge.push(pixel(0, y), pixel(width - 1, y));
  return { all, edge };
}

/**
 * The colour a box is painted with: the most common opaque one on its border.
 * A rounded icon's corners are clear, and the colour a clear pixel carries is
 * never seen.
 */
function boxColor(edge: Rgba[]): [number, number, number] | null {
  const counts = new Map<number, number>();
  for (const [r, g, b, a] of edge) if (a >= 128) counts.set((r << 16) | (g << 8) | b, (counts.get((r << 16) | (g << 8) | b) ?? 0) + 1);
  if (!counts.size) return null;
  const top = [...counts].reduce((best, c) => (c[1] > best[1] ? c : best))[0];
  return [top >> 16, (top >> 8) & 255, top & 255];
}

function pngPaint(body: Buffer): LogoPaint | null {
  const pixels = pngSamples(body);
  if (!pixels?.all.length) return null;
  const { all } = pixels;
  const solid = all.filter((p) => p[3] >= 128);
  if (!solid.length) return null;
  const asSample = ([r, g, b]: Rgba): Sample => ({ r, g, b, weight: 1 });
  if (solid.length < all.length * 0.98) {
    const paint = paintOf(solid.map(asSample));
    // Lettering leaves most of its box empty: a fuller one is a badge, seen on a white page too.
    return paint.tone === 'light' && solid.length > all.length * 0.7 ? { ...paint, tone: null } : paint;
  }
  // No transparency, or only a rounded box's corners: the image brings its own
  // background, the colour of its border. The mark is what differs from it.
  const [r, g, b] = boxColor(pixels.edge) ?? solid[0]!;
  const mark = solid.filter((p) => Math.abs(p[0] - r) + Math.abs(p[1] - g) + Math.abs(p[2] - b) > 60);
  const paint = paintOf(mark.map(asSample));
  const l = luminance(r, g, b);
  // A white box reads as part of a white page, a black one of a black page. A
  // coloured box stands on either, and its colour is the brand's.
  if (l > 0.85) return { ...paint, tone: 'dark' };
  if (l < 0.03) return { ...paint, tone: 'light' };
  return { tone: null, color: chromatic(r, g, b) ? hex(r, g, b) : paint.color };
}

// --- SVG ------------------------------------------------------------------------

const SVG_NAMED: Record<string, string> = { white: '#ffffff', black: '#000000', currentcolor: '#000000' };

function svgRgb(value: string): [number, number, number] | null {
  const v = value.trim().toLowerCase();
  const h = (SVG_NAMED[v] ?? v).match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/)?.[1];
  if (h) {
    const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  const rgb = v.match(/^rgb\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)$/);
  return rgb ? [Number(rgb[1]) & 255, Number(rgb[2]) & 255, Number(rgb[3]) & 255] : null;
}

/**
 * The x of every point of a path drawn with absolute commands (a rounded
 * square is curves), for how wide it is. A path with relative commands or arcs
 * is not read: none.
 */
function pathXs(d: string): number[] {
  if (d.length > 2000 || /[a-df-z]|A/.test(d)) return [];
  const xs: number[] = [];
  for (const m of d.matchAll(/([MLCSQTHV])([^MLCSQTHVZ]*)/g)) {
    const nums = [...m[2]!.matchAll(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g)].map((n) => Number(n[0]));
    if (m[1] === 'V') continue;
    if (m[1] === 'H') xs.push(...nums);
    else for (let i = 0; i < nums.length; i += 2) xs.push(nums[i]!);
  }
  return xs;
}

/** How much each colour paints is told by how much drawing uses it: the length of its paths. */
function svgPaint(text: string): LogoPaint | null {
  // Colours set by a style element: `.cls-1{fill:#fff}`.
  const classes = new Map<string, string>();
  for (const m of text.matchAll(/\.([\w-]{1,64})(?=[^{}<>]{0,256}\{([^{}<>]{0,512})\})/g)) {
    const fill = m[2]!.match(/(?:^|[;\s])fill\s*:\s*([^;}]{1,40})/i)?.[1];
    if (fill && !classes.has(m[1]!)) classes.set(m[1]!, fill);
  }
  const own = (tag: string): string | null => {
    const style = tag.match(/\sstyle\s*=\s*["'][^"']{0,512}/i)?.[0].match(/[;"'\s]fill\s*:\s*([^;"']{1,40})/i)?.[1];
    if (style) return style;
    const cls = tag.match(/\sclass\s*=\s*["']([^"']{1,200})/i)?.[1];
    for (const c of cls?.split(/\s+/) ?? []) if (classes.has(c)) return classes.get(c)!;
    return tag.match(/\sfill\s*=\s*["']([^"']{1,40})/i)?.[1] ?? null;
  };
  const samples: Sample[] = [];
  // A shape painted with a gradient, or a first shape as wide as the drawing,
  // may be what white lettering sits on.
  let backed = false;
  const viewWidth = Number(text.match(/<svg\b[^<>]*?\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)/i)?.[1]) || Infinity;
  /** The fill each open group hands down. */
  const inherited: string[] = ['#000000'];
  for (const m of text.matchAll(/<(\/?)(svg|g|path|rect|circle|ellipse|polygon|text|defs|clipPath|mask|image)\b([^<>]*)>/gi)) {
    const name = m[2]!.toLowerCase();
    const group = name === 'svg' || name === 'g' || name === 'defs' || name === 'clippath' || name === 'mask';
    if (m[1]) {
      if (group && inherited.length > 1) inherited.pop();
      continue;
    }
    if (name === 'image') return null;
    const attrs = ` ${m[3]!}`;
    const parent = inherited[inherited.length - 1]!;
    // What sits in a definition is not drawn where it is written.
    const fill = name === 'defs' || name === 'clippath' || name === 'mask' ? 'none' : parent === 'defs' ? parent : (own(attrs) ?? parent);
    if (group) {
      if (!attrs.trimEnd().endsWith('/')) inherited.push(name === 'svg' || name === 'g' ? fill : 'defs');
      continue;
    }
    if (parent === 'defs') continue;
    const paint = /^\s*none\s*$/i.test(fill) ? attrs.match(/\sstroke\s*=\s*["']([^"']{1,40})/i)?.[1] : fill;
    const rgb = paint ? svgRgb(paint) : null;
    if (!rgb) {
      backed ||= /^\s*url\(/i.test(paint ?? '');
      continue;
    }
    const d = attrs.match(/\sd\s*=\s*["']([^"']*)/i)?.[1];
    if (!samples.length && chromatic(...rgb)) {
      const xs = d ? pathXs(d) : [];
      const width = attrs.match(/\swidth\s*=\s*["']([\d.]+%?)/i)?.[1];
      backed ||= width === '100%' || Math.max(Number(width) || 0, Math.max(...xs) - Math.min(...xs)) >= viewWidth * 0.9;
    }
    samples.push({ r: rgb[0], g: rgb[1], b: rgb[2], weight: 20 + Math.min(d?.length ?? 60, 4000) });
  }
  if (!samples.length) return null;
  const paint = paintOf(samples);
  return backed && paint.tone === 'light' ? { ...paint, tone: null } : paint;
}

/** The paint of an image from its first bytes, or null when it cannot be told. */
export function logoPaint(body: Buffer): LogoPaint | null {
  if (body.length >= 24 && body.readUInt32BE(0) === 0x89504e47) return pngPaint(body);
  const text = body.toString('utf8');
  return /<svg[\s>]/i.test(text.slice(0, 4096)) ? svgPaint(text) : null;
}
