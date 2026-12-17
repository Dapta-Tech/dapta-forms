// @vitest-environment happy-dom
/**
 * The wizard's last screen is one button, "Create my form", and no template to
 * pick. Where the home leads with the chat with Dapti, it completes the wizard
 * with `start: 'chat'` (the first form is made there); elsewhere it creates the
 * use case's template (`lead-qualifier` when the use case has none) and opens
 * the builder, as the recommended card used to.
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
/** A return path parked by the login (`quill_next`), or none. */
let parked: string | undefined;
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: (name: string) => (name === 'quill_next' && parked ? { name, value: parked } : undefined) })),
  headers: vi.fn(async () => new Headers({ 'cf-ipcountry': 'EC', 'accept-language': 'es-CO' })),
}));
vi.mock('next/navigation', async (original) => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  // Next's own: what tells the wizard a completion that redirected from one that failed.
  unstable_rethrow: (await original<typeof import('next/navigation')>()).unstable_rethrow,
}));
let daptaWorkspaceId: string | null = 'ws-iam-1';
/** What `/v1/me` says on top of a person who still owes the wizard. */
let meOver: Record<string, unknown> = {};
vi.mock('@/lib/admin-api', () => ({
  adminApi: { me: async () => ({ onboardingRequired: true, foundingMember: true, daptaWorkspaceId, ...meOver }) },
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

/**
 * happy-dom keeps no session history: the entries the wizard adds, with the
 * state of each, walked by `history.go` as a browser does (the move and its
 * `popstate` come later, never inside the call).
 */
let entries: unknown[] = [];
/** The address of each entry. */
let urls: string[] = [];
let at = 0;
/** What a tag that counts page views on `popstate` gets to see. */
const tag = vi.fn();
function stubHistory() {
  tag.mockClear();
  entries = [null];
  urls = ['/onboarding'];
  at = 0;
  vi.spyOn(window.history, 'state', 'get').mockImplementation(() => entries[at]);
  vi.spyOn(window.history, 'pushState').mockImplementation((state, _title, url) => {
    entries = [...entries.slice(0, at + 1), state];
    urls = [...urls.slice(0, at + 1), String(url)];
    at += 1;
  });
  vi.spyOn(window.history, 'replaceState').mockImplementation((state, _title, url) => {
    entries[at] = state;
    if (url != null) urls[at] = String(url);
  });
  vi.spyOn(window.history, 'go').mockImplementation((delta = 0) => {
    setTimeout(() => {
      at = Math.max(0, at + delta);
      window.dispatchEvent(new PopStateEvent('popstate', { state: entries[at] }));
    }, 0);
  });
}
/** Let the wizard take its steps back out and complete. */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 20)));

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function mount(chat: boolean, hub: { playbook: string; playbookLocale: 'es' | 'en' | null } | null = null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<OnboardingWizard messages={m} locale="es" cohort="dapta" chat={chat} hub={hub} />);
  });
  // Listening once the page is interactive, as its tags do.
  window.addEventListener('popstate', tag);
}

const CREATE = '[data-testid="onboarding-create"]';

/** Answer each question with its first card until the last screen. */
async function reachLastScreen() {
  for (let i = 0; i < 10 && !host!.querySelector(CREATE); i++) {
    const option = host!.querySelector('.pf__fields button') as HTMLButtonElement | null;
    if (!option) break;
    await act(async () => option.click());
  }
  expect(host!.querySelector(CREATE)).not.toBeNull();
}

/** Answer each question, picking the use case whose card carries `useCase`'s label. */
async function reachLastScreenWith(useCaseLabel: string) {
  for (let i = 0; i < 10 && !host!.querySelector(CREATE); i++) {
    const buttons = [...host!.querySelectorAll('.pf__fields button')] as HTMLButtonElement[];
    const option = buttons.find((b) => b.textContent?.includes(useCaseLabel)) ?? buttons[0];
    if (!option) break;
    await act(async () => option.click());
    // "Something else" asks what for before it goes on.
    const own = host!.querySelector<HTMLInputElement>('[data-testid="onboarding-own-words"]');
    if (own) {
      await type(own, 'Agendar visitas');
      await act(async () => (host!.querySelector('.ob__cta') as HTMLButtonElement).click());
    }
  }
  expect(host!.querySelector(CREATE)).not.toBeNull();
}

