/**
 * Rich text for a step's description (`helper` with `helperFormat: 'markdown'`).
 *
 * The format is a small, fixed subset of Markdown, chosen so that an author, the
 * builder's editor, the MCP agent and a hand-written config all write the same
 * thing, and so that no input can produce markup we did not mean to render:
 *
 * - blocks: paragraphs, `#`/`##`/`###` headings, `-`/`*`/`+` bullet lists and
 *   `1.` numbered lists (nested by indentation), `>` quotes, `---` dividers,
 *   and an image on a line of its own;
 * - inline: `**bold**`, `*italic*` / `_italic_`, `~~strike~~`, `` `code` ``,
 *   `[text](https://link)`, `![alt](https://image)`, and a single newline
 *   inside a paragraph, which is a line break (what an author typed is what
 *   the respondent sees).
 *
 * There is no raw HTML: `<b>` is the four characters `<b>`. The parser returns a
 * tree, the renderer maps each node to a React element, and links and images
 * keep their URL only when it is http(s); anything else stays literal text.
 *
 * Linear time on any input: every delimiter search remembers where it already
 * failed, so a string of ten thousand unmatched `*` costs one pass, not ten
 * thousand. No regular expression here backtracks.
 */
import {
  escapeBlockStarts,
  escapeMarkdownText,
  isSafeHttpUrl,
  upgradeHttpImageUrl,
} from './form-logic';

export type RichInline =
  | { type: 'text'; text: string }
  | { type: 'strong'; children: RichInline[] }
  | { type: 'em'; children: RichInline[] }
  | { type: 'strike'; children: RichInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: RichInline[] }
  | { type: 'image'; src: string; alt: string }
  | { type: 'break' };

export type RichBlock =
  | { type: 'paragraph'; children: RichInline[] }
  | { type: 'heading'; level: 1 | 2 | 3; children: RichInline[] }
  | { type: 'list'; ordered: boolean; start: number; items: RichBlock[][] }
  | { type: 'quote'; children: RichBlock[] }
  | { type: 'image'; src: string; alt: string }
  | { type: 'divider' };

/** The two formats a description can be stored in. Absent means `plain`. */
export const HELPER_FORMATS = ['plain', 'markdown'] as const;
export type HelperFormat = (typeof HELPER_FORMATS)[number];

/** Deepest list / quote nesting kept; anything deeper is read as text. */
const MAX_DEPTH = 8;
/** Longest link or image URL kept (the schema's image URL cap). */
const MAX_URL = 2048;

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

interface Line {
  indent: number;
  text: string;
}

function toLines(source: string): Line[] {
  return source
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((raw) => {
      let indent = 0;
      let i = 0;
      while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) {
        indent += raw[i] === '\t' ? 4 : 1;
        i++;
      }
      return { indent, text: raw.slice(i).trimEnd() };
    });
}

interface ListMarker {
  ordered: boolean;
  /** The number an ordered marker carries. */
  start: number;
  /** Characters the marker and its space take, from the line's indent. */
  width: number;
  /** Bullet char or ordered delimiter, so `-` and `*` lists stay apart. */
  kind: string;
}

function listMarker(text: string): ListMarker | null {
  const c = text[0];
  if ((c === '-' || c === '*' || c === '+') && text[1] === ' ') {
    // `---` / `* * *` are dividers, not empty bullets.
    if (isDivider(text)) return null;
    return { ordered: false, start: 1, width: 2, kind: c };
  }
  let i = 0;
  while (i < text.length && i < 9 && text[i]! >= '0' && text[i]! <= '9') i++;
  if (i > 0 && (text[i] === '.' || text[i] === ')') && text[i + 1] === ' ') {
    return {
      ordered: true,
      start: Number(text.slice(0, i)),
      width: i + 2,
      kind: text[i]!,
    };
  }
  return null;
}

function isDivider(text: string): boolean {
  const compact = text.replace(/ /g, '');
  if (compact.length < 3) return false;
  const c = compact[0];
  if (c !== '-' && c !== '*' && c !== '_') return false;
  for (const ch of compact) if (ch !== c) return false;
  return true;
}

function headingLevel(text: string): 1 | 2 | 3 | null {
  let i = 0;
  while (i < text.length && text[i] === '#') i++;
  if (i >= 1 && i <= 3 && text[i] === ' ') return i as 1 | 2 | 3;
  return null;
}

