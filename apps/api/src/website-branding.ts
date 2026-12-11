/**
 * What a website's own markup says about its brand: logo candidates, colours,
 * typeface and name, for `GET /v1/branding/website` and the MCP tool
 * `get_website_branding`. The agent shows what was found and the person
 * decides; nothing here writes, and nothing read is stored.
 *
 * The page is read through `website-fetch.ts` (the SSRF guard), then its
 * `<head>`, header and CSS are scanned with a small tag reader: no DOM, no
 * script. Linked stylesheets and the web app manifest are read too, and the
 * likeliest logo candidates are fetched (their first 32 KB, through the same
 * guard) so the logo suggested is an image that loads, at logo size. All of it
 * within one shared deadline and a byte budget.
 *
 * The logo is looked for in this order: the header's own logo (an `<img>`
 * named logo or sitting in the header's link home, an inline SVG, a CSS
 * background on a logo element), the JSON-LD Organization logo (trusted first
 * only when something vouches for it), the app icons (apple-touch-icon, the
 * manifest's, a large `rel=icon`), and og:image last, only when it looks like
 * a logo. A favicon too small for a logo is listed but never suggested.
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
/** An inline SVG longer than this can never fit an image URL once encoded. */
const MAX_SVG_MARKUP = 8192;

export type LogoSource =
  | 'json_ld'
  | 'header_img'
  | 'img'
  | 'inline_svg'
  | 'css_background'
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
const RAW_TEXT = new Set(['script', 'style', 'title', 'textarea']);

/**
 * A class or id token that names the brand's own mark: anything with `logo` in
 * it (but not `logos`, a wall of them), and `brand` as a word of its own
 * (`brand`, `navbar-brand`, `site-branding`, `brand-logo`). A design system's module names
 * (`Primer_Brand__Image-module`) say nothing about the image.
 */
const LOGO_TOKEN = /logo(?!s)|^(?:[a-z0-9]+[-_])*brand(?:ing)?(?:[-_](?:logo|mark|link|img|image|icon|home|name))?$/i;

/** True when one of the class or id tokens names a logo. */
export function logoishTokens(classesAndId: string): boolean {
  for (const token of classesAndId.split(/\s+/)) if (token && LOGO_TOKEN.test(token)) return true;
  return false;
}

/** Sections of a page full of other companies' logos. */
const OTHERS_LOGOS = /client|partner|customer|sponsor|testimonial|trusted|award|press|integration|marquee|carousel|slider|logos(?![a-z])/i;
const HEADERISH = /(^|[\s_-])(header|navbar|nav|masthead|topbar|site-head)([\s_-]|$)/i;

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '');

/**
 * What kind of link to the site's own home page an href is: `root` for `/` or
 * `/index.html`, `lang` for a language's home (`/es/`, `/en-us/`), null for
 * anything else. A header puts its logo in one, named or not; a language
 * switcher puts its flags in the `lang` kind. An absolute link counts only on
 * the page's own host, so a header's social icons (`https://x.com/`) never do.
 */
export function homeHrefKind(href: string | undefined, pageUrl?: string): 'root' | 'lang' | null {
  const h = href?.trim();
  if (!h || h.startsWith('#')) return null;
  try {
    const page = new URL(pageUrl ?? 'https://home.invalid/');
    const u = new URL(h, page);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (bareHost(u.hostname) !== bareHost(page.hostname)) return null;
    if (u.search) return null;
    if (/^\/(?:index\.(?:html?|php))?$/i.test(u.pathname)) return 'root';
    if (/^\/[a-z]{2}(?:[-_][a-z]{2})?\/?$/i.test(u.pathname)) return 'lang';
    return null;
  } catch {
    return null;
  }
}

/** A link to the site's own home page, of either kind. */
export function isHomeHref(href: string | undefined, pageUrl?: string): boolean {
  return homeHrefKind(href, pageUrl) !== null;
}

/** A language switcher (WPML, Polylang, Weglot, GTranslate or hand made): its flags link home too. */
const LANG_SWITCHER = /(^|[\s_-])(lang|langs|language|languages|idioma|idiomas|locale|locales|wpml|pll|polylang|weglot|gtranslate|flags?)([\s_-]|$)/i;

/**
 * Words that name an icon rather than a brand: a flag, a language, a house.
 * Read on an unnamed image's path and classes, or an SVG's classes and label,
 * when the only reason to take it is the link home it sits in.
 */
const NOT_A_LOGO = /(?:^|[^a-z])(?:flags?|banderas?|lang|langs|language|languages|idiomas?|locale|wpml|house|home|casa|inicio|icons?|iconos?)(?:[^a-z]|$)/i;
/** The alt of a flag: a language's name or code. */
const LANGUAGE_ALT = /^\s*(?:[a-z]{2}(?:[-_][a-z]{2})?|english|espa[nñ]ol|portugu[eê]s|fran[cç]ais|deutsch|italiano|flag|bandera)\s*$/i;

/** A width or height attribute in pixels, or null when it is not one (`auto`, `100%`). */
function pxAttr(v: string | undefined): number | null {
  return v && /^\s*\d+(?:\.\d+)?\s*(?:px)?\s*$/i.test(v) ? Number.parseFloat(v) : null;
}

/** Sized like an icon, not a logo: narrower than 48 px, or shorter than 20 px. */
function iconSized(attrs: Record<string, string>): boolean {
  const w = pxAttr(attrs.width);
  const h = pxAttr(attrs.height);
  return (w !== null && w < 48) || (h !== null && h < 20);
}

interface Frame {
  name: string;
  header: boolean;
  logo: boolean;
  others: boolean;
  footer: boolean;
  home: boolean;
  lang: boolean;
}

interface Scan {
  base: string | null;
  title: string | null;
  metas: Tag[];
  links: Tag[];
  imgs: Array<{ tag: Tag; inHeader: boolean; inLogo: boolean; inOthers: boolean; inFooter: boolean; inHome: boolean; inLang: boolean }>;
  svgs: Array<{ markup: string; inHeader: boolean; inLogo: boolean }>;
  jsonLd: string[];
  styles: string[];
  styleAttrs: Array<{ tag: string; style: string; classes: string }>;
}

