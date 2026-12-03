'use client';

import { useEffect, useState } from 'react';
import { t, type AnnouncementBannerLogo, type AnnouncementCopy, type FormsMessages } from '@quill/shared';
import { AgentBanner } from './agent-banner';
import { HomeTopRow } from './home-banner';
import { IntegrationsBanner } from './integrations-banner';

type StartMessages = FormsMessages['admin']['home']['daptiStart'];
type AgentMessages = FormsMessages['admin']['home']['agentBanner'];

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

/**
 * The two banners of the home without the chat ("Connect your agent" and the
 * running announcement), each with a close button: under the chat's empty
 * home and above the Forms list. The same components and look as the home's
 * top row (`home-banner.tsx`): two side by side when the row is at least
 * 60rem wide, stacked below that, the agents banner first. One alone keeps
 * the same stacked frame across the row (not the home's wide agents banner,
 * whose logos have no room left beside the title and button at these widths).
 *
 * A close is kept in the browser per workspace under one key for both pages,
 * so closing it on one hides it on the other; nothing stored (an older
 * browser, a new workspace) means both show. No announcement running: only
 * the agents banner. Drawn only after the page knows what was closed, so a
 * closed banner never flashes on load.
 */
export function StartBanners({
  accountId,
  m,
  agent,
  announcement,
  className,
}: {
  accountId: string;
  m: Pick<StartMessages, 'cardsLabel' | 'dismiss'>;
  agent: AgentMessages;
  announcement: StartAnnouncement | null;
  className?: string;
}) {
  const keys = [AGENT_KEY, ...(announcement ? [announcementKey(announcement.id)] : [])].join('|');
  const [dismissed, setDismissed] = useState<Set<string> | null>(null);
  useEffect(() => {
    setDismissed(readDismissed(accountId, keys.split('|')));
  }, [accountId, keys]);

  if (!dismissed) return null;
  const showAgent = !dismissed.has(AGENT_KEY);
  const showAnnouncement = Boolean(announcement && !dismissed.has(announcementKey(announcement.id)));
  if (!showAgent && !showAnnouncement) return null;

  const close = (key: string) => {
    try {
      window.localStorage.setItem(dismissedKey(accountId, key), String(Date.now()));
    } catch {
      // Storage blocked: closed for this visit only.
    }
    setDismissed((prev) => new Set(prev).add(key));
  };

  return (
    <section aria-label={m.cardsLabel} data-testid="start-banners" className={className}>
      <HomeTopRow split={showAgent && showAnnouncement} className="">
        {showAgent ? (
          <AgentBanner
            m={agent}
            layout="split"
            dismiss={{
              label: t(m.dismiss, { title: agent.title }),
              onDismiss: () => close(AGENT_KEY),
              testId: 'start-banner-agent-dismiss',
            }}
          />
        ) : null}
        {showAnnouncement && announcement ? (
          <IntegrationsBanner
            id={announcement.id}
            copy={announcement.copy}
            cta={announcement.cta}
            logos={announcement.logos}
            dismiss={{
              label: t(m.dismiss, { title: announcement.copy.title }),
              onDismiss: () => close(announcementKey(announcement.id)),
              testId: 'start-banner-announcement-dismiss',
            }}
          />
        ) : null}
      </HomeTopRow>
    </section>
  );
}
