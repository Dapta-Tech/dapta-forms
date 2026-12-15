// @vitest-environment happy-dom
/**
 * Dapti's "What is Dapti?" button: it opens the pop-up that introduces Dapti
 * on demand, with the narrated video and the docs link, whatever the
 * announcement's state, its dates or the new workspace's quiet start. It
 * reports nothing against the announcement (no seen, no close, no follow),
 * sends `dapti_info_opened` with its source instead, keeps focus on the
 * button when it closes, leaves Dapti's onboarding script as it was, and does
 * not exist where the deployment has no Dapti.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANNOUNCEMENTS, DAPTI_ANNOUNCEMENT_ID, getMessages, localizedAnnouncementVideo, type Locale } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin', search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
const calls = vi.hoisted(() => ({ actions: [] as [string, string][], events: [] as [string, unknown][] }));
vi.mock('@/app/admin/announcement-actions', () => ({
  recordAnnouncementAction: async (id: string, event: string) => {
    calls.actions.push([id, event]);
    return { ok: true };
  },
}));
vi.mock('@/lib/product-analytics', () => ({
  captureEvent: (event: string, props: unknown) => calls.events.push([event, props]),
}));

import { AdminShell, type ShellAnnouncement, type ShellDaptiInfo } from './admin-shell';
import { announcementShownThisSession, resetAnnouncementLoad } from './announcement/announcement-client';
import { DaptiInfoButton } from './announcement/dapti-info';
import { readScript, SCRIPT_HOME_PATH, startScript, storeScript } from '@/lib/dapti/script';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = DAPTI_ANNOUNCEMENT_ID;
const def = ANNOUNCEMENTS.find((a) => a.id === ID)!;

function info(locale: Locale = 'en'): ShellDaptiInfo {
  const m = getMessages(locale).admin.announcements;
  return {
    id: ID,
    copy: m.items[ID],
    cta: def.cta,
    closeLabel: m.close,
    visual: localizedAnnouncementVideo(def.visual, locale),
    docs: { href: m.items[ID].docsHref!, label: m.docs, newTab: m.docsNewTab },
    label: m.whatIsDapti,
  };
}

/** The Dapti announcement, already closed by the person: the API says no pop-up. */
const DISMISSED: ShellAnnouncement = {
  id: ID,
  cta: '/admin',
  completesOnVisit: false,
  railBadge: null,
  badge: false,
  modal: false,
  followed: false,
  copy: getMessages('en').admin.announcements.items[ID],
  closeLabel: getMessages('en').admin.announcements.close,
  visual: localizedAnnouncementVideo(def.visual, 'en'),
};

const sleep = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const dialog = () => $('[role="dialog"][aria-modal="true"]');

