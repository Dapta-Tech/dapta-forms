// @vitest-environment happy-dom
/**
 * The short menu: five rows in sight (the home, Forms, Submissions, Analytics
 * and Connect), the rest under More, and Help and the referral entry at the
 * foot. Connect gathers Integrations and "Connect your agent"; More gathers
 * Playbooks, the platform door and the Product Hunt row. Every address the
 * longer menu had is still here, one or two clicks away, and the page you are
 * on is marked even when its link is inside a closed group.
 */
import { act, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages, navGroupStorageKey, type Locale } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin', events: [] as unknown[][] }));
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
vi.mock('@/lib/product-analytics', () => ({ captureEvent: (...a: unknown[]) => void nav.events.push(a) }));
vi.mock('@/lib/suite', async (original) => ({
  ...(await original<typeof import('@/lib/suite')>()),
  PLATFORM_URL: 'https://app.example.com',
}));

import { AdminShell, PRODUCT_HUNT_REVIEW_URL, type ShellReferral } from './admin-shell';
import { LOGO_ROTATE_MS } from './logo-rotation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const REFERRAL: ShellReferral = {
  link: 'https://app.example.com/r/abc123',
  count: 0,
  goal: 5,
  badgeLabel: 'Made with dForms',
};

type Opts = { collapsed?: boolean; locale?: Locale; productHunt?: boolean; playbooksNew?: number };
function shell(opts: Opts = {}) {
  const m = getMessages(opts.locale ?? 'en').admin;
  return (
    <AdminShell
      user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
      messages={m.chrome}
      accountNav={m.account.nav}
      initialCollapsed={opts.collapsed ?? false}
      referral={REFERRAL}
      productHunt={opts.productHunt ?? true}
      playbooksNew={opts.playbooksNew}
      dapti
    >
      <p>page</p>
    </AdminShell>
  );
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;
async function mount(opts: Opts & { pathname?: string } = {}) {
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

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
/** The desktop rail and the drawer, in that order. */
const rails = (scope: ParentNode) => [...scope.querySelectorAll('aside')];
const at = (scope: ParentNode, id: string) => scope.querySelector<HTMLElement>(`[data-testid="nav-${id}"]`)!;
const ids = (els: Iterable<Element>) => [...els].map((el) => el.getAttribute('data-testid'));
/** The menu's own rows, top level only. */
const rows = (rail: ParentNode) => [
  ...rail.querySelectorAll('[data-testid="sidebar-nav"] > ul > li > [data-testid^="nav-"]:not([data-testid$="-list"])'),
];
const childrenOf = (rail: ParentNode, group: string) => [
  ...rail.querySelectorAll(`[data-testid="nav-${group}-list"] > li > [data-testid]`),
];
const footer = (rail: ParentNode) => rail.querySelector<HTMLElement>('[data-testid="sidebar-footer"]')!;
/** The rows right above the footer, at the end of the nav. */
const foot = (rail: ParentNode) => rail.querySelector<HTMLElement>('[data-testid="sidebar-nav"] > [data-testid="sidebar-foot"]')!;
const click = (el: Element) => act(async () => void (el as HTMLElement).click());
const key = (el: Element, k: string) =>
  act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));

