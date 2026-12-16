import { DAPTA_HANDOFF_DCB_TYPES, isSupportedDcbType, type DcbType } from './dcb-types';
import { toMetrics, toResponses, type DcbMetrics, type DcbResponses } from './dcb-data';

/**
 * Dapti's answers carry interactive blocks (DCB) as fenced code with a
 * `dcb-<type>` tag and a flat YAML body. This splits an answer into markdown
 * runs and blocks, and turns each block's YAML into the typed shape its
 * renderer draws. Pure: no DOM, no fetch, so it runs the same on the server,
 * in the browser and in tests.
 */

type Scalar = string | boolean;
export type DcbValue = Scalar | Scalar[] | Record<string, string>[] | Record<string, string>;
export type DcbRecord = Record<string, DcbValue>;

export interface DcbOption {
  label: string;
  description: string;
  /**
   * Optional preview hints of a `dcb-select` option, as Dapti wrote them
   * (`lib/dapti/choice-preview.ts` reads them): the font family it sets, the
   * hex it sets, the image it shows, a short line under it, and whether it is
   * the value in use. Present only when written: a card without them parses
   * exactly as before.
   */
  font?: string;
  color?: string;
  image?: string;
  hint?: string;
  current?: boolean;
  /**
   * The variant a format, background or cover option sets (`kind: layout |
   * background | cover`), as Dapti wrote it: `slides` or `vertical`; `solid`,
   * `photo` or `gradient`; `with` or `without`. Read by
   * `lib/dapti/choice-preview.ts`, which also accepts the label alone.
   */
  layout?: string;
  background?: string;
  cover?: string;
}

export interface DcbField {
  label: string;
  value: string;
}

export type DaptiBlock =
  | {
      type: 'dcb-select';
      question: string;
      options: DcbOption[];
      allowOther: boolean;
      /**
       * Which card of Dapti's skill this is (`dforms-onboarding`,
       * `dforms-demo-extras`), as Dapti wrote it; absent when not written. The
       * onboarding script reads it to tell the closing it replaces from one it
       * must leave in sight.
       */
      id?: string;
      /** What the options are (`font`, `color`, `logo`, `layout`, `background`, `cover`), as Dapti wrote it; absent when not written. */
      kind?: string;
      /**
       * `multiple: true`: the person ticks several options and confirms with
       * a button; the message is their labels joined by `, `
       * (`DCB_MULTI_SEPARATOR`). Present only when true: a card without it
       * takes one option, as always.
       */
      multiple?: true;
      /** The form it closes (`form_id`), on the card that ends the onboarding's build. Absent when not written. */
      formId?: string;
    }
  | { type: 'dcb-template-select'; question: string; options: DcbOption[] }
  | {
      type: 'dcb-confirm';
      title: string;
      description: string;
      fields: DcbField[];
      confirm: string;
      cancel: string;
      /**
       * `danger` for a destructive action (delete, discard, revert): the
       * confirm button takes the destructive color and Cancel goes first.
       * Absent for any other value, or none.
       */
      tone?: 'danger';
      /** The form a publish card is about (`form_id`), when Dapti named it (dForms only). */
      formId?: string;
    }
  | {
      type: 'dcb-card';
      title: string;
      subtitle: string;
      description: string;
      fields: DcbField[];
      link: string;
      linkLabel: string;
    }
  | { type: 'dcb-phone-input'; label: string; allowedCountries: string[] }
  | { type: 'dcb-context-panel'; label: string; route: string; loading: boolean }
  | { type: 'dcb-upgrade'; lang: 'es' | 'en' | null; continueMessage: string }
  | { type: 'dapta-handoff'; source: DcbType; name: string }
  /** Something only Dapta does, with the request Dapti in Dapta starts from (dForms only). */
  | { type: 'dcb-dapta-handoff'; title: string; prompt: string }
  /** Figures and a ranking Dapti read (dForms only). */
  | ({ type: 'dcb-metrics' } & DcbMetrics)
  /** Responses Dapti read, one row each (dForms only). */
  | ({ type: 'dcb-responses' } & DcbResponses);

export type DaptiSegment =
  | { kind: 'markdown'; text: string }
  | { kind: 'block'; block: DaptiBlock }
  /** A block this app does not draw, or one too malformed to draw: shown as its text. */
  | { kind: 'text'; type: string; text: string }
  /** A block still streaming in: its YAML is hidden until the fence closes. */
  | { kind: 'pending'; type: string };