/** `![alt](url)` and nothing else on the line, with a safe URL. */
function blockImage(text: string): { src: string; alt: string } | null {
  if (!text.startsWith('![')) return null;
  const parsed = parseLinkAt(text, 1);
  if (!parsed.ok || parsed.end !== text.length) return null;
  const src = safeImageSrc(parsed.url);
  if (!src) return null;
  return { src, alt: unescapeText(parsed.label) };
}

function startsBlock(line: Line): boolean {
  return (
    headingLevel(line.text) != null ||
    line.text.startsWith('>') ||
    isDivider(line.text) ||
    listMarker(line.text) != null ||
    blockImage(line.text) != null
  );
}

/** For each line, the index of the first non-blank line at or after it (or `length`). */
function nextNonBlank(lines: Line[]): number[] {
  const next = new Array<number>(lines.length + 1);
  next[lines.length] = lines.length;
  for (let k = lines.length - 1; k >= 0; k--) next[k] = lines[k]!.text === '' ? next[k + 1]! : k;
  return next;
}

function parseBlocks(lines: Line[], depth: number): RichBlock[] {
  const blocks: RichBlock[] = [];
  const ahead = nextNonBlank(lines);
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.text === '') {
      i++;
      continue;
    }

    const level = headingLevel(line.text);
    if (level) {
      blocks.push({
        type: 'heading',
        level,
        children: parseInline(line.text.slice(level + 1).trim(), depth),
      });
      i++;
      continue;
    }

    if (isDivider(line.text)) {
      blocks.push({ type: 'divider' });
      i++;
      continue;
    }

    if (line.text.startsWith('>') && depth < MAX_DEPTH) {
      const inner: Line[] = [];
      while (i < lines.length && lines[i]!.text.startsWith('>')) {
        const t = lines[i]!.text.slice(1);
        inner.push({ indent: 0, text: t.startsWith(' ') ? t.slice(1) : t });
        i++;
      }
      // Re-read the indentation the `>` hid, so a list inside a quote nests.
      const reread = toLines(inner.map((l) => l.text).join('\n'));
      blocks.push({ type: 'quote', children: parseBlocks(reread, depth + 1) });
      continue;
    }

    const marker = listMarker(line.text);
    if (marker && depth < MAX_DEPTH) {
      const consumed = parseList(lines, ahead, i, depth);
      blocks.push(consumed.block);
      i = consumed.next;
      continue;
    }

    const image = blockImage(line.text);
    if (image) {
      blocks.push({ type: 'image', ...image });
      i++;
      continue;
    }

    // A paragraph: this line and every following one that starts nothing else.
    const text: string[] = [line.text];
    i++;
    while (i < lines.length && lines[i]!.text !== '' && !startsBlock(lines[i]!)) {
      text.push(lines[i]!.text);
      i++;
    }
    blocks.push({
      type: 'paragraph',
      children: parseInline(text.join('\n'), depth),
    });
  }
  return blocks;
}

function parseList(
  lines: Line[],
  ahead: number[],
  from: number,
  depth: number,
): { block: RichBlock; next: number } {
  const first = lines[from]!;
  const marker = listMarker(first.text)!;
  const baseIndent = first.indent;
  const items: RichBlock[][] = [];
  let i = from;

  while (i < lines.length) {
    const line = lines[i]!;
    const m = line.indent === baseIndent ? listMarker(line.text) : null;
    if (!m || m.ordered !== marker.ordered || m.kind !== marker.kind) break;

    // The item: its first line, then every line indented past the marker (or
    // blank lines that a further indented line or a sibling item follows).
    const body: Line[] = [{ indent: 0, text: line.text.slice(m.width) }];
    i++;
    while (i < lines.length) {
      const next = lines[i]!;
      if (next.text === '') {
        const after = lines[ahead[i + 1]!];
        if (after && after.indent > baseIndent) {
          body.push({ indent: 0, text: '' });
          i++;
          continue;
        }
        break;
      }
      if (next.indent > baseIndent) {
        body.push({
          indent: Math.max(0, next.indent - baseIndent - m.width),
          text: next.text,
        });
        i++;
        continue;
      }
      // A lazy continuation: a plain line right under the item's text.
      if (next.indent === baseIndent && !startsBlock(next) && body[body.length - 1]!.text !== '') {
        body.push({ indent: 0, text: next.text });
        i++;
        continue;
      }
      break;
    }
    items.push(parseBlocks(body, depth + 1));

    // A blank line between two items of the same list keeps the list going.
    if (i < lines.length && lines[i]!.text === '') {
      const after = lines[ahead[i]!];
      const am = after && after.indent === baseIndent ? listMarker(after.text) : null;
      if (am && am.ordered === marker.ordered && am.kind === marker.kind) {
        i = ahead[i]!;
        continue;
      }
    }
  }

  return {
    block: {
      type: 'list',
      ordered: marker.ordered,
      start: marker.start,
      items,
    },
    next: i,
  };
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

/** Characters a backslash can escape. */
const ESCAPABLE = new Set([
  '\\',
  '*',
  '_',
  '~',
  '`',
  '[',
  ']',
  '(',
  ')',
  '!',
  '#',
  '-',
  '+',
  '.',
  '>',
  '|',
]);

function unescapeText(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\\' && i + 1 < text.length && ESCAPABLE.has(text[i + 1]!)) {
      out += text[i + 1];
      i++;
    } else out += c;
  }
  return out;
}