function shell(
  opts: {
    locale?: Locale;
    daptiInfo?: ShellDaptiInfo | null;
    announcement?: ShellAnnouncement | null;
    quiet?: boolean;
    dapti?: boolean;
  } = {},
) {
  const m = getMessages(opts.locale ?? 'en').admin;
  return (
    <AdminShell
      user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
      messages={m.chrome}
      accountNav={m.account.nav}
      currentAccountId="acc-1"
      dapti={opts.dapti ?? true}
      onboardingQuiet={opts.quiet ?? false}
      announcement={opts.announcement ?? null}
      daptiInfo={opts.daptiInfo === undefined ? info(opts.locale) : opts.daptiInfo}
    >
      <div data-testid="dapti-actions">
        <DaptiInfoButton />
      </div>
    </AdminShell>
  );
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function mount(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}

async function clickInfo() {
  const button = $('[data-testid="dapti-info"]')!;
  button.focus();
  await act(async () => button.click());
}

beforeEach(() => {
  nav.pathname = '/admin';
  nav.search = '';
  calls.actions = [];
  calls.events = [];
  window.sessionStorage.clear();
  window.localStorage.clear();
  resetAnnouncementLoad();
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

describe('Dapti info button', () => {
  it('is named "What is Dapti?" / "¿Qué es Dapti?", with the same tooltip', async () => {
    await mount(shell());
    const en = $('[data-testid="dapti-info"]')!;
    expect(en.getAttribute('aria-label')).toBe('What is Dapti?');
    expect(en.getAttribute('title')).toBe('What is Dapti?');
    await act(async () => root!.render(shell({ locale: 'es' })));
    expect($('[data-testid="dapti-info"]')!.getAttribute('aria-label')).toBe('¿Qué es Dapti?');
  });

  it('opens the pop-up even when the announcement was dismissed, reporting nothing against it', async () => {
    await mount(shell({ announcement: DISMISSED }));
    await sleep(450);
    expect(dialog()).toBeNull();
    await clickInfo();
    expect(dialog()).not.toBeNull();
    expect($('[data-testid="announcement-modal"]')!.getAttribute('data-on-demand')).toBe('true');
    expect($('[data-testid="announcement-media"]')!.getAttribute('data-narrated')).toBe('true');
    expect(calls.actions).toEqual([]);
    expect(calls.events).toEqual([['dapti_info_opened', { announcement_id: ID, source: 'info_button' }]]);
  });

  it('opens during the new workspace quiet start, and with no announcement live at all', async () => {
    await mount(shell({ quiet: true, announcement: null }));
    await clickInfo();
    expect(dialog()).not.toBeNull();
  });

  it('closes by Escape, by X and by its button without reporting, and gives the focus back to the button', async () => {
    await mount(shell());
    for (const how of ['escape', 'close', 'cta'] as const) {
      await clickInfo();
      expect(dialog()).not.toBeNull();
      if (how === 'escape') {
        await act(async () => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        });
      } else {
        await act(async () => $(`[data-testid="announcement-${how}"]`)!.click());
      }
      await sleep(10);
      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe($('[data-testid="dapti-info"]'));
    }
    expect(calls.actions).toEqual([]);
    expect(calls.events.map(([e]) => e)).toEqual(['dapti_info_opened', 'dapti_info_opened', 'dapti_info_opened']);
  });

  it('traps Tab inside the pop-up', async () => {
    await mount(shell());
    await clickInfo();
    const panel = dialog()!;
    expect(panel.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 6; i++) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      });
      expect(panel.contains(document.activeElement)).toBe(true);
    }
  });

  it('links the docs in the reader’s language, in a new tab', async () => {
    for (const locale of ['en', 'es'] as const) {
      await mount(shell({ locale }));
      await clickInfo();
      const docs = $('[data-testid="announcement-docs"]') as HTMLAnchorElement;
      // The one place the URLs live is the catalog's `docsHref`, per language.
      expect(docs.getAttribute('href')).toBe(getMessages(locale).admin.announcements.items[ID].docsHref);
      expect(docs.getAttribute('href')).toMatch(
        locale === 'es' ? /^https:\/\/[^/]+\/dapta-docs-es\/dforms\/dapti$/ : /^https:\/\/[^/]+\/dforms\/dapti$/,
      );
      expect(docs.getAttribute('target')).toBe('_blank');
      expect(docs.getAttribute('rel')).toBe('noopener noreferrer');
      expect(docs.textContent).toContain(locale === 'en' ? 'Read the docs' : 'Leer la documentación');
      await act(async () => root!.unmount());
      host!.remove();
      root = undefined;
    }
  });

  it('counts as this session’s showing: the due announcement does not pop up after it', async () => {
    await mount(shell({ announcement: { ...DISMISSED, modal: true } }));
    // Opened by the person before the announcement's own beat.
    await clickInfo();
    expect(announcementShownThisSession(ID)).toBe(true);
    await act(async () => $('[data-testid="announcement-close"]')!.click());
    await sleep(1500);
    expect(dialog()).toBeNull();
    expect(calls.actions).toEqual([]);
  });

  it('sends dapti_info_opened from the announcement too when it pops up on its own', async () => {
    await mount(shell({ announcement: { ...DISMISSED, modal: true } }));
    await sleep(450);
    expect(dialog()).not.toBeNull();
    expect(calls.actions).toEqual([[ID, 'seen']]);
    expect(calls.events).toContainEqual(['dapti_info_opened', { announcement_id: ID, source: 'announcement' }]);
  });

  it('opens while the onboarding script runs, and leaves it exactly as it was', async () => {
    nav.pathname = SCRIPT_HOME_PATH;
    storeScript('acc-1', startScript(GENERAL_SCRIPT, { start: 'leads' }));
    await mount(shell());
    expect(readScript('acc-1')).not.toBeNull();
    const before = JSON.stringify(readScript('acc-1'));
    const storage = JSON.stringify({ ...window.localStorage });
    await clickInfo();
    expect(dialog()).not.toBeNull();
    await act(async () => $('[data-testid="announcement-close"]')!.click());
    expect(JSON.stringify(readScript('acc-1'))).toBe(before);
    expect(JSON.stringify({ ...window.localStorage })).toBe(storage);
  });

  it('renders nothing where there is no Dapti', async () => {
    await mount(shell({ daptiInfo: null, dapti: false }));
    expect($('[data-testid="dapti-info"]')).toBeNull();
  });
});