/** Unclosed fences are kept out of the text too, so half-streamed YAML never flashes on screen. */
const DCB_FENCE = /```(dcb-[a-z0-9-]+)[ \t]*\n([\s\S]*?)(```|$)/g;

/**
 * The one-character escapes of a YAML 1.2 double-quoted scalar, as js-yaml
 * and PyYAML read them (adminpanel and WhatsApp parse the same blocks with
 * those), so a value reads the same on every surface.
 */
const ESCAPES: Readonly<Record<string, string>> = {
  '0': '\0',
  a: '\x07',
  b: '\b',
  t: '\t',
  '\t': '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  e: '\x1b',
  ' ': ' ',
  '"': '"',
  '/': '/',
  '\\': '\\',
  N: '\u0085',
  _: ' ',
  L: ' ',
  P: ' ',
};

/** The hex digits a `\x`, `\u` or `\U` escape takes. */
const HEX_ESCAPES: Readonly<Record<string, number>> = { x: 2, u: 4, U: 8 };

/** A closing quote with nothing after it on its line. Sticky: it reads only the blanks after one quote. */
const CLOSE_AT_EOL = /[ \t]*(?:\n|$)/y;
/** A closing quote followed by a comment. Sticky, like the one above. */
const CLOSE_BEFORE_COMMENT = /[ \t]+#/y;

/**
 * A quoted scalar's text, from its opening quote to the end of `src` (which
 * may span lines), with YAML's semantics: in double quotes the escapes above
 * plus `\xXX`, `\uXXXX` and `\UXXXXXXXX`, and a `\` at the end of a line
 * joins the next one with no space; in single quotes `''` is one `'` and
 * nothing else escapes. A line break folds to a space, an empty line to a
 * newline, and the white space around a break goes, as in YAML.
 *
 * Kinder than YAML where YAML would refuse the whole card: an escape it does
 * not know (`\q`, `\x4`, a code point past U+10FFFF) is kept as written,
 * and a quote in the middle (`"Say "hi""`) is kept as a character; only one
 * followed by nothing, or by a comment, closes the scalar, and one followed
 * by a comment only when its line does not end with the same quote (the old
 * reading of `"Mesa "VIP" #2"` was the whole text, and a card must not lose
 * its end). Null when nothing closes it.
 */
function quotedScalar(src: string): { text: string; end: number } | null {
  const q = src[0];
  let out = '';
  /** Spaces and tabs read but not yet kept: a line break drops them, anything else keeps them. */
  let blanks = '';
  let lineEnd = src.indexOf('\n');
  /** Whether the current line ends with the scalar's quote (computed once per line). */
  let endsWithQuote: boolean | null = null;
  const keep = (text: string) => {
    out += blanks + text;
    blanks = '';
  };
  let i = 1;
  while (i < src.length) {
    const c = src[i]!;
    if (c === q) {
      if (q === "'" && src[i + 1] === "'") {
        keep("'");
        i += 2;
        continue;
      }
      CLOSE_AT_EOL.lastIndex = i + 1;
      CLOSE_BEFORE_COMMENT.lastIndex = i + 1;
      let closes = CLOSE_AT_EOL.test(src);
      if (!closes && CLOSE_BEFORE_COMMENT.test(src)) {
        // `"x" # note` closes before a comment, but not when the line ends
        // with the same quote: `"Mesa "VIP" #2"` was always the whole text.
        if (endsWithQuote === null) {
          let k = (lineEnd < 0 ? src.length : lineEnd) - 1;
          while (k > i && (src[k] === ' ' || src[k] === '\t')) k -= 1;
          endsWithQuote = k > i && src[k] === q;
        }
        closes = !endsWithQuote;
      }
      if (closes) {
        out += blanks;
        return { text: out, end: lineEnd < 0 ? src.length : lineEnd };
      }
      keep(c);
      i += 1;
      continue;
    }
    if (c === '\n') {
      // A line break inside the scalar: trailing blanks go, the break folds
      // to a space, each empty line after it to a newline.
      blanks = '';
      let breaks = 0;
      i += 1;
      for (;;) {
        while (src[i] === ' ' || src[i] === '\t') i += 1;
        if (src[i] !== '\n') break;
        breaks += 1;
        i += 1;
      }
      out += breaks ? '\n'.repeat(breaks) : ' ';
      lineEnd = src.indexOf('\n', i);
      endsWithQuote = null;
      continue;
    }
    if (q === '"' && c === '\\') {
      const e = src[i + 1];
      if (e === '\n') {
        // An escaped line break: the next line follows with nothing between.
        out += blanks;
        blanks = '';
        i += 2;
        while (src[i] === ' ' || src[i] === '\t') i += 1;
        lineEnd = src.indexOf('\n', i);
        endsWithQuote = null;
        continue;
      }
      if (e !== undefined && Object.hasOwn(ESCAPES, e)) {
        keep(ESCAPES[e]!);
        i += 2;
        continue;
      }
      const digits = e === undefined ? undefined : HEX_ESCAPES[e];
      if (digits) {
        const hex = src.slice(i + 2, i + 2 + digits);
        const code = hex.length === digits && /^[0-9a-fA-F]+$/.test(hex) ? Number.parseInt(hex, 16) : -1;
        if (code >= 0 && code <= 0x10ffff) {
          keep(String.fromCodePoint(code));
          i += 2 + digits;
          continue;
        }
      }
      // Unknown or malformed: kept as written, backslash included.
      keep(c);
      i += 1;
      continue;
    }
    if (c === ' ' || c === '\t') blanks += c;
    else keep(c);
    i += 1;
  }
  return null;
}