function safeLinkHref(url: string): string | null {
  const href = unescapeText(url);
  if (href.length > MAX_URL || !isSafeHttpUrl(href)) return null;
  return href;
}

function safeImageSrc(url: string): string | null {
  const src = unescapeText(url).trim();
  if (src.length > MAX_URL || !isSafeHttpUrl(src)) return null;
  // Always upgraded, a loopback host included: an http image on a hosted form
  // would have every respondent's browser call its own machine in plain http.
  // The web app draws the deployment's own uploads scheme-relative, so an
  // http-only self-host still loads them, and reverts loopback images in
  // development (`apps/web/lib/dev-loopback-images.ts`).
  return upgradeHttpImageUrl(src);
}

type LinkScan =
  | { ok: true; label: string; url: string; end: number; labelEnd: number }
  | { ok: false; stop: number };

/**
 * `[label](url)` starting at `open` (the `[`). The label may not hold a newline
 * or an unescaped `]`; the URL may not hold whitespace or an unescaped `)`.
 *
 * A failure reports `stop`, where the label scan ended (its `]`, a newline or
 * the end). Any later `[` before `stop` reaches the same `]` and the same URL,
 * so it fails too: callers skip those without scanning, which is what keeps a
 * run of ten thousand `[` linear.
 */
/**
 * Where a URL scan already failed in this text: a scan that starts anywhere in
 * `[from, at]` meets the same whitespace or end of text before any `)`, so it
 * fails too. Kept per inline parse, beside the label memo.
 */
interface UrlMemo {
  from: number;
  at: number;
}

function parseLinkAt(text: string, open: number, urlMemo?: UrlMemo): LinkScan {
  if (text[open] !== '[') return { ok: false, stop: open };
  let i = open + 1;
  while (i < text.length && text[i] !== ']') {
    if (text[i] === '\n') return { ok: false, stop: i };
    if (text[i] === '\\') i++;
    i++;
  }
  if (i >= text.length || text[i + 1] !== '(') return { ok: false, stop: i };
  const label = text.slice(open + 1, i);
  const urlStart = i + 2;
  if (urlMemo && urlStart >= urlMemo.from && urlStart <= urlMemo.at) return { ok: false, stop: i };
  let j = urlStart;
  const failUrl = (at: number): LinkScan => {
    if (urlMemo) {
      urlMemo.from = urlStart;
      urlMemo.at = at;
    }
    return { ok: false, stop: i };
  };
  while (j < text.length && text[j] !== ')') {
    const c = text[j]!;
    if (c === ' ' || c === '\n' || c === '\t') return failUrl(j);
    if (c === '\\') j++;
    j++;
  }
  if (j >= text.length) return failUrl(text.length);
  const url = text.slice(i + 2, j);
  if (!url) return { ok: false, stop: i };
  return { ok: true, label, url, end: j + 1, labelEnd: i };
}

function isWordChar(c: string | undefined): boolean {
  return c != null && /[\p{L}\p{N}_]/u.test(c);
}

function isSpace(c: string | undefined): boolean {
  return c == null || /\s/.test(c);
}

/**
 * Inline parse. `failed` remembers, per delimiter, the position from which no
 * closer exists: any later opener of that kind fails at once, which is what
 * keeps a run of unmatched delimiters linear.
 */
