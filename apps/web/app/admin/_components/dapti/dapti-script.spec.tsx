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
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import type { OnboardingUseCase } from '@quill/types';
import type { DaptiOnboardingTurn } from '@/lib/dapti/onboarding-context';
import { daptiContextFor } from '@/lib/dapti/context';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';
import { storeInflight } from '@/lib/dapti/conversation-store';
import { advanceScript, markFirstTurn, nameScriptConversation, readScript, startScript, storeScript } from '@/lib/dapti/script';

const { brandAction, publishAction, previewFetch, downloadSpy, captured } = vi.hoisted(() => ({
  brandAction: vi.fn(),
  downloadSpy: vi.fn(),
  publishAction: vi.fn(),
  previewFetch: vi.fn(),
  captured: [] as { event: string; props: Record<string, unknown> }[],
}));
vi.mock('../../dapti-onboarding-actions', () => ({ readOnboardingBrandAction: brandAction }));
vi.mock('../../actions', () => ({ publishFormAction: publishAction }));
vi.mock('@/lib/dapti/preview-form', () => ({ fetchPreviewForm: previewFetch }));
vi.mock('@/components/playbooks/playbook-pdf', () => ({ startDownload: downloadSpy }));
vi.mock('@/lib/product-analytics', () => ({
  captureEvent: (event: string, props: Record<string, unknown>) => captured.push({ event, props }),
}));

import { useDaptiScript, type DaptiScriptArrival, type DaptiScriptHandle } from './dapti-script';
import { RECURSOS_SCRIPT, recursosData, startRecursosScript, type RecursosArrival, type RecursosContext } from '@/lib/dapti/script-recursos';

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
  arrival: OnboardingUseCase | DaptiScriptArrival | null;
  conversationId?: string | null;
  chatStarted?: boolean;
  childMount?: (h: DaptiScriptHandle) => void;
}) {
  const sendRef = useRef<((text: string) => void) | null>(null);
  const h = useDaptiScript({
    workspace: WS,
    accountCode: 'acme',
    m: es,
    arrival: typeof arrival === 'string' ? { flow: 'general', useCase: arrival } : arrival,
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
      {h.between}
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
  window.sessionStorage.clear();
  sent = [];
  captured.length = 0;
  brandAction.mockReset();
  publishAction.mockReset();
  previewFetch.mockReset();
  downloadSpy.mockReset();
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
    expect(handle.running).toBe(false);
  });

  it('says it is running from the first render of an arrival, and not once it ended', () => {
    // The server's render: nothing stored yet, the arrival already drawn.
    renderToStaticMarkup(<Harness arrival="leads" />);
    expect(handle.running).toBe(true);
    expect(readScript(WS)).toBeNull();
  });

  it('stops saying so when the script ends', async () => {
    await mount({ arrival: 'leads' });
    expect(handle.running).toBe(true);
    act(() => void handle.onboardingFor('Quiero una encuesta'));
    expect(handle.running).toBe(false);
  });
});

