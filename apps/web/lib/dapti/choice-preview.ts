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

export type ChoiceKind = 'font' | 'color' | 'logo' | MotionKind;

/**
 * The kinds drawn as a small animated picture of the form (`dapti-choice.tsx`):
 * its format, its background, its cover. Only a card Dapti names one of them
 * (`kind: layout`) is drawn so; a label alone never makes one.
 */
export type MotionKind = 'layout' | 'background' | 'cover';
export const MOTION_KINDS: readonly MotionKind[] = ['layout', 'background', 'cover'];

/** What each motion kind's options can set. */
export type LayoutVariant = 'slides' | 'vertical';
export type BackgroundVariant = 'solid' | 'photo' | 'gradient';
export type CoverVariant = 'with' | 'without';
export type MotionVariant = LayoutVariant | BackgroundVariant | CoverVariant;

export function isMotionKind(kind: ChoiceKind | undefined): kind is MotionKind {
  return (MOTION_KINDS as readonly string[]).includes(kind ?? '');
}

/** An image a logo option shows: drawn from `src`, or only named by `host` when it cannot be drawn here. */
export type ChoiceImage = { src: string } | { host: string };

export interface ChoiceOption extends DcbOption {
  /**
   * What the tile writes as the option's name, on one line: the label, less
   * what the tile shows apart (a color's hex; for a font, what follows its
   * family's name, "Figtree (moderna)" is "Figtree").
   */
  name: string;
  /** What followed a font's name in its label ("moderna"), for the tile's second line; empty otherwise. */
  detail: string;
  /** The curated face the option sets, drawn in it. */
  previewFont: FormFont | null;
  /** The color the option sets, as `#RRGGBB`. */
  previewColor: string | null;
  previewImage: ChoiceImage | null;
  /** For a motion kind: the variant the option sets, drawn as its picture; null when it says none. */
  previewVariant: MotionVariant | null;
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

/** Every way a curated face is written in a label, longest first, so "DM Sans" wins over a shorter name inside it. */
const FONT_NAMES: { text: string; font: CuratedFont }[] = (() => {
  const names = new Map<string, CuratedFont>();
  for (const font of FORM_FONTS) {
    if (font === 'custom') continue;
    names.set(FONT_DISPLAY_NAMES[font].toLowerCase(), font);
    names.set(font, font);
    names.set(font.replace(/-/g, ' '), font);
  }
  names.set('playfair', 'playfair');
  return [...names].map(([text, font]) => ({ text, font })).sort((a, b) => b.text.length - a.text.length);
})();

/** Another curated face named as a word of its own somewhere in `text`. */
function namesAnotherFace(text: string, font: CuratedFont): boolean {
  const lower = ` ${text.toLowerCase()} `;
  return FONT_NAMES.some(({ text: name, font: other }) => {
    if (other === font) return false;
    const at = lower.indexOf(name);
    return at > 0 && !/\p{L}/u.test(lower[at - 1]!) && !/\p{L}/u.test(lower[at + name.length] ?? ' ');
  });
}

/** Numbering or a bullet Dapti may put before a label: "1. ", "2) ", "a. ", "- ", "• ". */
const LEADER = /^\s*(?:(?:\d{1,2}|[a-z])[.)]\s+|[-*•·]\s+)?/i;

/**
 * A curated face named at the start of a label ("Figtree (moderna y
 * limpia)", "1. DM Sans: cercana", "Playfair, con serifas"), with what
 * follows it; null when the label starts with no face, or a face's name runs
 * into more letters ("Interior", "Inter-company"). The name keeps the
 * label's own spelling.
 */
