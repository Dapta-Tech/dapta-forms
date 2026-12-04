/**
 * What a website's own markup says about its brand: logo candidates, colours,
 * typeface and name, for `GET /v1/branding/website` and the MCP tool
 * `get_website_branding`. The agent shows what was found and the person
 * decides; nothing here writes, and nothing read is stored.
 *
 * The page is read through `website-fetch.ts` (the SSRF guard), then its
 * `<head>`, header and CSS are scanned with a small tag reader: no DOM, no
 * script, no image downloads. Linked stylesheets and the web app manifest are
 * read too, within one shared deadline and a byte budget.
 */
import { FORM_FONTS, type FormFont } from '@quill/engine';
import { bodyText, safeFetch, WebsiteFetchError, type FetchedResource, type WebsiteFetcher } from './website-fetch';

/** The whole read, page, stylesheets and manifest together, gives up after this long. */
export const WEBSITE_READ_BUDGET_MS = 8_000;
/** Bytes of the page kept. A longer page is cut there: what a brand says about itself is near the top. */
export const MAX_PAGE_BYTES = 1_500_000;
/** Bytes kept of each stylesheet, and of all of them together. */
export const MAX_CSS_BYTES = 400_000;
export const MAX_TOTAL_CSS_BYTES = 1_000_000;
const MAX_MANIFEST_BYTES = 100_000;
/** Stylesheets read beyond the page itself. */
const MAX_STYLESHEETS = 4;
/** A sub-resource gets at most this long, inside the overall budget. */
const SUBRESOURCE_TIMEOUT_MS = 4_000;
/** The longest image URL a form or the brand kit stores. */
const MAX_IMAGE_URL = 2048;
/** Logo candidates returned. */
const MAX_LOGOS = 8;

export type LogoSource =
  | 'json_ld'
  | 'header_img'
  | 'img'
  | 'inline_svg'
  | 'apple_touch_icon'
  | 'manifest_icon'
  | 'icon'
  | 'og_image';

export type Confidence = 'high' | 'medium' | 'low';

export interface LogoCandidate {
  url: string;
  source: LogoSource;
  confidence: Confidence;
  /** False for an http image: an https form page blocks it. */
  https: boolean;
}

export type ColorSource =
  | 'theme_color'
  | 'tile_color'
  | 'manifest'
  | 'css_brand_variable'
  | 'button'
  | 'link'
  | 'css_frequency';

export interface ColorCandidate {
  /** `#rrggbb`. */
  value: string;
  sources: ColorSource[];
}

export interface WebsiteBranding {
  /** The page read, after redirects. */
  url: string;
  siteName: string | null;
  logos: LogoCandidate[];
  colors: {
    primary: string | null;
    background: string | null;
    foreground: string | null;
    candidates: ColorCandidate[];
  };
  fonts: {
    /** Typeface names the site uses, most important first. */
    detected: string[];
    /** The first of them dForms offers, as a `fontFamily` value. */
    fontFamily: FormFont | null;
  };
  /** Only what was found, ready for `update_brand_kit` or a form's `branding`. */
  suggested: {
    logo?: string;
    primaryColor?: string;
    background?: string;
    foreground?: string;
    fontFamily?: FormFont;
  };
  notes: string[];
}

// --- Tag reader ---------------------------------------------------------------

