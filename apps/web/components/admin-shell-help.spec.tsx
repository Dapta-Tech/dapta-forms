// @vitest-environment happy-dom
/**
 * Help, the icon at the foot of the rail: a menu with Tools and Docs, the same
 * in the open rail, on the 64px rail and in the phone drawer. Marked on the
 * Tools page. (The groups that open in place, Connect and More, are in
 * admin-shell-menu.spec.tsx.)
 */
import { act, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, type AnnouncementRailItem, type Locale } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock('next/link', () => ({
  default: ({ children, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { children: ReactNode }) => (
    <a
      {...rest}
      onClick={(e) => {
        e.preventDefault();
        onClick?.(e);
      }}
    >
      {children}
    </a>
  ),
}));
vi.mock('@/app/admin/announcement-actions', () => ({ recordAnnouncementAction: async () => ({ ok: true }) }));
vi.mock('@/lib/product-analytics', () => ({ captureEvent: () => {} }));

import { AdminShell, type ShellAnnouncement } from './admin-shell';
import { resetAnnouncementLoad } from './announcement/announcement-client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function shell(opts: { collapsed?: boolean; locale?: Locale; announcement?: ShellAnnouncement | null } = {}) {
  const m = getMessages(opts.locale ?? 'en').admin;
  return (
    <AdminShell
      user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
      messages={m.chrome}
      accountNav={m.account.nav}
      initialCollapsed={opts.collapsed ?? false}
      announcement={opts.announcement ?? null}
    >
      <p>page</p>
    </AdminShell>
  );
}

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

let root: Root | undefined;
let host: HTMLDivElement | undefined;
async function mount(opts: Parameters<typeof shell>[0] & { pathname?: string } = {}) {
  nav.pathname = opts.pathname ?? '/admin';
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(shell(opts)));
}
async function unmount() {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
}

/** The desktop rail and the drawer, in that order. */
const rails = (scope: ParentNode) => [...scope.querySelectorAll('aside')];
const helpButton = (rail: ParentNode) => rail.querySelector<HTMLButtonElement>('[data-testid="nav-help"]')!;
const flyout = () => document.querySelector<HTMLElement>('[data-testid="nav-help-flyout"]');
const click = (el: Element) => act(async () => void (el as HTMLElement).click());
const key = (el: Element, k: string, shiftKey = false) =>
  act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, shiftKey })));

