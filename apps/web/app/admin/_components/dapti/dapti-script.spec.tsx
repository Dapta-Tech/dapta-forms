// @vitest-environment happy-dom
/**
 * The scripted onboarding on the Dapti home (`dapti-script.tsx`,
 * `lib/dapti/script.ts`): it starts once per workspace, comes back on the
 * same step after a reload, never sends its first turn twice, draws its steps
 * without Dapti (no stream, so no free message spent), and a message of the
 * person's own cuts it.
 */
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import type { OnboardingUseCase } from '@quill/types';
import type { DaptiOnboardingTurn } from '@/lib/dapti/onboarding-context';
import { daptiContextFor } from '@/lib/dapti/context';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';
import { advanceScript, markFirstTurn, nameScriptConversation, readScript, startScript, storeScript } from '@/lib/dapti/script';

const { brandAction, publishAction, previewFetch, captured } = vi.hoisted(() => ({
  brandAction: vi.fn(),
  publishAction: vi.fn(),
  previewFetch: vi.fn(),
  captured: [] as { event: string; props: Record<string, unknown> }[],
}));
vi.mock('../../dapti-onboarding-actions', () => ({ readOnboardingBrandAction: brandAction }));
vi.mock('../../actions', () => ({ publishFormAction: publishAction }));
vi.mock('@/lib/dapti/preview-form', () => ({ fetchPreviewForm: previewFetch }));
vi.mock('@/lib/product-analytics', () => ({
  captureEvent: (event: string, props: Record<string, unknown>) => captured.push({ event, props }),
}));

import { useDaptiScript, type DaptiScriptHandle } from './dapti-script';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const es = getMessages('es').admin.home.dapti;
const WS = 'acc_1';

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let handle: DaptiScriptHandle;
let sent: { text: string; onboarding: DaptiOnboardingTurn | null }[] = [];
const fetchSpy = vi.fn();

/** A child whose mount runs before the hook's own (as `DaptiChat` replaying a turn left running). */
function ChildMount({ run }: { run: (h: DaptiScriptHandle) => void }) {
  useEffect(() => run(handle), [run]);
  return null;
}

function Harness({
  arrival,
  conversationId = null,
  chatStarted = false,
  childMount,
}: {
  arrival: OnboardingUseCase | null;
  conversationId?: string | null;
  chatStarted?: boolean;
  childMount?: (h: DaptiScriptHandle) => void;
}) {
  const sendRef = useRef<((text: string) => void) | null>(null);
  const h = useDaptiScript({
    def: GENERAL_SCRIPT,
    workspace: WS,
    accountCode: 'acme',
    m: es,
    arrival: arrival ? { useCase: arrival } : null,
    conversationId,
    chatStarted,
    sendRef,
    previewForm: null,
    activeFormId: null,
    eventProps: () => ({ surface: 'home' }),
    onPublished: () => {},
  });
  handle = h;
  // What `DaptiChat.send` does with a message: asks what it tells Dapti, then reports it.
  sendRef.current = (text: string) => {
    sent.push({ text, onboarding: handle.onboardingFor(text) });
    handle.onQuestion(text);
  };
  return (
    <div>
      {h.before}
      {h.after}
      {childMount ? <ChildMount run={childMount} /> : null}
    </div>
  );
}

async function mount(props: Parameters<typeof Harness>[0]) {
  await act(async () => root?.unmount());
  host?.remove();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness {...props} />));
}

const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const events = () => captured.map((c) => c.event);

async function typeWebsite(value: string) {
  const input = q('dapti-script-website') as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

async function click(id: string) {
  await act(async () => q(id)!.click());
}

/** Let the brand read (a mocked promise) settle. */
async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  window.localStorage.clear();
  sent = [];
  captured.length = 0;
  brandAction.mockReset();
  publishAction.mockReset();
  previewFetch.mockReset();
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.unstubAllGlobals();
});

