// @vitest-environment happy-dom
/**
 * The rail resting collapsed on a page's behalf (`lib/rail-auto-collapse.ts`,
 * the home's chat in a conversation): 64px while asked, the saved preference
 * never written, back to the preference when the page lets go, and an expand
 * by the person kept for that conversation only.
 */
import { act, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';

const nav = vi.hoisted(() => ({ pathname: '/admin' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));
vi.mock('next/link', () => ({
  default: ({ children, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { children: ReactNode }) => (
    <a {...rest}>{children}</a>
  ),
}));

import { AdminShell } from './admin-shell';
import { railAutoCollapsed, rearmRailAutoCollapse, resetRailAutoCollapseForTests, setRailAutoCollapse } from '@/lib/rail-auto-collapse';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = getMessages('en').admin;
let root: Root;
let host: HTMLDivElement;

async function mount(collapsed = false, extra: { railArrival?: boolean; dapti?: boolean } = {}) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <AdminShell
        user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
        messages={m.chrome}
        accountNav={m.account.nav}
        initialCollapsed={collapsed}
        {...extra}
      >
        <p>page</p>
      </AdminShell>,
    ),
  );
}

const rail = () => host.querySelectorAll('aside')[0]!;
const narrowRail = () => rail().className.includes('w-[64px]');
const toggle = () => host.querySelector<HTMLButtonElement>('[data-testid="rail-toggle"]')!;
const cookieWrites: string[] = [];

beforeEach(() => {
  nav.pathname = '/admin';
  resetRailAutoCollapseForTests();
  localStorage.clear();
  cookieWrites.length = 0;
  vi.spyOn(document, 'cookie', 'set').mockImplementation((v: string) => {
    cookieWrites.push(v);
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  resetRailAutoCollapseForTests();
});

describe('the rail resting collapsed on a page’s behalf', () => {
  it('collapses while asked and comes back open when let go, without writing the preference', async () => {
    await mount(false);
    expect(narrowRail()).toBe(false);
    await act(async () => setRailAutoCollapse(true));
    expect(narrowRail()).toBe(true);
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await act(async () => setRailAutoCollapse(false));
    expect(narrowRail()).toBe(false);
    expect(cookieWrites).toEqual([]);
    expect(localStorage.getItem('forms.nav.collapsed')).toBeNull();
  });

  it('keeps a collapsed preference collapsed after the page lets go', async () => {
    await mount(true);
    await act(async () => setRailAutoCollapse(true));
    expect(narrowRail()).toBe(true);
    await act(async () => setRailAutoCollapse(false));
    expect(narrowRail()).toBe(true);
  });

  it('opens on the toggle for this conversation only, and still writes nothing', async () => {
    sessionStorage.setItem('forms.nav.autoCollapse.declined', '1');
    await mount(false);
    await act(async () => setRailAutoCollapse(true));
    // A decline an older build kept for the tab does not hold any more.
    expect(narrowRail()).toBe(true);
    expect(sessionStorage.getItem('forms.nav.autoCollapse.declined')).toBeNull();
    await act(async () => toggle().click());
    expect(narrowRail()).toBe(false);
    expect(railAutoCollapsed()).toBe(false);
    expect(sessionStorage.getItem('forms.nav.autoCollapse.declined')).toBeNull();
    expect(cookieWrites).toEqual([]);
    // The same conversation goes on asking: the person's answer holds.
    await act(async () => setRailAutoCollapse(true));
    expect(narrowRail()).toBe(false);
    // A later conversation (a new one, or the home left and opened again) asks afresh.
    await act(async () => setRailAutoCollapse(false));
    await act(async () => setRailAutoCollapse(true));
    expect(narrowRail()).toBe(true);
    expect(cookieWrites).toEqual([]);
  });

  it('asks again for a conversation opened over another one', async () => {
    await mount(false);
    await act(async () => setRailAutoCollapse(true));
    await act(async () => toggle().click());
    expect(narrowRail()).toBe(false);
    await act(async () => rearmRailAutoCollapse());
    expect(narrowRail()).toBe(true);
  });

  it('is the preference toggle again once nothing is asked', async () => {
    await mount(false);
    await act(async () => toggle().click());
    expect(narrowRail()).toBe(true);
    expect(cookieWrites.some((c) => c.startsWith('forms.nav.collapsed=1'))).toBe(true);
  });

  it('opens a collapsed preference on the first click while resting collapsed', async () => {
    await mount(true);
    await act(async () => setRailAutoCollapse(true));
    expect(narrowRail()).toBe(true);
    await act(async () => toggle().click());
    // One click: open, the request declined, and the preference now open.
    expect(narrowRail()).toBe(false);
    expect(railAutoCollapsed()).toBe(false);
    expect(cookieWrites.some((c) => c.startsWith('forms.nav.collapsed=0'))).toBe(true);
  });

  it('leaves the builder’s own resting rail alone', async () => {
    nav.pathname = '/admin/forms/f1/edit';
    await mount(false);
    await act(async () => setRailAutoCollapse(false));
    expect(narrowRail()).toBe(true);
  });

  it('draws the wizard\'s arrival in the chat with Dapti collapsed from the server\'s markup', async () => {
    const { renderToString } = await import('react-dom/server');
    const html = renderToString(
      <AdminShell
        user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }}
        messages={m.chrome}
        accountNav={m.account.nav}
        railArrival
        dapti
      >
        <p>page</p>
      </AdminShell>,
    );
    expect(/<aside[^>]*w-\[64px\]/.test(html)).toBe(true);
    // Without Dapti there is no chat to arrive in: the saved preference.
    const plain = renderToString(
      <AdminShell user={{ displayName: 'Alex Rivera', email: 'alex@example.com' }} messages={m.chrome} accountNav={m.account.nav} railArrival>
        <p>page</p>
      </AdminShell>,
    );
    expect(/<aside[^>]*w-\[64px\]/.test(plain)).toBe(false);
  });
});