beforeEach(() => {
  nav.pathname = '/admin';
  localStorage.clear();
  resetAnnouncementLoad();
  window.matchMedia = ((q: string) => ({
    matches: q.includes('min-width'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  // No layout here: a menu whose anchor measures 0x0 closes itself.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 200, width: 44, height: 44 }),
  );
});
afterEach(async () => {
  await unmount();
  vi.restoreAllMocks();
});

describe('AdminShell: Help, server markup', () => {
  it('is a button at the foot, named for screen readers and by its tooltip, in both rails and languages', () => {
    for (const locale of ['en', 'es'] as const) {
      const name = getMessages(locale).admin.chrome.nav.help;
      for (const collapsed of [false, true]) {
        for (const rail of rails(parse(renderToStaticMarkup(shell({ collapsed, locale }))))) {
          const button = helpButton(rail);
          expect(button.closest('[data-testid="sidebar-footer"], [data-testid="sidebar-foot"]')).not.toBeNull();
          expect(button.tagName).toBe('BUTTON');
          expect(button.getAttribute('type')).toBe('button');
          expect(button.getAttribute('aria-haspopup')).toBe('menu');
          expect(button.getAttribute('aria-expanded')).toBe('false');
          expect(button.textContent).toBe(name);
          expect(button.getAttribute('title')).toBe(name);
          expect(button.querySelector('.pi-question-circle')).not.toBeNull();
          // Its links are in the menu, not loose in the rail.
          expect(rail.querySelector('[data-testid="nav-tools"], [data-testid="nav-docs"]')).toBeNull();
        }
      }
    }
    expect(getMessages('en').admin.chrome.nav.help).toBe('Help');
    expect(getMessages('es').admin.chrome.nav.help).toBe('Ayuda');
  });

  it('is marked on the Tools page and nowhere else', () => {
    for (const collapsed of [false, true]) {
      nav.pathname = '/admin/developers/tools';
      const on = helpButton(parse(renderToStaticMarkup(shell({ collapsed }))));
      expect(on.getAttribute('data-active')).toBe('true');
      expect(on.className).toContain('before:bg-primary-edge');
      for (const pathname of ['/admin', '/admin/developers/connect', '/admin/playbooks']) {
        nav.pathname = pathname;
        const button = helpButton(parse(renderToStaticMarkup(shell({ collapsed }))));
        expect(button.hasAttribute('data-active')).toBe(false);
        expect(button.className).not.toContain('before:bg-primary-edge');
      }
    }
  });
});

describe.each([
  ['in the open rail', false],
  ['on the 64px rail', true],
])('AdminShell: Help, driven, %s', (_, collapsed) => {
  it('opens a flyout menu with focus on its first link; arrows walk it, Escape closes it', async () => {
    await mount({ collapsed });
    const button = helpButton(rails(host!)[0]!);
    button.focus();
    await click(button);
    const menu = flyout()!;
    expect(menu).not.toBeNull();
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.getAttribute('aria-label')).toBe('Help');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe(menu.id);
    const items = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(['nav-tools', 'nav-docs']);
    expect(items[0]!.getAttribute('href')).toBe('/admin/developers/tools');
    expect(items[1]!.getAttribute('target')).toBe('_blank');
    expect(document.activeElement).toBe(items[0]);

    await key(items[0]!, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    await key(items[1]!, 'ArrowDown');
    expect(document.activeElement).toBe(items[0]);
    await key(items[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(items[1]);

    await key(items[1]!, 'Escape');
    expect(flyout()).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(button);
  });

  it('Tab leaves the flyout from the group row, closing it (no focus trap)', async () => {
    await mount({ collapsed });
    const button = helpButton(rails(host!)[0]!);
    await click(button);
    const [first] = flyout()!.querySelectorAll<HTMLElement>('[role="menuitem"]');
    await key(first!, 'Tab');
    expect(flyout()).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('choosing a link closes the flyout, and the subpage is marked inside it', async () => {
    await mount({ collapsed, pathname: '/admin/developers/tools' });
    const button = helpButton(rails(host!)[0]!);
    await click(button);
    const tools = flyout()!.querySelector<HTMLElement>('[data-testid="nav-tools"]')!;
    expect(tools.getAttribute('aria-current')).toBe('page');
    await click(tools);
    expect(flyout()).toBeNull();
  });
});

describe('AdminShell: Help and the "New" badge', () => {
  // No announcement points inside Help today; the group carries a child's mark
  // generically, so one aimed at Tools must still be seen.
  const TOOLS_ANN: ShellAnnouncement = {
    id: 'integrations-2026-11',
    cta: '/admin/developers/tools',
    railBadge: 'tools' as unknown as AnnouncementRailItem,
    badge: true,
    modal: false,
    followed: false,
    copy: null,
    closeLabel: 'Close',
    visual: { kind: 'video', src: '/x', width: 1280, height: 720 },
  };

  it('shows a dot on the icon, and the mark on the link inside', async () => {
    await mount({ announcement: TOOLS_ANN });
    const button = helpButton(rails(host!)[0]!);
    expect(button.getAttribute('data-badge')).toBe('new');
    expect(button.querySelector('[data-testid="nav-badge-dot"]')).not.toBeNull();
    expect(button.getAttribute('title')).toBe(`Help${getMessages('en').admin.chrome.newBadge.sr}`);
    await click(button);
    expect(flyout()!.querySelector('[data-testid="nav-tools"]')!.getAttribute('data-badge')).toBe('new');
  });

  it('carries no mark of its own', () => {
    expect(helpButton(parse(renderToStaticMarkup(shell()))).hasAttribute('data-badge')).toBe(false);
  });
});