describe('starting', () => {
  it('starts on arrival from the wizard with the website question', async () => {
    await mount({ arrival: 'leads' });
    expect(q('dapti-script-website')).not.toBeNull();
    expect(host!.textContent).toContain(es.script.websiteAsk);
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'website', data: { start: 'leads' } });
    expect(events()).toEqual(['onboarding_script_step_shown']);
    expect(captured[0]!.props).toMatchObject({ step: 'website', flow: 'general', surface: 'home' });
    expect(handle.active).toBe(true);
  });

  it('starts only once per workspace: a second arrival keeps the script it had', async () => {
    await mount({ arrival: 'leads' });
    const first = readScript(WS)!;
    await mount({ arrival: 'feedback' });
    expect(readScript(WS)).toEqual(first);
    expect(captured.filter((c) => c.event === 'onboarding_script_step_shown')).toHaveLength(1);
  });

  it('never starts again once it ended', async () => {
    await mount({ arrival: 'leads' });
    act(() => void handle.onboardingFor('Quiero una encuesta'));
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'cut' });
    await mount({ arrival: 'leads' });
    expect(q('dapti-script-website')).toBeNull();
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'cut' });
  });

  it('starts nothing without an arrival', async () => {
    await mount({ arrival: null });
    expect(host!.textContent).toBe('');
    expect(readScript(WS)).toBeNull();
    expect(handle.active).toBe(false);
  });
});

describe('the website step', () => {
  it('"No tengo web" goes on without a website and sends the first turn', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    expect(captured.find((c) => c.event === 'onboarding_script_website_skipped')?.props).toMatchObject({ reason: 'skipped' });
    expect(brandAction).not.toHaveBeenCalled();
    expect(sent).toEqual([{ text: es.script.firstTurn.leads, onboarding: { flow: 'general', start: 'leads' } }]);
    expect(host!.querySelector('[data-testid="dapti-script-answer"]')?.textContent).toBe(es.script.websiteNone);
  });

  it.each([
    ['notengo', 'placeholder'],
    ['example.com', 'placeholder'],
    ['instagram.com/acme', 'social'],
    ['linktr.ee/acme', 'social'],
  ])('a fake web (%s) is ignored: no brand read, no website in the turn', async (value, reason) => {
    await mount({ arrival: 'event' });
    await typeWebsite(value);
    expect(captured.find((c) => c.event === 'onboarding_script_website_skipped')?.props).toMatchObject({ reason });
    expect(brandAction).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.onboarding).toEqual({ flow: 'general', start: 'event' });
  });

  it('something that is not an address asks again', async () => {
    await mount({ arrival: 'leads' });
    await typeWebsite('hola');
    expect(q('dapti-script-website-invalid')).not.toBeNull();
    expect(readScript(WS)?.step).toBe('website');
    expect(sent).toHaveLength(0);
  });
});

describe('the brand step', () => {
  it('reads the brand, shows it, and the first turn says it was applied', async () => {
    brandAction.mockResolvedValue({ ok: true, applied: true, brand: { logo: 'https://acme.co/logo.png', primaryColor: '#123456', fontFamily: 'inter' } });
    await mount({ arrival: 'application' });
    await typeWebsite('acme.co');
    await flush();
    expect(brandAction).toHaveBeenCalledWith('https://acme.co', WS);
    expect(q('dapti-script-brand-logo')?.getAttribute('src')).toBe('https://acme.co/logo.png');
    expect(q('dapti-script-brand-color')?.textContent).toContain('#123456');
    expect(q('dapti-script-brand-line')?.textContent).toBe(es.script.brandApplied);
    expect(events()).toContain('onboarding_script_website_given');
    expect(captured.find((c) => c.event === 'onboarding_script_brand_read')?.props).toMatchObject({ ok: true, applied: true, logo: true });
    expect(sent).toEqual([
      {
        text: es.script.firstTurn.applications,
        onboarding: { flow: 'general', start: 'applications', website: 'https://acme.co', brand: 'applied' },
      },
    ]);
  });

  it('a read that fails goes on without a brand, silently', async () => {
    brandAction.mockResolvedValue({ ok: false });
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    expect(q('dapti-script-brand')).toBeNull();
    expect(q('dapti-script-scanning')).toBeNull();
    expect(sent[0]!.onboarding).toEqual({ flow: 'general', start: 'leads', website: 'https://acme.co' });
  });

  it('a read that throws goes on too', async () => {
    brandAction.mockRejectedValue(new Error('boom'));
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    expect(sent).toHaveLength(1);
    expect(readScript(WS)?.step).toBe('build');
  });
});