export function fontAtStart(label: string): { font: CuratedFont; name: string; rest: string } | null {
  const lead = LEADER.exec(label)?.[0].length ?? 0;
  const body = label.slice(lead);
  const lower = body.toLowerCase();
  for (const { text, font } of FONT_NAMES) {
    if (!lower.startsWith(text)) continue;
    const after = body.slice(text.length);
    // The name ends there: nothing more, a space, or punctuation (a hyphen only with a space before it).
    if (after && !/^[\s:,.;()[\]/|·]/.test(after)) continue;
    // Two faces in one label ("Inter/Poppins", "Poppins y Figtree"): not one face with a note.
    if (namesAnotherFace(after, font)) continue;
    const rest = after
      .trim()
      .replace(/^[:,.;/|·-]+\s*/, '')
      .replace(/^\((.*)\)$/s, '$1')
      .replace(/^\[(.*)\]$/s, '$1')
      .trim();
    return { font, name: body.slice(0, text.length), rest };
  }
  return null;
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

/**
 * A color option's name without its hex ("Oliva suave #6F7251" is "Oliva
 * suave"): the tile writes the hex on a line of its own. Any way the same
 * color is written in the label goes ("#6f7251", "#abc" for "#AABBCC"), with
 * the punctuation left hanging around it ("Verde (#3DDC84)", "Verde: #3DDC84",
 * "#3DDC84 · Verde"). A label that is only the hex has no name: empty.
 */
export function colorOptionName(label: string, hex: string | null): string {
  if (!hex) return label.trim();
  const parts: string[] = [];
  let last = 0;
  for (const match of label.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z])/gi)) {
    if (normalizeHex(match[0]) !== hex) continue;
    parts.push(label.slice(last, match.index));
    last = (match.index ?? 0) + match[0].length;
  }
  if (!parts.length) return label.trim();
  parts.push(label.slice(last));
  // A bracket around the hex goes with it ("Verde (#3DDC84)"); one of the name's own stays ("Verde (oscuro) #...").
  for (let i = 0; i < parts.length - 1; i++) {
    if (/[([]\s*$/.test(parts[i]!) && /^\s*[)\]]/.test(parts[i + 1]!)) {
      parts[i] = parts[i]!.replace(/[([]\s*$/, '');
      parts[i + 1] = parts[i + 1]!.replace(/^\s*[)\]]/, '');
    }
  }
  const name = parts
    .map((part) => part.replace(/^[\s:,;·|/-]+|[\s:,;·|/-]+$/g, '').trim())
    .filter(Boolean)
    .join(' ');
  // A bracket the hex opened, with more words in it ("Verde (#3DDC84, primario)"): the words keep it, "Verde (primario)".
  return name
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s*\(\)\s*/g, ' ')
    .replace(/\s*\($/, '')
    .replace(/^\)\s*/, '')
    .trim();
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
    const named = kind === 'font' ? fontAtStart(o.label) : null;
    const previewFont = kind === 'font' ? (fontForName(o.font) ?? fontForName(o.label) ?? named?.font ?? null) : null;
    // A short hex in a label counts only on a card Dapti named a color card.
    const previewColor = kind === 'color' ? (normalizeHex(o.color) ?? hexIn(o.label, explicit) ?? hexIn(o.description, explicit)) : null;
    // The label split only when its face is the one the option sets: "Inter" over a `font: Poppins` stays whole.
    const split = named && named.font === previewFont ? named : null;
    const option: ChoiceOption = {
      ...o,
      name: split ? split.name : previewColor ? colorOptionName(o.label, previewColor) || previewColor : o.label.trim(),
      detail: split ? split.rest : '',
      previewFont,
      previewColor,
      previewImage: kind === 'logo' ? choiceImage(o.image) : null,
      previewVariant: isMotionKind(kind) ? motionVariant(kind, o) : null,
    };
    // One option is the value in use: the first one marked.
    if (option.current) {
      if (current) delete option.current;
      current = true;
    }
    return option;
  });
}

const KINDS: readonly ChoiceKind[] = ['font', 'color', 'logo', ...MOTION_KINDS];
/** How else a kind may be written: a plural, the British spelling, a synonym. */
const KIND_ALIASES: Record<string, ChoiceKind> = {
  fonts: 'font',
  colors: 'color',
  colour: 'color',
  colours: 'color',
  logos: 'logo',
  layouts: 'layout',
  format: 'layout',
  formats: 'layout',
  backgrounds: 'background',
  covers: 'cover',
};