describe('the website step', () => {
  it('the field keeps its 44 px on a phone, where the row is a column', async () => {
    await mount({ arrival: 'leads' });
    const classes = q('dapti-script-website')!.className.split(' ');
    expect(classes).toContain('h-11');
    // `flex-1` in a column is the height's: it crushed the field to its text.
    expect(classes).not.toContain('flex-1');
    expect(classes).toContain('sm:flex-1');
  });

  it('"No tengo web" goes on without a website and sends the first turn', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    expect(captured.find((c) => c.event === 'onboarding_script_website_skipped')?.props).toMatchObject({ reason: 'skipped' });
    expect(brandAction).not.toHaveBeenCalled();
    expect(sent).toEqual([{ text: es.script.firstTurn.leads, onboarding: { flow: 'general', start: 'leads', noWebsite: true } }]);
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
    expect(sent[0]!.onboarding).toEqual({ flow: 'general', start: 'event', noWebsite: true });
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
  it('draws a light logo on the dark checkerboard, so a white logo does not vanish', async () => {
    brandAction.mockResolvedValue({ ok: true, applied: true, brand: { logo: 'https://acme.co/logo-white.png', primaryColor: '#123456' } });
    await mount({ arrival: 'application' });
    await typeWebsite('acme.co');
    await flush();
    expect(q('dapti-script-brand-logo')?.parentElement?.getAttribute('data-logo-tone')).toBe('light');
  });

  it('keeps the light checkerboard for a dark or unknown logo', async () => {
    brandAction.mockResolvedValue({ ok: true, applied: true, brand: { logo: 'https://acme.co/logo.png', primaryColor: '#123456' } });
    await mount({ arrival: 'application' });
    await typeWebsite('acme.co');
    await flush();
    expect(q('dapti-script-brand-logo')?.parentElement?.getAttribute('data-logo-tone')).toBe('dark');
  });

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
    expect(sent).toEqual([{ text: es.script.firstTurn.other, onboarding: { flow: 'general', start: 'other', noWebsite: true } }]);
  });

  it('a first turn still in flight in this tab is not taken as failed', async () => {
    const built = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads' }), 'website', { website: null });
    storeScript(WS, markFirstTurn(built));
    storeInflight(WS, { conversationId: null, question: es.script.firstTurn.leads, sentAt: Date.now() });
    await mount({ arrival: null });
    expect(readScript(WS)!.turnFailed).toBeUndefined();
    // Nothing in flight any more and no form: nobody is building it.
    storeInflight(WS, null);
    await mount({ arrival: null });
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'build', turnFailed: true });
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
    expect(context).toContain('- Onboarding: onboarding_start=leads no_website=1 onboarding_flow=general');
    // The message on screen is short: the recipe lives in the engine's skill.
    expect(sent[0]!.text.length).toBeLessThan(120);
  });

  it('a form it creates moves to the next steps when the turn ends', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    // From the turn's first token: its closing choice never shows, the next steps take its place once.
    expect(handle.scriptedAnswer?.hideClosingSelect).toBe(true);
    act(() => handle.onConversation('c1'));
    act(() => handle.onFormCreated('f1'));
    expect(events()).toContain('onboarding_script_form_created');
    await mount({ arrival: null, conversationId: 'c1', chatStarted: true });
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ step: 'next', data: { formId: 'f1' } });
    expect(q('dapti-script-next')).not.toBeNull();
    expect(handle.scriptedAnswer?.hideClosingSelect).toBe(true);
  });

  it('a build that makes no form ends the script and leaves Dapti\'s closing choice in sight', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    act(() => handle.onConversation('c1'));
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'no_form' });
    expect(handle.scriptedAnswer?.hideClosingSelect ?? false).toBe(false);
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

  it('one that ended with no answer is kept as failed, and a retry that builds the form goes on', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    expect(readScript(WS)!.turnFailed).toBeUndefined();
    act(() => handle.onTurnEnd(false));
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'build', turnFailed: true });
    // "Try again" under the error sends the same words: still the script's first turn.
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor(es.script.firstTurn.leads)));
    expect(turn).toMatchObject({ start: 'leads' });
    act(() => handle.onFormCreated('f1'));
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'next', data: { formId: 'f1' } });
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

