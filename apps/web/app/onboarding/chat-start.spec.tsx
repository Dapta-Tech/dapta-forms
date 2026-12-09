// @vitest-environment happy-dom
/**
 * The first form can be born in the chat with Dapti. Where the home leads with
 * the chat, the wizard's last screen offers it above the templates, and
 * choosing it completes the wizard with `start: 'chat'` (no form made); the
 * templates stay as the other way. Elsewhere the screen is as it was.
 */
import { act, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';

const completeOnboardingAction = vi.fn(async (_input: Record<string, unknown>) => ({ ok: false as const }));
vi.mock('./actions', () => ({
  saveOnboardingStepAction: vi.fn(async () => undefined),
  completeOnboardingAction: (input: Record<string, unknown>) => completeOnboardingAction(input),
}));
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
let daptaWorkspaceId: string | null = 'ws-iam-1';
vi.mock('@/lib/admin-api', () => ({
  adminApi: { me: async () => ({ onboardingRequired: true, foundingMember: true, daptaWorkspaceId }) },
  ApiError: class extends Error {},
}));
vi.mock('@/lib/locale', () => ({ preferredLocale: async () => 'es' }));
vi.mock('@/lib/dapta-onboarding', () => ({ currentOnboardingCohort: async () => 'dapta' }));
// The page's tags are not what this tests, and their resolver refuses a DOM.
vi.mock('@/components/analytics/platform-gtm', () => ({ PlatformGtm: () => null, resolvePlatformGtmId: () => null }));

import OnboardingPage from './page';
import { OnboardingWizard } from './wizard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = getMessages('es').admin.onboarding;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function mount(chat: boolean, hub: { playbook: string; playbookLocale: 'es' | 'en' | null } | null = null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<OnboardingWizard messages={m} locale="es" cohort="dapta" chat={chat} hub={hub} />);
  });
}

/** Answer each question with its first card until the template screen. */
async function reachTemplates() {
  for (let i = 0; i < 10 && !host!.querySelector('.ob__templates'); i++) {
    const option = host!.querySelector('.pf__fields button') as HTMLButtonElement | null;
    if (!option) break;
    await act(async () => option.click());
  }
  expect(host!.querySelector('.ob__templates')).not.toBeNull();
}

async function wizardChatProp(): Promise<unknown> {
  const page = (await OnboardingPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ children: ReactNode }>;
  const wizard = (page.props.children as ReactElement<{ chat?: boolean }>[]).find((c) => c.type === OnboardingWizard);
  return wizard!.props.chat;
}

beforeEach(() => {
  completeOnboardingAction.mockClear();
  daptaWorkspaceId = 'ws-iam-1';
  vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
  vi.stubEnv('DAPTI_API_URL', 'https://dapti.example.com');
  vi.stubEnv('DFORMS_SURFACE_KEY', 'k');
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  vi.unstubAllEnvs();
});

describe('the wizard and the chat with Dapti', () => {
  it('offers the chat above the templates, and completes with start chat and no template pick', async () => {
    await mount(true);
    await reachTemplates();
    const card = host!.querySelector('[data-testid="onboarding-chat"]')!;
    expect(card.textContent).toContain(m.templates.chatTitle);
    expect(host!.textContent).toContain(m.templates.orTemplate);

    await act(async () => (host!.querySelector('[data-testid="onboarding-chat-cta"]') as HTMLButtonElement).click());
    expect(completeOnboardingAction).toHaveBeenCalledTimes(1);
    expect(completeOnboardingAction.mock.calls[0]![0]).toMatchObject({ template: 'blank', start: 'chat', cohort: 'dapta' });
  });

  it('keeps the templates as the other way, with no start sent', async () => {
    await mount(true);
    await reachTemplates();
    const cta = [...host!.querySelectorAll('button.ob__cta')].find((b) => b.textContent === m.templates.cta) as HTMLButtonElement;
    await act(async () => cta.click());
    expect(completeOnboardingAction.mock.calls[0]![0]).not.toHaveProperty('start');
  });

  it('shows no chat option where the home has no chat', async () => {
    await mount(false);
    await reachTemplates();
    expect(host!.querySelector('[data-testid="onboarding-chat"]')).toBeNull();
  });

  it('turns the option on only where the deployment has the chat and the workspace reaches Dapti', async () => {
    expect(await wizardChatProp()).toBe(true);
    daptaWorkspaceId = null;
    expect(await wizardChatProp()).toBe(false);
    daptaWorkspaceId = 'ws-iam-1';
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'false');
    expect(await wizardChatProp()).toBe(false);
  });
});

describe('a signup from the resource hub', () => {
  const hub = { playbook: 'hook-de-dolor', playbookLocale: null };

  /** Answer the two questions with their first card. */
  async function answerBoth() {
    for (let i = 0; i < 2; i++) {
      const option = host!.querySelector('.pf__fields button') as HTMLButtonElement;
      await act(async () => option.click());
    }
  }

  it('where the home leads with Dapti, finishes on the chat path after the two questions, with no template screen', async () => {
    await mount(true, hub);
    await answerBoth();
    expect(completeOnboardingAction).toHaveBeenCalledTimes(1);
    const input = completeOnboardingAction.mock.calls[0]![0];
    expect(input).toMatchObject({ template: 'blank', start: 'chat', flow: 'hub', playbook: 'hook-de-dolor' });
    // Both answers ride along, the last one included.
    expect(input.leadSource).toBeTruthy();
    expect(input.useCase).toBeTruthy();
    expect(host!.querySelector('.ob__templates')).toBeNull();
  });

  it('without the chat, keeps the template screen (and lands on the playbook, as before)', async () => {
    await mount(false, hub);
    await answerBoth();
    expect(completeOnboardingAction).not.toHaveBeenCalled();
    expect(host!.querySelector('.ob__templates')).not.toBeNull();
  });
});