/** Leading white space of a raw line. */
function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** A line that only continues the value above it: blank, or indented past the key's column. */
function continues(line: string, col: number): boolean {
  return !line.trim() || indentOf(line) > col;
}

/**
 * A YAML block scalar header: `|` (literal) or `>` (folded), then at most an
 * indentation digit and a chomping sign in either order, then maybe a comment.
 */
const BLOCK_HEADER = /^([|>])([1-9][-+]?|[-+][1-9]?)?(?:[ \t]+#.*)?$/;

/**
 * The lines of a block scalar under a key at column `col`, from `lines[start]`:
 * its text as YAML reads it, and the index of the first line after it.
 */
function blockScalar(header: RegExpExecArray, lines: string[], start: number, col: number): { text: string; next: number; empty: boolean } {
  const folded = header[1] === '>';
  const flags = header[2] ?? '';
  const chomp = flags.includes('-') ? 'strip' : flags.includes('+') ? 'keep' : 'clip';
  const digit = /[1-9]/.exec(flags);
  let end = start;
  while (end < lines.length && continues(lines[end]!, col)) end += 1;
  // The body's last piece is not a line when nothing follows it (no line break after it).
  const limit = end === lines.length && end > start && !lines[end - 1]!.trim() ? end - 1 : end;
  const first = lines.slice(start, limit).find((l) => l.trim());
  const indent = digit ? col + Number(digit[0]) : first ? indentOf(first) : col + 1;
  const body: string[] = [];
  let next = start;
  for (; next < limit; next++) {
    const line = lines[next]!;
    // A blank line keeps the blanks past the block's indentation, as YAML does.
    if (!line.trim()) body.push(line.length > indent ? line.slice(indent) : '');
    else if (indentOf(line) >= indent) body.push(line.slice(indent));
    // A line less indented than the block's first ends it.
    else break;
  }
  if (next === limit) next = end;
  let trailing = 0;
  while (body.length && body[body.length - 1] === '') {
    body.pop();
    trailing += 1;
  }
  let text = '';
  if (!folded) {
    text = body.join('\n');
  } else {
    // Folding: a break between two lines of text is a space, each empty line
    // a newline, and the breaks around a more indented line stay as they are.
    let prev: 'none' | 'text' | 'more' = 'none';
    let empties = 0;
    for (const line of body) {
      if (!line) {
        empties += 1;
        continue;
      }
      const more = line[0] === ' ' || line[0] === '\t';
      if (prev === 'none') text += '\n'.repeat(empties);
      else if (prev === 'text' && !more) text += empties ? '\n'.repeat(empties) : ' ';
      else text += '\n'.repeat(empties + 1);
      text += line;
      prev = more ? 'more' : 'text';
      empties = 0;
    }
  }
  // Chomping: `-` drops the final line break, `+` keeps every trailing one, the default keeps one.
  if (body.length && chomp !== 'strip') text += '\n';
  if (chomp === 'keep') text += '\n'.repeat(trailing);
  return { text, next, empty: !body.length };
}

/** How a value was written: plain text may be read as a boolean or an inline list; quoted and block text never. */
interface ScalarRead {
  text: string;
  plain: boolean;
  /** The index of the first line after the value. */
  next: number;
  /** False when the value was kept as written because it never closed: part of it may be missing. */
  whole: boolean;
}

/**
 * The value after `key:` on `lines[at]`, whose key starts at column `col`:
 * plain, quoted (on one line or several) or a block scalar. A quote that
 * never closes is read as the old parser read it: its outer quotes off when
 * the line ends with the quote it opened with, else the text as written.
 */
function readScalar(value: string, lines: string[], at: number, col: number): ScalarRead {
  const v = value.trim();
  const header = BLOCK_HEADER.exec(v);
  if (header) {
    const block = blockScalar(header, lines, at + 1, col);
    // A header with no lines under it is read as before: the character itself,
    // and not whole, so a data card shows its text instead of an empty value.
    if (block.empty) return { text: v, plain: true, next: at + 1, whole: false };
    return { text: block.text, plain: false, next: block.next, whole: true };
  }
  if (v[0] !== '"' && v[0] !== "'") return { text: v, plain: true, next: at + 1, whole: true };
  let end = at + 1;
  while (end < lines.length && continues(lines[end]!, col)) end += 1;
  const src = [v, ...lines.slice(at + 1, end)].join('\n');
  const quoted = quotedScalar(src);
  if (quoted) {
    const used = src.slice(0, quoted.end).split('\n').length - 1;
    return { text: quoted.text, plain: false, next: at + 1 + used, whole: true };
  }
  const old = v.length >= 2 && v[v.length - 1] === v[0];
  return { text: old ? v.slice(1, -1) : v, plain: !old, next: at + 1, whole: old };
}

/** A whole value written on its own (an inline list's item): quoted or plain, never spanning lines. */
function unquote(value: string): string {
  return readScalar(value, [value], 0, 0).text;
}

/** A top-level value: unquoted `true`/`false` are booleans and `[a, b]` a list; a quoted `"true"` stays text. */
function scalar(read: ScalarRead, plain: boolean): Scalar | Scalar[] {
  const v = read.text;
  if (plain || !read.plain) return v;
  // An inline list: `allowed_countries: [US, MX, CO]`.
  if (/^\[.*\]$/.test(v)) {
    return v
      .slice(1, -1)
      .split(',')
      .map((s) => unquote(s))
      .filter(Boolean);
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  return v;
}

/** The first `:` that separates a key from its value (a URL's `https:` is not one: it never follows a key). */
function splitKey(line: string): [string, string] | null {
  const m = /^([A-Za-z0-9_-]+)\s*:(.*)$/.exec(line);
  // A key that names an object's own machinery is never a field: `__proto__`
  // would set the record's prototype and slip its keys past a strict schema.
  if (!m || RESERVED_KEYS.has(m[1]!)) return null;
  return [m[1]!, m[2]!];
}

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** A parsed body, and whether every line of it was read (no line skipped, no quote left open). */
export interface DcbBody {
  data: DcbRecord;
  complete: boolean;
}

/**
 * DCB bodies are flat YAML: `key: value`, plus one level of either a list of
 * `- key: value` items, a list of `- scalar`, or a map of `key: value`. A
 * value may be plain, quoted (with YAML's escapes, on one line or several),
 * or a `|` / `>` block scalar. `plain` keeps every top-level value as text
 * (no inline lists, no booleans), for the data blocks, whose values are all
 * text.
 */
export function parseDcbBody(body: string, { plain = false }: { plain?: boolean } = {}): DcbBody {
  const out: DcbRecord = {};
  let complete = true;
  let openKey: string | null = null;
  let item: Record<string, string> | null = null;
  const lines = body.replace(/\r\n?/g, '\n').split('\n');

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i]!;
    if (!raw.trim() || raw.trim().startsWith('#')) {
      i += 1;
      continue;
    }
    const indented = /^\s/.test(raw);
    const line = raw.trim();
    const isItem = line.startsWith('- ') || line === '-';
    const skip = () => {
      complete = false;
      i += 1;
    };

    if (!indented && !isItem) {
      const kv = splitKey(line);
      if (!kv) {
        openKey = null;
        skip();
        continue;
      }
      const [key, value] = kv;
      item = null;
      if (value.trim()) {
        const read = readScalar(value, lines, i, 0);
        out[key] = scalar(read, plain);
        if (!read.whole) complete = false;
        openKey = null;
        i = read.next;
      } else {
        openKey = key;
        out[key] = [];
        i += 1;
      }
      continue;
    }
    if (!openKey) {
      skip();
      continue;
    }
    const current = out[openKey];

    if (isItem) {
      if (!Array.isArray(current)) {
        skip();
        continue;
      }
      const dash = raw.indexOf('-');
      const after = raw.slice(dash + 1);
      const rest = after.trim();
      const kv = splitKey(rest);
      // The column the item's first key (or its scalar) starts at.
      const col = dash + 1 + indentOf(after);
      const read = kv ? readScalar(kv[1], lines, i, col) : readScalar(rest, lines, i, dash);
      if (!read.whole) complete = false;
      if (kv) {
        item = { [kv[0]]: read.text };
        (current as Record<string, string>[]).push(item);
      } else {
        item = null;
        (current as Scalar[]).push(read.text);
      }
      i = read.next;
      continue;
    }
    // An indented `key: value`: a field of the current item, or of a map.
    const kv = splitKey(line);
    const isMap = current && typeof current === 'object' && !Array.isArray(current);
    if (!kv || !(item || isMap || (Array.isArray(current) && current.length === 0))) {
      skip();
      continue;
    }
    const read = readScalar(kv[1], lines, i, indentOf(raw));
    if (!read.whole) complete = false;
    if (item) {
      item[kv[0]] = read.text;
    } else if (Array.isArray(current)) {
      out[openKey] = { [kv[0]]: read.text };
    } else {
      (current as Record<string, string>)[kv[0]] = read.text;
    }
    i = read.next;
  }
  return { data: out, complete };
}

