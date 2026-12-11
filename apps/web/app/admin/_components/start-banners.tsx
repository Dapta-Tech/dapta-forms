'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { t, type AnnouncementBannerLogo, type AnnouncementCopy, type FormsMessages } from '@quill/shared';
import { captureAnnouncementSeen, markAnnouncementSurface } from '@/components/announcement/announcement-client';
import { AgentLogo } from '@/components/agent-logos';
import { INTEGRATION_NAMES, IntegrationMark } from '@/components/integration-logos';
import { MCP_APPS, MCP_APP_NAMES } from '@/components/mcp-apps';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/cn';
import { HOME_CARDS_MAX_AGE, formatHomeCards, homeCardsCookie } from '@/lib/home-cards';
import { CONNECT_PATH } from './agent-banner';
import { CompactBanner, CompactLogo } from './compact-banner';
import type { BannerDismiss } from './home-banner';

type StartMessages = FormsMessages['admin']['home']['daptiStart'];

/** The running announcement, as its banner draws it. */
export interface StartAnnouncement {
  id: string;
  copy: AnnouncementCopy;
  /** The announcement's route. */
  cta: string;
  logos: readonly AnnouncementBannerLogo[];
}

/** The key a banner is stored under once closed. An announcement's carries its id, so a new one shows again. */
export const AGENT_KEY = 'connect-agent';
export function announcementKey(id: string): string {
  return `announcement:${id}`;
}

/** The browser key that remembers a closed banner, per workspace. */
export function dismissedKey(accountId: string, banner: string): string {
  return `dforms.home.card.dismissed:${accountId}:${banner}`;
}

function readDismissed(accountId: string, keys: readonly string[]): Set<string> {
  const out = new Set<string>();
  try {
    for (const k of keys) if (window.localStorage.getItem(dismissedKey(accountId, k))) out.add(k);
  } catch {
    // Storage blocked: every banner shows, and closing hides it for this visit only.
  }
  return out;
}

/** Keeps the closed cards where the server reads them, so the next load draws the home as it will stay. */
function writeClosedCookie(accountId: string, closed: Iterable<string>): void {
  try {
    document.cookie = `${homeCardsCookie(accountId)}=${formatHomeCards(closed)}; Path=/; Max-Age=${HOME_CARDS_MAX_AGE}; SameSite=Lax`;
  } catch {
    // Cookies blocked: the browser's storage still keeps the close.
  }
}

/**
 * The two banners of the home without the chat ("Connect your agent" and the
 * running announcement), made small and each with a close button: under the
 * chat's empty home (as wide as its column) and above the Forms list. Two
 * side by side once the strip is 36rem wide, stacked below that, the agents
 * card first; one alone takes the strip (`CompactBanner`).
 *
 * A close is kept in the browser per workspace under one key for both pages,
 * so closing it on one hides it on the other; nothing stored (an older
 * browser, a new workspace) means both show. No announcement running: only
 * the agents banner. The close is also kept in a cookie the page reads on the
 * server (`closed`), so the cards are in the first paint and the home does not
 * move when they appear. A close stored only in the browser (before the
 * cookie) is read once after the first paint and copied into the cookie.
 */
