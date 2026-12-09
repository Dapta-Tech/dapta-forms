// @vitest-environment happy-dom
/**
 * The shell holds its interruptions back while Dapti's onboarding script runs
 * in the workspace on screen (`lib/dapti/script.ts`): the announcement's
 * pop-up, the referral strip and the referral toast. The same condition that
 * keeps the pop-up off the editors (`quiet`). Without a script, or once it
 * ends, they show as before.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock('@/app/admin/announcement-actions', () => ({ recordAnnouncementAction: async () => ({ ok: true }) }));
vi.mock('@/app/admin/referral-actions', () => ({
  dismissReferralBanner: async () => ({ ok: true }),
  readReferralProgress: async () => null,
}));
vi.mock('@/lib/product-analytics', () => ({ captureEvent: () => {} }));

import { AdminShell, type ShellAnnouncement, type ShellReferral } from './admin-shell';
import { resetAnnouncementLoad } from './announcement/announcement-client';
import { ToastProvider } from './toast';
import { REFERRAL_SEEN_KEY_PREFIX } from '@/lib/referral-moments';
import { endScript, SCRIPT_MAX_AGE_MS, SCRIPT_QUIET_CLASS, startScript, storeScript } from '@/lib/dapti/script';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WS = 'acc-1';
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

function shell() {
  return (
    <ToastProvider>
      <AdminShell
        user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
        messages={m.chrome}
        accountNav={m.account.nav}
        currentAccountId={WS}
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

async function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(shell()));
}

const sleep = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
const dialog = () => document.querySelector('[role="dialog"][aria-modal="true"]');
const banner = () => document.querySelector('[data-testid="referral-banner"]');
const toasts = () => [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent);

const running = (now = Date.now()) => startScript(GENERAL_SCRIPT, { start: 'leads' }, now);

beforeEach(() => {
  nav.pathname = '/admin';
  window.sessionStorage.clear();
  window.localStorage.clear();
  document.documentElement.classList.remove(SCRIPT_QUIET_CLASS);
  resetAnnouncementLoad();
  // The person saw one referral before: the count of two is news (a toast).
  window.localStorage.setItem(`${REFERRAL_SEEN_KEY_PREFIX}${CODE}`, JSON.stringify({ count: 1, unlocked: false }));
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
});

describe('AdminShell while the onboarding script runs', () => {
  it('without a script: the pop-up, the referral strip and the toast all show', async () => {
    await mount();
    expect(banner()).not.toBeNull();
    await sleep(450);
    expect(dialog()).not.toBeNull();
    expect(toasts().some((t) => t?.includes('Someone joined with your link'))).toBe(true);
  });

  it('with a script running: no pop-up, no referral strip, no referral toast', async () => {
    storeScript(WS, running());
    await mount();
    await sleep(450);
    expect(dialog()).toBeNull();
    expect(banner()).toBeNull();
    expect(toasts()).toEqual([]);
    // Nothing was marked seen meanwhile: the referral is still news later.
    expect(JSON.parse(window.localStorage.getItem(`${REFERRAL_SEEN_KEY_PREFIX}${CODE}`)!)).toEqual({ count: 1, unlocked: false });
  });

  it('when the script ends, they come back as before', async () => {
    storeScript(WS, running());
    await mount();
    await sleep(450);
    expect(dialog()).toBeNull();
    await act(async () => storeScript(WS, endScript(running(), 'finished')));
    expect(banner()).not.toBeNull();
    expect(toasts().some((t) => t?.includes('Someone joined with your link'))).toBe(true);
    await sleep(450);
    expect(dialog()).not.toBeNull();
    expect(document.documentElement.classList.contains(SCRIPT_QUIET_CLASS)).toBe(false);
  });

  it('a script that starts while the page is up holds the strip at once', async () => {
    await mount();
    expect(banner()).not.toBeNull();
    await act(async () => storeScript(WS, running()));
    expect(banner()).toBeNull();
  });

  it('only the workspace on screen counts, and a script left too long holds nothing', async () => {
    storeScript('another-workspace', running());
    await mount();
    expect(banner()).not.toBeNull();
    await act(async () => root!.unmount());
    host!.remove();

    storeScript(WS, running(Date.now() - SCRIPT_MAX_AGE_MS - 1));
    await mount();
    expect(banner()).not.toBeNull();
    // The class a reload put on for a script that holds nothing goes.
    expect(document.documentElement.classList.contains(SCRIPT_QUIET_CLASS)).toBe(false);
  });

  it('the server render still draws the strip (it cannot read the browser), marked so CSS hides it on a reload', () => {
    storeScript(WS, running());
    const html = renderToStaticMarkup(shell());
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.querySelector('[data-testid="referral-banner"]')!.hasAttribute('data-quiet-while-script')).toBe(true);
  });

  it('keeps the class a reload put on while the hydration render says no', async () => {
    storeScript(WS, running());
    document.documentElement.classList.add(SCRIPT_QUIET_CLASS);
    await mount();
    expect(document.documentElement.classList.contains(SCRIPT_QUIET_CLASS)).toBe(true);
  });
});