/** The words that say a variant, in either language, when the option names none. */
const VARIANT_WORDS: Record<MotionKind, [MotionVariant, RegExp][]> = {
  layout: [
    ['slides', /diapositiva|slide|una pregunta por pantalla|one question (?:per|at a)|pregunta a pregunta|paso a paso|step by step/i],
    ['vertical', /una (?:sola )?p[aá]gina|one[- ]page|single page|vertical|scroll|todas las preguntas|every question|all (?:the )?questions/i],
  ],
  background: [
    ['photo', /foto|photo|imagen|image|picture/i],
    ['gradient', /degradad|gradient|gradiente/i],
    ['solid', /liso|s[oó]lido|solid|plano|flat|un (?:solo )?color|one colou?r|plain/i],
  ],
  cover: [
    ['without', /sin portada|no cover|without (?:a )?cover|quitar (?:la )?portada|remove (?:the )?cover|directo|straight/i],
    ['with', /portada|cover|banner|bienvenida|welcome/i],
  ],
};

/** The values a variant field may carry, by kind (and the aliases Dapti may write). */
const VARIANT_VALUES: Record<MotionKind, Record<string, MotionVariant>> = {
  layout: { slides: 'slides', slide: 'slides', steps: 'slides', vertical: 'vertical', page: 'vertical', onepage: 'vertical', scroll: 'vertical' },
  background: { solid: 'solid', color: 'solid', photo: 'photo', image: 'photo', gradient: 'gradient', glow: 'gradient' },
  cover: { with: 'with', on: 'with', true: 'with', yes: 'with', without: 'without', off: 'without', false: 'without', no: 'without', none: 'without' },
};

/** The variant a motion option sets: its field when it has one, else what its label (then its description) says. */
export function motionVariant(kind: MotionKind, o: DcbOption): MotionVariant | null {
  const field = (o[kind] ?? '').toLowerCase().replace(/[\s_-]+/g, '');
  if (field) return VARIANT_VALUES[kind][field] ?? null;
  for (const text of [o.label, o.description]) {
    for (const [variant, re] of VARIANT_WORDS[kind]) if (re.test(text ?? '')) return variant;
  }
  return null;
}

/**
 * The preview a select card gets, or null for the plain list. A named kind
 * wins when at least one option can be drawn as it; otherwise the card's own
 * fields and labels decide.
 */
export function resolveChoice(block: Extract<DaptiBlock, { type: 'dcb-select' }>): ResolvedChoice | null {
  // A card that takes several options is a checklist: the tiles pick one.
  if (block.multiple) return null;
  const named = KINDS.find((k) => k === KIND_ALIASES[block.kind ?? ''] || k === block.kind);
  const drawable = (kind: ChoiceKind, explicit = false) => {
    const options = withPreviews(block.options, kind, explicit);
    const any = options.some((o) => o.previewFont || o.previewColor || o.previewImage);
    return any ? options : null;
  };
  if (named && isMotionKind(named)) {
    // A picture of the form for each option: drawable when at least one says its variant.
    const options = withPreviews(block.options, named, true);
    return options.some((o) => o.previewVariant) ? { kind: named, explicit: true, options } : null;
  }
  if (named) {
    const options = drawable(named, true);
    if (options) return { kind: named, explicit: true, options };
  }
  const opts = block.options;
  if (opts.some((o) => o.image)) {
    const options = drawable('logo');
    if (options) return { kind: 'logo', explicit: false, options };
  }
  // A face named at the start of two labels ("Figtree (moderna)", "1. Inter"): a font card.
  if (opts.some((o) => fontForName(o.font)) || opts.filter((o) => fontForName(o.label) || fontAtStart(o.label)).length >= 2) {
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