interface Tag {
  name: string;
  attrs: Record<string, string>;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) {
    const key = m[1]!.toLowerCase();
    if (!(key in attrs)) attrs[key] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
/** Elements whose content is text up to their closing tag. */
const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea', 'noscript']);

const LOGOISH = /logo|brand/i;
/** Sections of a page full of other companies' logos. */
const OTHERS_LOGOS = /client|partner|customer|sponsor|testimonial|trusted|award|press|integration|marquee|carousel|slider/i;
const HEADERISH = /(^|[\s_-])(header|navbar|nav|masthead|topbar|site-head)([\s_-]|$)/i;

interface Frame {
  name: string;
  header: boolean;
  logo: boolean;
  others: boolean;
  footer: boolean;
}

interface Scan {
  base: string | null;
  title: string | null;
  metas: Tag[];
  links: Tag[];
  imgs: Array<{ tag: Tag; inHeader: boolean; inLogo: boolean; inOthers: boolean; inFooter: boolean }>;
  svgs: Array<{ markup: string; inHeader: boolean; inLogo: boolean }>;
  jsonLd: string[];
  styles: string[];
  styleAttrs: Array<{ tag: string; style: string; classes: string }>;
}

const classIdOf = (t: Tag) => `${t.attrs.class ?? ''} ${t.attrs.id ?? ''}`;

/** One pass over the markup: the tags and texts the reader needs, with where each image sat. */
export function scanHtml(html: string): Scan {
  const out: Scan = { base: null, title: null, metas: [], links: [], imgs: [], svgs: [], jsonLd: [], styles: [], styleAttrs: [] };
  const stack: Frame[] = [];
  const lower = html.toLowerCase();
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  const within = (key: keyof Omit<Frame, 'name'>) => stack.some((f) => f[key]);
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (!m[2]) continue; // a comment
    const name = m[2].toLowerCase();
    const closing = m[1] === '/';
    if (closing) {
      const at = stack.map((f) => f.name).lastIndexOf(name);
      if (at >= 0) stack.length = at;
      continue;
    }
    const tag: Tag = { name, attrs: parseAttrs(m[3] ?? '') };
    const selfClosing = /\/\s*$/.test(m[3] ?? '');
    if (tag.attrs.style && out.styleAttrs.length < 2000) out.styleAttrs.push({ tag: name, style: tag.attrs.style, classes: classIdOf(tag) });

    if (RAW_TEXT.has(name) && !selfClosing) {
      const end = lower.indexOf(`</${name}`, re.lastIndex);
      const text = html.slice(re.lastIndex, end < 0 ? html.length : end);
      re.lastIndex = end < 0 ? html.length : end;
      if (name === 'title' && out.title === null) out.title = decodeEntities(text).replace(/\s+/g, ' ').trim();
      else if (name === 'style' && !/print/i.test(tag.attrs.media ?? '')) out.styles.push(text);
      else if (name === 'script' && /ld\+json/i.test(tag.attrs.type ?? '')) out.jsonLd.push(text);
      continue;
    }
    if (name === 'svg' && !selfClosing) {
      const end = lower.indexOf('</svg>', re.lastIndex);
      const stop = end < 0 ? html.length : end + 6;
      const inLogo = within('logo') || LOGOISH.test(classIdOf(tag)) || /logo/i.test(tag.attrs['aria-label'] ?? '');
      if (inLogo || within('header')) out.svgs.push({ markup: html.slice(m.index, stop), inHeader: within('header'), inLogo });
      re.lastIndex = stop;
      continue;
    }
    if (name === 'base' && out.base === null && tag.attrs.href) out.base = tag.attrs.href;
    else if (name === 'meta') out.metas.push(tag);
    else if (name === 'link') out.links.push(tag);
    else if (name === 'img' || (name === 'source' && tag.attrs.srcset)) {
      out.imgs.push({ tag, inHeader: within('header'), inLogo: within('logo'), inOthers: within('others'), inFooter: within('footer') });
    }

    if (VOID.has(name) || selfClosing) continue;
    if (stack.length >= 512) continue;
    const ci = classIdOf(tag);
    stack.push({
      name,
      header: name === 'header' || name === 'nav' || tag.attrs.role === 'banner' || HEADERISH.test(ci),
      logo: LOGOISH.test(ci) || /logo/i.test(tag.attrs['aria-label'] ?? '') || /logo/i.test(tag.attrs.title ?? ''),
      others: OTHERS_LOGOS.test(ci),
      footer: name === 'footer' || /footer/i.test(ci),
    });
  }
  return out;
}

// --- URLs ---------------------------------------------------------------------

function absolute(raw: string | undefined, base: string): string | null {
  const s = raw?.trim();
  if (!s) return null;
  if (/^data:/i.test(s)) return /^data:image\//i.test(s) && s.length <= MAX_IMAGE_URL ? s : null;
  try {
    const u = new URL(s, base);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const href = u.toString();
    return href.length <= MAX_IMAGE_URL ? href : null;
  } catch {
    return null;
  }
}

