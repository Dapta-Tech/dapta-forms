'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { t, type FormsMessages } from '@quill/shared';
import { cn } from '@/lib/cn';
import { captureAnnouncementSeen, markAnnouncementSurface } from '@/components/announcement/announcement-client';

type StartMessages = FormsMessages['admin']['home']['daptiStart'];

/** Where "Connect your agent" leads. */
export const CONNECT_AGENT_HREF = '/admin/developers/connect';

/** The integrations announcement, as its small card shows it. */
export interface DaptiStartAnnouncement {
  id: string;
  title: string;
  /** The line under the title: the announcement's own button text. */
  cta: string;
  /** The announcement's route. */
  href: string;
}

interface Card {
  /** Stored when closed; an announcement's key carries its id, so a new one shows again. */
  key: string;
  testId: string;
  title: string;
  body: string;
  href: string;
  icon: React.ReactNode;
  onOpen?: () => void;
}

/** The browser key that remembers a closed card, per workspace. */
export function dismissedKey(accountId: string, card: string): string {
  return `dforms.home.card.dismissed:${accountId}:${card}`;
}

function readDismissed(accountId: string, keys: readonly string[]): Set<string> {
  const out = new Set<string>();
  try {
    for (const k of keys) if (window.localStorage.getItem(dismissedKey(accountId, k))) out.add(k);
  } catch {
    // Storage blocked: every card shows, and closing hides it for this visit only.
  }
  return out;
}

/**
 * The two small cards under the composer of the home's chat: the running
 * announcement (integrations) and "Connect your agent". Each one closes, and
 * the close is kept in the browser per workspace; nothing stored (an older
 * browser, a new workspace) means both show.
 *
 * Drawn only after the page knows what was closed, so a closed card never
 * flashes on load. The chat shows them only while it is empty
 * (`DaptiHome`'s `startCards`).
 */
export function DaptiStartCards({
  accountId,
  m,
  announcement,
}: {
  accountId: string;
  m: StartMessages;
  announcement: DaptiStartAnnouncement | null;
}) {
  const cards: Card[] = [];
  if (announcement) {
    cards.push({
      key: `announcement:${announcement.id}`,
      testId: 'dapti-card-announcement',
      title: announcement.title,
      body: announcement.cta,
      href: announcement.href,
      icon: <i aria-hidden className="pi pi-sitemap" style={{ fontSize: 14 }} />,
      onOpen: () => markAnnouncementSurface('banner'),
    });
  }
  cards.push({
    key: 'connect-agent',
    testId: 'dapti-card-agent',
    title: m.agentTitle,
    body: m.agentBody,
    href: CONNECT_AGENT_HREF,
    icon: <i aria-hidden className="pi pi-bot" style={{ fontSize: 15 }} />,
  });
  const keys = cards.map((c) => c.key).join('|');

  const [dismissed, setDismissed] = useState<Set<string> | null>(null);
  useEffect(() => {
    setDismissed(readDismissed(accountId, keys.split('|')));
  }, [accountId, keys]);

  const announcementShown = Boolean(announcement && dismissed && !dismissed.has(`announcement:${announcement.id}`));
  useEffect(() => {
    if (announcementShown && announcement) captureAnnouncementSeen(announcement.id, 'banner');
  }, [announcementShown, announcement]);

  if (!dismissed) return null;
  const visible = cards.filter((c) => !dismissed.has(c.key));
  if (!visible.length) return null;

  const close = (key: string) => {
    try {
      window.localStorage.setItem(dismissedKey(accountId, key), String(Date.now()));
    } catch {
      // Storage blocked: closed for this visit only.
    }
    setDismissed((prev) => new Set(prev).add(key));
  };

  return (
    <section
      aria-label={m.cardsLabel}
      data-testid="dapti-home-cards"
      className={cn('grid grid-cols-1 gap-3', visible.length > 1 && 'lg:grid-cols-2')}
    >
      {visible.map((card) => (
        <div
          key={card.key}
          data-testid={card.testId}
          className="relative flex min-w-0 items-center gap-3 rounded-2xl border border-border bg-card py-3 pl-3 pr-12 transition-colors hover:bg-sidebar"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-background text-foreground">
            {card.icon}
          </span>
          <Link
            href={card.href}
            onClick={card.onOpen}
            data-testid={`${card.testId}-link`}
            className="min-w-0 flex-1 rounded-2xl outline-none after:absolute after:inset-0 after:rounded-2xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring"
          >
            <span className="line-clamp-2 text-sm font-medium leading-5 text-foreground">{card.title}</span>
            <span className="sr-only">. </span>
            <span className="line-clamp-2 text-xs text-muted-foreground">{card.body}</span>
          </Link>
          <button
            type="button"
            onClick={() => close(card.key)}
            aria-label={t(m.dismiss, { title: card.title })}
            data-testid={`${card.testId}-dismiss`}
            className="absolute right-1.5 top-1/2 z-10 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground lg:h-8 lg:w-8"
          >
            <i aria-hidden className="pi pi-times" style={{ fontSize: 12 }} />
          </button>
        </div>
      ))}
    </section>
  );
}
