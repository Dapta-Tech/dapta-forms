'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { parseInline, parseMarkdown, type Block, type Inline } from '@/lib/markdown';
import { publicLinkOf, type DaptiPublicLink } from '@/lib/dapti/public-link';

/**
 * Dapti's markdown in the chat's size. The text is parsed into plain data
 * (`lib/markdown.ts`) and drawn as React elements, so raw HTML in an answer is
 * never interpreted and a link only becomes one when it points at `https:`,
 * `http:` or a path of this app. Hanken Grotesk throughout, code included:
 * the design system has no monospaced face.
 *
 * Bare `https://` addresses are links too (`autolink`), and a link to a public
 * form or page of this app (`lib/dapti/public-link.ts`) is drawn as a chip
 * with Open and Copy, each a 44 px target on a phone, so it can be tapped and
 * shared instead of breaking mid slug.
 */

/** What a link chip needs: this app's origin and the chip's words. */
export interface DaptiLinkChipSetup {
  origin: string | null | undefined;
  open: string;
  copy: string;
  copied: string;
}

const LinkChips = createContext<DaptiLinkChipSetup | null>(null);

const CHIP_BUTTON =
  'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-foreground hover:bg-accent md:min-h-8';

/** A public form or page: its slug, Open in a new tab, Copy its address. */
function LinkChip({ link, setup }: { link: DaptiPublicLink; setup: DaptiLinkChipSetup }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // The clipboard is blocked: Open still works.
    }
  };
  return (
    <span
      data-testid="dapti-link-chip"
      data-kind={link.kind}
      className="my-1 inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-background py-0.5 pl-3 pr-1 align-middle"
    >
      <i aria-hidden className={link.kind === 'form' ? 'pi pi-file' : 'pi pi-globe'} style={{ fontSize: 12 }} />
      <span data-testid="dapti-link-chip-label" className="min-w-0 truncate text-sm font-medium text-foreground" title={link.url}>
        {link.slug}
      </span>
      <a href={link.url} target="_blank" rel="noopener noreferrer" data-testid="dapti-link-chip-open" className={CHIP_BUTTON}>
        <i aria-hidden className="pi pi-external-link" style={{ fontSize: 11 }} />
        {setup.open}
      </a>
      <button type="button" onClick={() => void copy()} data-testid="dapti-link-chip-copy" className={CHIP_BUTTON} aria-live="polite">
        <i aria-hidden className={copied ? 'pi pi-check' : 'pi pi-copy'} style={{ fontSize: 11 }} />
        {copied ? setup.copied : setup.copy}
      </button>
    </span>
  );
}

/** Opening brackets and quotes that belong to the chip right after them. */
const CHIP_LEAD = /[([{«"'“‘¿¡]+$/;
/** Closing brackets, quotes and punctuation that belong to the chip right before them. */
const CHIP_TRAIL = /^[)\]}»"'”’.,;:!?…]+/;

/**
 * The chips of a run and the text around them: the brackets and punctuation
 * touching a chip ("(", "),") go with it, so the line never breaks between
 * them and a ")" never starts a line alone.
 */
function chipLayout(nodes: Inline[], chips: DaptiLinkChipSetup | null) {
  const chipAt = nodes.map((n) => (chips && n.kind === 'link' ? publicLinkOf(n.href, chips.origin) : null));
  const text = nodes.map((n) => (n.kind === 'text' ? n.text : null));
  const lead: string[] = [];
  const trail: string[] = [];
  chipAt.forEach((chip, i) => {
    if (!chip) return;
    const before = text[i - 1];
    const opening = before != null ? CHIP_LEAD.exec(before)?.[0] : undefined;
    if (before != null && opening) {
      lead[i] = opening;
      text[i - 1] = before.slice(0, -opening.length);
    }
    const after = text[i + 1];
    let closing = after != null ? CHIP_TRAIL.exec(after)?.[0] : undefined;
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

function InlineRun({ nodes }: { nodes: Inline[] }): ReactNode {
  const chips = useContext(LinkChips);
  const { chipAt, text, lead, trail } = chipLayout(nodes, chips);
  return nodes.map((n, i) => {
    switch (n.kind) {
      case 'text':
        return text[i];
      case 'strong':
        return (
          <strong key={i} className="font-semibold text-foreground">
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
          <code key={i} className="rounded bg-muted px-1 py-0.5 font-sans text-[0.9em] font-medium text-foreground">
            {n.text}
          </code>
        );
      case 'link': {
        const chip = chipAt[i];
        if (chip && chips) {
          return (
            <span key={i} data-testid="dapti-link-chip-group" className="inline-flex max-w-full items-center whitespace-nowrap align-middle">
              {lead[i]}
              <LinkChip link={chip} setup={chips} />
              {trail[i]}
            </span>
          );
        }
        const external = /^https?:/i.test(n.href);
        return (
          <a
            key={i}
            href={n.href}
            className="font-medium text-foreground underline decoration-signal-edge underline-offset-2 hover:decoration-2"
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

function BlockView({ block }: { block: Block }): ReactNode {
  switch (block.kind) {
    case 'heading':
      return <p className="mt-3 font-semibold text-foreground first:mt-0">{<Text text={block.text} />}</p>;
    case 'paragraph':
      return (
        <p className="mt-2 first:mt-0">
          <Text text={block.text} />
        </p>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          start={block.ordered && block.start !== 1 ? block.start : undefined}
          className={`mt-2 flex flex-col gap-1 pl-5 first:mt-0 marker:text-muted-foreground ${
            block.ordered ? 'list-decimal' : 'list-disc'
          }`}
        >
          {block.items.map((item, i) => (
            <li key={i} className="pl-0.5">
              {item.map((b, j) => (
                <BlockView key={j} block={b} />
              ))}
            </li>
          ))}
        </Tag>
      );
    }
    case 'quote':
      return (
        <blockquote className="mt-2 border-l-2 border-signal-edge pl-3 first:mt-0">
          {block.blocks.map((b, i) => (
            <BlockView key={i} block={b} />
          ))}
        </blockquote>
      );
    case 'code':
      return (
        <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/40 p-3 font-sans text-sm first:mt-0">
          {block.text}
        </pre>
      );
    case 'table':
      return (
        <div className="mt-2 overflow-x-auto rounded-lg border border-border first:mt-0">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-muted">
              <tr>
                {block.header.map((h, i) => (
                  <th key={i} scope="col" className="px-3 py-2 font-semibold text-foreground">
                    <Text text={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, i) => (
                <tr key={i} className="border-t border-border">
                  {row.map((cell, j) => (
                    <td key={j} className="px-3 py-2 align-top">
                      <Text text={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'rule':
      return <hr className="my-3 border-border" />;
    case 'media':
      // A playbook media marker means nothing in a chat answer.
      return null;
  }
}

/** `links`: draw public forms and pages of this app as chips; without it every link is inline. */
export function DaptiMarkdown({ text, links = null }: { text: string; links?: DaptiLinkChipSetup | null }) {
  const blocks = parseMarkdown(text);
  return (
    <LinkChips.Provider value={links}>
      <div className="text-[15px] leading-6 text-foreground/90" data-testid="dapti-markdown">
        {blocks.map((b, i) => (
          <BlockView key={i} block={b} />
        ))}
      </div>
    </LinkChips.Provider>
  );
}