describe('the resource hub script (recursos)', () => {
  const r = es.script.recursos;
  const ctx = (over: Partial<RecursosContext> = {}): RecursosContext => ({
    guide: {
      slug: 'hook-de-dolor',
      title: 'El hook de dolor',
      summary: 'Cómo abrir un anuncio con el dolor de tu cliente.',
      category: 'ads',
      locale: 'es',
    },
    recs: [
      { slug: 'meta-ads-leads-calificados', title: 'Meta Ads con leads calificados', summary: 'a', category: 'ads' },
      { slug: 'manual-del-vendedor', title: 'Manual del vendedor', summary: 'b', category: 'ventas' },
      { slug: 'calificador-claude', title: 'Calificador con Claude', summary: 'c', category: 'agentes' },
    ],
    handle: 'homerovende',
    name: 'Ana',
    offer: 'leads',
    ...over,
  });
  const recursos = (over: Partial<RecursosArrival> = {}, context: Partial<RecursosContext> = {}): DaptiScriptArrival => ({
    flow: 'recursos',
    useCase: over.useCase ?? 'leads',
    recursos: { guide: 'hook-de-dolor', useCase: 'leads', pdf: false, context: ctx(context), ...over },
  });
  const ofKind = (event: string) => captured.filter((c) => c.event === event);

  // Dapti's messages here come after their dots; with reduced motion they show
  // at once, which is what every test but the typing ones below reads.
  let reducedMotion = true;
  beforeEach(() => {
    reducedMotion = true;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce') ? reducedMotion : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    window.matchMedia = globalThis.matchMedia;
  });

  it('greets with the name and the guide account, and shows the guide with its summary', async () => {
    await mount({ arrival: recursos() });
    expect(q('dapti-recursos-greeting')!.textContent).toBe('Hola Ana, vi que llegaste por la guía de @homerovende.');
    expect(q('dapti-recursos-guide-title')!.textContent).toBe('El hook de dolor');
    expect(q('dapti-recursos-guide-summary')!.textContent).toBe('Cómo abrir un anuncio con el dolor de tu cliente.');
    expect(q('dapti-recursos-open-guide')!.getAttribute('href')).toBe('/admin/playbooks/hook-de-dolor');
    expect(q('dapti-recursos-pdf')!.getAttribute('href')).toBe('/api/playbooks/hook-de-dolor/pdf?lang=es');
    expect(q('dapti-recursos-recs-ask')!.textContent).toBe(
      // The topics of the guides the cards would show, never their titles.
      'También tengo guías de anuncios y ventas. ¿Quieres que te recomiende algunas?',
    );
    expect(ofKind('onb_recursos_guide_shown')).toHaveLength(1);
    expect(ofKind('onb_recursos_guide_shown')[0]!.props).toMatchObject({ guide: 'hook-de-dolor', recs: 3, persona: true });
  });

  it('without the guide account: the greeting leaves it out', async () => {
    await mount({ arrival: recursos({}, { handle: null }) });
    expect(q('dapti-recursos-greeting')!.textContent).toBe('Hola Ana, vi que llegaste por esta guía.');
    expect(q('dapti-recursos-guide-summary')).not.toBeNull();
    expect(ofKind('onb_recursos_guide_shown')[0]!.props).toMatchObject({ persona: false });
  });

  it('the PDF button records its download and does not move the script', async () => {
    await mount({ arrival: recursos() });
    await act(async () => {
      q('dapti-recursos-pdf')!.addEventListener('click', (e) => e.preventDefault(), { once: true });
      q('dapti-recursos-pdf')!.click();
    });
    expect(ofKind('onb_recursos_pdf_downloaded')).toHaveLength(1);
    expect(ofKind('onb_recursos_pdf_downloaded')[0]!.props).toMatchObject({ trigger: 'button' });
    expect(readScript(WS)!.step).toBe('guide');
    // Nobody asked for it on the landing: nothing downloads by itself, no notice.
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(q('dapti-recursos-pdf-notice')).toBeNull();
  });

  it('the PDF asked for on the landing (pdf=1) downloads once, with a large notice for in-app browsers', async () => {
    await mount({ arrival: recursos({ pdf: true }) });
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    expect(downloadSpy).toHaveBeenCalledWith('/api/playbooks/hook-de-dolor/pdf?lang=es');
    expect(ofKind('onb_recursos_pdf_downloaded')).toHaveLength(1);
    expect(ofKind('onb_recursos_pdf_downloaded')[0]!.props).toMatchObject({ trigger: 'auto', guide: 'hook-de-dolor' });
    expect(q('dapti-recursos-pdf-notice')!.textContent).toContain(r.pdfNoticeTitle);
    expect(q('dapti-recursos-pdf')!.textContent).toBe(r.pdfNoticeButton);
    expect(q('dapti-recursos-pdf')!.getAttribute('href')).toBe('/api/playbooks/hook-de-dolor/pdf?lang=es');
    // Stored as started, and the script stays on the guide with its question.
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'guide', data: { pdf: 'started' } });
    expect(q('dapti-recursos-recs-yes')).not.toBeNull();
  });

  it('a reload after the automatic PDF does not download it again, and keeps the notice', async () => {
    await mount({ arrival: recursos({ pdf: true }) });
    downloadSpy.mockClear();
    await mount({ arrival: recursos({ pdf: true }) });
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(ofKind('onb_recursos_pdf_downloaded')).toHaveLength(1);
    expect(q('dapti-recursos-pdf-notice')).not.toBeNull();
  });

  it('a reload before the PDF started (kept as pending) starts it then, once', async () => {
    storeScript(WS, startRecursosScript(recursosData('leads', (recursos({ pdf: true }) as { recursos: RecursosArrival }).recursos)));
    await mount({ arrival: null });
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    expect(readScript(WS)!.data.pdf).toBe('started');
  });

  it('the PDF asked for with nothing to recommend still downloads, at the offer', async () => {
    await mount({ arrival: recursos({ pdf: true }, { recs: [] }) });
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    expect(q('dapti-recursos-pdf-notice')).not.toBeNull();
    expect(q('dapti-recursos-offer')).not.toBeNull();
  });

  it('Yes: Dapti writes the recommendations in a turn with the guide, then the offer comes under its answer', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    // The person's own words go to Dapti, with the guide in the context line; no fixed cards.
    expect(sent).toEqual([{ text: r.recsMessage, onboarding: { flow: 'recursos', guide: 'hook-de-dolor' } }]);
    const line = daptiContextFor({ kind: 'home' }, [], null, sent[0]!.onboarding);
    expect(line).toContain('- Onboarding: onboarding_flow=recursos guide=hook-de-dolor');
    expect(line).not.toContain('onboarding_start');
    expect(q('dapti-recursos-recs')).toBeNull();
    expect(q('dapti-recursos-recs-yes')).toBeNull();
    expect(ofKind('onb_recursos_recs_answered')[0]!.props).toMatchObject({ answer: 'yes' });
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'recs', data: { recsWanted: true, recsTurn: 'sent' } });
    // While Dapti writes, no offer yet.
    expect(q('dapti-recursos-offer')).toBeNull();
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ step: 'offer', data: { recsTurn: 'done' } });
    // Once, under the recommendations (never above the conversation).
    expect(host!.querySelectorAll('[data-testid="dapti-recursos-offer"]')).toHaveLength(1);
    expect(q('dapti-script-between')!.querySelector('[data-testid="dapti-recursos-offer"]')).not.toBeNull();
    expect(q('dapti-script-before')!.querySelector('[data-testid="dapti-recursos-offer"]')).toBeNull();
    expect(q('dapti-recursos-offer')!.textContent).toBe(r.offerLeads);
    expect(ofKind('onb_recursos_offer_shown')[0]!.props).toMatchObject({ offer: 'leads' });
    // Sent once: nothing sends it again.
    expect(sent).toHaveLength(1);
    // The recommendations started the script's conversation: its steps stay in it.
    act(() => handle.onConversation('conv-recs'));
    expect(readScript(WS)!.conversationId).toBe('conv-recs');
  });

  it('after the recommendations, a form taken goes on as before, and its build is Dapti\'s second answer', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onTurnEnd(true));
    await click('dapti-recursos-accept');
    expect(q('dapti-script-between')!.textContent).toContain(es.script.websiteAsk);
    await click('dapti-script-no-website');
    expect(sent[1]).toEqual({ text: es.script.firstTurn.leads, onboarding: { flow: 'recursos', start: 'leads', noWebsite: true, guide: 'hook-de-dolor' } });
    expect(handle.scriptedAnswer?.answerIndex).toBe(1);
  });

  it('a recommendations turn that did not finish still moves on to the offer', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onTurnEnd(false));
    expect(readScript(WS)!.step).toBe('offer');
    expect(q('dapti-recursos-accept')).not.toBeNull();
  });

  it('a reload after the recommendations went out, with nothing in flight, shows the offer', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    await mount({ arrival: null });
    expect(readScript(WS)).toMatchObject({ step: 'offer', data: { recsTurn: 'done' } });
    expect(host!.querySelectorAll('[data-testid="dapti-recursos-offer"]')).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('a question typed at the offer after the recommendations cuts the script and still carries the guide', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onTurnEnd(true));
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Y la guía de Meta Ads de qué trata?')));
    expect(turn).toEqual({ flow: 'recursos', useCase: 'leads', guide: 'hook-de-dolor' });
  });

  it('"No, thanks" after the recommendations: the next message in that conversation carries the guide', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onConversation('conv-recs'));
    act(() => handle.onTurnEnd(true));
    await mount({ arrival: null, conversationId: 'conv-recs', chatStarted: true });
    await click('dapti-recursos-decline');
    expect(q('dapti-recursos-declined')).not.toBeNull();
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('Gracias, ¿cuál leo primero?')));
    expect(turn).toEqual({ flow: 'recursos', guide: 'hook-de-dolor' });
    act(() => void (turn = handle.onboardingFor('Otra')));
    expect(turn).toBeNull();
  });

  it('No: straight to the offer, no cards', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    expect(q('dapti-recursos-recs')).toBeNull();
    expect(q('dapti-recursos-offer')).not.toBeNull();
    expect(ofKind('onb_recursos_recs_answered')[0]!.props).toMatchObject({ answer: 'no' });
  });

  it('nothing to recommend: no question, the offer at once', async () => {
    await mount({ arrival: recursos({}, { recs: [] }) });
    expect(q('dapti-recursos-recs-ask')).toBeNull();
    expect(q('dapti-recursos-offer')).not.toBeNull();
  });

  it('a form taken asks for the website as the general script does, then builds with guide and no ad spend', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    await click('dapti-recursos-accept');
    expect(ofKind('onb_recursos_offer_accepted')).toHaveLength(1);
    expect(ofKind('onb_recursos_offer_accepted')[0]!.props).toMatchObject({ offer: 'leads', guide: 'hook-de-dolor' });
    expect(host!.textContent).toContain(es.script.websiteAsk);
    await click('dapti-script-no-website');
    expect(sent).toEqual([
      {
        text: es.script.firstTurn.leads,
        onboarding: { flow: 'recursos', start: 'leads', noWebsite: true, guide: 'hook-de-dolor' },
      },
    ]);
    const line = daptiContextFor({ kind: 'home' }, [], null, sent[0]!.onboarding);
    expect(line).toContain('- Onboarding: onboarding_start=leads no_website=1 onboarding_flow=recursos guide=hook-de-dolor');
    expect(line).not.toContain('ad_spend');
  });

  it('a website typed in the url-input reads its brand and rides the first turn', async () => {
    brandAction.mockResolvedValue({ ok: true, brand: { primaryColor: '#123456' }, applied: true });
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    await click('dapti-recursos-accept');
    await typeWebsite('acme.co');
    await flush();
    expect(brandAction).toHaveBeenCalledWith('https://acme.co', WS);
    expect(sent[0]!.onboarding).toEqual({ flow: 'recursos', start: 'leads', website: 'https://acme.co', brand: 'applied', guide: 'hook-de-dolor' });
  });

  it('the feedback offer builds a feedback form', async () => {
    await mount({ arrival: recursos({ useCase: 'feedback' }, { offer: 'feedback' }) });
    await click('dapti-recursos-recs-no');
    expect(q('dapti-recursos-offer')!.textContent).toBe(r.offerFeedback);
    await click('dapti-recursos-accept');
    await click('dapti-script-no-website');
    expect(sent[0]).toMatchObject({ text: es.script.firstTurn.feedback, onboarding: { start: 'feedback', flow: 'recursos' } });
  });

  it('its steps call no stream, so they spend no free message (only a Yes to the recommendations asks Dapti)', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('a script kept from before the recommendations turn (a Yes with no turn) still shows its two cards', async () => {
    storeScript(WS, advanceScript(RECURSOS_SCRIPT, startRecursosScript(recursosData('leads', (recursos() as { recursos: RecursosArrival }).recursos)), 'guide', { recsWanted: true }));
    await mount({ arrival: null });
    expect(q('dapti-recursos-guide-title')).not.toBeNull();
    expect(host!.querySelectorAll('[data-testid="dapti-recursos-rec"]')).toHaveLength(2);
    expect(q('dapti-recursos-accept')).not.toBeNull();
    // Shown before: no second "shown" event on the way back.
    expect(ofKind('onb_recursos_guide_shown')).toHaveLength(0);
  });

  it('a kept script wins over a new arrival: it never starts twice', async () => {
    await mount({ arrival: 'leads' });
    await mount({ arrival: recursos() });
    expect(readScript(WS)!.flow).toBe('general');
    expect(q('dapti-recursos-greeting')).toBeNull();
  });

  it('no arrival (an account that already existed) starts no script', async () => {
    await mount({ arrival: null });
    expect(handle.active).toBe(false);
    expect(readScript(WS)).toBeNull();
  });

  it('the offer has two buttons: "Yes, build it" and "No, thanks"', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    expect(q('dapti-recursos-accept')!.textContent).toBe(r.offerYes);
    expect(q('dapti-recursos-decline')!.textContent).toBe(r.offerNo);
  });

  it('"No, thanks" ends the script cleanly: a goodbye, no offer left waiting, the chat free', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    await click('dapti-recursos-decline');
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'finished', data: { offerDeclined: true } });
    expect(ofKind('onb_recursos_offer_declined')[0]!.props).toMatchObject({ offer: 'leads' });
    // No button left to press, the goodbye under the answer.
    expect(q('dapti-recursos-accept')).toBeNull();
    expect(q('dapti-recursos-decline')).toBeNull();
    expect(q('dapti-recursos-declined')!.textContent).toBe(r.offerDeclined);
    expect(q('dapti-script-website')).toBeNull();
    expect(handle.running).toBe(false);
    expect(handle.active).toBe(true);
    expect(sent).toHaveLength(0);
    // A reload keeps it as it was, the goodbye included.
    await mount({ arrival: null });
    expect(q('dapti-recursos-declined')).not.toBeNull();
    expect(q('dapti-recursos-accept')).toBeNull();
    // The person writes: a normal turn that names the guide, never a build.
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Qué otra guía me sirve?')));
    expect(turn).toEqual({ flow: 'recursos', guide: 'hook-de-dolor' });
    expect(readScript(WS)!.firstTurnAt).toBeTypeOf('number');
    // Only that first message: the next ones carry nothing of the script.
    act(() => handle.onConversation('c9'));
    act(() => void (turn = handle.onboardingFor('Gracias')));
    expect(turn).toBeNull();
  });

  it('free text cuts it and goes with guide and use case', async () => {
    await mount({ arrival: recursos({ useCase: 'event' }) });
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Qué guía me sirve para Meta?')));
    expect(turn).toEqual({ flow: 'recursos', useCase: 'event', guide: 'hook-de-dolor' });
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'cut' });
    expect(q('dapti-recursos-recs-yes')).toBeNull();
  });
});

