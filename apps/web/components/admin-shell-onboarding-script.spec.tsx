// @vitest-environment happy-dom
/**
 * The shell holds its interruptions back while Dapti's onboarding script is on
 * screen in the workspace (`scriptOnScreen` in `lib/dapti/script.ts`): the
 * announcement's pop-up, the referral strip and the referral toast. The same
 * condition that keeps the pop-up off the editors (`quiet`). On the home only:
 * from the first render of an arrival from the wizard (the address), and while
 * the kept script runs. Without a script, once it ends, or on another page,
 * they show as before.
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
import {
  advanceScript,
  endScript,
  markFirstTurn,
  patchScript,
  SCRIPT_MAX_AGE_MS,
  SCRIPT_QUIET_CLASS,
  startScript,
  storeScript,
} from '@/lib/dapti/script';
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

function shell({ dapti = true }: { dapti?: boolean } = {}) {
  return (
    <ToastProvider>
      <AdminShell
        dapti={dapti}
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

async function mount(opts?: { dapti?: boolean }) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(shell(opts)));
}

/** A client navigation: the shell renders again with the new address. */
async function go(pathname: string, search = '') {
  nav.pathname = pathname;
  nav.search = search;
  await act(async () => root!.render(shell()));
}

const sleep = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
const dialog = () => document.querySelector('[role="dialog"][aria-modal="true"]');
const banner = () => document.querySelector('[data-testid="referral-banner"]');
const toasts = () => [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent);

const running = (now = Date.now()) => startScript(GENERAL_SCRIPT, { start: 'leads' }, now);

const quietClass = () => document.documentElement.classList.contains(SCRIPT_QUIET_CLASS);

/** The script on its next steps with the form published from them: still running. */
function published() {
  const built = advanceScript(GENERAL_SCRIPT, markFirstTurn(advanceScript(GENERAL_SCRIPT, running(), 'website', { website: null })), 'build', {
    formId: 'f1',
  });
  return patchScript(built, { published: { formId: 'f1', url: 'https://forms.example.test/f/acme/demo' } });
}

const ARRIVAL = 'start=chat&use_case=leads';

beforeEach(() => {
  nav.pathname = '/admin';
  nav.search = '';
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

  it('another page of the dashboard is not interrupted by a script it does not show', async () => {
    storeScript(WS, running());
    nav.pathname = '/admin/forms';
    await mount();
    expect(banner()).not.toBeNull();
    await sleep(450);
    expect(dialog()).not.toBeNull();
    expect(quietClass()).toBe(false);
  });

  it('dapti off: nothing is held, there is no script to wait for', async () => {
    storeScript(WS, running());
    nav.search = ARRIVAL;
    await mount({ dapti: false });
    expect(banner()).not.toBeNull();
    await sleep(450);
    expect(dialog()).not.toBeNull();
  });
});

describe('AdminShell on an arrival from the wizard, before the home stores the script', () => {
  it('holds everything from its first render, while the page is still loading', async () => {
    nav.search = ARRIVAL;
    await mount();
    expect(banner()).toBeNull();
    expect(quietClass()).toBe(true);
    // Longer than the pop-up's beat: the page under the shell has not mounted yet.
    await sleep(450);
    expect(dialog()).toBeNull();
    expect(toasts()).toEqual([]);
    // The home mounts: it stores the script and takes `?start=chat` out of the address.
    await act(async () => storeScript(WS, running()));
    await go('/admin');
    await sleep(450);
    expect(dialog()).toBeNull();
    expect(banner()).toBeNull();
    expect(toasts()).toEqual([]);
    expect(quietClass()).toBe(true);
    // The pop-up was never opened: it is still due for this session.
    expect(announcementShownThisSession(DUE.id)).toBe(false);
  });

  it('the server render leaves the strip out on an arrival', () => {
    nav.search = ARRIVAL;
    const html = renderToStaticMarkup(shell());
    expect(html).not.toContain('data-testid="referral-banner"');
  });

  it('an arrival that starts no script (the workspace had one) lets go once the home drops the address', async () => {
    storeScript(WS, endScript(running(), 'finished'));
    nav.search = ARRIVAL;
    await mount();
    expect(banner()).toBeNull();
    await go('/admin');
    expect(banner()).not.toBeNull();
    await sleep(450);
    expect(dialog()).not.toBeNull();
    expect(quietClass()).toBe(false);
  });
});

describe('AdminShell after a form is published from the next steps', () => {
  it('the script still runs, but off the home the strip, the toast and the pop-up are back', async () => {
    storeScript(WS, published());
    await mount();
    await sleep(450);
    expect(banner()).toBeNull();
    expect(dialog()).toBeNull();
    // Off to Forms: the script is not on screen there.
    await go('/admin/forms');
    expect(banner()).not.toBeNull();
    expect(quietClass()).toBe(false);
    expect(toasts().some((t) => t?.includes('Someone joined with your link'))).toBe(true);
    await sleep(450);
    expect(dialog()).not.toBeNull();
  });

  it('back on the home, where the next steps are drawn again, the strip waits again', async () => {
    storeScript(WS, published());
    nav.pathname = '/admin/forms';
    await mount();
    expect(banner()).not.toBeNull();
    await go('/admin');
    expect(banner()).toBeNull();
    expect(quietClass()).toBe(true);
  });
});