/** The record of a DCB body (`parseDcbBody` without the completeness flag). */
export function parseDcbYaml(body: string, options: { plain?: boolean } = {}): DcbRecord {
  return parseDcbBody(body, options).data;
}

/** A text value as written: an unquoted `true` or `false` read as a boolean is text again here. */
function str(value: DcbValue | undefined): string {
  if (typeof value === 'boolean') return String(value);
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * A yes/no setting: an unquoted `true`/`false`, or the same word quoted (a
 * quoted one is text since quoted scalars stopped being read as booleans,
 * and cards written before that still say `allow_other: "false"`). Anything
 * else is undefined, so each caller keeps its own default.
 */
function flag(value: DcbValue | undefined): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function records(value: DcbValue | undefined): Record<string, string>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((v): v is Record<string, string> => typeof v === 'object' && v !== null);
}

/** The preview hints an option may carry; each is kept only when it has a value. */
const OPTION_HINTS = ['font', 'color', 'image', 'hint', 'layout', 'background', 'cover'] as const;

function options(value: DcbValue | undefined): DcbOption[] {
  return records(value)
    .map((o) => {
      const option: DcbOption = { label: (o.label ?? '').trim(), description: (o.description ?? '').trim() };
      for (const key of OPTION_HINTS) {
        const v = typeof o[key] === 'string' ? o[key].trim() : '';
        if (v) option[key] = v;
      }
      if ((o.current ?? '').trim().toLowerCase() === 'true') option.current = true;
      return option;
    })
    .filter((o) => o.label);
}