const classIdOf = (t: Tag) => `${t.attrs.class ?? ''} ${t.attrs.id ?? ''}`;

/** One pass over the markup: the tags and texts the reader needs, with where each image sat. */
export function scanHtml(html: string, pageUrl?: string): Scan {
  const out: Scan = { base: null, title: null, metas: [], links: [], imgs: [], svgs: [], jsonLd: [], styles: [], styleAttrs: [] };
  const stack: Frame[] = [];
  // ASCII only, so every index found in `lower` is the same index in `html`
  // (`'\u0130'.toLowerCase()` is two characters long and would shift them).
  const lower = html.replace(/[A-Z]+/g, (s) => s.toLowerCase());
  // How many open elements carry each flag, and each name: O(1) ancestry
  // questions however deep the page nests.
  const depth = { header: 0, logo: 0, others: 0, footer: 0, home: 0, lang: 0 };
  // Links home opened in the current header so far: a language's home
  // (`/es/`) is the logo's link only when it is the first one.
  let headerHomeLinks = 0;
  const openNames = new Map<string, number>();
  const within = (key: keyof typeof depth) => depth[key] > 0;
  const pop = () => {
    const f = stack.pop()!;
    for (const k of Object.keys(depth) as Array<keyof typeof depth>) if (f[k]) depth[k]--;
    openNames.set(f.name, (openNames.get(f.name) ?? 1) - 1);
  };
  /** Where the closing quote of a quote opened at `at` is, or -1. Remembers a quote that never closes again. */
  const noCloseAfter: Record<string, number> = { '"': Infinity, "'": Infinity };
  const closingQuote = (q: string, at: number) => {
    if (at >= noCloseAfter[q]!) return -1;
    const i = html.indexOf(q, at + 1);
    if (i < 0) noCloseAfter[q] = at;
    return i;
  };
  // A hand-written scanner rather than one regex over the page: a hostile page
  // (thousands of `<a ` with no `>`, an unclosed comment or quote) made the
  // regex backtrack in quadratic time and hold the event loop for seconds.
  // Every step here moves forward. A quote opens a value only right after `=`
  // and only when it closes, as browsers read it (`alt=Bob's` is one word).
  const NAME = /\/?([a-zA-Z][a-zA-Z0-9:-]*)/y;
  let pos = 0;
  for (;;) {
    const lt = html.indexOf('<', pos);
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      if (end < 0) break;
      pos = end + 3;
      continue;
    }
    NAME.lastIndex = lt + 1;
    const nm = NAME.exec(html);
    if (!nm) {
      pos = lt + 1;
      continue;
    }
    let gt = NAME.lastIndex;
    let prev = '';
    for (; gt < html.length; gt++) {
      const c = html[gt]!;
      if (c === '>') break;
      if ((c === '"' || c === "'") && prev === '=') {
        const close = closingQuote(c, gt);
        if (close >= 0) {
          gt = close;
          prev = c;
          continue;
        }
      }
      if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r' && c !== '\f') prev = c;
    }
    if (gt >= html.length) break;
    const rawAttrs = html.slice(NAME.lastIndex, gt);
    const start = lt;
    pos = gt + 1;
    const name = nm[1]!.toLowerCase();
    const closing = html[lt + 1] === '/';
    if (closing) {
      // Close up to the nearest open element of that name; a stray closing tag closes nothing.
      if ((openNames.get(name) ?? 0) > 0) {
        while (stack.length && stack[stack.length - 1]!.name !== name) pop();
        if (stack.length) pop();
      }
      continue;
    }
    const tag: Tag = { name, attrs: parseAttrs(rawAttrs) };
    const selfClosing = rawAttrs.trimEnd().endsWith('/');
    if (tag.attrs.style && out.styleAttrs.length < 2000) out.styleAttrs.push({ tag: name, style: tag.attrs.style, classes: classIdOf(tag) });

    if (RAW_TEXT.has(name) && !selfClosing) {
      const end = lower.indexOf(`</${name}`, pos);
      const text = html.slice(pos, end < 0 ? html.length : end);
      pos = end < 0 ? html.length : end;
      if (name === 'title' && out.title === null) out.title = decodeEntities(text).replace(/\s+/g, ' ').trim();
      else if (name === 'style' && !/print/i.test(tag.attrs.media ?? '')) out.styles.push(text);
      else if (name === 'script' && /ld\+json/i.test(tag.attrs.type ?? '')) out.jsonLd.push(text);
      continue;
    }
    if (name === 'svg' && !selfClosing) {
      // `</svg >` is a closing tag too.
      const end = lower.indexOf('</svg', pos);
      const endGt = end < 0 ? -1 : html.indexOf('>', end);
      const stop = endGt < 0 ? html.length : endGt + 1;
      // The mark inside the header's link home is the logo, whatever its classes say.
      // A flag or house icon in a link home is not: it says so in its
      // classes or label, sits in a language switcher, or is icon sized.
      const homeMark =
        within('home') &&
        within('header') &&
        !within('others') &&
        !within('lang') &&
        !iconSized(tag.attrs) &&
        !NOT_A_LOGO.test(`${classIdOf(tag)} ${tag.attrs['aria-label'] ?? ''} ${tag.attrs.title ?? ''}`);
      const inLogo = within('logo') || logoishTokens(classIdOf(tag)) || /logo/i.test(tag.attrs['aria-label'] ?? '') || homeMark;
      // Only the length of a large one is kept: it can never fit an image URL.
      if (inLogo || within('header')) {
        const markup = stop - start <= MAX_SVG_MARKUP ? html.slice(start, stop) : '';
        out.svgs.push({ markup, inHeader: within('header'), inLogo });
      }
      pos = stop;
      continue;
    }
    if (name === 'base' && out.base === null && tag.attrs.href) out.base = tag.attrs.href;
    else if (name === 'meta') out.metas.push(tag);
    else if (name === 'link') out.links.push(tag);
    else if (name === 'img' || (name === 'source' && tag.attrs.srcset)) {
      out.imgs.push({
        tag,
        inHeader: within('header'),
        inLogo: within('logo'),
        inOthers: within('others'),
        inFooter: within('footer'),
        inHome: within('home'),
        inLang: within('lang'),
      });
    }

    if (VOID.has(name) || selfClosing) continue;
    if (stack.length >= 512) continue;
    const ci = classIdOf(tag);
    const header = name === 'header' || name === 'nav' || tag.attrs.role === 'banner' || HEADERISH.test(ci);
    if (header && !within('header')) headerHomeLinks = 0;
    const lang = LANG_SWITCHER.test(ci) || (name === 'a' && !!tag.attrs.hreflang);
    let home = false;
    if (name === 'a' && !lang && !within('lang')) {
      const kind = /(^|\s)home(\s|$)/i.test(tag.attrs.rel ?? '') ? 'root' : homeHrefKind(tag.attrs.href, pageUrl);
      const inHeader = header || within('header');
      // A bare `/` is home anywhere; a language's home only as the header's
      // first link home, where the logo sits, never a switcher's later flag.
      home = kind === 'root' || (kind === 'lang' && !(inHeader && headerHomeLinks > 0));
      if (kind && inHeader) headerHomeLinks++;
    }
    const frame: Frame = {
      name,
      header,
      logo: logoishTokens(ci) || /logo/i.test(tag.attrs['aria-label'] ?? '') || /logo/i.test(tag.attrs.title ?? ''),
      others: OTHERS_LOGOS.test(ci),
      footer: name === 'footer' || /footer/i.test(ci),
      home,
      lang,
    };
    stack.push(frame);
    for (const k of Object.keys(depth) as Array<keyof typeof depth>) if (frame[k]) depth[k]++;
    openNames.set(name, (openNames.get(name) ?? 0) + 1);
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

/**
 * The URL of the largest candidate of a `srcset` (the first one when none
 * says a size). Parsed as the HTML standard does: a URL runs to the next
 * whitespace (it may hold commas, as image CDNs write them), trailing commas
 * end it, and its descriptor runs to the next comma.
 */
export function fromSrcset(srcset: string | undefined): string | undefined {
  if (!srcset) return undefined;
  const items: Array<{ url: string; size: number }> = [];
  let i = 0;
  const n = srcset.length;
  const space = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f';
  while (i < n && items.length < 64) {
    while (i < n && (space(srcset[i]) || srcset[i] === ',')) i++;
    let j = i;
    while (j < n && !space(srcset[j])) j++;
    let url = srcset.slice(i, j);
    let descriptor = '';
    i = j;
    if (url.endsWith(',')) url = url.replace(/,+$/, '');
    else {
      const comma = srcset.indexOf(',', i);
      descriptor = srcset.slice(i, comma < 0 ? n : comma).trim();
      i = comma < 0 ? n : comma + 1;
    }
    if (url) items.push({ url, size: Number(descriptor.replace(/[wx]$/, '')) || 0 });
  }
  if (!items.length) return undefined;
  return items.reduce((best, it) => (it.size > best.size ? it : best)).url;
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
  // `url(#gradient)` names an element, not a colour. The function's argument
  // is bounded, so an unclosed `rgb(` repeated cannot scan to the end each time.
  const re = /#[0-9a-f]{3,8}\b|(?:rgba?|hsla?)\([^)]{0,64}\)/gi;
  value = withoutUrls(value);
  let m: RegExpExecArray | null;
  while ((m = re.exec(value))) {
    const hex = hexOf(m[0]);
    if (hex) out.push(hex);
  }
  return out;
}

/** A CSS value without its `url(...)` parts (an unclosed one runs to the end). */
function withoutUrls(value: string): string {
  const lower = value.toLowerCase();
  let at = lower.indexOf('url(');
  if (at < 0) return value;
  let out = '';
  let pos = 0;
  while (at >= 0) {
    out += value.slice(pos, at);
    const close = value.indexOf(')', at + 4);
    if (close < 0) return out;
    pos = close + 1;
    at = lower.indexOf('url(', pos);
  }
  return out + value.slice(pos);
}

/** CSS without its comments; an unclosed one runs to the end. */
function withoutComments(css: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const open = css.indexOf('/*', pos);
    if (open < 0) return out + css.slice(pos);
    out += css.slice(pos, open);
    const close = css.indexOf('*/', open + 2);
    if (close < 0) return out;
    pos = close + 2;
  }
}