function parseInline(text: string, depth: number): RichInline[] {
  const out: RichInline[] = [];
  const failed = new Map<string, number>();
  const push = (t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && last.type === 'text') last.text += t;
    else out.push({ type: 'text', text: t });
  };

  /** The closing `delim` after `from`, honouring the flanking rule; -1 when none. */
  const findCloser = (delim: string, from: number): number => {
    const known = failed.get(delim);
    if (known != null && from >= known) return -1;
    let at = text.indexOf(delim, from);
    while (at !== -1) {
      if (text[at - 1] === '\\') {
        at = text.indexOf(delim, at + 1);
        continue;
      }
      const before = text[at - 1];
      const after = text[at + delim.length];
      const flanks = !isSpace(before) && (delim[0] !== '_' || !isWordChar(after));
      // A single `*` or `_` must not be part of a longer run (`**`).
      const single = delim.length === 1 ? after !== delim[0] && before !== delim[0] : true;
      if (flanks && single && at > from) return at;
      at = text.indexOf(delim, at + 1);
    }
    failed.set(delim, from);
    return -1;
  };

  /** No `[` before this position can open a link or an image (see `parseLinkAt`). */
  let linkFailUntil = -1;
  const urlMemo: UrlMemo = { from: 1, at: 0 };
  const scanLink = (open: number, safe: (url: string) => string | null) => {
    if (open < linkFailUntil) return null;
    const link = parseLinkAt(text, open, urlMemo);
    if (!link.ok) {
      linkFailUntil = Math.max(linkFailUntil, link.stop);
      return null;
    }
    const url = safe(link.url);
    if (!url) {
      linkFailUntil = Math.max(linkFailUntil, link.labelEnd);
      return null;
    }
    return { ...link, url };
  };
  /** No closing backtick exists at or after this position. */
  let noBacktickFrom = Infinity;

  let i = 0;
  let plainFrom = 0;
  const flush = (to: number) => {
    push(unescapeText(text.slice(plainFrom, to)));
  };

  while (i < text.length) {
    const c = text[i]!;

    if (c === '\\' && i + 1 < text.length && ESCAPABLE.has(text[i + 1]!)) {
      i += 2;
      continue;
    }

    if (c === '\n') {
      flush(i);
      out.push({ type: 'break' });
      i++;
      plainFrom = i;
      continue;
    }

    if (c === '`' && i + 1 < noBacktickFrom) {
      // The closing backtick is the next one not escaped: an escaped answer
      // recalled inside the span must not end it.
      let close = text.indexOf('`', i + 1);
      while (close !== -1 && text[close - 1] === '\\') close = text.indexOf('`', close + 1);
      if (close === -1) noBacktickFrom = i + 1;
      if (close > i + 1) {
        flush(i);
        // Unescaped like text, so an escaped recalled answer reads as typed.
        out.push({ type: 'code', text: unescapeText(text.slice(i + 1, close)) });
        i = close + 1;
        plainFrom = i;
        continue;
      }
    }

    if (c === '!' && text[i + 1] === '[') {
      const link = scanLink(i + 1, safeImageSrc);
      if (link) {
        flush(i);
        out.push({ type: 'image', src: link.url, alt: unescapeText(link.label) });
        i = link.end;
        plainFrom = i;
        continue;
      }
    }

    if (c === '[' && depth < MAX_DEPTH) {
      const link = scanLink(i, safeLinkHref);
      if (link) {
        flush(i);
        out.push({
          type: 'link',
          href: link.url,
          children: parseInline(link.label, depth + 1),
        });
        i = link.end;
        plainFrom = i;
        continue;
      }
    }

    const delim =
      c === '*' && text[i + 1] === '*'
        ? '**'
        : c === '_' && text[i + 1] === '_'
          ? '__'
          : c === '~' && text[i + 1] === '~'
            ? '~~'
            : c === '*' || c === '_'
              ? c
              : null;
    if (delim && depth < MAX_DEPTH) {
      const after = text[i + delim.length];
      const before = text[i - 1];
      const opens = !isSpace(after) && (delim[0] !== '_' || !isWordChar(before));
      const single = delim.length === 1 ? after !== delim : true;
      const close = opens && single ? findCloser(delim, i + delim.length) : -1;
      if (close !== -1) {
        flush(i);
        const children = parseInline(text.slice(i + delim.length, close), depth + 1);
        const type = delim === '~~' ? 'strike' : delim.length === 2 ? 'strong' : 'em';
        out.push({ type, children });
        i = close + delim.length;
        plainFrom = i;
        continue;
      }
      i += delim.length;
      continue;
    }

    i++;
  }
  flush(text.length);
  return out;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Parse a markdown description into blocks. Never throws; `''` gives `[]`. */
