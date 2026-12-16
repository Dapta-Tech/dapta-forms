// @vitest-environment happy-dom
/**
 * No menu while the chat with Dapti leads a new workspace's first form
 * (`onboardingMenuHold` in `lib/onboarding-quiet.ts`, read by the layout): no
 * rail, no phone menu, no drawer, on any page. A slim bar stays, with the
 * account menu (language, log out), the way back to Dapti and, when it is due,
 * "I'll finish later". The menu is back when the server says it ended or when
 * the person leaves, without the page under it being mounted again.
 */
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin', search: '', refresh: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ refresh: nav.refresh, push: () => {} }),
}));
vi.mock('@/app/admin/announcement-actions', () => ({ recordAnnouncementAction: async () => ({ ok: true }) }));
vi.mock('@/app/admin/referral-actions', () => ({
  dismissReferralBanner: async () => ({ ok: true }),
  readReferralProgress: async () => null,
}));
vi.mock('@/lib/product-analytics', () => ({ captureEvent: () => {}, resetAnalytics: () => {} }));
const actions = vi.hoisted(() => ({ finish: vi.fn(), locale: vi.fn(), signOut: vi.fn() }));
vi.mock('@/app/admin/onboarding-exit-actions', () => ({ finishOnboardingLaterAction: actions.finish }));
vi.mock('@/app/admin/locale-actions', () => ({ setLocaleAction: actions.locale }));
vi.mock('@/app/login/actions', () => ({ signOutAction: actions.signOut }));

import { AdminShell, type ShellReferral } from './admin-shell';
import { MOBILE_TOP_BAR_ACTIONS_ID, MOBILE_TOP_BAR_TABS_ID } from './mobile-top-bar';
import { ToastProvider } from './toast';
import type { OnboardingMenuHold } from '@/lib/onboarding-quiet';
import { startScript, storeScript } from '@/lib/dapti/script';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WS = 'acc-new';
const REFERRAL: ShellReferral = {
  link: 'https://landing.example.test/?ref=abc23def',
  count: 0,
  goal: 5,
  badgeLabel: 'Made with dForms',
  banner: { badgeLabel: 'Made with dForms' },
};
/** Inside the wizard's first minutes, no form yet. */
const early = (): OnboardingMenuHold => ({ exitDue: false, exitDueAt: Date.now() + 60_000 });
const due = (): OnboardingMenuHold => ({ exitDue: true, exitDueAt: 0 });

const mounts = vi.fn();
function Page() {
  useEffect(() => {
    mounts();
  }, []);
  return <p data-testid="page">page</p>;
}