/** The first URL of a `srcset`, or of the largest width when they say. */
function fromSrcset(srcset: string | undefined): string | undefined {
  if (!srcset) return undefined;
  const items = srcset
    .split(/,\s+/)
    .map((part) => part.trim().split(/\s+/))
    .filter((p) => p[0]);
  if (!items.length) return undefined;
  const width = (p: string[]) => Number((p[1] ?? '').replace(/[wx]$/, '')) || 0;
  return items.sort((a, b) => width(b) - width(a))[0]![0];
}

// --- Colours ------------------------------------------------------------------

interface Rgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

const NAMED: Record<string, string> = { white: '#ffffff', black: '#000000' };

const clamp255 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));

function channel(token: string): number {
  return token.endsWith('%') ? (parseFloat(token) / 100) * 255 : parseFloat(token);
}

function alpha(token: string | undefined): number {
  if (token === undefined) return 1;
  return token.endsWith('%') ? parseFloat(token) / 100 : parseFloat(token);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

/** A CSS colour as RGBA, or null for anything that is not a literal colour. */
export function parseColor(input: string): Rgb | null {
  const s = input.trim().toLowerCase();
  if (NAMED[s]) return parseColor(NAMED[s]);
  const hex = s.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    let h = hex[1]!;
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  const fn = s.match(/^(rgba?|hsla?)\(([^)]*)\)$/);
  if (!fn) return null;
  const parts = fn[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  if (fn[1]!.startsWith('rgb')) {
    const [r, g, b] = parts.slice(0, 3).map(channel);
    if ([r, g, b].some((v) => !Number.isFinite(v))) return null;
    return { r: clamp255(r!), g: clamp255(g!), b: clamp255(b!), a: alpha(parts[3]) };
  }
  const h = parseFloat(parts[0]!);
  const sat = parseFloat(parts[1]!) / 100;
  const light = parseFloat(parts[2]!) / 100;
  if (![h, sat, light].every(Number.isFinite)) return null;
  const [r, g, b] = hslToRgb(((h % 360) + 360) % 360, sat, light);
  return { r: clamp255(r), g: clamp255(g), b: clamp255(b), a: alpha(parts[3]) };
}

const toHex = ({ r, g, b }: Rgb) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** A visible colour as `#rrggbb`, or null (a transparent one, or not a colour). */
export function hexOf(value: string): string | null {
  const c = parseColor(value);
  return c && c.a >= 0.5 ? toHex(c) : null;
}

/** Greys, near white and near black: they carry no brand. */
export function isNeutral(hex: string): boolean {
  const c = parseColor(hex)!;
  const max = Math.max(c.r, c.g, c.b) / 255;
  const min = Math.min(c.r, c.g, c.b) / 255;
  const l = (max + min) / 2;
  const s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  return s < 0.15 || l > 0.94 || l < 0.08;
}

/** Every literal colour inside a declaration's value. */
function colorsIn(value: string): string[] {
  const out: string[] = [];
  const re = /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]*\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value))) {
    const hex = hexOf(m[0]);
    if (hex) out.push(hex);
  }
  return out;
}

// --- CSS ----------------------------------------------------------------------

interface CssFacts {
  vars: Map<string, string>;
  brandVars: string[];
  buttons: string[];
  links: string[];
  frequency: Map<string, number>;
  background: string | null;
  foreground: string | null;
  fonts: string[];
}

const BRAND_VAR = /(primary|brand|accent|main|theme|cta|highlight)/i;
const BG_VAR = /^--(?:color-)?(?:background|bg|body-bg|page-bg)$/i;
const FG_VAR = /^--(?:color-)?(?:foreground|fg|text|body-color|text-color)$/i;
const BUTTON_SELECTOR = /\bbutton\b|\.btn\b|\.button\b|\[type=["']?submit|\.cta\b|wp-element-button|wp-block-button__link/i;
const LINK_SELECTOR = /(^|[\s,>+~])a(?=$|[\s:,.[#>+~])/;
const ROOT_SELECTOR = /^(?:html|body|:root)(?:\s*,\s*(?:html|body|:root))*$/i;
const TEXT_SELECTOR = /^(?:html|body|:root|h1|h2|h3)(?:\s*,\s*(?:html|body|:root|h1|h2|h3))*$/i;

/** `var(--x, fallback)` replaced by what `--x` holds, one level deep. */
function resolveVars(value: string, vars: Map<string, string>): string {
  return value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^)]*))?\)/g, (_m, name: string, fallback?: string) => vars.get(name) ?? fallback ?? '');
}

