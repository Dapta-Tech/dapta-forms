// @vitest-environment happy-dom
/**
 * The workspace's zone seeded from the first admin's browser says so with a
 * toast, unless the shell is holding its interruptions back for Dapti's
 * onboarding script when the claim answers (`shellQuiet`, the class the shell
 * keeps on <html>: an arrival from the wizard or a script in progress on the
 * home). Then the zone is kept silently.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ refreshed: 0, claimed: [] as string[], gate: null as Promise<void> | null }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: () => {
      calls.refreshed += 1;
    },
  }),
}));
vi.mock('@/app/admin/workspace-actions', () => ({
  claimWorkspaceTimezoneAction: async (zone: string) => {
    calls.claimed.push(zone);
    // A test holds the answer back to change the page meanwhile.
    if (calls.gate) await calls.gate;
    return { applied: true };
  },
}));
vi.mock('@/lib/timezones', () => ({ browserTimezone: () => 'America/Bogota' }));

import { ToastProvider } from '@/components/toast';
import { markQuiet } from '@/lib/dapti/script';
import { WorkspaceTimezoneBootstrap } from './workspace-timezone-bootstrap';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WS = 'acc-1';
let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function mount() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <ToastProvider>
        <WorkspaceTimezoneBootstrap accountId={WS} timezone={null} canClaim message="Time zone set to {zone}" />
      </ToastProvider>,
    ),
  );
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const toasts = () => [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent);

beforeEach(() => {
  calls.refreshed = 0;
  calls.claimed = [];
  calls.gate = null;
  window.sessionStorage.clear();
  window.localStorage.clear();
  markQuiet(false);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
});

describe('WorkspaceTimezoneBootstrap', () => {
  it('keeps the zone and says so', async () => {
    await mount();
    expect(calls.claimed).toEqual(['America/Bogota']);
    expect(toasts().some((t) => t?.includes('Time zone set to America/Bogota'))).toBe(true);
  });

  it('keeps the zone and refreshes the page outside the onboarding arrival', async () => {
    await mount();
    expect(calls.refreshed).toBe(1);
  });

  it('keeps the zone silently, without a refresh, while the shell is quiet for the onboarding script', async () => {
    // A refresh on the arrival from the wizard reloads the whole page in the
    // middle of Dapti's build animation.
    markQuiet(true);
    await mount();
    expect(calls.claimed).toEqual(['America/Bogota']);
    expect(calls.refreshed).toBe(0);
    expect(toasts()).toEqual([]);
  });

  it('reads the shell when the claim answers, not when it was sent', async () => {
    let answer!: () => void;
    calls.gate = new Promise((r) => (answer = r));
    markQuiet(true);
    await mount();
    expect(calls.claimed).toEqual(['America/Bogota']);
    // The arrival let go (no script started) before the API answered.
    markQuiet(false);
    await act(async () => answer());
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(toasts().some((t) => t?.includes('Time zone set to America/Bogota'))).toBe(true);
  });
});