function fields(value: DcbValue | undefined): DcbField[] {
  return records(value)
    .map((f) => ({ label: (f.label ?? '').trim(), value: (f.value ?? '').trim() }))
    .filter((f) => f.label || f.value);
}

function stringList(value: DcbValue | undefined): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && Boolean(v.trim()));
  if (typeof value === 'string' && value.trim()) return value.split(',').map((s) => s.trim()).filter(Boolean);
  return [];
}

/**
 * The typed block for one fenced DCB, or null when its type is unknown here or
 * it lacks what its renderer needs (a select without options, a confirm
 * without a button). Null blocks are shown as text, never dropped.
 *
 * Labels default to empty: the renderer fills them from the catalog in the
 * person's language, so no copy lives here.
 */
export function toDaptiBlock(type: string, data: DcbRecord): DaptiBlock | null {
  if (!isSupportedDcbType(type)) return null;
  switch (type) {
    case 'dcb-select': {
      const opts = options(data.options);
      if (!opts.length) return null;
      const kind = str(data.kind).toLowerCase();
      const id = str(data.id);
      return {
        type,
        question: str(data.question),
        options: opts,
        allowOther: flag(data.allow_other) !== false,
        ...(id ? { id } : {}),
        ...(kind ? { kind } : {}),
        ...(flag(data.multiple) === true ? { multiple: true as const } : {}),
        ...(FORM_ID.test(str(data.form_id)) ? { formId: str(data.form_id) } : {}),
      };
    }
    case 'dcb-template-select': {
      const opts = options(data.options);
      if (!opts.length) return null;
      return { type, question: str(data.question), options: opts };
    }
    case 'dcb-confirm': {
      const title = str(data.title);
      if (!title) return null;
      return {
        type,
        title,
        description: str(data.description),
        fields: fields(data.fields),
        confirm: str(data.confirm),
        cancel: str(data.cancel),
        ...(confirmTone(data.tone) ? { tone: 'danger' as const } : {}),
        ...(FORM_ID.test(str(data.form_id)) ? { formId: str(data.form_id) } : {}),
      };
    }
    case 'dcb-card': {
      const title = str(data.title);
      if (!title) return null;
      return {
        type,
        title,
        subtitle: str(data.subtitle),
        description: str(data.description),
        fields: fields(data.fields),
        link: str(data.link),
        linkLabel: str(data.link_label),
      };
    }
    case 'dcb-phone-input':
      return { type, label: str(data.label), allowedCountries: stringList(data.allowed_countries).map((c) => c.toUpperCase()) };
    case 'dcb-context-panel': {
      const label = str(data.label);
      const loading = flag(data.loading) === true;
      const route = str(data.route);
      if (!label || (!loading && !route)) return null;
      return { type, label, route, loading };
    }
    case 'dcb-upgrade': {
      const lang = str(data.lang);
      return { type, lang: lang === 'es' || lang === 'en' ? lang : null, continueMessage: str(data.continue_message) };
    }
    case 'dcb-dapta-handoff': {
      // Both are required: a card with no request would open an empty Dapti.
      const title = str(data.title);
      const prompt = str(data.prompt);
      if (!title || !prompt) return null;
      return { type, title, prompt };
    }
    case 'dcb-metrics': {
      const metrics = toMetrics(data);
      return metrics ? { type, ...metrics } : null;
    }
    case 'dcb-responses': {
      const responses = toResponses(data);
      return responses ? { type, ...responses } : null;
    }
    default:
      if (DAPTA_HANDOFF_DCB_TYPES.includes(type)) {
        return { type: 'dapta-handoff', source: type, name: str(data.agent_name) };
      }
      return null;
  }
}