/** The first family of a `font-family` list, without quotes. */
function firstFamily(value: string): string | null {
  const first = value.split(',')[0]?.trim().replace(/^["']|["']$/g, '').trim();
  if (!first || /^(?:inherit|initial|unset|sans-serif|serif|monospace|system-ui|-apple-system|var\()/i.test(first)) return null;
  return first;
}

export function analyzeCss(sources: string[]): CssFacts {
  const facts: CssFacts = {
    vars: new Map(),
    brandVars: [],
    buttons: [],
    links: [],
    frequency: new Map(),
    background: null,
    foreground: null,
    fonts: [],
  };
  const rules: Array<{ selector: string; decls: Array<[string, string]> }> = [];
  for (const source of sources) {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      const selector = m[1]!.trim().replace(/\s+/g, ' ');
      const decls: Array<[string, string]> = [];
      for (const d of m[2]!.split(';')) {
        const i = d.indexOf(':');
        if (i <= 0) continue;
        decls.push([d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).replace(/!important/i, '').trim()]);
      }
      rules.push({ selector, decls });
    }
  }
  // Custom properties first, so a later var() resolves whatever its order.
  for (const { decls } of rules) for (const [p, v] of decls) if (p.startsWith('--') && !facts.vars.has(p)) facts.vars.set(p, v);
  for (const [name, raw] of facts.vars) {
    const hex = hexOf(resolveVars(raw, facts.vars));
    if (!hex) continue;
    if (BRAND_VAR.test(name) && !/(text|foreground|fg|light|lighter|dark|darker|hover|bg|background|border|muted|\d{2,3})/i.test(name.replace(BRAND_VAR, ''))) {
      facts.brandVars.push(hex);
    }
    if (BG_VAR.test(name) && !facts.background) facts.background = hex;
    if (FG_VAR.test(name) && !facts.foreground) facts.foreground = hex;
  }
  let rootBg: string | null = null;
  let rootFg: string | null = null;
  for (const { selector, decls } of rules) {
    if (selector.startsWith('@font-face')) {
      const fam = decls.find(([p]) => p === 'font-family');
      if (fam) {
        const name = firstFamily(fam[1]);
        if (name) facts.fonts.push(name);
      }
      continue;
    }
    const isRoot = ROOT_SELECTOR.test(selector);
    const isButton = BUTTON_SELECTOR.test(selector);
    const isLink = LINK_SELECTOR.test(selector) && !/:(?:hover|focus|active|visited)/.test(selector);
    for (const [p, raw] of decls) {
      if (p.startsWith('--')) continue;
      const value = resolveVars(raw, facts.vars);
      if (p === 'font-family' && TEXT_SELECTOR.test(selector)) {
        const name = firstFamily(value);
        if (name) facts.fonts.unshift(name);
        continue;
      }
      if (!/color|background|fill|border/.test(p)) continue;
      const colors = colorsIn(value);
      for (const c of colors) if (!isNeutral(c)) facts.frequency.set(c, (facts.frequency.get(c) ?? 0) + 1);
      const first = colors[0];
      if (!first) continue;
      if (isRoot && (p === 'background-color' || p === 'background') && !rootBg) rootBg = first;
      if (isRoot && p === 'color' && !rootFg) rootFg = first;
      if (isButton && (p === 'background-color' || p === 'background') && !isNeutral(first)) facts.buttons.push(first);
      if (isLink && p === 'color' && !isNeutral(first)) facts.links.push(first);
    }
  }
  facts.background = rootBg ?? facts.background;
  facts.foreground = rootFg ?? facts.foreground;
  return facts;
}

// --- Fonts --------------------------------------------------------------------

const FONT_ALIASES: Record<string, FormFont> = {
  'playfair display': 'playfair',
  'inter var': 'inter',
  'inter variable': 'inter',
  'dm sans': 'dm-sans',
  'space grotesk': 'space-grotesk',
  'work sans': 'work-sans',
};

/** The `fontFamily` value dForms has for a typeface name, or null. */
export function mapFont(name: string): FormFont | null {
  const key = name.trim().toLowerCase().replace(/\s+/g, ' ');
  if (FONT_ALIASES[key]) return FONT_ALIASES[key]!;
  const slug = key.replace(/ /g, '-');
  return (FORM_FONTS as readonly string[]).includes(slug) ? (slug as FormFont) : null;
}

/** Families a Google Fonts stylesheet link asks for. */
function googleFamilies(href: string): string[] {
  try {
    const u = new URL(href);
    if (!/fonts\.googleapis\.com$/i.test(u.hostname)) return [];
    return u.searchParams
      .getAll('family')
      .flatMap((f) => f.split('|'))
      .map((f) => f.split(':')[0]!.replace(/\+/g, ' ').trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

// --- Inline SVG ---------------------------------------------------------------

/**
 * An inline `<svg>` logo as a `data:` URL an `<img>` can show, when it fits the
 * 2,048 characters a stored image URL may have. An SVG drawn by an `<img>`
 * runs no script and loads nothing, and scripts and handlers are stripped
 * anyway.
 */
export function svgDataUrl(markup: string): string | null {
  let svg = markup
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!/^<svg[\s>]/i.test(svg)) return null;
  if (!/\sxmlns=/.test(svg)) svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  const url = `data:image/svg+xml,${encodeURIComponent(svg).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/')}`;
  return url.length <= MAX_IMAGE_URL ? url : null;
}

// --- JSON-LD ------------------------------------------------------------------

const ORG_TYPES = /^(?:Organization|Corporation|LocalBusiness|Brand|OnlineStore|NGO|EducationalOrganization|Store|ProfessionalService)$/;

function jsonLdFacts(blocks: string[]): { logos: string[]; names: string[] } {
  const logos: string[] = [];
  const names: string[] = [];
  const imageUrl = (v: unknown): string | null => {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return imageUrl(v[0]);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return typeof o.url === 'string' ? o.url : typeof o.contentUrl === 'string' ? o.contentUrl : null;
    }
    return null;
  };
  const visit = (node: unknown, depth: number) => {
    if (depth > 6 || !node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.slice(0, 50).forEach((n) => visit(n, depth + 1));
    const o = node as Record<string, unknown>;
    const types = ([] as unknown[]).concat(o['@type'] ?? []).map(String);
    if (types.some((t) => ORG_TYPES.test(t))) {
      const logo = imageUrl(o.logo);
      if (logo) logos.push(logo);
      if (typeof o.name === 'string') names.push(o.name);
    }
    for (const key of ['@graph', 'publisher', 'brand', 'author', 'provider', 'mainEntity']) visit(o[key], depth + 1);
  };
  for (const block of blocks.slice(0, 20)) {
    try {
      visit(JSON.parse(block.trim()), 0);
    } catch {
      // A malformed block says nothing.
    }
  }
  return { logos, names };
}

// --- Reading a page -----------------------------------------------------------

const CONFIDENCE_RANK: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };
const SOURCE_RANK: Record<LogoSource, number> = {
  json_ld: 8,
  header_img: 7,
  inline_svg: 6,
  img: 5,
  apple_touch_icon: 4,
  manifest_icon: 3,
  og_image: 2,
  icon: 1,
};

/** What the page alone says, before its stylesheets and manifest are read. */
export interface PageFacts {
  base: string;
  siteName: string | null;
  logos: LogoCandidate[];
  themeColor: string | null;
  tileColor: string | null;
  stylesheets: string[];
  manifest: string | null;
  inlineCss: string[];
  googleFonts: string[];
  svgTooLarge: boolean;
}

function siteNameFromTitle(title: string | null): string | null {
  if (!title) return null;
  const parts = title
    .split(/\s[|\-\u2013\u2014\u00b7:\u2022]\s/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2);
  if (parts.length <= 1) return title.slice(0, 80) || null;
  return [...parts].sort((a, b) => a.length - b.length)[0]!.slice(0, 80);
}

export function readPage(html: string, pageUrl: string): PageFacts {
  const scan = scanHtml(html);
  const base = absolute(scan.base ?? undefined, pageUrl) ?? pageUrl;
  const logos: LogoCandidate[] = [];
  const add = (raw: string | undefined, source: LogoSource, confidence: Confidence) => {
    const url = absolute(raw, base);
    if (url) logos.push({ url, source, confidence, https: url.startsWith('https:') || url.startsWith('data:') });
  };

  const ld = jsonLdFacts(scan.jsonLd);
  for (const l of ld.logos) add(l, 'json_ld', 'high');

  for (const { tag, inHeader, inLogo, inOthers, inFooter } of scan.imgs) {
    const a = tag.attrs;
    if (a.width === '1' || a.height === '1') continue;
    const src = a.src && !/^data:image\/gif/i.test(a.src) ? a.src : (a['data-src'] ?? fromSrcset(a.srcset ?? a['data-srcset']));
    const self = LOGOISH.test(`${a.class ?? ''} ${a.id ?? ''} ${a.alt ?? ''} ${a.title ?? ''}`) || /logo/i.test(src ?? '');
    if (!self && !inLogo) continue;
    if (inOthers) add(src, 'img', 'low');
    else if (inHeader) add(src, 'header_img', 'high');
    else if (inFooter) add(src, 'img', 'low');
    else add(src, 'img', 'medium');
  }

  let svgTooLarge = false;
  for (const svg of scan.svgs) {
    if (!svg.inLogo) continue;
    const url = svgDataUrl(svg.markup);
    if (url) logos.push({ url, source: 'inline_svg', confidence: svg.inHeader ? 'medium' : 'low', https: true });
    else svgTooLarge = true;
  }

  const stylesheets: string[] = [];
  const googleFonts: string[] = [];
  let manifest: string | null = null;
  for (const link of scan.links) {
    const rel = (link.attrs.rel ?? '').toLowerCase().split(/\s+/);
    const href = link.attrs.href;
    if (rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed')) add(href, 'apple_touch_icon', 'medium');
    else if (rel.includes('icon')) {
      const size = Number((link.attrs.sizes ?? '').split('x')[0]) || 0;
      const svg = /\.svg(\?|$)/i.test(href ?? '') || /svg/i.test(link.attrs.type ?? '');
      add(href, 'icon', svg || size >= 128 ? 'medium' : 'low');
    } else if (rel.includes('manifest') && !manifest) manifest = absolute(href, base);
    else if (rel.includes('stylesheet') && !/print/i.test(link.attrs.media ?? '')) {
      const url = absolute(href, base);
      if (!url) continue;
      const fams = googleFamilies(url);
      if (fams.length) googleFonts.push(...fams);
      else stylesheets.push(url);
    }
  }

  let themeColor: string | null = null;
  let tileColor: string | null = null;
  let ogSite: string | null = null;
  let appName: string | null = null;
  for (const meta of scan.metas) {
    const key = (meta.attrs.name ?? meta.attrs.property ?? '').toLowerCase();
    const content = meta.attrs.content ?? '';
    if (key === 'theme-color' && (!themeColor || !/dark/i.test(meta.attrs.media ?? ''))) themeColor = hexOf(content) ?? themeColor;
    else if (key === 'msapplication-tilecolor') tileColor = hexOf(content);
    else if (key === 'og:image:secure_url' || key === 'og:image') add(content, 'og_image', 'low');
    else if (key === 'og:site_name') ogSite = content.trim() || null;
    else if (key === 'application-name') appName = content.trim() || null;
  }

  return {
    base,
    siteName: ogSite ?? appName ?? ld.names[0]?.trim() ?? siteNameFromTitle(scan.title),
    logos,
    themeColor,
    tileColor,
    stylesheets,
    manifest,
    inlineCss: [...scan.styles, ...scan.styleAttrs.map((s) => `${s.tag}${s.classes.trim() ? `.${s.classes.trim().split(/\s+/).join('.')}` : ''}{${s.style}}`)],
    googleFonts,
    svgTooLarge,
  };
}

interface ManifestFacts {
  themeColor: string | null;
  backgroundColor: string | null;
  name: string | null;
  icon: string | null;
}

function readManifest(text: string, url: string): ManifestFacts {
  try {
    const m = JSON.parse(text) as Record<string, unknown>;
    const icons = Array.isArray(m.icons) ? (m.icons as Array<Record<string, unknown>>) : [];
    const size = (i: Record<string, unknown>) => Number(String(i.sizes ?? '').split(/[x\s]/)[0]) || 0;
    const best = icons.filter((i) => typeof i.src === 'string' && !/monochrome/.test(String(i.purpose ?? ''))).sort((a, b) => size(b) - size(a))[0];
    return {
      themeColor: typeof m.theme_color === 'string' ? hexOf(m.theme_color) : null,
      backgroundColor: typeof m.background_color === 'string' ? hexOf(m.background_color) : null,
      name: typeof m.name === 'string' ? m.name : typeof m.short_name === 'string' ? m.short_name : null,
      icon: best ? absolute(String(best.src), url) : null,
    };
  } catch {
    return { themeColor: null, backgroundColor: null, name: null, icon: null };
  }
}

/** Ranks, de-duplicates and cuts the logo list. */
function rankLogos(logos: LogoCandidate[]): LogoCandidate[] {
  const seen = new Map<string, LogoCandidate>();
  for (const l of logos) {
    const prev = seen.get(l.url);
    if (!prev || CONFIDENCE_RANK[l.confidence] > CONFIDENCE_RANK[prev.confidence]) seen.set(l.url, l);
  }
  return [...seen.values()]
    .sort(
      (a, b) =>
        CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence] ||
        Number(b.https) - Number(a.https) ||
        SOURCE_RANK[b.source] - SOURCE_RANK[a.source],
    )
    .slice(0, MAX_LOGOS);
}

/** Puts together what the page, its CSS and its manifest say. Pure: specs feed it fixtures. */
export function assembleBranding(page: PageFacts, pageUrl: string, css: CssFacts, manifest: ManifestFacts | null, notes: string[]): WebsiteBranding {
  const logos = [...page.logos];
  if (manifest?.icon) logos.push({ url: manifest.icon, source: 'manifest_icon', confidence: 'medium', https: manifest.icon.startsWith('https:') });
  const ranked = rankLogos(logos);

  const scores = new Map<string, { score: number; sources: Set<ColorSource> }>();
  const vote = (hex: string | null | undefined, source: ColorSource, weight: number) => {
    if (!hex || isNeutral(hex)) return;
    const entry = scores.get(hex) ?? { score: 0, sources: new Set<ColorSource>() };
    entry.score += weight;
    entry.sources.add(source);
    scores.set(hex, entry);
  };
  vote(page.themeColor, 'theme_color', 6);
  for (const hex of new Set(css.brandVars)) vote(hex, 'css_brand_variable', 5);
  for (const hex of new Set(css.buttons)) vote(hex, 'button', 4);
  vote(page.tileColor, 'tile_color', 3);
  vote(manifest?.themeColor, 'manifest', 3);
  for (const hex of new Set(css.links)) vote(hex, 'link', 2);
  for (const [hex, count] of css.frequency) vote(hex, 'css_frequency', Math.min(count, 10) * 0.5);
  const candidates = [...scores.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 6)
    .map(([value, e]) => ({ value, sources: [...e.sources] }));
  const primary = candidates[0]?.value ?? null;

  let background = css.background ?? manifest?.backgroundColor ?? null;
  let foreground = css.foreground;
  // A colour pair that cannot be read is worse than none: leave both to the form.
  if (background && foreground && background === foreground) {
    background = null;
    foreground = null;
  }

  const detected: string[] = [];
  for (const f of [...css.fonts, ...page.googleFonts]) {
    const clean = f.replace(/\s+/g, ' ').trim().slice(0, 64);
    if (clean && !detected.some((d) => d.toLowerCase() === clean.toLowerCase())) detected.push(clean);
  }
  const fontFamily = detected.map(mapFont).find((f): f is FormFont => f !== null) ?? null;

  const logo = ranked.find((l) => l.https && l.confidence !== 'low')?.url ?? ranked.find((l) => l.https)?.url;
  if (!ranked.length) notes.push('No logo was found on the page. Ask for the logo as an https image URL.');
  else if (!ranked.some((l) => l.https)) notes.push('The logos found are served over http, which an https form page blocks. Ask for an https version.');
  if (page.svgTooLarge) notes.push('The logo on the page is an inline SVG too large to store as an image URL.');
  if (!primary) notes.push('No brand colour stood out on the page. Ask for the colour as a hex code.');
  if (detected.length && !fontFamily) notes.push(`The site uses ${detected[0]}, which is not one of the typefaces dForms offers.`);

  return {
    url: pageUrl,
    siteName: page.siteName ?? manifest?.name ?? null,
    logos: ranked,
    colors: { primary, background, foreground, candidates },
    fonts: { detected: detected.slice(0, 6), fontFamily },
    suggested: {
      ...(logo ? { logo } : {}),
      ...(primary ? { primaryColor: primary } : {}),
      ...(background ? { background } : {}),
      ...(foreground ? { foreground } : {}),
      ...(fontFamily ? { fontFamily } : {}),
    },
    notes,
  };
}

export interface ReadOptions {
  fetch?: WebsiteFetcher;
  now?: () => number;
}

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

function looksLikeHtml(res: FetchedResource): boolean {
  if (HTML_TYPES.has(res.contentType)) return true;
  if (res.contentType && res.contentType !== 'text/plain' && res.contentType !== 'application/octet-stream') return false;
  return /^\s*(?:<!doctype html|<html|<head|<!--)/i.test(res.body.subarray(0, 512).toString('latin1'));
}

/**
 * Read a website and say what its brand looks like. Throws `WebsiteFetchError`
 * when the URL is not a public website (`URL_NOT_ALLOWED`) or the page cannot
 * be read as HTML (`WEBSITE_UNREADABLE`). A stylesheet or manifest that fails
 * is skipped.
 */
export async function readWebsiteBranding(url: URL, opts: ReadOptions = {}): Promise<WebsiteBranding> {
  const fetcher = opts.fetch ?? safeFetch;
  const now = opts.now ?? Date.now;
  const deadline = now() + WEBSITE_READ_BUDGET_MS;
  const res = await fetcher(url.toString(), {
    deadline,
    maxBytes: MAX_PAGE_BYTES,
    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    now,
  });
  if (!looksLikeHtml(res)) {
    throw new WebsiteFetchError('WEBSITE_UNREADABLE', `That address serves ${res.contentType || 'something'} rather than a web page.`);
  }
  const notes: string[] = [];
  if (res.truncated) notes.push('The page is very large; only its first part was read.');
  const page = readPage(bodyText(res), res.url);

  const sub = (target: string, maxBytes: number, accept: string) =>
    fetcher(target, { deadline: Math.min(deadline, now() + SUBRESOURCE_TIMEOUT_MS), maxBytes, accept, now }).catch(() => null);
  const [sheets, manifestRes] = await Promise.all([
    Promise.all(page.stylesheets.slice(0, MAX_STYLESHEETS).map((s) => sub(s, MAX_CSS_BYTES, 'text/css,*/*;q=0.1'))),
    page.manifest ? sub(page.manifest, MAX_MANIFEST_BYTES, 'application/manifest+json,application/json,*/*;q=0.1') : Promise.resolve(null),
  ]);
  const css: string[] = [...page.inlineCss];
  let budget = MAX_TOTAL_CSS_BYTES;
  for (const s of sheets) {
    if (!s || HTML_TYPES.has(s.contentType) || budget <= 0) continue;
    const text = bodyText(s).slice(0, budget);
    budget -= text.length;
    css.push(text);
  }
  const manifest = manifestRes && !HTML_TYPES.has(manifestRes.contentType) ? readManifest(bodyText(manifestRes), manifestRes.url) : null;
  return assembleBranding(page, res.url, analyzeCss(css), manifest, notes);
}