export function StartBanners({
  accountId,
  m,
  announcement,
  closed = [],
  className,
}: {
  accountId: string;
  m: Pick<StartMessages, 'cardsLabel' | 'dismiss' | 'agentCompact'>;
  announcement: StartAnnouncement | null;
  /** The cards closed in this workspace, from the cookie the page read on the server. */
  closed?: readonly string[];
  className?: string;
}) {
  const keys = [AGENT_KEY, ...(announcement ? [announcementKey(announcement.id)] : [])].join('|');
  const closedKey = closed.join('|');
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set(closed));
  useEffect(() => {
    const fromCookie = closedKey ? closedKey.split('|') : [];
    const legacy = readDismissed(accountId, keys.split('|'));
    const merged = new Set([...fromCookie, ...legacy]);
    if ([...legacy].some((k) => !fromCookie.includes(k))) writeClosedCookie(accountId, merged);
    setDismissed(merged);
  }, [accountId, keys, closedKey]);

  const showAgent = !dismissed.has(AGENT_KEY);
  const showAnnouncement = Boolean(announcement && !dismissed.has(announcementKey(announcement.id)));
  if (!showAgent && !showAnnouncement) return null;

  const close = (key: string) => {
    try {
      window.localStorage.setItem(dismissedKey(accountId, key), String(Date.now()));
    } catch {
      // Storage blocked: the cookie still keeps it.
    }
    const next = new Set(dismissed).add(key);
    writeClosedCookie(accountId, next);
    setDismissed(next);
  };

  const agent = m.agentCompact;
  return (
    <section aria-label={m.cardsLabel} data-testid="start-banners" className={cn('@container', className)}>
      <div className={cn('grid gap-3', showAgent && showAnnouncement && '@min-[36rem]:grid-cols-2')}>
        {showAgent ? (
          <AgentCompactBanner
            m={agent}
            dismiss={{
              label: t(m.dismiss, { title: agent.title }),
              onDismiss: () => close(AGENT_KEY),
              testId: 'start-banner-agent-dismiss',
            }}
          />
        ) : null}
        {showAnnouncement && announcement ? (
          <AnnouncementCompactBanner
            announcement={announcement}
            dismiss={{
              label: t(m.dismiss, { title: announcement.copy.title }),
              onDismiss: () => close(announcementKey(announcement.id)),
              testId: 'start-banner-announcement-dismiss',
            }}
          />
        ) : null}
      </div>
    </section>
  );
}

/** "Already have an agent?": the agents banner made small, its apps' logos sliding. */
function AgentCompactBanner({ m, dismiss }: { m: StartMessages['agentCompact']; dismiss: BannerDismiss }) {
  return (
    <CompactBanner
      testId="home-agent-banner"
      labelId="agent-banner-title"
      title={m.title}
      body={m.body}
      marqueeTestId="home-agent-marquee"
      logosLabel={MCP_APPS.map((app) => MCP_APP_NAMES[app]).join(', ')}
      logos={MCP_APPS.map((app) => (
        <CompactLogo key={app} name={MCP_APP_NAMES[app]}>
          <AgentLogo app={app} size={15} />
        </CompactLogo>
      ))}
      cta={
        <Link
          href={CONNECT_PATH}
          data-testid="home-agent-banner-cta"
          className={cn(buttonVariants({ variant: 'default', size: 'sm' }), 'h-11 shrink-0 gap-1.5 md:h-8')}
        >
          {m.cta}
          <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 10 }} />
        </Link>
      }
      tone="signal"
      dismiss={dismiss}
    />
  );
}

/** The running announcement made small: its copy, its marks sliding, its button. */
function AnnouncementCompactBanner({ announcement, dismiss }: { announcement: StartAnnouncement; dismiss: BannerDismiss }) {
  const { id, copy, cta, logos } = announcement;
  useEffect(() => {
    captureAnnouncementSeen(id, 'banner');
  }, [id]);
  return (
    <CompactBanner
      testId="home-announcement-banner"
      labelId="announcement-banner-title"
      title={copy.title}
      body={copy.body}
      marqueeTestId="home-announcement-marquee"
      logosLabel={logos.map((l) => INTEGRATION_NAMES[l]).join(', ')}
      logos={logos.map((logo) => (
        <CompactLogo key={logo} name={INTEGRATION_NAMES[logo]}>
          <IntegrationMark logo={logo} size={15} />
        </CompactLogo>
      ))}
      cta={
        <Link
          href={cta}
          data-testid="home-announcement-banner-cta"
          onClick={() => markAnnouncementSurface('banner')}
          className={cn(buttonVariants({ variant: 'default', size: 'sm' }), 'h-11 shrink-0 gap-1.5 md:h-8')}
        >
          {copy.cta}
          <i aria-hidden className="pi pi-arrow-right" style={{ fontSize: 10 }} />
        </Link>
      }
      tone="neutral"
      dismiss={dismiss}
    />
  );
}