function shell(hold: OnboardingMenuHold | null, { locale = 'en' as 'en' | 'es', account = WS } = {}) {
  const m = getMessages(locale).admin;
  return (
    <ToastProvider>
      <AdminShell
        dapti
        locale={locale}
        onboardingMenu={hold}
        user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
        messages={m.chrome}
        accountNav={m.account.nav}
        currentAccountId={account}
        referral={REFERRAL}
      >
        <Page />
      </AdminShell>
    </ToastProvider>
  );
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function render(hold: OnboardingMenuHold | null, opts: { locale?: 'en' | 'es'; account?: string } = {}) {
  if (!root) {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(shell(hold, opts)));
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const id = (testId: string) => q(`[data-testid="${testId}"]`);
const exit = () => id('onboarding-finish-later');
const click = (el: HTMLElement | null) => act(async () => el!.click());
const runningScript = () => storeScript(WS, startScript(GENERAL_SCRIPT, { start: 'leads' }));

function expectNoMenu() {
  expect(document.querySelectorAll('aside')).toHaveLength(0);
  expect(document.querySelectorAll('[data-testid="sidebar-nav"]')).toHaveLength(0);
  expect(document.querySelectorAll('[data-testid^="nav-"]')).toHaveLength(0);
  expect(q('[aria-label="Open navigation"]')).toBeNull();
  expect(id('referral-banner')).toBeNull();
}
function expectMenu() {
  expect(document.querySelectorAll('[data-testid="sidebar-nav"]')).toHaveLength(2);
  expect(q('[aria-label="Open navigation"]')).not.toBeNull();
  expect(id('onboarding-account')).toBeNull();
  expect(exit()).toBeNull();
}

beforeEach(() => {
  nav.pathname = '/admin';
  nav.search = '';
  vi.clearAllMocks();
  actions.finish.mockResolvedValue({ ok: true });
  actions.locale.mockResolvedValue({ ok: true });
  window.localStorage.clear();
  window.sessionStorage.clear();
  // happy-dom lays nothing out, and a menu closes when its button has no box.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 44, 44));
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

describe('AdminShell while the chat leads the first form', () => {
  for (const pathname of ['/admin', '/admin/forms', '/admin/forms/f1/edit', '/admin/playbooks/some-guide', '/admin/account/preferences']) {
    it(`draws no menu on ${pathname}`, async () => {
      nav.pathname = pathname;
      await render(early());
      expectNoMenu();
      expect(id('page')).not.toBeNull();
    });
  }

  it('has no menu in the server markup either, so none flashes on a reload', () => {
    const doc = new DOMParser().parseFromString(renderToStaticMarkup(shell(early())), 'text/html');
    expect(doc.querySelectorAll('aside')).toHaveLength(0);
    expect(doc.querySelector('[data-testid="onboarding-account"]')).not.toBeNull();
  });

  it('keeps the slots the chat puts its tabs and buttons in on a phone', async () => {
    await render(early());
    expect(document.getElementById(MOBILE_TOP_BAR_TABS_ID)).not.toBeNull();
    expect(document.getElementById(MOBILE_TOP_BAR_ACTIONS_ID)).not.toBeNull();
  });

  it('always lets the person log out and change the language', async () => {
    runningScript();
    await render(early());
    await click(id('onboarding-account'));
    expect(id('onboarding-sign-out')).not.toBeNull();
    expect(id('onboarding-locale-en')?.getAttribute('aria-checked')).toBe('true');
    await click(id('onboarding-locale-es'));
    expect(actions.locale).toHaveBeenCalledWith('es');
  });

  it('leads nowhere else from that menu', async () => {
    await render(early());
    await click(id('onboarding-account'));
    expect(id('onboarding-account-menu')).not.toBeNull();
    expect(document.querySelectorAll('[data-testid="onboarding-account-menu"] a')).toHaveLength(0);
  });

  it('leads back to Dapti from any other page, and not from the home itself', async () => {
    nav.pathname = '/admin/forms/f1/edit';
    await render(early());
    expect(id('onboarding-back')?.getAttribute('href')).toBe('/admin');
    nav.pathname = '/admin';
    await render(early());
    expect(id('onboarding-back')).toBeNull();
  });
});

describe('the way out', () => {
  it('waits while the script is on its way to a form', async () => {
    runningScript();
    await render(early());
    expect(exit()).toBeNull();
  });

  it('is there once a form exists', async () => {
    runningScript();
    await render(due());
    expect(exit()?.textContent).toContain("I'll finish later");
    await render(due(), { locale: 'es' });
    expect(exit()?.textContent).toContain('Lo termino después');
  });

  it('is there with no script on this browser (another device, storage cleared, a script that ended with no form)', async () => {
    await render(early());
    expect(exit()).not.toBeNull();
  });

  it('is there on any page but the home, even in the middle of the script (a direct link to a form or a guide)', async () => {
    runningScript();
    for (const pathname of ['/admin/forms/f1/edit', '/admin/playbooks/some-guide']) {
      nav.pathname = pathname;
      await render(early());
      expect(exit()).not.toBeNull();
    }
  });

  it('comes by itself when the script has taken too long without a form', async () => {
    vi.useFakeTimers();
    runningScript();
    await render(early());
    expect(exit()).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(60_001);
    });
    expect(exit()).not.toBeNull();
  });

  it('is there as soon as the first turn fails with no form, and after a reload, where CSS does not hide it', async () => {
    const script = startScript(GENERAL_SCRIPT, { start: 'leads' });
    storeScript(WS, script);
    await render(early());
    expect(exit()).toBeNull();
    await act(async () => storeScript(WS, { ...script, turnFailed: true }));
    expect(exit()).not.toBeNull();
    expect(exit()!.closest('[data-quiet-while-script]')).toBeNull();
    // Another load of the page.
    await act(async () => root!.unmount());
    root = undefined;
    host!.remove();
    await render(early());
    expect(exit()).not.toBeNull();
    expect(exit()!.closest('[data-quiet-while-script]')).toBeNull();
    expectNoMenu();
  });

  it('on a reload in the middle of the script it is in the markup but not painted until the script is read', () => {
    const at = (hold: OnboardingMenuHold) =>
      new DOMParser()
        .parseFromString(renderToStaticMarkup(shell(hold)), 'text/html')
        .querySelector('[data-testid="onboarding-finish-later"]');
    expect(at(early())?.closest('[data-quiet-while-script]')).not.toBeNull();
    expect(at(due())?.closest('[data-quiet-while-script]')).toBeNull();
  });

  it('brings the menu back at once, stores it, and does not remount the page', async () => {
    await render(due());
    await click(exit());
    expect(actions.finish).toHaveBeenCalledTimes(1);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expectMenu();
    expect(mounts).toHaveBeenCalledTimes(1);
    // The refresh lands: the server agrees.
    await render(null);
    expectMenu();
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('holds the notices of this load even after leaving: nothing pops up at that moment', async () => {
    await render(due());
    await click(exit());
    expect(id('referral-banner')).toBeNull();
  });

  it('says it could not be saved and stays there to try again', async () => {
    actions.finish.mockResolvedValue({ ok: false });
    await render(due());
    await click(exit());
    expectNoMenu();
    expect(exit()).not.toBeNull();
    expect(document.body.textContent).toContain('Could not save');
    actions.finish.mockRejectedValue(new Error('offline'));
    await click(exit());
    expectNoMenu();
    actions.finish.mockResolvedValue({ ok: true });
    await click(exit());
    expectMenu();
  });
});

describe('the menu comes back', () => {
  it('when the first form is published (the server stops holding it), without remounting the page', async () => {
    runningScript();
    await render(early());
    expectNoMenu();
    await render(null);
    expectMenu();
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it('leaving one workspace says nothing about another', async () => {
    await render(due());
    await click(exit());
    expectMenu();
    await render(due(), { account: 'acc-other' });
    expectNoMenu();
  });

  it('is there from the first paint for everyone else', async () => {
    const doc = new DOMParser().parseFromString(renderToStaticMarkup(shell(null)), 'text/html');
    expect(doc.querySelectorAll('[data-testid="sidebar-nav"]')).toHaveLength(2);
    runningScript();
    await render(null);
    expectMenu();
  });
});