/**
 * The innermost `selector { declarations }` rules of a stylesheet, in order:
 * an at-rule's block (`@media ... {`) is stepped into, and a statement such as
 * `@charset "UTF-8";` or `@import url(x.css);` before a rule is not part of its
 * selector. Linear: every step moves forward, and each brace is found once.
 */
function cssRules(css: string): Array<{ selector: string; body: string }> {
  const rules: Array<{ selector: string; body: string }> = [];
  let pos = 0;
  let nextOpen = -2;
  let nextClose = -2;
  for (;;) {
    if (nextOpen !== -1 && nextOpen < pos) nextOpen = css.indexOf('{', pos);
    if (nextOpen < 0) break;
    const open = nextOpen;
    if (nextClose !== -1 && nextClose <= open) nextClose = css.indexOf('}', open + 1);
    if (nextClose < 0) break;
    const innerOpen = css.indexOf('{', open + 1);
    if (innerOpen >= 0 && innerOpen < nextClose) {
      // `@media screen {` (or a broken rule): what follows holds the rules.
      pos = open + 1;
      continue;
    }
    let selector = css.slice(pos, open);
    const lastClose = selector.lastIndexOf('}');
    if (lastClose >= 0) selector = selector.slice(lastClose + 1);
    selector = selector.slice(selector.lastIndexOf(';') + 1);
    rules.push({ selector, body: css.slice(open + 1, nextClose) });
    pos = nextClose + 1;
  }
  return rules;
}

// --- CSS ----------------------------------------------------------------------

