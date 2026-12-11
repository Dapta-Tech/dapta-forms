/**
 * Dapti's answer as the chat draws it, two fixes to the words it streams:
 *
 *  - **Segments kept apart.** A turn is text, a tool, more text. Upstream
 *    stores and streams the pieces back to back, so "...add it to the draft."
 *    and "I added a Dapta..." arrived as "draft.I added". Live, the chat knows
 *    where a piece starts (`segmentJoin`): the text after a tool starts a
 *    paragraph. A text already glued (a stored conversation, the final answer)
 *    is split where a sentence ends against the next one (`separateGlued`).
 *  - **Marks closed while streaming.** "**Instant" showed its asterisks until
 *    the closing pair arrived. `closeStreamingMarks` closes what the last
 *    paragraph opened (bold, italics, inline code) and drops a mark or a link
 *    bracket that has nothing after it yet, so the words show styled as they
 *    come and no marker ever shows bare.
 *
 * Pure: the chat's reducer (`chat-state.ts`) and `DaptiMarkdown` call them.
 */

/**
 * What joins a new piece of the answer to the text before it: a paragraph
 * break when both sides touch (no space or line break between them), nothing
 * otherwise. Only the first token after a tool is asked.
 */
export function segmentJoin(before: string, token: string): string {
  if (!before || !token) return '';
  if (/\s$/.test(before) || /^\s/.test(token)) return '';
  return '\n\n';
}

/** The text without the breaks `segmentJoin` put in at `joins` (offsets in it, ascending). */
export function withoutJoins(text: string, joins: readonly number[] | undefined): string {
  if (!joins?.length) return text;
  let out = text;
  for (let i = joins.length - 1; i >= 0; i -= 1) {
    const at = joins[i]!;
    if (out.slice(at, at + 2) === '\n\n') out = out.slice(0, at) + out.slice(at + 2);
  }
  return out;
}

/** Lines whose structure a paragraph break would end: list items, table rows, headings, quotes. */
const STRUCTURED_LINE = /^\s*(?:[-*+]\s|\d+[.)]\s|\||#{1,6}\s|>)/;
/**
 * A sentence's end against the next one's start: a lowercase letter (or a
 * closing bracket, quote or emphasis mark) and . ! or ?, then a capital and a
 * lowercase letter (or "I "), maybe after `¿` or `¡`. Abbreviations and names ("e.g.",
 * "Node.js", "dForms.ai", "U.S.") do not match. A sentence that starts with a
 * mark ("draft.**Next**") is left alone: the `**` could as well close a bold
 * that the period is inside of.
 */
const GLUED = /([a-záéíóúñü)\]"”’*_])([.!?])(?=[¿¡]?[A-ZÁÉÍÓÚÑ](?:[a-záéíóúñü]|[ '’]))/g;

/** Split one line where two sentences were glued, outside code, links and addresses. */
function separateLine(line: string, sep: string): string {
  // Inline code, links and anything that looks like an address keep their text.
  const keep = /`[^`]*`|\[[^\]]*\]\([^)]*\)|\S*(?::\/\/|www\.|@)\S*/g;
  let out = '';
  let last = 0;
  for (let m = keep.exec(line); m; m = keep.exec(line)) {
    out += line.slice(last, m.index).replace(GLUED, `$1$2${sep}`) + m[0];
    last = m.index + m[0].length;
  }
  return out + line.slice(last).replace(GLUED, `$1$2${sep}`);
}

/**
 * The answer with glued sentences set apart: a new paragraph, or a space
 * inside a list item, a table row, a heading or a quote (a paragraph break
 * there would end the list or the table). Fenced code is never touched.
 */
export function separateGlued(text: string): string {
  if (!text) return text;
  let fenced = false;
  return text
    .split('\n')
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return line;
      }
      if (fenced) return line;
      return separateLine(line, STRUCTURED_LINE.test(line) ? ' ' : '\n\n');
    })
    .join('\n');
}

type Mark = { mark: '**' | '*' | '_' | '`'; at: number };

/**
 * The marks the paragraph `text` leaves open, as `parseInline` would read
 * them (escapes skipped, code spans opaque, `_` only at a word's edge), and
 * where a link that has not closed yet starts.
 */
function openMarks(text: string): { marks: Mark[]; link: { at: number; labelEnd: number | null } | null } {
  const marks: Mark[] = [];
  let link: { at: number; labelEnd: number | null } | null = null;
  const top = () => marks[marks.length - 1];
  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '`') {
      const end = text.indexOf('`', i + 1);
      if (end < 0) {
        marks.push({ mark: '`', at: i });
        break;
      }
      i = end + 1;
      continue;
    }
    if (c === '[' && !link) {
      link = { at: i, labelEnd: null };
      i += 1;
      continue;
    }
    if (link && link.labelEnd === null && c === ']') {
      if (text[i + 1] === '(') {
        link.labelEnd = i;
        i += 2;
        continue;
      }
      link = null;
      i += 1;
      continue;
    }
    if (link && link.labelEnd !== null) {
      if (c === ')') link = null;
      i += 1;
      continue;
    }
    if (text.startsWith('**', i)) {
      if (top()?.mark === '**') marks.pop();
      else marks.push({ mark: '**', at: i });
      i += 2;
      continue;
    }
    if (c === '*' || c === '_') {
      const prev = text[i - 1];
      const next = text[i + 1];
      if (top()?.mark === c && prev !== undefined && !/\s/.test(prev)) {
        marks.pop();
      } else if (next === undefined || !/\s/.test(next)) {
        // `_` opens only where a word starts (snake_case stays text).
        if (c === '*' || prev === undefined || !/\w/.test(prev)) marks.push({ mark: c, at: i });
      }
      i += 1;
      continue;
    }
    i += 1;
  }
  return { marks, link };
}

/**
 * The text of an answer still arriving, its last paragraph made whole: an
 * open bold, italics or code span is closed so its words show styled as they
 * come, a mark with nothing after it yet is held back, and a link still
 * arriving shows its words (its address is not known yet). Fenced code and
 * every finished paragraph are left as they are. Only for the growing text:
 * a finished answer is drawn as written.
 */
export function closeStreamingMarks(text: string): string {
  if (!text) return text;
  // Inside a code fence still open, nothing is markdown.
  const fences = text.match(/^\s*(```|~~~)/gm)?.length ?? 0;
  if (fences % 2 === 1) return text;
  const para = text.lastIndexOf('\n\n');
  const start = para < 0 ? 0 : para + 2;
  const head = text.slice(0, start);
  let tail = text.slice(start);
  const { marks, link } = openMarks(tail);
  if (link) {
    // "[Open the form" or "[Open the form](https://ap": the words only.
    const label = tail.slice(link.at + 1, link.labelEnd ?? undefined);
    tail = tail.slice(0, link.at) + label;
    return head + closeStreamingMarks(tail);
  }
  // Innermost first. A mark with no word after it yet is dropped, not closed.
  for (let k = marks.length - 1; k >= 0; k -= 1) {
    const { mark, at } = marks[k]!;
    const inside = tail.slice(at + mark.length);
    if (!inside.trim()) tail = tail.slice(0, at) + inside;
    else tail = tail.replace(/\s+$/, '') + mark;
  }
  return head + tail;
}