/** The ids dForms gives forms. */
const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Whether a `dcb-confirm` asks for the destructive look: only `tone: danger`, in any case. */
function confirmTone(value: DcbValue | undefined): boolean {
  return str(value).toLowerCase() === 'danger';
}

/** The blocks whose every value is text (`dcb-data.ts`). */
const DATA_BLOCK_TYPES: ReadonlySet<string> = new Set(['dcb-metrics', 'dcb-responses']);

/** Split an assistant answer into markdown and the blocks the chat draws. */
export function splitDaptiSegments(text: string): DaptiSegment[] {
  const segments: DaptiSegment[] = [];
  let last = 0;
  const pushMarkdown = (md: string) => {
    if (md.trim()) segments.push({ kind: 'markdown', text: md });
  };

  for (const match of text.matchAll(DCB_FENCE)) {
    pushMarkdown(text.slice(last, match.index));
    last = (match.index ?? 0) + match[0].length;
    const type = match[1]!;
    const body = match[2] ?? '';
    if (match[3] !== '```') {
      segments.push({ kind: 'pending', type });
      continue;
    }
    // The data blocks are all text: read without YAML's coercions, and only
    // when every line was read (a plain value broken over lines, or a quote
    // that never closes, falls back to text: never a card missing part of an answer).
    const isData = DATA_BLOCK_TYPES.has(type);
    const parsed = parseDcbBody(body, { plain: isData });
    const data = isData && !parsed.complete ? null : parsed.data;
    const block = data ? toDaptiBlock(type, data) : null;
    segments.push(block ? { kind: 'block', block } : { kind: 'text', type, text: body.trim() });
  }
  pushMarkdown(text.slice(last));
  return segments;
}

/** The blocks that ask the person something and wait for the answer: the turn ends on them. */
export const WAITING_BLOCK_TYPES = ['dcb-select', 'dcb-template-select', 'dcb-confirm'] as const;