export function parseRichText(source: string | null | undefined): RichBlock[] {
  if (typeof source !== 'string' || !source.trim()) return [];
  return parseBlocks(toLines(source), 0);
}

/**
 * A description as blocks, whatever its format: a plain description is one
 * paragraph per blank-line-separated chunk, its newlines kept as line breaks,
 * and its characters never read as markup.
 */
export function helperBlocks(
  helper: string | null | undefined,
  format: HelperFormat | null | undefined,
): RichBlock[] {
  if (typeof helper !== 'string' || !helper.trim()) return [];
  if (format === 'markdown') return parseRichText(helper);
  return helper
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const children: RichInline[] = [];
      chunk.split('\n').forEach((line, n) => {
        if (n > 0) children.push({ type: 'break' });
        if (line) children.push({ type: 'text', text: line });
      });
      return { type: 'paragraph', children } as RichBlock;
    });
}

function inlinePlain(nodes: RichInline[]): string {
  return nodes
    .map((n) => {
      switch (n.type) {
        case 'text':
        case 'code':
          return n.text;
        case 'break':
          return '\n';
        case 'image':
          return n.alt;
        default:
          return inlinePlain(n.children);
      }
    })
    .join('');
}

function blocksPlain(blocks: RichBlock[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'paragraph':
      case 'heading':
        out.push(inlinePlain(b.children));
        break;
      case 'list':
        b.items.forEach((item, n) => {
          const prefix = b.ordered ? `${b.start + n}. ` : '- ';
          out.push(prefix + blocksPlain(item).join('\n'));
        });
        break;
      case 'quote':
        out.push(...blocksPlain(b.children));
        break;
      case 'image':
        if (b.alt) out.push(b.alt);
        break;
      case 'divider':
        break;
    }
  }
  return out.filter((s) => s.trim() !== '');
}

/**
 * A description as plain text, for every surface that cannot show formatting
 * (a picker label, a preview card, an aria description): markup removed, an
 * image replaced by its alt text, blocks one per line.
 */
export function helperPlainText(
  helper: string | null | undefined,
  format: HelperFormat | null | undefined,
): string {
  if (format !== 'markdown') return typeof helper === 'string' ? helper : '';
  return blocksPlain(parseRichText(helper)).join('\n');
}

/**
 * Whether a markdown description reads as a document (more than one block, or
 * any list, quote, heading, divider or image) rather than one line of text.
 * A document is laid out as a left-aligned column, so a list never sits
 * beside centred text; a single paragraph keeps the form's alignment.
 */
export function isRichDocument(source: string | null | undefined): boolean {
  const blocks = parseRichText(source);
  return blocks.length > 1 || blocks.some((b) => b.type !== 'paragraph');
}

/** Every image a markdown description shows, in order (for previews and checks). */
export function richTextImages(
  source: string | null | undefined,
): Array<{ src: string; alt: string }> {
  const found: Array<{ src: string; alt: string }> = [];
  const walkInline = (nodes: RichInline[]) => {
    for (const n of nodes) {
      if (n.type === 'image') found.push({ src: n.src, alt: n.alt });
      else if ('children' in n) walkInline(n.children);
    }
  };
  const walk = (blocks: RichBlock[]) => {
    for (const b of blocks) {
      if (b.type === 'image') found.push({ src: b.src, alt: b.alt });
      else if (b.type === 'paragraph' || b.type === 'heading') walkInline(b.children);
      else if (b.type === 'quote') walk(b.children);
      else if (b.type === 'list') b.items.forEach(walk);
    }
  };
  walk(parseRichText(source));
  return found;
}

/**
 * A plain description as markdown that renders the same: each line kept, each
 * character escaped. What the builder stores the first time an author opens a
 * plain description in the rich editor.
 */
export function plainToMarkdown(text: string): string {
  return escapeMarkdownText(text.replace(/\r\n?/g, '\n'));
}

// ---------------------------------------------------------------------------
// Writing: blocks back to markdown (what the builder's editor stores)
// ---------------------------------------------------------------------------

