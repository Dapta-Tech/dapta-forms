// @vitest-environment happy-dom
/**
 * The workspace's zone seeded from the first admin's browser says so with a
 * toast, unless Dapti's onboarding script is running in that workspace: then
 * the zone is kept silently (the shell holds the same kind of interruption).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ refreshed: 0, claimed: [] as string[] }));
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
    return { applied: true };
  },
}));
vi.mock('@/lib/timezones', () => ({ browserTimezone: () => 'America/Bogota' }));

import { ToastProvider } from '@/components/toast';
import { endScript, startScript, storeScript } from '@/lib/dapti/script';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';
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
  window.sessionStorage.clear();
  window.localStorage.clear();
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

  it('keeps the zone silently while the onboarding script runs', async () => {
    storeScript(WS, startScript(GENERAL_SCRIPT, { start: 'leads' }));
    await mount();
    expect(calls.claimed).toEqual(['America/Bogota']);
    expect(calls.refreshed).toBe(1);
    expect(toasts()).toEqual([]);
  });

  it('says so again once the script has ended', async () => {
    storeScript(WS, endScript(startScript(GENERAL_SCRIPT, { start: 'leads' }), 'finished'));
    await mount();
    expect(toasts().some((t) => t?.includes('Time zone set to America/Bogota'))).toBe(true);
  });
});