describe("the resource hub script's messages, one after another", () => {
  const r = es.script.recursos;
  const arrival = (): DaptiScriptArrival => ({
    flow: 'recursos',
    useCase: 'leads',
    recursos: {
      guide: 'hook-de-dolor',
      useCase: 'leads',
      pdf: false,
      context: {
        guide: { slug: 'hook-de-dolor', title: 'El hook de dolor', summary: 'Resumen.', category: 'ads', locale: 'es' },
        recs: [
          { slug: 'a', title: 'A', summary: 'a', category: 'ventas' },
          { slug: 'b', title: 'B', summary: 'b', category: 'ads' },
        ],
        handle: null,
        name: 'Ana',
        offer: 'leads',
      },
    },
  });
  let reducedMotion = false;
  beforeEach(() => {
    reducedMotion = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce') ? reducedMotion : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    window.matchMedia = globalThis.matchMedia;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const advance = async (ms: number) => {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  };

  it('each message waits for its dots, then the next one starts', async () => {
    await mount({ arrival: arrival() });
    // Nothing yet but Dapti writing.
    expect(q('dapti-recursos-greeting')).toBeNull();
    expect(q('dapti-script-typing')).not.toBeNull();
    await advance(1200);
    expect(q('dapti-recursos-greeting')).not.toBeNull();
    // The question comes after its own dots, never with the guide.
    expect(q('dapti-recursos-recs-ask')).toBeNull();
    expect(q('dapti-script-typing')).not.toBeNull();
    await advance(1200);
    expect(q('dapti-recursos-recs-ask')).not.toBeNull();
    expect(q('dapti-script-typing')).toBeNull();
    // An answer shows at once; Dapti's next message waits again.
    await act(async () => q('dapti-recursos-recs-no')!.click());
    expect(q('dapti-recursos-offer')).toBeNull();
    expect(q('dapti-script-typing')).not.toBeNull();
    await advance(1200);
    expect(q('dapti-recursos-offer')!.textContent).toBe(r.offerLeads);
    expect(q('dapti-script-typing')).toBeNull();
  });

  it('a short message waits less than a long one, within 600 to 1200 ms', async () => {
    await mount({ arrival: arrival() });
    await advance(599);
    expect(q('dapti-recursos-greeting')).toBeNull();
    await advance(601);
    expect(q('dapti-recursos-greeting')).not.toBeNull();
  });

  it('with reduced motion nothing waits: every message at once, no dots', async () => {
    reducedMotion = true;
    await mount({ arrival: arrival() });
    expect(q('dapti-recursos-greeting')).not.toBeNull();
    expect(q('dapti-recursos-recs-ask')).not.toBeNull();
    expect(q('dapti-script-typing')).toBeNull();
  });

  it('a reload shows what was out already at once, with no dots', async () => {
    await mount({ arrival: arrival() });
    await advance(2400);
    await mount({ arrival: null });
    expect(q('dapti-recursos-greeting')).not.toBeNull();
    expect(q('dapti-recursos-recs-ask')).not.toBeNull();
    expect(q('dapti-script-typing')).toBeNull();
  });
});
