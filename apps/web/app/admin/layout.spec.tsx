/**
 * The admin layout hands the shell what `/v1/me` says about the guided
 * onboarding: no menu while the chat leads a new workspace to its first form,
 * the menu as always once it ended. `onboardingMenuHold` has its own spec
 * (lib/onboarding-quiet.spec.ts); this one covers the way from the server's
 * answer to the shell, so a change here cannot bring the menu back early, or
 * keep it away, with nothing failing.
 */
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnboardingMenuHold } from '@/lib/onboarding-quiet';

const state = vi.hoisted(() => ({
  me: {} as Record<string, unknown>,
  dapti: true,
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({ get: () => null }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock('@/lib/admin-api', () => ({
  adminApi: {
    me: async () => state.me,
    listWorkspaces: async () => [],
    announcement: async () => null,
    playbooks: async () => null,
    listForms: async () => [],
  },
  ApiError: class extends Error {},
  isAdminRole: () => true,
}));
vi.mock('@/lib/dapti/config', () => ({ daptiChatEnabled: () => state.dapti }));
vi.mock('@/lib/locale', () => ({ getLocale: async () => 'en' }));
vi.mock('@/lib/theme.server', () => ({ getThemePref: async () => 'system' }));
vi.mock('@/components/admin-shell', () => ({ AdminShell: (p: { children: ReactNode }) => p.children }));

import AdminLayout from './layout';
import { AdminShell } from '@/components/admin-shell';

const NOW = Date.UTC(2026, 11, 16, 12);

/** The props the layout gives the shell. */
function shellProps(tree: ReactNode): Record<string, unknown> {
  const seen: ReactElement[] = [];
  const walk = (node: ReactNode) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isValidElement(node)) return;
    seen.push(node);
    walk((node.props as { children?: ReactNode }).children);
  };
  walk(tree);
  const shell = seen.find((el) => el.type === AdminShell);
  if (!shell) throw new Error('the layout drew no AdminShell');
  return shell.props as Record<string, unknown>;
}

const draw = async () => shellProps(await AdminLayout({ children: null }));

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  state.dapti = true;
  state.me = {
    accountId: 'a1',
    accountCode: 'acme',
    accountName: 'Acme',
    memberId: 'm1',
    email: 'ada@example.com',
    displayName: 'Ada',
    role: 'owner',
    timezone: 'UTC',
    onboardingRequired: false,
    onboardingCompletedAt: NOW - 60_000,
  };
});

describe('the admin layout and the guided onboarding', () => {
  it('holds the menu while the chat leads the person to a first form', async () => {
    state.me.guidedOnboarding = { hasForm: false };
    const hold = (await draw()).onboardingMenu as OnboardingMenuHold | null;
    expect(hold).not.toBeNull();
    // Just out of the wizard, the way out waits on the script.
    expect(hold!.exitDue).toBe(false);
  });

  it('offers the way out at once once a form exists', async () => {
    state.me.guidedOnboarding = { hasForm: true };
    expect(((await draw()).onboardingMenu as OnboardingMenuHold).exitDue).toBe(true);
  });

  it('gives the menu back when the onboarding ended, or was never guided', async () => {
    state.me.guidedOnboarding = null;
    expect((await draw()).onboardingMenu).toBeNull();
    delete state.me.guidedOnboarding;
    expect((await draw()).onboardingMenu).toBeNull();
  });

  it('gives the menu back where the chat is off', async () => {
    state.me.guidedOnboarding = { hasForm: false };
    state.dapti = false;
    expect((await draw()).onboardingMenu).toBeNull();
  });
});
