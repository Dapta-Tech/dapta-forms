'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { parseInline, parseMarkdown, type Block, type Inline } from '@/lib/markdown';
import { publicLinkOf, type DaptiPublicLink } from '@/lib/dapti/public-link';
import { closeStreamingMarks, separateGlued } from '@/lib/dapti/answer-text';
import { fontForName } from '@/lib/dapti/choice-preview';
import { formFontStack } from '@/lib/font-stacks';
import {
  DaptiInlineLink,
  DaptiLinkCard,
  DaptiLinksProvider,
  LINK_LEAD,
  LINK_TRAIL,
  publicLinkLabel,
  useDaptiLinks,
  type DaptiLinkChipSetup,
} from './dapti-public-link';

export type { DaptiLinkChipSetup } from './dapti-public-link';

/**
 * Dapti's markdown in the chat's size. The text is parsed into plain data
 * (`lib/markdown.ts`) and drawn as React elements, so raw HTML in an answer is
 * never interpreted and a link only becomes one when it points at `https:`,
 * `http:` or a path of this app. Hanken Grotesk throughout, inline code
 * included; a fenced code block alone takes the system's monospaced face, so
 * its columns line up. A table that scrolls takes the focus, so it scrolls
 * from the keyboard too.
 *
 * Laid out for reading in the chat's column: 16 px text with room between
 * paragraphs, lists indented with a quiet marker, small headings (never page
 * sized), links in the signal ink, a table wider than the column scrolls
 * inside its box instead of widening the page, and a code block's long line
 * wraps in its box, so nothing is cut at the edge.
 *
 * Bare `https://` addresses are links too (`autolink`). A link to a public
 * form or page of this app (`lib/dapti/public-link.ts`) stays a link of the
 * text inside a sentence, a list item or a table, with a small copy icon
 * after it (`DaptiInlineLink`); alone in its paragraph it is a card with Open
 * and Copy (`DaptiLinkCard`).
 */

/**
 * The public links of a run and the text around them: the brackets and
 * punctuation touching one ("(", "),") go with it, so the line never breaks
 * between them and a ")" never starts a line alone.
 */
