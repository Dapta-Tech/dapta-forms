// @vitest-environment happy-dom
/**
 * The workspace on a phone: the top bar names it (with the Staff mark for a
 * workspace entered by the staff grant), and the drawer a switch was made from
 * closes once the new workspace's page arrives, which lands on the same path.
 */
import { act, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import type { Workspace } from '@/lib/admin-api';

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { children: ReactNode }) => (
    <a {...rest}>{children}</a>
  ),
}));
vi.mock('@/app/admin/workspace-actions', () => ({
  refreshWorkspacesAction: vi.fn(async () => ({})),
  searchWorkspacesAction: vi.fn(async () => ({ rows: [], staff: true })),
  switchWorkspaceAction: vi.fn(() => new Promise<never>(() => {})),
  enterEstateWorkspaceAction: vi.fn(() => new Promise<never>(() => {})),
}));
vi.mock('@/components/create-workspace-dialog', () => ({ CreateWorkspaceDialog: () => null }));

import { AdminShell } from './admin-shell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

const own = ws({ accountId: 'acc-1', accountName: 'Acme' });
const other = ws({ accountId: 'acc-2', accountName: 'Globex' });
const customer = ws({ accountId: 'acc-7', accountName: 'Initech', accessGrant: 'staff' });

let root: Root;
let host: HTMLDivElement;

function Shell(props: {
  workspaces: Workspace[];
  current: string;
  staff?: boolean;
  locale?: 'en' | 'es';
  session?: { accountName: string; accessGrant: 'staff' | null };
}) {
  const m = getMessages(props.locale ?? 'en').admin;
  return (
    <AdminShell
      user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
      messages={m.chrome}
      accountNav={m.account.nav}
      workspaces={props.workspaces}
      currentAccountId={props.current}
      currentWorkspace={props.session}
      staff={props.staff ?? false}
    >
      <p>page</p>
    </AdminShell>
  );
}

async function mount(props: Parameters<typeof Shell>[0]) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Shell {...props} />));
}

const chip = () => host.querySelector<HTMLButtonElement>('[data-testid="mobile-workspace-chip"]');
const drawer = () => host.querySelectorAll('aside')[1]!;
const hamburger = () => host.querySelector<HTMLButtonElement>('header button[aria-expanded]')!;

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 200, width: 44, height: 44 }),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('AdminShell: the workspace in the phone top bar', () => {
  it('names the workspace when there are several, and opens the drawer from it', async () => {
    await mount({ workspaces: [own, other], current: 'acc-2' });
    expect(chip()!.textContent).toBe('Globex');
    expect(chip()!.getAttribute('aria-label')).toBe('Workspace: Globex (open the menu)');
    expect(drawer().hasAttribute('inert')).toBe(true);
    await act(async () => chip()!.click());
    expect(drawer().hasAttribute('inert')).toBe(false);
  });

  it('adds the Staff mark for a workspace entered by the staff grant, in Spanish too', async () => {
    await mount({ workspaces: [own, customer], current: 'acc-7', staff: true, locale: 'es' });
    // The mark first, so a long name truncates and the mark never does; read aloud too.
    expect(chip()!.textContent).toBe('StaffInitech');
    expect(chip()!.getAttribute('aria-label')).toBe('Staff Initech, un workspace en el que estás como staff (abrir el menú)');
    expect(chip()!.getAttribute('aria-expanded')).toBe('false');
  });

  it('falls back to the session workspace when the list failed to load', async () => {
    await mount({ workspaces: [], current: 'acc-7', staff: true, session: { accountName: 'Initech', accessGrant: 'staff' } });
    expect(chip()!.textContent).toBe('StaffInitech');
    // The drawer's switcher trigger falls back the same way.
    expect(host.querySelector('[data-testid="workspace-current"]')!.textContent).toBe('Initech');
    expect(host.querySelector('[data-testid="workspace-current-staff"]')).not.toBeNull();
  });

  it('shows for a workspace entered by the staff grant even when the person no longer reads as staff', async () => {
    await mount({ workspaces: [customer], current: 'acc-7' });
    expect(chip()!.textContent).toBe('StaffInitech');
  });

  it('shows for staff with one workspace, and not for anyone else with one', async () => {
    await mount({ workspaces: [own], current: 'acc-1', staff: true });
    expect(chip()!.textContent).toBe('Acme');
    await act(async () => root.unmount());
    host.remove();
    await mount({ workspaces: [own], current: 'acc-1' });
    expect(chip()).toBeNull();
  });
});

describe('AdminShell: the drawer after a workspace switch', () => {
  it('closes when the workspace changes, and stays open while it does not', async () => {
    await mount({ workspaces: [own, other], current: 'acc-1' });
    await act(async () => hamburger().click());
    expect(hamburger().getAttribute('aria-expanded')).toBe('true');

    // Same workspace, new render (a revalidation): the drawer stays.
    await act(async () => root.render(<Shell workspaces={[own, other]} current="acc-1" />));
    expect(hamburger().getAttribute('aria-expanded')).toBe('true');

    // The switch lands on the same path with another workspace.
    await act(async () => root.render(<Shell workspaces={[own, other]} current="acc-2" />));
    expect(hamburger().getAttribute('aria-expanded')).toBe('false');
    expect(drawer().hasAttribute('inert')).toBe(true);
    expect(chip()!.textContent).toBe('Globex');
  });
});