/** Characters that would read as markup inside a line of text. */
function escapeInlineText(text: string): string {
  return text
    .replace(/[\\*_~`]/g, (c) => `\\${c}`)
    .replace(/\]\(/g, ']\\(')
    .replace(/!\[/g, '\\![');
}

/** A URL as one markdown token: no whitespace, no bare parentheses. */
function encodeUrl(url: string): string {
  return url.replace(/[\s()]/g, (c) =>
    c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c),
  );
}

/**
 * Write inline nodes. `inLink`: inside a link's text, where a bracket must be
 * escaped and a newline cannot stand.
 */
function writeInline(nodes: RichInline[], inLink = false): string {
  // Each sibling is written on its own first, so emphasis can see the
  // characters on either side of it before it picks a delimiter.
  const parts = nodes.map((n) => writeInlineNode(n, inLink));
  let out = '';
  nodes.forEach((n, i) => {
    let part = parts[i]!;
    if (n.type === 'strong' || n.type === 'em' || n.type === 'strike') {
      const inner = part;
      if (!inner.trim()) {
        out += inner;
        return;
      }
      // A delimiter must touch text: leading and trailing spaces go outside.
      const lead = inner.length - inner.trimStart().length;
      const trail = inner.length - inner.trimEnd().length;
      const core = inner.slice(lead, inner.length - trail);
      const prev = out[out.length - 1];
      const next = (parts[i + 1] ?? '')[0];
      // `_` is the em delimiter except inside a word, where only `*` works; `_`
      // keeps bold and italic apart when one wraps the other edge to edge.
      const intraword = (!lead && isWordChar(prev)) || (!trail && isWordChar(next));
      const delim = n.type === 'strong' ? '**' : n.type === 'strike' ? '~~' : intraword ? '*' : '_';
      part = `${inner.slice(0, lead)}${delim}${core}${delim}${inner.slice(inner.length - trail)}`;
    }
    out += part;
  });
  return out;
}

function writeInlineNode(n: RichInline, inLink: boolean): string {
  const text = (t: string) => {
    const escaped = escapeInlineText(t);
    return inLink ? escaped.replace(/[[\]]/g, (c) => `\\${c}`) : escaped;
  };
  switch (n.type) {
    case 'text':
      return text(n.text);
    case 'break':
      return inLink ? ' ' : '\n';
    case 'code':
      // A code span shows its characters as written, but the reader unescapes
      // them, so text holding a backtick or a backslash (or, inside a link, a
      // bracket) is written as escaped plain text instead.
      return !n.text || /[`\\]/.test(n.text) || (inLink && /[[\]]/.test(n.text))
        ? text(n.text)
        : `\`${n.text}\``;
    case 'link':
      return `[${writeInline(n.children, true)}](${encodeUrl(n.href)})`;
    case 'image':
      return `![${escapeAlt(n.alt)}](${encodeUrl(n.src)})`;
    default:
      return writeInline(n.children, inLink);
  }
}

function escapeAlt(alt: string): string {
  return alt.replace(/\n/g, ' ').replace(/[\\[\]]/g, (c) => `\\${c}`);
}

function indentLines(text: string, by: number): string {
  const pad = ' '.repeat(by);
  return text
    .split('\n')
    .map((line, i) => (i === 0 || line === '' ? line : pad + line))
    .join('\n');
}

function writeBlocks(blocks: RichBlock[]): string {
  const out: string[] = [];
  blocks.forEach((b, i) => {
    const text = writeBlock(b);
    if (text === '') return;
    // Inside a list item a nested list follows its text directly; everywhere
    // else blocks are separated by a blank line.
    const prev = blocks[i - 1];
    const glue =
      out.length === 0 ? '' : b.type === 'list' && prev?.type === 'paragraph' ? '\n' : '\n\n';
    out.push(glue + text);
  });
  return out.join('');
}

function writeBlock(b: RichBlock): string {
  switch (b.type) {
    case 'paragraph': {
      const text = writeInline(b.children);
      return text.trim() ? escapeBlockStarts(text) : '';
    }
    case 'heading': {
      const text = writeInline(b.children).replace(/\n/g, ' ').trim();
      return text ? `${'#'.repeat(b.level)} ${text}` : '';
    }
    case 'list':
      return b.items
        .map((item, n) => {
          const marker = b.ordered ? `${b.start + n}. ` : '- ';
          return marker + indentLines(writeBlocks(item), marker.length);
        })
        .join('\n');
    case 'quote':
      return writeBlocks(b.children)
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case 'image':
      return `![${escapeAlt(b.alt)}](${encodeUrl(b.src)})`;
    case 'divider':
      return '---';
    default:
      return '';
  }
}

/**
 * Write blocks as the markdown `parseRichText` reads back to the same blocks.
 * The builder's editor stores its document through this, so what an author
 * formats is exactly what the public form draws.
 */
export function serializeRichText(blocks: RichBlock[]): string {
  return writeBlocks(blocks);
}
