// @vitest-environment happy-dom
/**
 * A new workspace's quiet start (`lib/onboarding-quiet.ts`, read by the
 * layout): on every page of /admin, no announcement (pop-up or "New" in the
 * rail), no referral strip and no referral toast, whether or not Dapti's
 * script is on screen. The answer is kept for the load: a later server render
 * that ends it (the first form published from the chat) lets nothing through
 * until the next load. An old workspace is not quiet. And for every
 * workspace, the pop-up never opens while Dapti is answering.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin', search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock('@/app/admin/announcement-actions', () => ({ recordAnnouncementAction: async () => ({ ok: true }) }));
vi.mock('@/app/admin/referral-actions', () => ({
  dismissReferralBanner: async () => ({ ok: true }),
  readReferralProgress: async () => null,
}));
vi.mock('@/lib/product-analytics', () => ({ captureEvent: () => {} }));

import { AdminShell, type ShellAnnouncement, type ShellReferral } from './admin-shell';
import { announcementShownThisSession, resetAnnouncementLoad } from './announcement/announcement-client';
import { ToastProvider } from './toast';
import { REFERRAL_SEEN_KEY_PREFIX } from '@/lib/referral-moments';
import { DAPTI_TURN_SETTLE_MS, markDaptiTurn, resetDaptiTurnsForTests } from '@/lib/dapti/turn-activity';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WS = 'acc-new';
const m = getMessages('en').admin;
const ann = m.announcements;
const DUE: ShellAnnouncement = {
  id: 'integrations-2026-11',
  cta: '/admin/integrations',
  railBadge: 'integrations',
  badge: true,
  modal: true,
  followed: false,
  copy: ann.items['integrations-2026-11'],
  closeLabel: ann.close,
  visual: { kind: 'video', src: '/announcements/announce-integrations', width: 1280, height: 720 },
};
const CODE = 'abc23def';
const REFERRAL: ShellReferral = {
  link: `https://landing.example.test/?ref=${CODE}`,
  count: 2,
  goal: 5,
  badgeLabel: 'Made with dForms',
  banner: { badgeLabel: 'Made with dForms' },
};

function shell({ quiet, account = WS }: { quiet: boolean; account?: string }) {
  return (
    <ToastProvider>
      <AdminShell
        dapti
        onboardingQuiet={quiet}
        user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
        messages={m.chrome}
        accountNav={m.account.nav}
        currentAccountId={account}
        announcement={DUE}
        referral={REFERRAL}
      >
        <p>page</p>
      </AdminShell>
    </ToastProvider>
  );
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function mount(quiet: boolean) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(shell({ quiet })));
}

/** A client navigation, or a later server render of the layout (new props). */
async function rerender(opts: { quiet: boolean; account?: string; pathname?: string }) {
  if (opts.pathname) nav.pathname = opts.pathname;
  await act(async () => root!.render(shell(opts)));
}

const sleep = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
const dialog = () => document.querySelector('[role="dialog"][aria-modal="true"]');
const banner = () => document.querySelector('[data-testid="referral-banner"]');
const toasts = () => [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent);
const joined = () => toasts().some((t) => t?.includes('Someone joined with your link'));
/** The announcement's "New" in the rail (and the drawer), on its item. */
const railNew = () => document.querySelector('[data-badge="new"]');
const seenKey = `${REFERRAL_SEEN_KEY_PREFIX}${CODE}`;

beforeEach(() => {
  nav.pathname = '/admin';
  nav.search = '';
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetAnnouncementLoad();
  resetDaptiTurnsForTests();
  // The person saw one referral before: the count of two is news (a toast).
  window.localStorage.setItem(seenKey, JSON.stringify({ count: 1, unlocked: false }));
  window.matchMedia = ((q: string) => ({
    matches: q.includes('min-width'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  resetDaptiTurnsForTests();
});

describe('AdminShell in a new workspace (quiet start)', () => {
  for (const pathname of ['/admin', '/admin/forms', '/admin/playbooks', '/admin/account/settings']) {
    it(`on ${pathname}: no pop-up, no referral strip, no toast, no "New" for the announcement`, async () => {
      nav.pathname = pathname;
      await mount(true);
      await sleep(450);
      expect(dialog()).toBeNull();
      expect(banner()).toBeNull();
      expect(toasts()).toEqual([]);
      expect(railNew()).toBeNull();
      // Nothing was marked seen or shown: it is all still news later.
      expect(JSON.parse(window.localStorage.getItem(seenKey)!)).toEqual({ count: 1, unlocked: false });
      expect(announcementShownThisSession(DUE.id)).toBe(false);
    });
  }

  it('the server render leaves the referral strip out (no flash before hydration)', () => {
    const html = renderToStaticMarkup(shell({ quiet: true }));
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('[data-testid="referral-banner"]')).toBeNull();
  });

  it('stays quiet across client navigations of the same load', async () => {
    await mount(true);
    await rerender({ quiet: true, pathname: '/admin/forms' });
    await rerender({ quiet: true, pathname: '/admin/forms/f1/submissions' });
    await sleep(450);
    expect(dialog()).toBeNull();
    expect(banner()).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it('the first form published from the chat ends it for the NEXT load, nothing pops up now', async () => {
    await mount(true);
    // The layout renders again after the publish and now says "not quiet".
    await rerender({ quiet: false });
    await sleep(450);
    expect(dialog()).toBeNull();
    expect(banner()).toBeNull();
    expect(toasts()).toEqual([]);
    await act(async () => root!.unmount());
    host!.remove();
    root = undefined;

    // The next load: everything shows with normality.
    resetAnnouncementLoad();
    await mount(false);
    expect(banner()).not.toBeNull();
    expect(joined()).toBe(true);
    await sleep(450);
    expect(dialog()).not.toBeNull();
  });

  it('a workspace switch reads the other workspace on its own (an old one shows everything)', async () => {
    await mount(true);
    await rerender({ quiet: false, account: 'acc-old' });
    expect(banner()).not.toBeNull();
  });
});

describe('AdminShell in an old workspace', () => {
  it('shows the pop-up, the referral strip and the toast as before, on the home and elsewhere', async () => {
    await mount(false);
    expect(banner()).not.toBeNull();
    expect(railNew()).not.toBeNull();
    expect(joined()).toBe(true);
    await sleep(450);
    expect(dialog()).not.toBeNull();
  });

  it('on another page too', async () => {
    nav.pathname = '/admin/forms';
    await mount(false);
    expect(banner()).not.toBeNull();
    await sleep(450);
    expect(dialog()).not.toBeNull();
  });
});

describe('the pop-up and Dapti answering (every workspace)', () => {
  it('waits while Dapti answers and for a beat after, then opens', async () => {
    markDaptiTurn('turn-1', true);
    await mount(false);
    await sleep(450);
    expect(dialog()).toBeNull();
    // Still answering a while later: it keeps waiting.
    await sleep(1_100);
    expect(dialog()).toBeNull();
    markDaptiTurn('turn-1', false);
    // Right after the answer lands: still not.
    await sleep(1_100);
    expect(dialog()).toBeNull();
    await sleep(DAPTI_TURN_SETTLE_MS);
    expect(dialog()).not.toBeNull();
  });

  it('a message sent in the beat before the pop-up keeps it closed', async () => {
    await mount(false);
    // The person sends a message before the pop-up's beat is over.
    markDaptiTurn('turn-2', true);
    await sleep(450);
    expect(dialog()).toBeNull();
  });
});

