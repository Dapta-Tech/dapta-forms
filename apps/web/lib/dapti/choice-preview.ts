import { FORM_FONTS, type FormFont } from '@quill/engine';
import type { DaptiBlock, DcbOption } from './dcb';

/**
 * What a `dcb-select` offers, when it offers something a person should SEE
 * before picking: typefaces, colors or logos. Pure, so every shape Dapti can
 * write is tested without a browser.
 *
 * Dapti may say it outright (`kind: font | color | logo` on the card, and
 * `font`, `color`, `image`, `hint`, `current` on each option). A card written
 * before those fields existed still gets a preview when its labels say enough
 * on their own: at least two labels that are exactly a dForms font, or a label
 * that carries a hex. Anything else is the plain list it always was.
 */

export type ChoiceKind = 'font' | 'color' | 'logo';

/** An image a logo option shows: drawn from `src`, or only named by `host` when it cannot be drawn here. */
export type ChoiceImage = { src: string } | { host: string };

export interface ChoiceOption extends DcbOption {
  /** The curated face the option sets, drawn in it. */
  previewFont: FormFont | null;
  /** The color the option sets, as `#RRGGBB`. */
  previewColor: string | null;
  previewImage: ChoiceImage | null;
}

export interface ResolvedChoice {
  kind: ChoiceKind;
  /** Dapti named the kind: only then does a color option draw itself in the live preview's buttons. */
  explicit: boolean;
  options: ChoiceOption[];
}

type CuratedFont = Exclude<FormFont, 'custom'>;

/** The family names, as a person reads them; proper nouns, never translated. */
export const FONT_DISPLAY_NAMES: Record<CuratedFont, string> = {
  figtree: 'Figtree',
  poppins: 'Poppins',
  inter: 'Inter',
  'dm-sans': 'DM Sans',
  'space-grotesk': 'Space Grotesk',
  manrope: 'Manrope',
  'work-sans': 'Work Sans',
  fraunces: 'Fraunces',
  playfair: 'Playfair Display',
};

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Every way a curated face is written (its id, its family name, "Playfair"), squashed. */
const FONT_BY_NAME = new Map<string, CuratedFont>();
for (const font of FORM_FONTS) {
  if (font === 'custom') continue;
  FONT_BY_NAME.set(squash(font), font);
  FONT_BY_NAME.set(squash(FONT_DISPLAY_NAMES[font]), font);
}

/** The curated face a name means (`Playfair`, `playfair-display`, `DM Sans`), or null. Case and spacing do not count. */
export function fontForName(name: string | undefined): CuratedFont | null {
  if (!name) return null;
  const key = squash(name);
  return key ? (FONT_BY_NAME.get(key) ?? null) : null;
}

/** `#abc` or `#AABBCC`, with or without the `#`, as `#AABBCC`; null for anything else (a CSS name, rgb(), 8 digits). */
export function normalizeHex(value: string | undefined): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((value ?? '').trim());
  if (!m) return null;
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join('') : m[1]!;
  return `#${hex.toUpperCase()}`;
}

/**
 * The first hex written in a text ("Verde #3DDC84"), as `#RRGGBB`; null when
 * there is none. Six digits only unless `short`: a label like "Paso #123" is
 * not a color.
 */
export function hexIn(text: string | undefined, short = false): string | null {
  const re = short
    ? /(?:^|[^0-9A-Za-z&#])#([0-9a-f]{6}|[0-9a-f]{3})(?![0-9A-Za-z])/i
    : /(?:^|[^0-9A-Za-z&#])#([0-9a-f]{6})(?![0-9A-Za-z])/i;
  const m = re.exec(text ?? '');
  return m ? normalizeHex(m[1]) : null;
}

/** Image types a browser draws in an `<img>` and nothing else: no script runs from any of them there. */
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|svg\+xml)[;,]/i;

/**
 * How a logo option's image may be shown. An https image or an inline image
 * (`data:image/...`, as the website branding reads an inline SVG) is drawn,
 * always in an `<img>`, so an SVG never becomes markup on this page. An http
 * image would be blocked on an https page: it is only named by its site.
 * Anything else (`javascript:`, a relative path) is no image at all.
 */
export function choiceImage(raw: string | undefined): ChoiceImage | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  if (DATA_IMAGE.test(value)) return { src: value };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol === 'https:') return { src: url.href };
  if (url.protocol === 'http:') return { host: url.hostname };
  return null;
}

/** The site an image comes from, for the tile that cannot draw it. */
export function imageHost(src: string): string {
  try {
    const url = new URL(src);
    return url.protocol === 'data:' ? '' : url.hostname;
  } catch {
    return '';
  }
}

/**
 * The options once each, by label: the click sends the label, so two options
 * with one label could never be told apart (the first one stays).
 */
function uniqueByLabel(options: DcbOption[]): DcbOption[] {
  const seen = new Set<string>();
  return options.filter((o) => (seen.has(o.label) ? false : (seen.add(o.label), true)));
}

function withPreviews(options: DcbOption[], kind: ChoiceKind, explicit: boolean): ChoiceOption[] {
  let current = false;
  return uniqueByLabel(options).map((o) => {
    const option: ChoiceOption = {
      ...o,
      previewFont: kind === 'font' ? (fontForName(o.font) ?? fontForName(o.label)) : null,
      // A short hex in a label counts only on a card Dapti named a color card.
      previewColor: kind === 'color' ? (normalizeHex(o.color) ?? hexIn(o.label, explicit) ?? hexIn(o.description, explicit)) : null,
      previewImage: kind === 'logo' ? choiceImage(o.image) : null,
    };
    // One option is the value in use: the first one marked.
    if (option.current) {
      if (current) delete option.current;
      current = true;
    }
    return option;
  });
}

const KINDS: readonly ChoiceKind[] = ['font', 'color', 'logo'];
/** How else a kind may be written: a plural, or the British spelling. */
const KIND_ALIASES: Record<string, ChoiceKind> = { fonts: 'font', colors: 'color', colour: 'color', colours: 'color', logos: 'logo' };

/**
 * The preview a select card gets, or null for the plain list. A named kind
 * wins when at least one option can be drawn as it; otherwise the card's own
 * fields and labels decide.
 */
export function resolveChoice(block: Extract<DaptiBlock, { type: 'dcb-select' }>): ResolvedChoice | null {
  const named = KINDS.find((k) => k === KIND_ALIASES[block.kind ?? ''] || k === block.kind);
  const drawable = (kind: ChoiceKind, explicit = false) => {
    const options = withPreviews(block.options, kind, explicit);
    const any = options.some((o) => o.previewFont || o.previewColor || o.previewImage);
    return any ? options : null;
  };
  if (named) {
    const options = drawable(named, true);
    if (options) return { kind: named, explicit: true, options };
  }
  const opts = block.options;
  if (opts.some((o) => o.image)) {
    const options = drawable('logo');
    if (options) return { kind: 'logo', explicit: false, options };
  }
  if (opts.some((o) => fontForName(o.font)) || opts.filter((o) => fontForName(o.label)).length >= 2) {
    const options = drawable('font');
    if (options) return { kind: 'font', explicit: false, options };
  }
  // A hex in one label could be an order number ("Order #102345"): two labels with one, or a `color` field, make a color card.
  if (opts.some((o) => normalizeHex(o.color)) || opts.filter((o) => hexIn(o.label)).length >= 2) {
    const options = drawable('color');
    if (options) return { kind: 'color', explicit: false, options };
  }
  return null;
}