/** Type into a controlled input, as React hears it. */
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function wizardProps(): Promise<Record<string, unknown>> {
  const page = (await OnboardingPage({ searchParams: Promise.resolve({}) })) as ReactElement<{ children: ReactNode }>;
  const wizard = (page.props.children as ReactElement<Record<string, unknown>>[]).find((c) => c.type === OnboardingWizard);
  return wizard!.props;
}
const wizardChatProp = async () => (await wizardProps()).chat;

beforeEach(() => {
  completeOnboardingAction.mockClear();
  stubHistory();
  daptaWorkspaceId = 'ws-iam-1';
  meOver = {};
  parked = undefined;
  vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
  vi.stubEnv('DAPTI_API_URL', 'https://dapti.example.com');
  vi.stubEnv('DFORMS_SURFACE_KEY', 'k');
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  window.removeEventListener('popstate', tag);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the browser's back after the wizard", () => {
  it('takes every step out of the history before it completes, so the home has none behind it', async () => {
    await mount(true);
    await reachLastScreen();
    expect(at).toBeGreaterThan(0);
    let depthAtCompletion = -1;
    completeOnboardingAction.mockImplementationOnce(async () => {
      depthAtCompletion = at;
      return { ok: false as const };
    });
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    // The redirect replaces the one entry left.
    expect(depthAtCompletion).toBe(0);
  });

  it('keeps that move to itself: a tag counting page views sees no step one at the end', async () => {
    await mount(true);
    await reachLastScreen();
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    expect(at).toBe(0);
    expect(tag).not.toHaveBeenCalled();
    // Only that one: a real back after it is heard again.
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(tag).toHaveBeenCalledTimes(1);
  });

  it('a failed completion puts back the address of the screen on view: no tag counts step one', async () => {
    await mount(true);
    await reachLastScreen();
    const last = urls[at];
    expect(last).not.toBe('?step=1');
    completeOnboardingAction.mockResolvedValueOnce({ ok: false as const });
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    expect(host!.querySelector('[role="alert"]')).not.toBeNull();
    expect(at).toBe(0);
    expect(urls[at]).toBe(last);
    expect(tag).not.toHaveBeenCalled();
    // The retry has nothing more to take out of the history.
    vi.mocked(window.history.go).mockClear();
    await act(async () => (host!.querySelector('[role="alert"] button') as HTMLButtonElement).click());
    await settle();
    expect(window.history.go).not.toHaveBeenCalled();
    expect(completeOnboardingAction).toHaveBeenCalledTimes(2);
  });

  it('a completion that redirects is the success: no failure, and no history write while the router takes them there', async () => {
    await mount(true);
    await reachLastScreen();
    // What Next hands the caller of an action that redirected, while its router navigates.
    completeOnboardingAction.mockRejectedValueOnce(
      Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/admin?start=chat&use_case=leads;307;' }),
    );
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    const written = vi.mocked(window.history.replaceState).mock.calls.length + vi.mocked(window.history.pushState).mock.calls.length;
    await settle();
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(host!.querySelector('.ob--creating')).not.toBeNull();
    expect(urls[at]).toBe('?step=1');
    expect(vi.mocked(window.history.replaceState).mock.calls.length + vi.mocked(window.history.pushState).mock.calls.length).toBe(written);
  });

  it('a completion that rejects with anything but a redirect is a failure, with its retry: never the landing', async () => {
    await mount(true);
    await reachLastScreen();
    // A lost connection, and an error that only says NEXT_REDIRECT with nothing of Next's behind it.
    for (const lost of [new TypeError('Failed to fetch'), Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT' })]) {
      completeOnboardingAction.mockRejectedValueOnce(lost);
      // The last screen's button, then the failure's retry.
      const button = (host!.querySelector(CREATE) ?? host!.querySelector('[role="alert"] button')) as HTMLButtonElement;
      await act(async () => button.click());
      await settle();
      expect(host!.querySelector('[role="alert"]')).not.toBeNull();
      expect(host!.querySelector('[role="progressbar"]')).toBeNull();
    }
    expect(completeOnboardingAction).toHaveBeenCalledTimes(2);
  });

  it('a completion that times out touches no history until it settles: its redirect may still come', async () => {
    vi.useFakeTimers();
    try {
      await mount(true);
      await reachLastScreen();
      const last = urls[at];
      let answer!: (e: unknown) => void;
      completeOnboardingAction.mockImplementationOnce(() => new Promise((_, reject) => (answer = reject)));
      await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
      await act(async () => vi.advanceTimersByTimeAsync(31_000));
      // The failure is said, the address stays the one the redirect will replace.
      expect(host!.querySelector('[role="alert"]')).not.toBeNull();
      expect(urls[at]).toBe('?step=1');
      const written = vi.mocked(window.history.replaceState).mock.calls.length;
      await act(async () => {
        answer(Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/admin?start=chat;307;' }));
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(vi.mocked(window.history.replaceState).mock.calls.length).toBe(written);
      expect(urls[at]).not.toBe(last);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a double click completes once and rewinds once', async () => {
    await mount(true);
    await reachLastScreen();
    let answer!: (r: { ok: false }) => void;
    completeOnboardingAction.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const create = host!.querySelector(CREATE) as HTMLButtonElement;
    await act(async () => {
      create.click();
      create.click();
    });
    await settle();
    expect(completeOnboardingAction).toHaveBeenCalledTimes(1);
    expect(window.history.go).toHaveBeenCalledTimes(1);
    // Settled, so React's transitions of the next tests are not held behind it.
    await act(async () => answer({ ok: false }));
    await settle();
  });

  it('counts the entries, not the steps: going back inside the wizard adds one too', async () => {
    await mount(true);
    await reachLastScreen();
    await act(async () => (host!.querySelector('.pf__back') as HTMLButtonElement).click());
    await reachLastScreen();
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    expect(at).toBe(0);
    expect(completeOnboardingAction).toHaveBeenCalledTimes(1);
  });
});

describe('the wizard loaded again once it is done', () => {
  /** Where the page sends them: it only redirects. */
  async function landing(): Promise<string> {
    const thrown = await OnboardingPage({ searchParams: Promise.resolve({ step: '5' }) }).then(
      () => null,
      (e: Error) => e.message,
    );
    return thrown!.replace(/^NEXT_REDIRECT:/, '');
  }
  const done = (over: Record<string, unknown>) => (meOver = { onboardingRequired: false, onboardingCompletedAt: 1, ...over });

  it('a reload while the completion was on its way, Dapti leading and no form yet: the chat starts, not the bare home', async () => {
    done({ guidedOnboarding: { hasForm: false } });
    expect(await landing()).toBe('/admin?start=chat&use_case=other');
  });

  it('on their way to a guide, its script: the guide is still parked when the completion never answered', async () => {
    done({ guidedOnboarding: { hasForm: false } });
    parked = '/admin/playbooks/hook-de-dolor?pdf=1';
    expect(await landing()).toBe('/admin?start=chat&flow=recursos&guide=hook-de-dolor&pdf=1');
  });

  it.each([
    ['Dapti leads no one', {}],
    ['the guided onboarding ended', { guidedOnboarding: null }],
    ['there is a form already', { guidedOnboarding: { hasForm: true } }],
  ])('%s: the home', async (_name, over) => {
    done(over);
    parked = '/admin/playbooks/hook-de-dolor';
    expect(await landing()).toBe('/admin');
  });

  it('without the chat (switched off, or a workspace that cannot reach Dapti): the home', async () => {
    done({ guidedOnboarding: { hasForm: false } });
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'false');
    expect(await landing()).toBe('/admin');
    vi.stubEnv('DAPTI_CHAT_ENABLED', 'true');
    daptaWorkspaceId = null;
    expect(await landing()).toBe('/admin');
  });
});

describe('a wizard address loaded again (a reload on a step, a deep link)', () => {
  const replace = vi.fn();

  async function load() {
    const page = await OnboardingPage({ searchParams: Promise.resolve({ step: '3' }) });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(page));
    await settle();
  }

  beforeEach(() => {
    replace.mockClear();
    vi.spyOn(window.location, 'replace').mockImplementation(replace);
  });

  it('takes out the steps of before the reload, then starts over on the first entry', async () => {
    entries = [null, { wizardEntries: 1 }, { wizardEntries: 2 }];
    at = 2;
    replace.mockImplementation(() => expect(at).toBe(0));
    await load();
    expect(at).toBe(0);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/onboarding');
  });

  it('with no steps behind it, starts over in place', async () => {
    await load();
    expect(window.history.go).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith('/onboarding');
  });

  it('is not the wizard, nor anything that counts a view of it', async () => {
    await load();
    expect(host!.innerHTML).toBe('');
  });
});

describe('the last screen of the wizard', () => {
  it('is one button, with no templates to pick and no second way', async () => {
    await mount(true);
    await reachLastScreen();
    const last = host!.querySelector('.pf__content')!;
    expect(last.querySelectorAll('button')).toHaveLength(1);
    expect(last.querySelector(CREATE)!.textContent).toBe(m.templates.cta);
    expect(last.textContent).toContain(m.templates.question);
    expect(host!.querySelector('.ob__templates, .ob__template, [data-testid="onboarding-chat"]')).toBeNull();
    // No card names a template any more.
    expect(last.textContent).not.toContain(m.templates.options['customer-feedback'].name);
  });

  it('with the chat with Dapti, sends the chat choice: start chat and no template', async () => {
    await mount(true);
    await reachLastScreen();
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    expect(completeOnboardingAction).toHaveBeenCalledTimes(1);
    expect(completeOnboardingAction.mock.calls[0]![0]).toMatchObject({ template: 'blank', start: 'chat', cohort: 'dapta' });
  });

  it('a failed completion on the chat path retries the chat path', async () => {
    await mount(true);
    await reachLastScreen();
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    const retry = host!.querySelector('[role="alert"] button') as HTMLButtonElement;
    await act(async () => retry.click());
    expect(completeOnboardingAction).toHaveBeenCalledTimes(2);
    expect(completeOnboardingAction.mock.calls[1]![0]).toMatchObject({ template: 'blank', start: 'chat' });
  });

  it('without the chat, creates the use case template with no start sent', async () => {
    await mount(false);
    await reachLastScreenWith(m.useCase.options.feedback);
    expect(host!.querySelector('.pf__content')!.querySelectorAll('button')).toHaveLength(1);
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    const input = completeOnboardingAction.mock.calls[0]![0];
    expect(input).toMatchObject({ template: 'customer-feedback', useCase: 'feedback' });
    expect(input).not.toHaveProperty('start');
  });

  it('without the chat, a use case with no template creates the lead qualifier', async () => {
    await mount(false);
    await reachLastScreenWith(m.useCase.options.other);
    await act(async () => (host!.querySelector(CREATE) as HTMLButtonElement).click());
    await settle();
    expect(completeOnboardingAction.mock.calls[0]![0]).toMatchObject({
      template: 'lead-qualifier',
      useCase: 'other',
      purpose: 'Agendar visitas',
    });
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

describe('where the phone starts', () => {
  it('hands the wizard what the request says of their country', async () => {
    expect((await wizardProps()).phoneCountry).toEqual({ address: 'EC', language: 'CO' });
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

  it('where the home leads with Dapti, asks nothing: it finishes on the chat path at once, with no template screen', async () => {
    await mount(true, hub);
    expect(completeOnboardingAction).toHaveBeenCalledTimes(1);
    const input = completeOnboardingAction.mock.calls[0]![0];
    expect(input).toMatchObject({ template: 'blank', start: 'chat', flow: 'hub', playbook: 'hook-de-dolor' });
    // Nothing was asked: every answer goes as null (absent in the sync), never ''.
    for (const key of ['role', 'industry', 'useCase', 'crm', 'leadVolume', 'leadSource', 'phone']) {
      expect(input[key], key).toBeNull();
    }
    expect(host!.querySelector(CREATE)).toBeNull();
    expect(host!.querySelector('.pf__question')).toBeNull();
  });

  it('where the home leads with Dapti, a failed completion offers the retry, on the chat path again', async () => {
    await mount(true, hub);
    const retry = host!.querySelector('[role="alert"] button') as HTMLButtonElement;
    expect(retry).not.toBeNull();
    await act(async () => retry.click());
    expect(completeOnboardingAction).toHaveBeenCalledTimes(2);
    expect(completeOnboardingAction.mock.calls[1]![0]).toMatchObject({ template: 'blank', start: 'chat', flow: 'hub' });
  });

  it('without the chat, keeps the last screen with its one button (and lands on the playbook, as before)', async () => {
    await mount(false, hub);
    await answerBoth();
    expect(completeOnboardingAction).not.toHaveBeenCalled();
    expect(host!.querySelector(CREATE)).not.toBeNull();
  });

  it('where the home leads with Dapti, the wait talks about the guide, never about answers or a form', async () => {
    completeOnboardingAction.mockImplementationOnce(() => new Promise(() => {}));
    await mount(true, hub);
    const text = host!.textContent ?? '';
    expect(text).toContain(m.hub.creating);
    expect(text).toContain(m.hub.creatingSubtitle);
    expect(text).not.toContain(m.creatingSubtitle);
    expect(host!.querySelector('[role="progressbar"]')!.getAttribute('aria-label')).toBe(m.hub.creating);
  });

  it('without the chat, the two questions and the last screen talk about the guide, never about a first form', async () => {
    await mount(false, hub);
    const stages = () => [...host!.querySelectorAll('.ob__stage-label')].map((s) => s.textContent);
    expect(stages()).toEqual([m.stages.account, m.stages.profile, m.hub.stage]);
    expect(host!.querySelector('.ob__eyebrow')!.textContent).toBe(m.hub.progress.replace('{current}', '1').replace('{total}', '2'));
    // Every screen they read on the way, the two questions included.
    const seen: string[] = [];
    for (let i = 0; i < 2; i++) {
      seen.push(host!.textContent ?? '');
      const option = host!.querySelector('.pf__fields button') as HTMLButtonElement;
      await act(async () => option.click());
    }
    expect(seen[1]).toContain(m.hub.useCaseHelper);
    expect(host!.querySelector('.pf__question')!.textContent).toBe(m.hub.question);
    expect(host!.querySelector('.pf__helper')!.textContent).toBe(m.hub.helper);
    expect(host!.querySelector(CREATE)!.textContent).toBe(m.hub.cta);
    seen.push(host!.textContent ?? '');
    const promises = [m.templates.question, m.templates.cta, m.stages.firstForm, m.useCase.helper];
    for (const text of seen) for (const promise of promises) expect(text).not.toContain(promise);
  });

  it('everyone else keeps the first form copy', async () => {
    await mount(false, null);
    expect(host!.querySelector('.ob__eyebrow')!.textContent).toBe(m.progress.replace('{current}', '1').replace('{total}', '2'));
    expect([...host!.querySelectorAll('.ob__stage-label')].map((s) => s.textContent)).toContain(m.stages.firstForm);
    await reachLastScreen();
    expect(host!.querySelector('.pf__question')!.textContent).toBe(m.templates.question);
    expect(host!.querySelector(CREATE)!.textContent).toBe(m.templates.cta);
  });
});
