// @vitest-environment happy-dom
/**
 * The rail's workspace switcher: its type-to-find box carries the branded
 * clear button (the browser's own is hidden app-wide), picking a row closes
 * the menu at once, and rows that share a name get a second line. The menu is
 * a portal that only mounts in a browser, so it is swapped for an inline shell
 * here that renders its children only while open (`forceOpen` keeps it open
 * for the static markup suite), and the query is seeded through a thin
 * wrapper around React's `useState` (the only empty-string state in the
 * switcher is the query).
 */
import { act, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { getMessages } from '@quill/shared';
import type { Workspace, WorkspaceSearchRow } from '@/lib/admin-api';

const seed = vi.hoisted(() => ({ query: '', forceOpen: false }));
const actions = vi.hoisted(() => ({
  refreshWorkspacesAction: vi.fn(async () => ({})),
  searchWorkspacesAction: vi.fn(async (_q: string) => ({ rows: [] as unknown[], staff: true })),
  // Pending by default: the overlay is up while the call runs.
  switchWorkspaceAction: vi.fn((_id: string): Promise<{ error?: string; accountId?: string }> => new Promise(() => {})),
  enterEstateWorkspaceAction: vi.fn((_id: string): Promise<{ error?: string; accountId?: string }> => new Promise(() => {})),
}));
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), toast: vi.fn() }));

vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState: (init: unknown) => react.useState(init === '' ? seed.query : init),
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => '/admin/forms',
}));
vi.mock('@/components/toast', () => ({ useToast: () => toasts }));
vi.mock('@/components/ui/anchored-menu', () => ({
  AnchoredMenu: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open || seed.forceOpen ? <div data-testid="workspace-switcher-menu">{children}</div> : null,
}));
vi.mock('@/app/admin/workspace-actions', () => actions);
vi.mock('@/components/create-workspace-dialog', () => ({ CreateWorkspaceDialog: () => null }));

import { WorkspaceSwitcher } from './workspace-switcher';
import { WorkspaceSwitchProvider, switchNavigator } from './workspace-switch';

function render(locale: 'en' | 'es') {
  return renderToStaticMarkup(
    <WorkspaceSwitcher
      workspaces={[
        {
          accountId: 'acc-1',
          workspaceId: null,
          accountCode: 'acme',
          accountName: 'Acme',
          memberId: 'm-1',
          role: 'owner',
          status: 'active',
          memberCount: 1,
          accessGrant: null,
        },
      ]}
      currentAccountId="acc-1"
      staff
      m={getMessages(locale).admin.chrome.workspaces}
    />,
  );
}

describe('WorkspaceSwitcher search clear button', () => {
  beforeEach(() => {
    seed.query = '';
    seed.forceOpen = true;
  });
  afterEach(() => {
    seed.forceOpen = false;
  });

  it('is absent while the search is empty', () => {
    const html = render('en');
    expect(html).toContain('data-testid="workspace-search-input"');
    expect(html).toContain('type="search"');
    expect(html).not.toContain('data-testid="workspace-switcher-clear"');
  });

  it('shows with a query, labelled from the catalog in en and es', () => {
    seed.query = 'ac';
    const en = render('en');
    expect(en).toContain('data-testid="workspace-switcher-clear"');
    expect(en).toContain('aria-label="Clear search"');
    expect(render('es')).toContain('aria-label="Limpiar búsqueda"');
  });

  it('is not a menu item, so the arrow keys skip it', () => {
    seed.query = 'ac';
    const html = render('en');
    const button = html.match(/<button[^>]*data-testid="workspace-switcher-clear"[^>]*>/)?.[0] ?? '';
    expect(button).not.toBe('');
    expect(button).not.toContain('role="menuitem"');
  });
});

// ---- mounted in a DOM ---------------------------------------------------

function ws(over: Partial<Workspace> & Pick<Workspace, 'accountId' | 'accountName'>): Workspace {
  return {
    workspaceId: null,
    accountCode: over.accountId,
    memberId: `m-${over.accountId}`,
    role: 'owner',
    status: 'active',
    memberCount: 1,
    accessGrant: null,
    ...over,
  };
}

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function mount(props: {
  workspaces: Workspace[];
  currentAccountId: string;
  staff?: boolean;
  locale?: 'en' | 'es';
}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const m = getMessages(props.locale ?? 'en').admin.chrome.workspaces;
  act(() => {
    root!.render(
      <WorkspaceSwitchProvider currentAccountId={props.currentAccountId} m={m}>
        <WorkspaceSwitcher
          workspaces={props.workspaces}
          currentAccountId={props.currentAccountId}
          staff={props.staff ?? false}
          m={m}
        />
      </WorkspaceSwitchProvider>,
    );
  });
}