export type DaptiWaitingBlock = Extract<DaptiBlock, { type: (typeof WAITING_BLOCK_TYPES)[number] }>;

/**
 * The block an answer ends on when it waits for the person (a select, a
 * template pick or a confirm), else null. "Ends on" is the last block of the
 * answer, markdown after it included; a block still streaming in (an unclosed
 * fence) or one this app cannot draw never counts.
 */
export function waitingBlock(text: string): DaptiWaitingBlock | null {
  const fences = splitDaptiSegments(text).filter((seg) => seg.kind !== 'markdown');
  const last = fences[fences.length - 1];
  if (last?.kind !== 'block') return null;
  const block = last.block;
  return (WAITING_BLOCK_TYPES as readonly string[]).includes(block.type) ? (block as DaptiWaitingBlock) : null;
}

/**
 * A link a block may open: a path of this app, or an absolute URL on this
 * app's own origin (turned into its path). Anything else is dropped: a block
 * must never send the person to an arbitrary site.
 */
export function inAppPath(link: string, origin?: string): string | null {
  const v = link.trim();
  // A browser drops tabs and newlines inside a URL (`/\t/evil.com` is
  // `//evil.com`), so a link with any control character is never trusted.
  // eslint-disable-next-line no-control-regex
  if (!v || /[\u0000-\u001f\u007f]/.test(v)) return null;
  if (/^\/(?![/\\])/.test(v)) {
    // Resolved the way the browser will, it must stay on the same origin.
    try {
      const url = new URL(v, IN_APP_BASE);
      return url.origin === IN_APP_BASE ? appPath(url) : null;
    } catch {
      return null;
    }
  }
  if (!origin) return null;
  try {
    const url = new URL(v);
    if (url.origin !== origin) return null;
    return appPath(url);
  } catch {
    return null;
  }
}

/**
 * The path of a same-origin URL, or null when its normalized path would leave
 * the site: `/.//evil.com` and `/a/..//evil.com` normalize to `//evil.com`,
 * which a browser reads as another host.
 */
function appPath(url: URL): string | null {
  const path = `${url.pathname}${url.search}${url.hash}`;
  return /^\/(?![/\\])/.test(path) ? path : null;
}

/** A placeholder origin to resolve app paths against; only its sameness matters. */
const IN_APP_BASE = 'https://in-app.invalid';

/** What joins the labels a multiple `dcb-select` sends (contract shared with Dapti). */
export const DCB_MULTI_SEPARATOR = ', ';

/** A label as the "none" test reads it: lower case, no accents, no emoji or punctuation. */
function bareLabel(label: string): string {
  return label
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The words an option that means "none of these" starts with, once bare
 * (`bareLabel`): "Ninguno", "No extras", "Sin extras", "Nada", "None of the
 * above", "No, thanks". Whole words only: "Notificaciones" or "Nadar" never
 * count.
 */
const NONE_LABEL =
  /^(ningun[oa]?|nada|none|nothing|no extras?|sin extras?|no gracias|no thanks|no quiero extras?|no quiero ninguno|ninguno de los anteriores|none of the above|no necesito extras?|i don t need extras?|no need)( |$)/;

/**
 * Whether an option of a multiple `dcb-select` means "none of these": ticking
 * it clears the others, and ticking another clears it.
 */
export function isNoneOption(label: string): boolean {
  return NONE_LABEL.test(bareLabel(label));
}

/**
 * The options a reply to a multiple `dcb-select` names, in the card's order,
 * or null when the reply is not a list of its labels joined by `, ` (a typed
 * answer). A label may itself hold a comma: the longest label that fits is
 * read first.
 */
export function multiSelectLabels(options: readonly DcbOption[], reply: string): string[] | null {
  const v = reply.trim();
  if (!v) return null;
  const labels = [...new Set(options.map((o) => o.label))].sort((a, b) => b.length - a.length);
  const found = new Set<string>();
  let at = 0;
  while (at < v.length) {
    const hit = labels.find((l) => v.startsWith(l, at) && (at + l.length === v.length || v.startsWith(DCB_MULTI_SEPARATOR, at + l.length)));
    if (!hit) return null;
    found.add(hit);
    at += hit.length;
    if (at < v.length) at += DCB_MULTI_SEPARATOR.length;
  }
  return options.map((o) => o.label).filter((l, i, all) => found.has(l) && all.indexOf(l) === i);
}