function chipLayout(nodes: Inline[], chips: DaptiLinkChipSetup | null) {
  const chipAt = nodes.map((n) => (chips && n.kind === 'link' ? publicLinkOf(n.href, chips.origin) : null));
  const text = nodes.map((n) => (n.kind === 'text' ? n.text : null));
  const lead: string[] = [];
  const trail: string[] = [];
  chipAt.forEach((chip, i) => {
    if (!chip) return;
    const before = text[i - 1];
    const opening = before != null ? LINK_LEAD.exec(before)?.[0] : undefined;
    if (before != null && opening) {
      lead[i] = opening;
      text[i - 1] = before.slice(0, -opening.length);
    }
    const after = text[i + 1];
    let closing = after != null ? LINK_TRAIL.exec(after)?.[0] : undefined;
    // Text that is only punctuation between two chips: an opening quote at
    // its end belongs to the next chip, not this one.
    if (closing && closing === after && chipAt[i + 2]) closing = closing.replace(/["'“‘]+$/, '') || undefined;
    if (after != null && closing) {
      trail[i] = closing;
      text[i + 1] = after.slice(closing.length);
    }
  });
  return { chipAt, text, lead, trail };
}

/**
 * A bold span that is a dForms face and nothing else ("**Figtree**",
 * "**Playfair**"), as Dapti names the faces in prose: drawn in that face, the
 * same faces the font card loads, so the list reads as a sample. Only the
 * family changes; anything more in the span ("**Inter y Poppins**") stays as
 * it is.
 */
function boldFont(children: Inline[]): string | undefined {
  const only = children.length === 1 ? children[0] : null;
  if (only?.kind !== 'text') return undefined;
  const font = fontForName(only.text.trim());
  return font ? formFontStack(font) : undefined;
}

function InlineRun({ nodes }: { nodes: Inline[] }): ReactNode {
  const chips = useDaptiLinks();
  const { chipAt, text, lead, trail } = chipLayout(nodes, chips);
  return nodes.map((n, i) => {
    switch (n.kind) {
      case 'text':
        return text[i];
      case 'strong':
        return (
          <strong key={i} className="font-semibold text-foreground" style={{ fontFamily: boldFont(n.children) }}>
            <InlineRun nodes={n.children} />
          </strong>
        );
      case 'em':
        return (
          <em key={i}>
            <InlineRun nodes={n.children} />
          </em>
        );
      case 'code':
        return (
          <code key={i} className="rounded-md bg-muted px-1.5 py-0.5 font-sans text-[0.9em] font-medium text-foreground">
            {n.text}
          </code>
        );
      case 'link': {
        const chip = chipAt[i];
        if (chip && chips) {
          return (
            <DaptiInlineLink
              key={i}
              link={chip}
              label={publicLinkLabel(n.children, chip)}
              setup={chips}
              lead={lead[i]}
              trail={trail[i]}
            />
          );
        }
        const external = /^https?:/i.test(n.href);
        return (
          <a
            key={i}
            href={n.href}
            className="font-medium text-signal-ink underline decoration-signal-ink/40 underline-offset-2 hover:decoration-signal-ink"
            {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
          >
            <InlineRun nodes={n.children} />
          </a>
        );
      }
    }
  });
}

function Text({ text }: { text: string }) {
  return <InlineRun nodes={parseInline(text, { autolink: true })} />;
}

/**
 * A plain number, amount or percentage: "31", "1.214", "$ 2,500.50", "-3",
 * "$-3", "12 %", "2.500 €", "1.214 USD". A date or a year is not one.
 */
const NUMBER = /^[-+\u2212]?[$€£]?\s?[-+\u2212]?\d[\d.,\s]*(\s?(%|[$€£]|[A-Z]{3}))?$/;
const DATE = /^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}$/;
/** A cell that stands for "no value": it neither makes nor breaks a number column. */
const BLANK = /^(-|\u2013|\u2014|n\/a|n\/d)$/i;

/**
 * The columns of a table that hold numbers only, to be aligned to the right:
 * every filled cell of the column (emphasis aside) is a number. An empty
 * column, or one with any word in it, stays on the left.
 */
export function numericColumns(header: string[], rows: string[][]): boolean[] {
  return header.map((_, col) => {
    let seen = false;
    for (const row of rows) {
      const cell = (row[col] ?? '').replace(/[*_`]/g, '').trim();
      if (!cell || BLANK.test(cell)) continue;
      if (!NUMBER.test(cell) || DATE.test(cell)) return false;
      seen = true;
    }
    return seen;
  });
}

/** Markdown levels 1 to 4 under the page's own headings: small, never page sized. */
const HEADING: Record<1 | 2 | 3 | 4, { tag: 'h3' | 'h4'; className: string }> = {
  1: { tag: 'h3', className: 'text-lg' },
  2: { tag: 'h3', className: 'text-[17px]' },
  3: { tag: 'h4', className: 'text-base' },
  4: { tag: 'h4', className: 'text-base' },
};

/** Which sides of a scrolling box have more to show: the side to fade. */
export type ScrollFade = 'none' | 'start' | 'end' | 'both';

/**
 * The fade of a box scrolled `left` px, `client` px wide, with `scroll` px of
 * content. A pixel of slack: iOS stops a scroll at the end a fraction short.
 */
export function scrollFade(left: number, client: number, scroll: number): ScrollFade {
  const start = left > 1;
  const end = left + client < scroll - 1;
  return start && end ? 'both' : start ? 'start' : end ? 'end' : 'none';
}

/** The mask of each fade: the content itself fades, so it works on any background. */
const FADE_MASK: Record<ScrollFade, string> = {
  none: '',
  end: '[mask-image:linear-gradient(to_right,black_calc(100%_-_2.5rem),transparent)]',
  start: '[mask-image:linear-gradient(to_left,black_calc(100%_-_2.5rem),transparent)]',
  both: '[mask-image:linear-gradient(to_right,transparent,black_2.5rem,black_calc(100%_-_2.5rem),transparent)]',
};

/**
 * A table: as wide as its cells, scrolling inside its box when that is wider
 * than the column, and fading at the side that has more, so a cut column
 * reads as "scroll" and never as the end of the table.
 */
function TableView({ header, rows }: { header: string[]; rows: string[][] }) {
  const box = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState<ScrollFade>('none');
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const sync = () => setFade(scrollFade(el.scrollLeft, el.clientWidth, el.scrollWidth));
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sync);
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener('scroll', sync);
      observer?.disconnect();
    };
  }, []);
  const numeric = numericColumns(header, rows);
  const align = (col: number) => (numeric[col] ? 'text-right tabular-nums' : 'text-left');
  // The fade masks the scrolling box, focus ring included, so the ring is
  // drawn on a wrapper the mask does not touch, inside its edge so the chat's
  // scroller does not clip it.
  return (
    <div className="mt-3 max-w-full rounded-sm first:mt-0 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-[var(--focus)] has-[:focus-visible]:outline-solid">
      <div
        ref={box}
        data-testid="dapti-table"
        data-fade={fade}
        tabIndex={0}
        // Inline, because the global :focus-visible rule is unlayered and
        // beats any Tailwind utility; the ring belongs to the wrapper alone.
        style={{ outline: 'none' }}
        className={`max-w-full overflow-x-auto ${FADE_MASK[fade]}`}
      >
        {/* `break-word`, not the column's inherited `anywhere`: the cells keep
            their words whole, so a wide table scrolls in its own box instead
            of squeezing its columns until words break mid letter. */}
        <table className="min-w-full border-collapse text-sm leading-6 [overflow-wrap:break-word]">
          <thead>
            <tr>
              {header.map((h, i) => (
                <th
                  key={i}
                  scope="col"
                  className={`border-b border-border px-3 py-2 align-bottom font-semibold text-muted-foreground first:pl-0 last:pr-0 ${align(i)}`}
                >
                  <Cell text={h} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-border last:border-b-0">
                {row.map((cell, j) => (
                  <td key={j} className={`px-3 py-2 align-top first:pl-0 last:pr-0 ${align(j)} ${numeric[j] ? 'whitespace-nowrap' : ''}`}>
                    <Cell text={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * A table cell's text: on one line while it is short, wrapped between words
 * past 16 rem (20 on a desktop). The table is as wide as its cells and scrolls
 * inside its box when that is wider than the column, so a phone never squeezes
 * a header or a name until it breaks mid word ("Últi-ma", "QA-|S").
 */
function Cell({ text }: { text: string }) {
  return (
    <span data-testid="dapti-cell" className="inline-block w-max max-w-[16rem] align-top md:max-w-[20rem]">
      <Text text={text} />
    </span>
  );
}

/**
 * The public link a paragraph holds alone (spaces and the punctuation that
 * ends it aside), to draw as a card; null when the paragraph has anything
 * else, or links are not drawn as such here.
 */
export function standaloneLink(text: string, origin: string | null | undefined): { link: DaptiPublicLink; label: string } | null {
  if (!origin) return null;
  const nodes = parseInline(text, { autolink: true }).filter((n) => !(n.kind === 'text' && /^[\s.,;:!…]*$/.test(n.text)));
  let only = nodes.length === 1 ? nodes[0]! : null;
  // "**[the form](…)**": the emphasis of a link alone changes nothing.
  while (only && (only.kind === 'strong' || only.kind === 'em') && only.children.length === 1) only = only.children[0]!;
  if (!only || only.kind !== 'link') return null;
  const link = publicLinkOf(only.href, origin);
  return link ? { link, label: publicLinkLabel(only.children, link) } : null;
}

/** A paragraph: a card when it is one public link alone, at the top of the answer; text otherwise. */
function Paragraph({ text, nested }: { text: string; nested: boolean }) {
  const chips = useDaptiLinks();
  const alone = !nested && chips ? standaloneLink(text, chips.origin) : null;
  if (alone && chips) return <DaptiLinkCard link={alone.link} label={alone.label} setup={chips} />;
  // A line break Dapti wrote inside a paragraph stays one (`breaks`).
  return (
    <p className="mt-3 whitespace-pre-line first:mt-0">
      <Text text={text} />
    </p>
  );
}

/**
 * `nested`: inside a list item or a quote, where a public link stays in the
 * text. `growing`: the last block of an answer still arriving, whose
 * paragraph may get more words, so a link that opens it stays in the text
 * until the answer ends (a card that turned into a link would jump).
 */
function BlockView({ block, nested = false, growing = false }: { block: Block; nested?: boolean; growing?: boolean }): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const { tag: Tag, className } = HEADING[block.level];
      // A plain link in a heading: the copy icon's name and the new tab note
      // would read as part of the heading's name.
      return (
        <Tag className={`mt-5 font-semibold leading-snug tracking-tight text-foreground first:mt-0 ${className}`}>
          <DaptiLinksProvider value={null}>
            <Text text={block.text} />
          </DaptiLinksProvider>
        </Tag>
      );
    }
    case 'paragraph':
      return <Paragraph text={block.text} nested={nested || growing} />;
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          start={block.ordered && block.start !== 1 ? block.start : undefined}
          className={`mt-3 flex flex-col gap-1.5 pl-6 first:mt-0 marker:text-muted-foreground ${
            block.ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {block.items.map((item, i) => (
            <li key={i} className="pl-1 [&>*:first-child]:mt-0 [&>ol]:mt-1.5 [&>p]:mt-1.5 [&>ul]:mt-1.5">
              {item.map((b, j) => (
                <BlockView key={j} block={b} nested />
              ))}
            </li>
          ))}
        </Tag>
      );
    }
    case 'quote':
      return (
        <blockquote className="mt-3 border-l-[3px] border-border pl-4 text-muted-foreground first:mt-0">
          {block.blocks.map((b, i) => (
            <BlockView key={i} block={b} nested />
          ))}
        </blockquote>
      );
    case 'code':
      return (
        <pre
          data-testid="dapti-code"
          className={`mt-3 max-w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded-xl border border-border bg-muted/60 px-4 py-3 font-mono text-sm leading-6 text-foreground first:mt-0 sm:text-[13px]`}
        >
          <code>{block.text}</code>
        </pre>
      );
    case 'table':
      return <TableView header={block.header} rows={block.rows} />;
    case 'rule':
      return <hr className="my-5 border-border" />;
    case 'media':
    case 'dapta':
      // A playbook media or Dapta card marker means nothing in a chat answer.
      return null;
  }
}

/**
 * `links`: draw public forms and pages of this app as such (a link with a copy
 * icon in the text, a card alone on its line); without it every link is plain.
 * `growing`: the text is still arriving (its last paragraph may get more words,
 * and the marks it opened are closed for now: `closeStreamingMarks`).
 */
export function DaptiMarkdown({
  text,
  links = null,
  growing = false,
}: {
  text: string;
  links?: DaptiLinkChipSetup | null;
  growing?: boolean;
}) {
  // Two pieces of the turn stored back to back ("draft.I added") are set
  // apart; while it grows, the marks its last paragraph opened are closed
  // ("**Instant" shows "Instant" in bold, never its asterisks).
  const separated = separateGlued(text);
  const blocks = parseMarkdown(growing ? closeStreamingMarks(separated) : separated, { breaks: true });
  return (
    <DaptiLinksProvider value={links}>
      {/* On a touch screen only, clipped side to side, never up and down: the
          copy icon of a link at the column's edge reaches past it to take a
          44 px tap, and the message list must not grow wider for it. Not with
          a mouse, where nothing reaches past and the clip would cut the focus
          ring of a link at the edge (Safari has no overflow-clip-margin). */}
      <div
        className="min-w-0 [overflow-wrap:anywhere] text-base leading-[1.65] text-foreground/90 pointer-coarse:overflow-x-clip"
        data-testid="dapti-markdown"
      >
        {blocks.map((b, i) => (
          <BlockView key={i} block={b} growing={growing && i === blocks.length - 1} />
        ))}
      </div>
    </DaptiLinksProvider>
  );
}