describe('the steps never reach Dapti', () => {
  it('the website and brand steps call no stream, so they spend no free message', async () => {
    let release!: (v: unknown) => void;
    brandAction.mockReturnValue(new Promise((r) => (release = r)));
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    expect(q('dapti-script-scanning')).not.toBeNull();
    expect(sent).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    release({ ok: false });
    await flush();
    // Only the first turn goes out, through the chat's own send.
    expect(sent).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('a reload in the middle of the script', () => {
  it('on the website step: the question again', async () => {
    await mount({ arrival: 'leads' });
    await mount({ arrival: null });
    expect(q('dapti-script-website')).not.toBeNull();
  });

  it('on the brand step: the brand is read again', async () => {
    storeScript(WS, advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads' }), 'website', { website: 'https://acme.co' }));
    brandAction.mockResolvedValue({ ok: false });
    await mount({ arrival: null });
    await flush();
    expect(brandAction).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  it('on the build step after the first turn went out: never sent twice', async () => {
    const built = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads' }), 'website', { website: null });
    storeScript(WS, nameScriptConversation(markFirstTurn(built), 'c1'));
    await mount({ arrival: null, conversationId: 'c1', chatStarted: true });
    await mount({ arrival: 'leads', conversationId: 'c1', chatStarted: true });
    expect(sent).toHaveLength(0);
    expect(readScript(WS)).toMatchObject({ step: 'build', status: 'running' });
  });

  it('on the build step with the turn lost: a button sends it, once', async () => {
    const built = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'other' }), 'website', { website: null });
    storeScript(WS, markFirstTurn(built));
    await mount({ arrival: null, chatStarted: false });
    expect(sent).toHaveLength(0);
    await click('dapti-script-send-first');
    expect(sent).toEqual([{ text: es.script.firstTurn.other, onboarding: { flow: 'general', start: 'other' } }]);
  });

  it('on the next steps: they show again in the conversation the script started', async () => {
    const built = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads' }), 'website', { website: null });
    const next = advanceScript(GENERAL_SCRIPT, nameScriptConversation(markFirstTurn(built), 'c1'), 'build', { formId: 'f1' });
    storeScript(WS, next);
    await mount({ arrival: null, conversationId: 'c1', chatStarted: true });
    expect(q('dapti-script-next')).not.toBeNull();
    await mount({ arrival: null, conversationId: 'c2', chatStarted: true });
    expect(q('dapti-script-next')).toBeNull();
  });
});

describe('free text cuts the script', () => {
  it('before the first turn: it goes as a normal turn with what the script gathered', async () => {
    await mount({ arrival: 'feedback' });
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('Necesito una encuesta de 3 preguntas')));
    expect(turn).toEqual({ flow: 'general', useCase: 'feedback' });
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'cut' });
    expect(captured.find((c) => c.event === 'onboarding_script_cut')?.props).toMatchObject({ step: 'website' });
    expect(q('dapti-script-website')).toBeNull();
    // Its first turn is never sent after that.
    expect(sent).toHaveLength(0);
  });

  it('after the first answer: a normal turn, the context already in the thread', async () => {
    const built = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads' }), 'website', { website: null });
    storeScript(WS, advanceScript(GENERAL_SCRIPT, nameScriptConversation(markFirstTurn(built), 'c1'), 'build', { formId: 'f1' }));
    await mount({ arrival: null, conversationId: 'c1', chatStarted: true });
    let turn: DaptiOnboardingTurn | null | undefined;
    act(() => void (turn = handle.onboardingFor('Cambia el color a rojo')));
    expect(turn).toBeNull();
    expect(q('dapti-script-next')).toBeNull();
  });
});