interface CssFacts {
  /** Images a rule for a logo element draws as its background, absolute, with how likely each is the site's own. */
  logos: Array<{ url: string; confidence: Confidence }>;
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

/**
 * `var(--x, fallback)` replaced by what `--x` holds, one level deep. Scanned
 * by hand: each `)` is found once and a `var(` whose `)` is far away is left
 * as is, so a value of unclosed `var(` runs in linear time.
 */
function resolveVars(value: string, vars: Map<string, string>): string {
  const NAME = /\s*(--[\w-]{1,128})\s*(,)?\s*/y;
  let out = '';
  let pos = 0;
  let close = -2;
  for (;;) {
    const at = value.indexOf('var(', pos);
    if (at < 0) break;
    if (close !== -1 && close < at) close = value.indexOf(')', at + 4);
    if (close < 0) break;
    NAME.lastIndex = at + 4;
    const m = close - at <= 2048 ? NAME.exec(value) : null;
    if (!m || NAME.lastIndex > close || (!m[2] && NAME.lastIndex !== close)) {
      out += value.slice(pos, at + 4);
      pos = at + 4;
      continue;
    }
    out += value.slice(pos, at) + (vars.get(m[1]!) ?? (m[2] ? value.slice(NAME.lastIndex, close) : ''));
    pos = close + 1;
  }
  return out + value.slice(pos);
}

/** Typefaces that draw icons, not text: never a brand's typeface. */
const ICON_FONT =
  /\b(?:font ?awesome|icomoon|icons?|icofont|glyph(?:icons)?|dashicons|material (?:symbols|icons)|fontello|eicons|elementor|slick|swiper|bootstrap-icons|feather)\b/i;

/**
 * The first family of a `font-family` list, without quotes. The names
 * next/font generates (`__Inter_d65c78`, `__DM_Sans_Fallback_1a2b3c`) read as
 * the typeface they load.
 */
export function firstFamily(value: string): string | null {
  let first = value.split(',')[0]?.trim().replace(/^["']|["']$/g, '').trim();
  const next = first?.match(/^__(.+?)(?:_Fallback)?_[0-9a-f]{6}$/i);
  if (next) first = next[1]!.replace(/_/g, ' ');
  if (!first || /^(?:inherit|initial|unset|sans-serif|serif|monospace|system-ui|-apple-system|var\()/i.test(first)) return null;
  if (ICON_FONT.test(first)) return null;
  return first;
}

/** CSS text and the URL its relative `url()` values resolve against (the stylesheet's, or the page's for inline CSS). */
export interface CssSource {
  text: string;
  base: string;
}

/** The first `url(...)` of a CSS value, unquoted. */
function firstCssUrl(value: string): string | null {
  const at = value.toLowerCase().indexOf('url(');
  if (at < 0) return null;
  const close = value.indexOf(')', at + 4);
  if (close < 0 || close - at > MAX_IMAGE_URL + 8) return null;
  return value
    .slice(at + 4, close)
    .trim()
    .replace(/^(["'])([\s\S]*)\1$/, '$2')
    .trim() || null;
}

/** A class or id that names THE logo of the site (`.logo`, `#site-logo`, `.navbar-brand`), not one logo among others (`.svg-Wikinews-logo_sister`). */
const MAIN_LOGO_TOKEN =
  /^(?:(?:site|main|header|nav|navbar|top|custom|company|brand)[-_]?)?(?:logo|brand|branding)(?:[-_]?(?:link|img|image|wrapper|container|main|header|home))?$/i;

/**
 * How likely a rule's background is the site's logo: high for the main logo
 * element inside a header selector, medium for the main logo element, low for
 * any other logo-named element; null when the selector is not about a logo or
 * is about a wall of other companies' logos.
 */
function logoSelector(selector: string): Confidence | null {
  if (OTHERS_LOGOS.test(selector)) return null;
  const tokens = [...selector.matchAll(/[.#]([\w-]+)/g)].map((m) => m[1]!);
  if (!logoishTokens(tokens.join(' '))) return null;
  if (!tokens.some((t) => MAIN_LOGO_TOKEN.test(t))) return 'low';
  return HEADERISH.test(selector) ? 'high' : 'medium';
}

export function analyzeCss(sources: Array<string | CssSource>): CssFacts {
  const facts: CssFacts = {
    logos: [],
    vars: new Map(),
    brandVars: [],
    buttons: [],
    links: [],
    frequency: new Map(),
    background: null,
    foreground: null,
    fonts: [],
  };
  const rules: Array<{ selector: string; decls: Array<[string, string]>; base: string | null }> = [];
  for (const source of sources) {
    const { text, base } = typeof source === 'string' ? { text: source, base: null } : source;
    for (const rule of cssRules(withoutComments(text))) {
      const selector = rule.selector.trim().replace(/\s+/g, ' ');
      const decls: Array<[string, string]> = [];
      for (const d of rule.body.split(';')) {
        const i = d.indexOf(':');
        if (i <= 0) continue;
        decls.push([d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).replace(/!important/i, '').trim()]);
      }
      rules.push({ selector, decls, base });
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
  for (const { selector, decls, base } of rules) {
    if (selector.startsWith('@font-face')) {
      const fam = decls.find(([p]) => p === 'font-family');
      if (fam) {
        const name = firstFamily(fam[1]);
        if (name) facts.fonts.push(name);
      }
      continue;
    }
    const logoConfidence = base && facts.logos.length < 20 ? logoSelector(selector) : null;
    if (logoConfidence) {
      for (const [p, raw] of decls) {
        if (p !== 'background' && p !== 'background-image') continue;
        const ref = firstCssUrl(raw);
        // A sprite sheet holds every icon of the site, the logo among them.
        const url = ref && !/sprite/i.test(ref) ? absolute(ref, base!) : null;
        if (url) facts.logos.push({ url, confidence: logoConfidence });
      }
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
  const r = inlineSvg(markup);
  return 'url' in r ? r.url : null;
}

/** Every element an inline SVG logo may keep, by local name: shapes, groups, paints and filters. Anything else (`set`, `animate`, `a`, a script under a prefix) refuses the logo. */
const SVG_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'image',
  'text', 'tspan', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'filter',
  'feblend', 'fecolormatrix', 'fecomposite', 'fedropshadow', 'feflood', 'fegaussianblur', 'femerge', 'femergenode',
  'femorphology', 'feoffset',
]);

/** Drawing elements: an SVG with none of them (only a `<use>` of a symbol elsewhere on the page) draws nothing on its own. */
const SVG_SHAPES = /<(?:path|rect|circle|ellipse|line|polyline|polygon|image)[\s/>]/i;

/** True when every element of the markup closes, in order: what an XML parser (an `<img>` of an SVG) needs. */
function wellFormed(svg: string): boolean {
  const open: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(svg))) {
    if (svg.slice(last, m.index).includes('<')) return false;
    last = re.lastIndex;
    if (m[1]) {
      if (open.pop() !== m[2]) return false;
    } else if (!m[4]) open.push(m[2]!);
  }
  return open.length === 0 && !svg.slice(last).includes('<');
}

/**
 * An inline SVG reduced to what draws: no scripts, handlers, comments, text
 * nodes, titles, descriptions, metadata, classes, ARIA or data attributes.
 * The data URL reaches a language model as is, so nothing a page author wrote
 * as words may survive in it. `large` when it cannot fit 2,048 characters,
 * `unusable` when an `<img>` would not draw it.
 */
function inlineSvg(markup: string): { url: string } | { reason: 'large' | 'unusable' } {
  if (!markup) return { reason: 'unusable' };
  if (markup.length > MAX_SVG_MARKUP) return { reason: 'large' };
  // One pass can leave what it cut around: `<scr<script></script>ipt>` becomes
  // `<script>`. Strip until nothing changes, then check what is left against
  // what an SVG logo is made of, and refuse anything else.
  let svg = markup;
  for (let pass = 0, before = ''; svg !== before; pass++) {
    if (pass === 8) return { reason: 'unusable' };
    before = svg;
    svg = svg
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(?:[\w.-]+:)?(?:title|desc|metadata)\b[^>]*\/>/gi, '')
      .replace(/<((?:[\w.-]+:)?(?:script|style|title|desc|metadata|foreignObject))\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/[\s/]+(?:[\w.-]+:)?(?:on[a-z]+|class|role|title|label|aria-[\w-]+|data-[\w-]+)\s*=\s*("[^"]*"|'[^']*'|[^\s/>]+)/gi, ' ')
      // Editor attributes (`inkscape:label="Acme Corp"`) carry an author's words; only links and namespaces keep a prefix.
      .replace(/[\s/]+(?!xlink:href\b|xmlns:|xml:)[\w.-]+:[\w.-]+\s*=\s*("[^"]*"|'[^']*'|[^\s/>]+)/gi, ' ')
      .replace(/>[^<]*</g, '><');
  }
  svg = svg.replace(/\s{2,}/g, ' ').replace(/\s+(\/?>)/g, '$1').trim();
  for (const [, name] of svg.matchAll(/<\/?([a-zA-Z][\w:.-]*)/g)) {
    if (!SVG_ELEMENTS.has(name!.replace(/^[\w.-]+:/, '').toLowerCase())) return { reason: 'unusable' };
  }
  if (/[\s/](?:[\w.-]+:)?on[a-z]+\s*=/i.test(svg)) return { reason: 'unusable' };
  // A link points inside the logo, at an image address (an `<img>` loads none) or at an embedded raster: never a script.
  for (const [, , dq, sq] of svg.matchAll(/[\s/](?:xlink:)?href\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    if (!/^(?:#|https?:\/\/|data:image\/(?:png|jpe?g|gif|webp)[;,])/i.test((dq ?? sq ?? '').trim())) return { reason: 'unusable' };
  }
  if (!/^<svg[\s>]/i.test(svg)) return { reason: 'unusable' };
  // An unquoted attribute value is HTML, never XML.
  if (/\s[\w:-]+\s*=\s*[^"'\s>]/.test(svg)) return { reason: 'unusable' };
  // Unbalanced quotes are broken markup (and would make the check below slow).
  if ((svg.split('"').length - 1) % 2 || (svg.split("'").length - 1) % 2) return { reason: 'unusable' };
  if (!SVG_SHAPES.test(svg) || !wellFormed(svg)) return { reason: 'unusable' };
  if (!/\sxmlns=/.test(svg)) svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (/\sxlink:/.test(svg) && !/\sxmlns:xlink=/.test(svg)) svg = svg.replace(/^<svg/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  const url = `data:image/svg+xml,${encodeURIComponent(svg).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/')}`;
  return url.length <= MAX_IMAGE_URL ? { url } : { reason: 'large' };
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
/**
 * Between candidates of the same confidence, what the header shows comes
 * first: it is the logo people see. The JSON-LD logo is what the site tells
 * search engines, often an older file or a share card.
 */
const SOURCE_RANK: Record<LogoSource, number> = {
  header_img: 9,
  inline_svg: 8,
  css_background: 7,
  json_ld: 6,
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

/** Title parts that name a page, never the site. */
const GENERIC_TITLE = /^(?:home|homepage|home page|inicio|p[aá]gina de inicio|p[aá]gina principal|welcome|bienvenidos?|bienvenidas?|official site|sitio oficial|index)$/i;

function siteNameFromTitle(title: string | null): string | null {
  if (!title) return null;
  const parts = title
    .split(/\s[|\-\u2013\u2014\u00b7:\u2022]\s/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 2 && !GENERIC_TITLE.test(p));
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0]!.slice(0, 80);
  return [...parts].sort((a, b) => a.length - b.length)[0]!.slice(0, 80);
}

/** Words of a company name that say nothing about which file is its logo. */
const NAME_STOPWORDS = new Set(['the', 'and', 'inc', 'llc', 'ltd', 'sas', 'corp', 'company', 'group', 'grupo', 'com', 'www', 'official', 'oficial']);

/** A path that names a logo: `logo`, `isotipo`, `imagotipo`, `brand-mark`. */
const LOGO_PATH = /logo|isotipo|imagotipo|brand[-_]?mark/i;

/** The path of a URL, decoded; the whole string when it is not one. */
function pathOf(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname);
  } catch {
    return url;
  }
}

/** The same image, whatever its query string and host spelling. */
const sameImage = (a: string, b: string) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return bareHost(x.hostname) === bareHost(y.hostname) && x.pathname === y.pathname;
  } catch {
    return a === b;
  }
};

export function readPage(html: string, pageUrl: string): PageFacts {
  const scan = scanHtml(html, pageUrl);
  const base = absolute(scan.base ?? undefined, pageUrl) ?? pageUrl;
  const logos: LogoCandidate[] = [];
  const add = (raw: string | undefined, source: LogoSource, confidence: Confidence) => {
    const url = absolute(raw, base);
    if (url) logos.push({ url, source, confidence, https: url.startsWith('https:') || url.startsWith('data:') });
  };

  const ld = jsonLdFacts(scan.jsonLd);

  for (const { tag, inHeader, inLogo, inOthers, inFooter, inHome, inLang } of scan.imgs) {
    const a = tag.attrs;
    if (a.width === '1' || a.height === '1') continue;
    // Lazy loaders put a placeholder (a transparent gif, an empty SVG, a
    // blank.gif) in src and the real image in data-src or srcset: those win.
    const lazy = a['data-src'] || a['data-lazy-src'] || a['data-original'] || fromSrcset(a.srcset || a['data-srcset'] || a['data-lazy-srcset']);
    const dataSrc = !!a.src && /^data:/i.test(a.src);
    const src = lazy || (a.src && !dataSrc ? a.src : dataSrc && !/^data:image\/gif/i.test(a.src!) && a.src!.length > 200 ? a.src : undefined);
    const self = logoishTokens(`${a.class ?? ''} ${a.id ?? ''}`) || /logo/i.test(`${a.alt ?? ''} ${a.title ?? ''}`) || LOGO_PATH.test(pathOf(src ?? ''));
    // The image inside the header's link home is the logo, named or not,
    // unless it is a flag or a house icon: in a language switcher, icon
    // sized, or with a path, class or alt that names an icon or a language.
    const homeMark =
      inHome &&
      inHeader &&
      !inLang &&
      !iconSized(a) &&
      !NOT_A_LOGO.test(`${pathOf(src ?? '')} ${a.class ?? ''} ${a.id ?? ''}`) &&
      !LANGUAGE_ALT.test(a.alt ?? '');
    if (!self && !inLogo && !homeMark) continue;
    if (inOthers) add(src, 'img', 'low');
    else if (inHeader) add(src, 'header_img', 'high');
    else if (inFooter) add(src, 'img', 'low');
    else add(src, 'img', 'medium');
  }

  let svgTooLarge = false;
  for (const svg of scan.svgs) {
    if (!svg.inLogo) continue;
    // A wordmark set as <text> draws with fonts an <img> does not have, and
    // its text would reach the model verbatim inside the data URL.
    if (/<text[\s>]/i.test(svg.markup)) continue;
    if (!svg.markup) {
      svgTooLarge = true;
      continue;
    }
    const r = inlineSvg(svg.markup);
    if ('url' in r) logos.push({ url: r.url, source: 'inline_svg', confidence: svg.inHeader ? 'medium' : 'low', https: true });
    else if (r.reason === 'large') svgTooLarge = true;
  }

  // The JSON-LD Organization logo is what the site tells search engines, and
  // it is often stale or a decoration (dapta.ai's points at a gradient curve).
  // It is trusted as high only when its path names a logo, its file is named
  // after the site, or the page itself shows the same image.
  const shown = logos.map((l) => l.url);
  const nameTokens = (ld.names[0] ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !NAME_STOPWORDS.has(t));
  for (const raw of ld.logos) {
    const url = absolute(raw, base);
    if (!url) continue;
    const path = pathOf(url).toLowerCase();
    const file = path.slice(path.lastIndexOf('/') + 1);
    const vouched = LOGO_PATH.test(path) || nameTokens.some((t) => file.includes(t)) || shown.some((s) => sameImage(s, url));
    add(url, 'json_ld', vouched ? 'high' : 'medium');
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
      const fams = googleFamilies(url).filter((f) => !ICON_FONT.test(f));
      if (fams.length) googleFonts.push(...fams);
      else stylesheets.push(url);
    }
  }

  let themeColor: string | null = null;
  let tileColor: string | null = null;
  let ogSite: string | null = null;
  let appName: string | null = null;
  // og:image is a share card far more often than a logo: it is kept only when
  // it looks like one (a path or alt that says logo, or a square image).
  const ogImages: Array<{ url: string; alt: string; width: number; height: number }> = [];
  for (const meta of scan.metas) {
    const key = (meta.attrs.name ?? meta.attrs.property ?? '').toLowerCase();
    const content = meta.attrs.content ?? '';
    const og = ogImages[ogImages.length - 1];
    if (key === 'theme-color' && (!themeColor || !/dark/i.test(meta.attrs.media ?? ''))) themeColor = hexOf(content) ?? themeColor;
    else if (key === 'msapplication-tilecolor') tileColor = hexOf(content);
    else if (key === 'og:image' || key === 'og:image:url') ogImages.push({ url: content, alt: '', width: 0, height: 0 });
    else if (key === 'og:image:secure_url') {
      if (og && !og.url.startsWith('https:')) og.url = content;
      else if (!og) ogImages.push({ url: content, alt: '', width: 0, height: 0 });
    } else if (og && key === 'og:image:alt') og.alt = content;
    else if (og && key === 'og:image:width') og.width = Number(content) || 0;
    else if (og && key === 'og:image:height') og.height = Number(content) || 0;
    else if (key === 'og:site_name') ogSite = content.trim().slice(0, 120) || null;
    else if (key === 'application-name') appName = content.trim().slice(0, 120) || null;
  }
  for (const og of ogImages) {
    const named = LOGO_PATH.test(pathOf(og.url)) || /logo/i.test(og.alt);
    const square = og.width > 0 && og.width === og.height;
    if (named) add(og.url, 'og_image', 'medium');
    else if (square) add(og.url, 'og_image', 'low');
  }

  return {
    base,
    siteName: ogSite ?? appName ?? (ld.names.map((n) => n.trim()).find(Boolean) || null) ?? siteNameFromTitle(scan.title),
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

/** Ranks and de-duplicates the logo list. */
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
    );
}

/** Every logo candidate of the page, its CSS and its manifest, the most likely first. */
export function logoCandidates(page: PageFacts, css: Pick<CssFacts, 'logos'>, manifest: ManifestFacts | null): LogoCandidate[] {
  const logos = [...page.logos];
  for (const l of css.logos) logos.push({ url: l.url, source: 'css_background', confidence: l.confidence, https: isHttpsImage(l.url) });
  if (manifest?.icon) logos.push({ url: manifest.icon, source: 'manifest_icon', confidence: 'medium', https: isHttpsImage(manifest.icon) });
  return rankLogos(logos);
}

const isHttpsImage = (url: string) => url.startsWith('https:') || url.startsWith('data:');

// --- Checking a logo loads ----------------------------------------------------

/**
 * What fetching a candidate showed: `ok` an image of logo size, `small` an
 * image too small to be a form's logo (a 16 or 32 pixel favicon), `bad` not an
 * image at all (an error, a soft 404 page, a 1 pixel spacer). A candidate
 * with no entry was not checked (the read ran out of time first).
 */
export type LogoCheck = 'ok' | 'small' | 'bad';

/** Bytes read of a candidate: enough for the size in any image header. */
export const LOGO_CHECK_BYTES = 32_768;
/** How long one candidate gets to answer. A logo slower than this is slow on the form too. */
export const LOGO_CHECK_TIMEOUT_MS = 3_000;
/** Candidates checked at most, in the order they would be suggested. */
export const MAX_LOGO_CHECKS = 8;
/** An image whose longer side is under this is an icon, not a logo. */
export const MIN_LOGO_SIDE = 48;

/**
 * What an image's first bytes say: its width and height when the format
 * carries them (null for SVG, AVIF or a format not read), or null when the
 * bytes are not an image a browser draws. Raster images are sniffed whatever
 * the content type (browsers do too); an SVG must be served as one.
 */
export function imageInfo(body: Buffer, contentType: string): { width: number | null; height: number | null } | null {
  const b = body;
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length >= 10 && b.toString('latin1', 0, 4) === 'GIF8') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) return jpegSize(b);
  if (b.length >= 16 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return webpSize(b);
  if (b.length >= 6 && b.readUInt16LE(0) === 0 && b.readUInt16LE(2) === 1 && b.readUInt16LE(4) > 0) {
    // ICO: the largest of its images.
    let side = 0;
    for (let i = 0, n = Math.min(b.readUInt16LE(4), 64); i < n && 6 + i * 16 + 1 < b.length; i++) {
      side = Math.max(side, b[6 + i * 16]! || 256, b[6 + i * 16 + 1]! || 256);
    }
    return { width: side, height: side };
  }
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp' && /^avi[fs]$/.test(b.toString('latin1', 8, 12))) return { width: null, height: null };
  const head = b.subarray(0, 4096).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (startsWithSvgTag(head)) {
    return contentType === 'image/svg+xml' || contentType === '' || contentType === 'application/octet-stream' ? { width: null, height: null } : null;
  }
  return null;
}

/**
 * Whether a file's text starts with an `<svg` element, after an optional XML declaration, any
 * comments and an optional svg doctype. Scanned by hand (indexOf), not with one regex: a
 * repeated lazy comment group backtracks badly on crafted input (CodeQL js/redos).
 */
export function startsWithSvgTag(text: string): boolean {
  let rest = text;
  const skip = (end: string): boolean => {
    const at = rest.indexOf(end);
    if (at < 0) return false;
    rest = rest.slice(at + end.length).trimStart();
    return true;
  };
  if (/^<\?xml/i.test(rest) && !skip('>')) return false;
  while (rest.startsWith('<!--')) {
    if (!skip('-->')) return false;
  }
  if (/^<!doctype svg/i.test(rest) && !skip('>')) return false;
  return /^<svg[\s>]/i.test(rest);
}

function jpegSize(b: Buffer): { width: number | null; height: number | null } {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  // The size sits past the bytes read (a large embedded profile): still a JPEG.
  return { width: null, height: null };
}

function webpSize(b: Buffer): { width: number | null; height: number | null } {
  const chunk = b.toString('latin1', 12, 16);
  if (chunk === 'VP8X' && b.length >= 30) return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  if (chunk === 'VP8L' && b.length >= 25) {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ' && b.length >= 30) return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  return { width: null, height: null };
}

/** The order candidates are suggested in: https only, the likelier ones first, a low confidence one last. */
function suggestionOrder(logos: LogoCandidate[]): LogoCandidate[] {
  const usable = logos.filter((l) => l.https);
  return [...usable.filter((l) => l.confidence !== 'low'), ...usable.filter((l) => l.confidence === 'low')];
}

/**
 * The candidate to suggest: the first, in suggestion order, seen to load at
 * logo size; failing that, the first one nothing was learned about (the read
 * ran out of time, or the site turned the check away). Never one that did not
 * load or is icon sized.
 */
function pickLogo(logos: LogoCandidate[], checks: ReadonlyMap<string, LogoCheck>): LogoCandidate | undefined {
  const usable = logos.filter((l) => l.https);
  // A low confidence candidate (a footer or a client's logo) only when nothing likelier will do.
  for (const tier of [usable.filter((l) => l.confidence !== 'low'), usable.filter((l) => l.confidence === 'low')]) {
    const pick = tier.find((l) => checks.get(l.url) === 'ok') ?? tier.find((l) => !checks.has(l.url));
    if (pick) return pick;
  }
  return undefined;
}

interface CheckOptions {
  fetch: WebsiteFetcher;
  deadline: number;
  now: () => number;
}

/**
 * Fetch the start of one candidate and say what it is. `late` when the read
 * had no time left to ask, `unknown` when the answer says nothing about the
 * image (a bot wall, a server error).
 */
async function checkLogo(url: string, opts: CheckOptions): Promise<LogoCheck | 'unknown' | 'late'> {
  if (url.startsWith('data:')) return 'ok';
  const start = opts.now();
  if (opts.deadline - start < 250) return 'late';
  const until = Math.min(opts.deadline, start + LOGO_CHECK_TIMEOUT_MS);
  let res: FetchedResource;
  try {
    res = await opts.fetch(url, {
      deadline: until,
      maxBytes: LOGO_CHECK_BYTES,
      accept: 'image/avif,image/webp,image/svg+xml,image/*;q=0.8,*/*;q=0.1',
      now: opts.now,
    });
  } catch (err) {
    // Out of the read's whole budget is no verdict on the image; out of its own time is.
    if (until === opts.deadline && opts.now() >= until - 50) return 'late';
    // A server that turns away a client it takes for a bot (401, 403, 429) or
    // fails for a moment (5xx) may still serve the image to a browser: no
    // verdict. A missing file, an address refused, or no answer at all is one.
    const status = err instanceof WebsiteFetchError ? err.upstreamStatus : undefined;
    if (status !== undefined && (status === 401 || status === 403 || status === 429 || status >= 500)) return 'unknown';
    return 'bad';
  }
  const info = imageInfo(res.body, res.contentType);
  if (!info) return 'bad';
  const { width, height } = info;
  if (width !== null && height !== null) {
    if (width <= 2 || height <= 2) return 'bad';
    if (Math.max(width, height) < MIN_LOGO_SIDE) return 'small';
  }
  return 'ok';
}

/**
 * Check candidates in the order they would be suggested, a few at a time,
 * until one loads at logo size, the budget runs out or `MAX_LOGO_CHECKS` were
 * asked. Each one goes through the same guarded fetch as the page.
 */
export async function checkLogos(logos: LogoCandidate[], opts: CheckOptions): Promise<Map<string, LogoCheck>> {
  const checks = new Map<string, LogoCheck>();
  const queue = suggestionOrder(logos);
  let asked = 0;
  const found = () => [...checks.values()].includes('ok');
  while (queue.length && asked < MAX_LOGO_CHECKS && !found()) {
    const batch = queue.splice(0, Math.min(4, MAX_LOGO_CHECKS - asked));
    asked += batch.filter((l) => !l.url.startsWith('data:')).length;
    const results = await Promise.all(batch.map((l) => checkLogo(l.url, opts)));
    batch.forEach((l, i) => {
      const r = results[i]!;
      if (r !== 'unknown' && r !== 'late') checks.set(l.url, r);
    });
    if (results.includes('late')) break;
  }
  return checks;
}

/** Puts together what the page, its CSS and its manifest say. Pure: specs feed it fixtures. */
export function assembleBranding(
  page: PageFacts,
  pageUrl: string,
  css: CssFacts,
  manifest: ManifestFacts | null,
  notes: string[],
  checks: ReadonlyMap<string, LogoCheck> = new Map(),
): WebsiteBranding {
  const all = logoCandidates(page, css, manifest);
  // A candidate that did not load as an image is never offered.
  const loading = all.filter((l) => checks.get(l.url) !== 'bad');
  const ranked = loading.slice(0, MAX_LOGOS);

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

  const logo = pickLogo(loading, checks)?.url;
  const dropped = all.length - loading.length;
  if (dropped) notes.push(`${dropped === 1 ? 'One logo candidate' : `${dropped} logo candidates`} did not load as an image and ${dropped === 1 ? 'was' : 'were'} left out.`);
  if (!ranked.length) notes.push('No logo was found on the page. Ask for the logo as an https image URL.');
  else if (!ranked.some((l) => l.https)) notes.push('The logos found are served over http, which an https form page blocks. Ask for an https version.');
  else if (!logo) notes.push('Only icons too small for a logo were found. Ask for the logo as an https image URL.');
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
  // Inline CSS (style elements and attributes) spends the same budget as the
  // stylesheets, first: a page can hold 1.5 MB of it. A `url()` resolves
  // against the page for inline CSS and against the stylesheet for a sheet.
  const css: CssSource[] = [];
  let budget = MAX_TOTAL_CSS_BYTES;
  for (const piece of page.inlineCss) {
    if (budget <= 0) break;
    const text = piece.slice(0, budget);
    budget -= text.length;
    css.push({ text, base: page.base });
  }
  for (const s of sheets) {
    if (!s || HTML_TYPES.has(s.contentType) || budget <= 0) continue;
    const text = bodyText(s).slice(0, budget);
    budget -= text.length;
    css.push({ text, base: s.url });
  }
  const manifest = manifestRes && !HTML_TYPES.has(manifestRes.contentType) ? readManifest(bodyText(manifestRes), manifestRes.url) : null;
  const facts = analyzeCss(css);

  // The logo suggested must be an image that loads: the likeliest candidates
  // are fetched (their first bytes) before one is offered.
  const checkOpts = { fetch: fetcher, deadline, now };
  const checks = await checkLogos(logoCandidates(page, facts, manifest), checkOpts);
  if (!pickLogo(logoCandidates(page, facts, manifest), checks)) {
    // Nothing on the page will do: many sites serve an app icon at the
    // conventional address without linking it.
    const conventional = absolute('/apple-touch-icon.png', res.url);
    if (conventional && !page.logos.some((l) => l.url === conventional)) {
      const check = await checkLogo(conventional, checkOpts);
      // Only a file that is there and loads: nothing on the page names this address.
      if (check === 'ok') {
        page.logos.push({ url: conventional, source: 'apple_touch_icon', confidence: 'medium', https: isHttpsImage(conventional) });
        checks.set(conventional, check);
      }
    }
  }
  return assembleBranding(page, res.url, facts, manifest, notes, checks);
}
