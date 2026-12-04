'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { Inline } from '@/lib/markdown';
import type { DaptiPublicLink } from '@/lib/dapti/public-link';

/**
 * A public form or page of this app in Dapti's answer (`lib/dapti/public-link.ts`),
 * drawn two ways:
 *
 *  - inside running text (a sentence, a list item, a table cell, a card's
 *    text), as a link of the text: its name underlined, a small external-link
 *    icon, and an icon-only Copy right after it, all at the text's own size
 *    and on its line, so the line keeps its height;
 *  - alone on its line, as a card the width of the column with Open and Copy.
 */

/** What a public link needs: this app's origin and its words. */
export interface DaptiLinkChipSetup {
  origin: string | null | undefined;
  /** The card's Open. */
  open: string;
  /** The card's Copy. */
  copy: string;
  /** After a copy. */
  copied: string;
  /** The copy icon of a link in the text: its tooltip and its name. */
  copyLink: string;
  /** Read after the link's name: it opens in a new tab. */
  newTab: string;
}

const DaptiLinks = createContext<DaptiLinkChipSetup | null>(null);

/** Public links of this app below this point are drawn as such; without it every link is plain. */
export const DaptiLinksProvider = DaptiLinks.Provider;

export function useDaptiLinks(): DaptiLinkChipSetup | null {
  return useContext(DaptiLinks);
}

/** Copies `url`; `copied` is true for 2 s after a copy. A blocked clipboard leaves Open working. */
function useCopyLink(url: string) {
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
      await navigator.clipboard.writeText(url);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      // The clipboard is blocked: Open still works.
    }
  };
  return { copied, copy };
}

function plainText(nodes: Inline[]): string {
  return nodes
    .map((n) => (n.kind === 'text' || n.kind === 'code' ? n.text : n.kind === 'link' ? plainText(n.children) : plainText(n.children)))
    .join('');
}

/**
 * The words a public link shows: the link's own text ("[the form](…)"), or
 * the slug when the text is the address itself (a bare address, or one
 * written as its own text).
 */
export function publicLinkLabel(children: Inline[], link: DaptiPublicLink): string {
  const text = plainText(children).trim();
  return !text || /^https?:\/\//i.test(text) || text === link.url ? link.slug : text;
}

/**
 * The last characters of a label, kept on one line with the icons after
 * them: the label wraps between its words (or anywhere, when one is longer
 * than the column), and the icons never start a line alone.
 */
const TAIL = 4;
export function splitLabel(label: string): [head: string, tail: string] {
  const chars = Array.from(label);
  const cut = Math.max(0, chars.length - TAIL);
  return [chars.slice(0, cut).join(''), chars.slice(cut).join('')];
}

/**
 * A public link inside running text. The text around it is untouched: same
 * size, same line height, no border. `lead` and `trail` are the brackets and
 * punctuation touching it ("(", "),"): they stay on its line.
 *
 * Line breaking: the box and the link are `nowrap`, so nothing breaks between
 * the lead, the name's last characters, the icons and the trail; only the
 * head of the name is `normal`, so it wraps between words (and anywhere,
 * through the column's inherited `overflow-wrap: anywhere`, when a slug is
 * wider than the column), and the icons never start a line alone.
 *
 * The copy icon is 1.25em, inside the line box. On a touch screen its target
 * grows to 44 px with an absolutely placed `::after`, which takes no room in
 * the line, so the text does not move.
 */
export function DaptiInlineLink({
  link,
  label,
  setup,
  lead,
  trail,
}: {
  link: DaptiPublicLink;
  label: string;
  setup: DaptiLinkChipSetup;
  lead?: string;
  trail?: string;
}) {
  const { copied, copy } = useCopyLink(link.url);
  const [head, tail] = splitLabel(label);
  const copyName = copied ? setup.copied : setup.copyLink;
  return (
    <span data-testid="dapti-link-inline" data-kind={link.kind} className="whitespace-nowrap">
      {lead}
      <a
        href={link.url}
        target="_blank"
        rel="noopener noreferrer"
        title={link.url}
        data-testid="dapti-link-inline-open"
        className="relative whitespace-nowrap font-medium text-signal-ink underline decoration-signal-ink/40 underline-offset-2 hover:decoration-signal-ink"
      >
        {/* Positioned: the screen reader note below (absolute) takes the link
            as its box, so inside a table it scrolls with the table instead of
            widening the message list. Only the head wraps. The link itself is nowrap: Chrome decides a
            break right after an element by that element's own white-space,
            so a wrapping link let the copy icon start a line alone. */}
        <span className="whitespace-normal">{head}</span>
        {tail}
        <i aria-hidden className="pi pi-external-link ml-[0.2em]" style={{ fontSize: '0.75em', verticalAlign: '0' }} />
        <span className="sr-only"> ({setup.newTab})</span>
      </a>
      <button
        type="button"
        onClick={() => void copy()}
        title={copyName}
        data-testid="dapti-link-inline-copy"
        data-copied={copied || undefined}
        aria-live="polite"
        className="relative ml-[0.05em] inline-flex h-[1.25em] w-[1.25em] items-center justify-center rounded-[0.3em] align-[-0.2em] text-muted-foreground hover:bg-accent hover:text-foreground pointer-coarse:after:absolute pointer-coarse:after:left-1/2 pointer-coarse:after:top-1/2 pointer-coarse:after:size-11 pointer-coarse:after:-translate-x-1/2 pointer-coarse:after:-translate-y-1/2"
      >
        <i aria-hidden className={copied ? 'pi pi-check' : 'pi pi-copy'} style={{ fontSize: '0.8em' }} />
        <span className="sr-only">{copyName}</span>
      </button>
      {trail}
    </span>
  );
}

const CARD_BUTTON =
  'relative inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border px-3.5 text-sm font-semibold text-foreground hover:bg-accent md:min-h-9';

/**
 * A public link alone on its line: a card the width of the column, with its
 * name and address (each cut with an ellipsis when longer than the card) and
 * Open and Copy. On a narrow screen the buttons go under the name.
 */
export function DaptiLinkCard({ link, label, setup }: { link: DaptiPublicLink; label: string; setup: DaptiLinkChipSetup }) {
  const { copied, copy } = useCopyLink(link.url);
  const address = link.url.replace(/^https?:\/\//i, '');
  return (
    <div
      data-testid="dapti-link-card"
      data-kind={link.kind}
      className="mt-3 flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl border border-border bg-background px-4 py-3 first:mt-0"
    >
      <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-3">
        <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
          <i className={link.kind === 'form' ? 'pi pi-file-edit' : 'pi pi-globe'} style={{ fontSize: 15 }} />
        </span>
        <span className="flex min-w-0 flex-col">
          <span data-testid="dapti-link-card-label" className="truncate text-[15px] font-semibold leading-6 text-foreground" title={label}>
            {label}
          </span>
          <span className="truncate text-sm leading-5 text-muted-foreground" title={link.url}>
            {address}
          </span>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <a href={link.url} target="_blank" rel="noopener noreferrer" data-testid="dapti-link-card-open" className={CARD_BUTTON}>
          <i aria-hidden className="pi pi-external-link" style={{ fontSize: 12 }} />
          {setup.open}
          <span className="sr-only"> ({setup.newTab})</span>
        </a>
        <button type="button" onClick={() => void copy()} data-testid="dapti-link-card-copy" className={CARD_BUTTON} aria-live="polite">
          <i aria-hidden className={copied ? 'pi pi-check' : 'pi pi-copy'} style={{ fontSize: 12 }} />
          {copied ? setup.copied : setup.copy}
        </button>
      </span>
    </div>
  );
}