describe('the first turn', () => {
  it('carries the contract into the [dForms] context line', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    const context = daptiContextFor({ kind: 'home' }, [], null, sent[0]!.onboarding);
    expect(context).toContain('- Onboarding: onboarding_start=leads onboarding_flow=general');
    // The message on screen is short: the recipe lives in the engine's skill.
    expect(sent[0]!.text.length).toBeLessThan(120);
  });

  it('a form it creates moves to the next steps when the turn ends', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    act(() => handle.onConversation('c1'));
    act(() => handle.onFormCreated('f1'));
    expect(events()).toContain('onboarding_script_form_created');
    await mount({ arrival: null, conversationId: 'c1', chatStarted: true });
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ step: 'next', data: { formId: 'f1' } });
    expect(q('dapti-script-next')).not.toBeNull();
    expect(handle.scriptedAnswer?.hideClosingSelect).toBe(true);
  });

  it('a turn replayed before the hook mounted (the person came back to the home) keeps its form and its end', async () => {
    const built = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads' }), 'website', { website: null });
    storeScript(WS, markFirstTurn(built));
    await mount({
      arrival: null,
      chatStarted: true,
      childMount: (h) => {
        h.onConversation('c1');
        h.onFormCreated('f1');
        h.onTurnEnd(true);
      },
    });
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'next', conversationId: 'c1', data: { formId: 'f1' } });
    expect(events()).toContain('onboarding_script_form_created');
  });

  it('a turn that made no form ends the script; the chat goes on freely', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    act(() => handle.onConversation('c1'));
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'no_form' });
  });
});

describe('the next steps', () => {
  async function atNext() {
    const built = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads' }), 'website', { website: null });
    storeScript(WS, advanceScript(GENERAL_SCRIPT, nameScriptConversation(markFirstTurn(built), 'c1'), 'build', { formId: 'f1' }));
    await mount({ arrival: null, conversationId: 'c1', chatStarted: true });
  }

  it('"Publicar y copiar el link" comes first, publishes and copies the public link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    publishAction.mockResolvedValue({ ok: true, live: true });
    previewFetch.mockResolvedValue({ id: 'f1', slug: 'mi-form' });
    await atNext();
    const buttons = [...q('dapti-script-next')!.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(buttons[0]).toContain(es.script.publish);
    await click('dapti-script-publish');
    await flush();
    expect(publishAction).toHaveBeenCalledWith('f1');
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/acme/f/mi-form`);
    expect(q('dapti-script-link')?.textContent).toBe(`${window.location.origin}/acme/f/mi-form`);
    expect(captured.find((c) => c.event === 'onboarding_script_published')?.props).toMatchObject({ form_id: 'f1', copied: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a failed publish says so and keeps the button', async () => {
    publishAction.mockResolvedValue({ ok: false, message: 'no' });
    await atNext();
    await click('dapti-script-publish');
    await flush();
    expect(q('dapti-script-publish-failed')).not.toBeNull();
    expect(q('dapti-script-publish')).not.toBeNull();
  });

  it('"Usar otro formato" opens the format card, and a pick goes to Dapti', async () => {
    await atNext();
    await click('dapti-script-other-format');
    const grid = q('dapti-choice-motion-grid');
    expect(grid).not.toBeNull();
    const tiles = [...grid!.querySelectorAll<HTMLElement>('[data-testid="dapti-choice-motion"]')].map((t) => t.dataset.variant);
    expect(tiles).toEqual(['slides', 'vertical']);
    await act(async () => grid!.querySelector<HTMLElement>('[data-testid="dapti-choice-option"]')!.click());
    expect(sent.map((s) => s.text)).toEqual([es.script.layoutSlidesMessage]);
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'finished' });
  });

  it('"Cambiar el diseño" opens the background and the cover cards', async () => {
    await atNext();
    await click('dapti-script-design');
    const kinds = [...host!.querySelectorAll<HTMLElement>('[data-testid="dapti-choice-motion"]')].map((t) => `${t.dataset.kind}:${t.dataset.variant}`);
    expect(kinds).toEqual(['background:solid', 'background:photo', 'background:gradient', 'cover:with', 'cover:without']);
  });
});