let reduced = false;
beforeEach(() => {
  nav.pathname = '/admin';
  nav.events = [];
  reduced = false;
  localStorage.clear();
  window.matchMedia = ((q: string) => ({
    matches: q.includes('min-width') || (q.includes('reduce') && reduced),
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
  vi.useRealTimers();
});

describe('AdminShell: the short menu', () => {
  it('shows five rows and More, in both rails, folded or not', () => {
    for (const collapsed of [false, true]) {
      for (const rail of rails(parse(renderToStaticMarkup(shell({ collapsed }))))) {
        expect(ids(rows(rail))).toEqual([
          'nav-home',
          'nav-forms',
          'nav-submissions',
          'nav-analytics',
          'nav-connect',
          'nav-more',
        ]);
      }
    }
  });

  it('gathers integrations and agents under Connect, and the rest under More', () => {
    for (const rail of rails(parse(renderToStaticMarkup(shell())))) {
      expect(ids(childrenOf(rail, 'connect'))).toEqual(['nav-integrations', 'nav-developers']);
      expect(ids(childrenOf(rail, 'more'))).toEqual(['nav-playbooks', 'nav-agents', 'nav-product-hunt']);
      for (const group of ['connect', 'more']) {
        expect(at(rail, group).tagName).toBe('BUTTON');
        expect(at(rail, group).getAttribute('aria-expanded')).toBe('false');
      }
    }
  });

  it('leaves the Product Hunt row out of a build that has none', () => {
    const [rail] = rails(parse(renderToStaticMarkup(shell({ productHunt: false }))));
    expect(ids(childrenOf(rail!, 'more'))).toEqual(['nav-playbooks', 'nav-agents']);
  });

  it('is named in both languages', () => {
    const names = { en: ['Connect', 'More', 'Help'], es: ['Conectar', 'Más', 'Ayuda'] } as const;
    for (const locale of ['en', 'es'] as const) {
      const [rail] = rails(parse(renderToStaticMarkup(shell({ locale }))));
      expect([at(rail!, 'connect'), at(rail!, 'more'), at(rail!, 'help')].map((el) => el.textContent)).toEqual([
        ...names[locale],
      ]);
    }
  });

  it('puts the referral entry and Help, an icon with its name, at the foot', () => {
    for (const collapsed of [false, true]) {
      for (const [i, rail] of rails(parse(renderToStaticMarkup(shell({ collapsed })))).entries()) {
        expect(foot(rail).contains(at(rail, 'referral'))).toBe(true);
        expect(foot(rail).nextElementSibling).toBeNull();
        const help = at(rail, 'help');
        // Beside the theme toggle in the open rail and the drawer; a row of its own in the folded rail.
        expect((collapsed && i === 0 ? foot(rail) : footer(rail)).contains(help)).toBe(true);
        expect(help.querySelector('.pi-question-circle')).not.toBeNull();
        expect(help.querySelector('.sr-only')!.textContent).toBe('Help');
        expect(help.getAttribute('title')).toBe('Help');
      }
    }
  });

  it('changes no address', () => {
    const [rail] = rails(parse(renderToStaticMarkup(shell())));
    const href = (id: string) => at(rail!, id).getAttribute('href');
    expect(
      ['home', 'forms', 'submissions', 'analytics', 'integrations', 'developers', 'playbooks'].map(href),
    ).toEqual([
      '/admin',
      '/admin/forms',
      '/admin/submissions',
      '/admin/analytics',
      '/admin/integrations',
      '/admin/developers/connect',
      '/admin/playbooks',
    ]);
    expect(href('agents')).toMatch(/^https:\/\/app\.example\.com\/\?utm_source=forms/);
    expect(href('product-hunt')).toBe(PRODUCT_HUNT_REVIEW_URL);
  });
});

/** Every link the longer menu had, and the row that opens onto it now. */
const REACH: [string, string | null][] = [
  ['home', null],
  ['forms', null],
  ['submissions', null],
  ['analytics', null],
  ['integrations', 'connect'],
  ['developers', 'connect'],
  ['playbooks', 'more'],
  ['agents', 'more'],
  ['product-hunt', 'more'],
  ['tools', 'help'],
  ['docs', 'help'],
  ['referral', null],
];

describe('AdminShell: everything is two clicks away at most', () => {
  for (const collapsed of [false, true]) {
    it(`in the ${collapsed ? 'folded' : 'open'} rail and in the drawer`, async () => {
      await mount({ collapsed });
      const inSight = (rail: Element, id: string) =>
        [...rail.querySelectorAll(`[data-testid="nav-${id}"]`), ...document.querySelectorAll(`[role="menu"] [data-testid="nav-${id}"]`)].some(
          (el) => !el.closest('[hidden]'),
        );
      for (const rail of rails(host!)) {
        for (const [id, group] of REACH) {
          if (group === null) {
            expect(inSight(rail, id), id).toBe(true);
            continue;
          }
          expect(inSight(rail, id), `${id} before`).toBe(false);
          await click(at(rail, group));
          expect(inSight(rail, id), `${id} after`).toBe(true);
          await click(at(rail, group));
        }
      }
    });
  }

  it('counts the Product Hunt click from the list and from the folded rail', async () => {
    await mount();
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener('click', stop);
    await click(at(rails(host!)[0]!, 'product-hunt'));
    await unmount();
    await mount({ collapsed: true });
    await click(at(rails(host!)[0]!, 'more'));
    const item = document.querySelector<HTMLElement>('[data-testid="nav-more-flyout"] [data-testid="nav-product-hunt"]')!;
    expect(item.getAttribute('href')).toBe(PRODUCT_HUNT_REVIEW_URL);
    expect(item.getAttribute('target')).toBe('_blank');
    await click(item);
    document.removeEventListener('click', stop);
    expect(nav.events).toEqual([
      ['product_hunt_review_clicked', { collapsed: false }],
      ['product_hunt_review_clicked', { collapsed: true }],
    ]);
  });
});

/** A page inside each group. */
const INSIDE: [string, string, string][] = [
  ['/admin/integrations', 'connect', 'integrations'],
  ['/admin/developers/connect', 'connect', 'developers'],
  ['/admin/playbooks', 'more', 'playbooks'],
  ['/admin/playbooks/manual-del-vendedor', 'more', 'playbooks'],
];
const BAR = 'before:bg-primary-edge';

describe('AdminShell: the page you are on, inside a group', () => {
  it.each(INSIDE)('%s opens %s and marks its link, with one bar on screen', (pathname, group, child) => {
    nav.pathname = pathname;
    for (const rail of rails(parse(renderToStaticMarkup(shell())))) {
      expect(at(rail, group).getAttribute('aria-expanded')).toBe('true');
      expect(at(rail, group).getAttribute('data-active')).toBe('true');
      expect(at(rail, group).className).not.toContain(BAR);
      expect(at(rail, child).getAttribute('aria-current')).toBe('page');
      expect(at(rail, child).className).toContain(BAR);
      const other = group === 'more' ? 'connect' : 'more';
      expect(at(rail, other).getAttribute('aria-expanded')).toBe('false');
      expect(at(rail, other).hasAttribute('data-active')).toBe(false);
    }
  });

  it.each(INSIDE)('%s puts the whole mark on %s while its link is out of sight', async (pathname, group, child) => {
    // Closed by the person on that very page.
    await mount({ pathname });
    await click(at(rails(host!)[0]!, group));
    expect(at(rails(host!)[0]!, group).className).toContain(BAR);
    await unmount();
    // Folded to 64px, and inside its flyout.
    await mount({ pathname, collapsed: true });
    const tile = at(rails(host!)[0]!, group);
    expect(tile.className).toContain(BAR);
    await click(tile);
    const item = document.querySelector(`[data-testid="nav-${group}-flyout"] [data-testid="nav-${child}"]`)!;
    expect(item.getAttribute('aria-current')).toBe('page');
  });
});

describe('AdminShell: a group is a disclosure the person owns', () => {
  it('opens and closes on click, in step across both rails, and each is remembered apart', async () => {
    await mount();
    const [desktop, drawer] = rails(host!);
    await click(at(desktop!, 'more'));
    for (const rail of [desktop!, drawer!]) {
      expect(at(rail, 'more').getAttribute('aria-expanded')).toBe('true');
      expect(at(rail, 'connect').getAttribute('aria-expanded')).toBe('false');
      const list = rail.querySelector<HTMLElement>('[data-testid="nav-more-list"]')!;
      expect(at(rail, 'more').getAttribute('aria-controls')).toBe(list.id);
      expect(list.hidden).toBe(false);
    }
    expect(localStorage.getItem(navGroupStorageKey('more'))).toBe('1');
    expect(localStorage.getItem(navGroupStorageKey('connect'))).toBeNull();
    await unmount();
    await mount();
    expect(at(rails(host!)[0]!, 'more').getAttribute('aria-expanded')).toBe('true');
    await click(at(rails(host!)[1]!, 'more'));
    expect(at(rails(host!)[0]!, 'more').getAttribute('aria-expanded')).toBe('false');
    expect(localStorage.getItem(navGroupStorageKey('more'))).toBe('0');
  });

  it('opens on a page inside it even when it was left closed, without overwriting the choice', async () => {
    localStorage.setItem(navGroupStorageKey('connect'), '0');
    await mount({ pathname: '/admin/integrations' });
    expect(at(rails(host!)[0]!, 'connect').getAttribute('aria-expanded')).toBe('true');
    expect(localStorage.getItem(navGroupStorageKey('connect'))).toBe('0');
  });

  it('opens when the person gets to a page inside it some other way', async () => {
    await mount();
    expect(at(rails(host!)[0]!, 'connect').getAttribute('aria-expanded')).toBe('false');
    nav.pathname = '/admin/integrations';
    await act(async () => root!.render(shell()));
    expect(at(rails(host!)[0]!, 'connect').getAttribute('aria-expanded')).toBe('true');
  });

  it('still works when storage is blocked', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);
    await mount();
    const more = at(rails(host!)[0]!, 'more');
    await click(more);
    expect(more.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('AdminShell: "New" on Playbooks, now inside More', () => {
  it('shows on More while the list is closed or the rail is folded, and on Playbooks once it is open', async () => {
    const [open] = rails(parse(renderToStaticMarkup(shell({ playbooksNew: 2 }))));
    expect(at(open!, 'more').querySelector('[data-testid="nav-badge"]')!.textContent).toBe('New');
    const [folded] = rails(parse(renderToStaticMarkup(shell({ playbooksNew: 2, collapsed: true }))));
    expect(at(folded!, 'more').querySelector('[data-testid="nav-badge-dot"]')).not.toBeNull();
    expect(at(folded!, 'more').getAttribute('title')).toBe('More, new');

    await mount({ playbooksNew: 2 });
    const [rail] = rails(host!);
    await click(at(rail!, 'more'));
    expect(at(rail!, 'more').hasAttribute('data-badge')).toBe(false);
    expect(at(rail!, 'playbooks').getAttribute('data-badge')).toBe('new');
  });
});

describe('AdminShell: the two rows of logos', () => {
  const showing = (rail: ParentNode, id: string) =>
    at(rail, id).querySelector('[data-active="true"]')!.getAttribute('data-logo');
  const pair = (rail: ParentNode) => [showing(rail, 'integrations'), showing(rail, 'developers')];
  const tick = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));

  it('change on the same instant, three services and two agents, round and round', async () => {
    vi.useFakeTimers();
    await mount({ pathname: '/admin/integrations' });
    const [rail] = rails(host!);
    const seen = [pair(rail!)];
    for (let i = 0; i < 3; i++) {
      await tick(LOGO_ROTATE_MS - 1);
      expect(pair(rail!)).toEqual(seen.at(-1));
      await tick(1);
      seen.push(pair(rail!));
    }
    expect(seen).toEqual([
      ['hubspot', 'claude'],
      ['salesforce', 'openai'],
      ['gohighlevel', 'claude'],
      ['hubspot', 'openai'],
    ]);
  });

  it('stay on the same beat after the pointer held one of them still', async () => {
    vi.useFakeTimers();
    await mount({ pathname: '/admin/integrations' });
    const [rail] = rails(host!);
    const row = at(rail!, 'integrations');
    await tick(1000);
    await act(async () => void row.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    await tick(LOGO_ROTATE_MS);
    expect(pair(rail!)).toEqual(['hubspot', 'openai']);
    await act(async () => void row.dispatchEvent(new PointerEvent('pointerout', { bubbles: true })));
    // Not on a clock of its own from here: it waits for the beat the other row is on.
    await tick(LOGO_ROTATE_MS - 1001);
    expect(pair(rail!)).toEqual(['hubspot', 'openai']);
    await tick(1);
    expect(pair(rail!)).toEqual(['salesforce', 'claude']);
  });

  it.each([
    ['Escape', (menu: HTMLElement) => key(menu.querySelector('[role="menuitem"]')!, 'Escape')],
    ['Tab', (menu: HTMLElement) => key(menu.querySelector('[role="menuitem"]')!, 'Tab')],
    ['its own button', () => click(at(rails(host!)[0]!, 'connect'))],
  ])('move together again when the folded menu, closed with %s under the pointer, is reopened', async (_, close) => {
    vi.useFakeTimers();
    await mount({ collapsed: true });
    const flyout = () => document.querySelector<HTMLElement>('[data-testid="nav-connect-flyout"]')!;
    const tile = at(rails(host!)[0]!, 'connect');
    await click(tile);
    await act(async () => void at(flyout(), 'integrations').dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    await tick(LOGO_ROTATE_MS);
    expect(pair(flyout())).toEqual(['hubspot', 'openai']);
    // The link goes with the menu: no pointerleave ever reaches it.
    await close(flyout());
    expect(flyout()).toBeNull();
    await click(tile);
    await tick(LOGO_ROTATE_MS);
    expect(pair(flyout())).toEqual(['salesforce', 'openai']);
  });

  it('hold still under prefers-reduced-motion', async () => {
    reduced = true;
    vi.useFakeTimers();
    await mount({ pathname: '/admin/integrations' });
    await tick(LOGO_ROTATE_MS * 4);
    expect(pair(rails(host!)[0]!)).toEqual(['hubspot', 'claude']);
  });
});

describe('AdminShell: the menu by keyboard', () => {
  it('in the open rail every row is a native control, and a closed group keeps its links out of the Tab order', async () => {
    await mount();
    const [rail] = rails(host!);
    const stops = [...rail!.querySelectorAll<HTMLElement>('a[href], button')].filter((el) => !el.closest('[hidden]'));
    expect(stops.filter((el) => el.tabIndex < 0)).toEqual([]);
    const order = ids(stops).filter((id) => id?.startsWith('nav-'));
    expect(order).toEqual([
      'nav-home',
      'nav-forms',
      'nav-submissions',
      'nav-analytics',
      'nav-connect',
      'nav-more',
      'nav-referral',
      'nav-help',
    ]);
  });

  it.each([
    ['connect', ['nav-integrations', 'nav-developers']],
    ['more', ['nav-playbooks', 'nav-agents', 'nav-product-hunt']],
  ])('folded, %s opens a menu the arrows walk and Escape hands back', async (group, items) => {
    await mount({ collapsed: true });
    const tile = at(rails(host!)[0]!, group);
    tile.focus();
    await click(tile);
    const menu = document.querySelector<HTMLElement>(`[data-testid="nav-${group}-flyout"]`)!;
    // Out of the rail, at the end of <body>, so no card of the page covers it.
    expect(menu.parentElement).toBe(document.body);
    const links = [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(ids(links)).toEqual(items);
    expect(document.activeElement).toBe(links[0]);
    await key(links[0]!, 'ArrowUp');
    expect(document.activeElement).toBe(links.at(-1));
    await key(links.at(-1)!, 'Home');
    expect(document.activeElement).toBe(links[0]);
    await key(links[0]!, 'Escape');
    expect(document.querySelector(`[data-testid="nav-${group}-flyout"]`)).toBeNull();
    expect(document.activeElement).toBe(tile);
  });
});

describe('AdminShell: Help from the phone drawer', () => {
  it('opens a menu; Escape closes that menu alone, and choosing a page closes the drawer', async () => {
    await mount();
    await click(host!.querySelector('button[aria-label="Open navigation"]')!);
    const drawer = rails(host!)[1]!;
    const help = at(drawer, 'help');
    await click(help);
    const flyout = () => document.querySelector<HTMLElement>('[data-testid="nav-help-flyout"]');
    expect(flyout()).not.toBeNull();
    await key(document.activeElement!, 'Escape');
    expect(flyout()).toBeNull();
    expect(drawer.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(help);

    await click(help);
    await click(flyout()!.querySelector('[data-testid="nav-tools"]')!);
    expect(flyout()).toBeNull();
    expect(drawer.hasAttribute('inert')).toBe(true);
  });
});