const $ = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const trigger = () => $('workspace-switcher-trigger') as HTMLButtonElement;
const menu = () => $('workspace-switcher-menu');
const options = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="workspace-option"]'));
const option = (attr: string, value: string) =>
  document.querySelector<HTMLElement>(`[data-testid="workspace-option"][${attr}="${value}"]`);

async function flush(ms = 0) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function openMenu() {
  act(() => trigger().click());
  await flush();
}

/** Types into the search box the way a person does (React listens to `input`). */
async function typeQuery(text: string) {
  const input = $('workspace-search-input') as HTMLInputElement;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // Past the search debounce, then let the reply land.
  await flush(350);
}

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
  seed.query = '';
  vi.clearAllMocks();
});

describe('WorkspaceSwitcher picking a workspace', () => {
  const two = [ws({ accountId: 'acc-1', accountName: 'Acme' }), ws({ accountId: 'acc-2', accountName: 'Forms e2e' })];

  it('closes the menu at once and switches behind the overlay, with the trigger busy while it runs', async () => {
    mount({ workspaces: two, currentAccountId: 'acc-1' });
    await openMenu();
    expect(menu()).not.toBeNull();

    act(() => option('data-account-id', 'acc-2')!.click());

    expect(menu()).toBeNull();
    expect(trigger().getAttribute('aria-expanded')).toBe('false');
    await flush();
    // The call goes out once the page's editors are saved (a tick later).
    expect(actions.switchWorkspaceAction).toHaveBeenCalledWith('acc-2');
    expect(trigger().disabled).toBe(true);
    expect(trigger().querySelector('.pi-spinner')).not.toBeNull();
    expect($('workspace-switch-label')?.textContent).toBe('Switching to Forms e2e');
  });

  it('closes the menu when the current workspace is picked, without switching or any overlay', async () => {
    mount({ workspaces: two, currentAccountId: 'acc-1' });
    await openMenu();
    act(() => option('data-account-id', 'acc-1')!.click());
    expect(menu()).toBeNull();
    expect(actions.switchWorkspaceAction).not.toHaveBeenCalled();
    await flush();
    expect($('workspace-switch-overlay')).toBeNull();
  });

  it('lands on the home of the workspace entered', async () => {
    const go = vi.spyOn(switchNavigator, 'go').mockImplementation(() => {});
    actions.switchWorkspaceAction.mockResolvedValueOnce({ accountId: 'acc-2' });
    mount({ workspaces: two, currentAccountId: 'acc-1' });
    await openMenu();
    act(() => option('data-account-id', 'acc-2')!.click());
    await flush();
    expect(go).toHaveBeenCalledWith('/admin');
    // The overlay stays until the new page takes it over.
    expect($('workspace-switch-overlay')).not.toBeNull();
    go.mockRestore();
    sessionStorage.clear();
  });

  it('a refused switch takes the overlay away, says why, and leaves the trigger usable', async () => {
    actions.switchWorkspaceAction.mockResolvedValueOnce({ error: 'forbidden' });
    mount({ workspaces: two, currentAccountId: 'acc-1', locale: 'es' });
    await openMenu();
    act(() => option('data-account-id', 'acc-2')!.click());
    await flush();
    expect($('workspace-switch-overlay')).toBeNull();
    expect(toasts.error).toHaveBeenCalledWith(getMessages('es').admin.chrome.workspaces.switchErrorForbidden);
    expect(trigger().disabled).toBe(false);
    // The row picked went with the menu: focus comes back to the trigger.
    expect(document.activeElement).toBe(trigger());
  });

  it('a staff member refused an estate workspace is told their membership is not active', async () => {
    const estate: WorkspaceSearchRow = {
      workspaceId: 'ws-9',
      accountId: null,
      name: 'Estate one',
      role: 'member',
      status: 'active',
      accessGrant: 'staff',
      memberCount: 3,
    };
    actions.searchWorkspacesAction.mockResolvedValueOnce({ rows: [estate], staff: true });
    actions.enterEstateWorkspaceAction.mockResolvedValueOnce({ error: 'membership_not_active' });
    mount({ workspaces: two, currentAccountId: 'acc-1', staff: true });
    await openMenu();
    await typeQuery('estate');
    act(() => option('data-workspace-id', 'ws-9')!.click());
    await flush();
    expect(actions.enterEstateWorkspaceAction).toHaveBeenCalledWith('ws-9');
    expect($('workspace-switch-overlay')).toBeNull();
    expect(toasts.error).toHaveBeenCalledWith(getMessages('en').admin.chrome.workspaces.switchErrorMembership);
  });

  it('closes the menu when a staff member picks an estate workspace', async () => {
    const estate: WorkspaceSearchRow = {
      workspaceId: 'ws-9',
      accountId: null,
      name: 'Forms e2e (renamed)',
      role: 'member',
      status: 'active',
      accessGrant: 'staff',
      memberCount: 3,
    };
    actions.searchWorkspacesAction.mockResolvedValueOnce({ rows: [estate], staff: true });
    mount({ workspaces: [ws({ accountId: 'acc-1', accountName: 'Acme' })], currentAccountId: 'acc-1', staff: true });
    await openMenu();
    await typeQuery('forms');
    expect(actions.searchWorkspacesAction).toHaveBeenCalledWith('forms');
    const row = option('data-workspace-id', 'ws-9');
    expect(row).not.toBeNull();

    act(() => row!.click());

    expect(menu()).toBeNull();
    await flush();
    // The call goes out once the page's editors are saved (a tick later).
    expect(actions.enterEstateWorkspaceAction).toHaveBeenCalledWith('ws-9');
    expect(trigger().disabled).toBe(true);
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it.each([
    ['not_found', 'switchErrorNotFound'],
    ['membership_not_active', 'switchErrorMembership'],
    ['forbidden', 'switchErrorForbidden'],
    ['failed', 'switchErrorFailed'],
  ] as const)('says why an estate workspace did not open (%s), instead of a menu that closed on nothing', async (error, key) => {
    const estate: WorkspaceSearchRow = {
      workspaceId: 'ws-gone',
      accountId: null,
      name: 'Carried over',
      role: 'admin',
      status: 'active',
      accessGrant: 'staff',
      memberCount: 1,
    };
    actions.searchWorkspacesAction.mockResolvedValueOnce({ rows: [estate], staff: true });
    actions.enterEstateWorkspaceAction.mockResolvedValueOnce({ error } as never);
    mount({ workspaces: [ws({ accountId: 'acc-1', accountName: 'Acme' })], currentAccountId: 'acc-1', staff: true });
    await openMenu();
    await typeQuery('carried');
    act(() => option('data-workspace-id', 'ws-gone')!.click());
    await flush();
    await flush();
    expect(toasts.error).toHaveBeenCalledWith(getMessages('en').admin.chrome.workspaces[key]);
  });
});

describe('WorkspaceSwitcher rows with the same name', () => {
  const detail = (el: HTMLElement | null) =>
    el?.querySelector('[data-testid="workspace-option-detail"]')?.textContent ?? null;

  it('gives the two "dapta" rows a second line that tells them apart', async () => {
    mount({
      workspaces: [
        ws({ accountId: 'acc-1', accountName: 'dapta', accountCode: 'dapta', memberCount: 12 }),
        ws({ accountId: 'acc-2', accountName: 'dapta', accountCode: 'dapta-qa', accessGrant: 'staff' }),
        ws({ accountId: 'acc-3', accountName: 'Acme', accountCode: 'acme' }),
      ],
      currentAccountId: 'acc-1',
    });
    await openMenu();
    expect(options()).toHaveLength(3);

    const first = detail(option('data-account-id', 'acc-1'));
    const second = detail(option('data-account-id', 'acc-2'));
    expect(first).toBe('Link code: dapta');
    expect(second).toBe('Link code: dapta-qa');
    expect(option('data-account-id', 'acc-1')!.textContent).not.toBe(
      option('data-account-id', 'acc-2')!.textContent,
    );
    expect(detail(option('data-account-id', 'acc-3'))).toBeNull();
  });

  it('ignores case and accents, and speaks Spanish', async () => {
    mount({
      workspaces: [
        ws({ accountId: 'acc-1', accountName: 'Dapta', accountCode: 'dapta' }),
        ws({ accountId: 'acc-2', accountName: 'dápta ', accountCode: 'dapta-qa' }),
      ],
      currentAccountId: 'acc-1',
      locale: 'es',
    });
    await openMenu();
    expect(detail(option('data-account-id', 'acc-1'))).toBe('Código del link: dapta');
    expect(detail(option('data-account-id', 'acc-2'))).toBe('Código del link: dapta-qa');
  });

  it('uses the member count for an estate row, which has no link code, and keeps the hint last', async () => {
    const estate: WorkspaceSearchRow = {
      workspaceId: 'ws-9',
      accountId: null,
      name: 'Dapta',
      role: 'member',
      status: 'active',
      accessGrant: 'staff',
      memberCount: 1,
      hint: { kind: 'form', value: 'Leads' },
    };
    actions.searchWorkspacesAction.mockResolvedValueOnce({ rows: [estate], staff: true });
    mount({
      workspaces: [ws({ accountId: 'acc-1', accountName: 'dapta', accountCode: 'dapta', memberCount: 4 })],
      currentAccountId: 'acc-1',
      staff: true,
    });
    await openMenu();
    await typeQuery('dapta');
    const row = option('data-workspace-id', 'ws-9')!;
    expect(detail(row)).toBe('1 member');
    expect(detail(option('data-account-id', 'acc-1'))).toBe('Link code: dapta');
    const lines = Array.from(row.querySelectorAll('[data-testid^="workspace-option-"]')).map((el) =>
      el.getAttribute('data-testid'),
    );
    expect(lines).toEqual(['workspace-option-detail', 'workspace-option-hint']);
  });

  it('says how many members in the plural', async () => {
    mount({
      workspaces: [
        ws({ accountId: 'acc-1', accountName: 'dapta', accountCode: '', memberCount: 3 }),
        ws({ accountId: 'acc-2', accountName: 'dapta', accountCode: '', memberCount: 1 }),
      ],
      currentAccountId: 'acc-1',
      locale: 'es',
    });
    await openMenu();
    expect(detail(option('data-account-id', 'acc-1'))).toBe('3 miembros');
    expect(detail(option('data-account-id', 'acc-2'))).toBe('1 miembro');
  });
});

describe('WorkspaceSwitcher on a phone and in a staff workspace', () => {
  const two = [ws({ accountId: 'acc-1', accountName: 'Acme' }), ws({ accountId: 'acc-2', accountName: 'Initech', accessGrant: 'staff' })];
  const realMatchMedia = window.matchMedia;
  const pointer = (fine: boolean) => {
    window.matchMedia = ((q: string) => ({ matches: q === '(pointer: fine)' ? fine : false, media: q })) as typeof window.matchMedia;
  };
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('leaves the search box unfocused on a touch screen, so no keyboard or zoom comes up', async () => {
    pointer(false);
    mount({ workspaces: two, currentAccountId: 'acc-1', staff: true });
    await openMenu();
    await flush(50);
    expect(menu()).not.toBeNull();
    expect(document.activeElement).not.toBe($('workspace-search-input'));
    // Focus still lands inside the menu (VoiceOver, a keyboard), on the first row.
    expect(document.activeElement?.getAttribute('role')).toBe('menuitem');
  });

  it('still puts the caret in the search box with a mouse', async () => {
    pointer(true);
    mount({ workspaces: two, currentAccountId: 'acc-1', staff: true });
    await openMenu();
    await flush(50);
    expect(document.activeElement).toBe($('workspace-search-input'));
  });

  it('writes the search box at 16px on a touch screen (iOS zooms below that)', async () => {
    mount({ workspaces: two, currentAccountId: 'acc-1', staff: true });
    await openMenu();
    const cls = $('workspace-search-input')!.className.split(/\s+/);
    expect(cls).toContain('text-base');
    expect(cls).toContain('pointer-fine:text-sm');
    expect(cls).not.toContain('text-sm');
  });

  it('marks the trigger Staff only when the current workspace is entered by the staff grant', () => {
    mount({ workspaces: two, currentAccountId: 'acc-2', staff: true, locale: 'es' });
    expect($('workspace-current')!.textContent).toBe('Initech');
    expect($('workspace-current-staff')!.textContent).toBe('Staff');
    act(() => root!.unmount());
    container!.remove();
    mount({ workspaces: two, currentAccountId: 'acc-1', staff: true });
    expect($('workspace-current-staff')).toBeNull();
  });
});
