// @vitest-environment happy-dom
/**
 * The onboarding script that opens on a demo form (`lib/dapti/script-demo.ts`,
 * `dapti-script-demo.tsx`): Dapti "builds" it naming what it has, the preview
 * walks through it (by itself on a desktop, from "See the tour" on a phone),
 * and the engine's three buttons follow. None of its steps calls the stream;
 * every turn of its conversation names the demo (and the website once known);
 * a reload picks it up where it was; a deleted demo falls back to the general
 * script.
 */
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import type { FormConfig } from '@quill/engine';
import type { DaptiOnboardingTurn } from '@/lib/dapti/onboarding-context';
import { daptiContextFor } from '@/lib/dapti/context';
import { demoFromConfig, DEMO_COVER_KEY, DEMO_TOUR_STEP_MS, demoBuildTiming } from '@/lib/dapti/demo-tour';
import { DEMO_FEEDBACK_CONFIG, DEMO_LEADS_CONFIG } from '@/lib/dapti/fixtures';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';
import { advanceScript, markFirstTurn, readScript, scriptOnScreen, startScript, storeScript, type DaptiScriptState } from '@/lib/dapti/script';

const { brandAction, demoAction, publishAction, previewFetch, captured } = vi.hoisted(() => ({
  brandAction: vi.fn(),
  demoAction: vi.fn(),
  publishAction: vi.fn(),
  previewFetch: vi.fn(),
  captured: [] as { event: string; props: Record<string, unknown> }[],
}));
vi.mock('../../dapti-onboarding-actions', () => ({ readOnboardingBrandAction: brandAction, createOnboardingDemoAction: demoAction }));
vi.mock('../../actions', () => ({ publishFormAction: publishAction }));
vi.mock('@/lib/dapti/preview-form', () => ({ fetchPreviewForm: previewFetch }));
vi.mock('@/components/playbooks/playbook-pdf', () => ({ startDownload: vi.fn() }));
vi.mock('@/lib/product-analytics', () => ({
  captureEvent: (event: string, props: Record<string, unknown>) => captured.push({ event, props }),
}));

import { useDaptiScript, type DaptiScriptArrival, type DaptiScriptHandle } from './dapti-script';
import { recursosData, startRecursosScript, type RecursosArrival } from '@/lib/dapti/script-recursos';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const es = getMessages('es').admin.home.dapti;
const d = es.script.demo;
const WS = 'acc_demo';
const DEMO = demoFromConfig('frm_demo', DEMO_LEADS_CONFIG as unknown as FormConfig);
const ARRIVAL: DaptiScriptArrival = { flow: 'general', useCase: 'leads', demo: DEMO };

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let handle: DaptiScriptHandle;
let sent: { text: string; onboarding: DaptiOnboardingTurn | null }[] = [];
let reducedMotion = false;
const fetchSpy = vi.fn();
const showPreview = vi.fn();

function Harness({
  arrival,
  conversationId = null,
  phone = false,
  previewInSight = false,
  activeFormId = null,
}: {
  arrival: DaptiScriptArrival | null;
  conversationId?: string | null;
  phone?: boolean;
  previewInSight?: boolean;
  activeFormId?: string | null;
}) {
  const sendRef = useRef<((text: string) => void) | null>(null);
  const h = useDaptiScript({
    workspace: WS,
    accountCode: 'acme',
    m: es,
    arrival,
    conversationId,
    chatStarted: false,
    sendRef,
    previewForm: null,
    activeFormId,
    eventProps: () => ({ surface: 'home' }),
    onPublished: () => {},
    phone,
    previewInSight,
    onShowPreview: showPreview,
  });
  handle = h;
  // What `DaptiChat.send` does with a message: asks what it tells Dapti, then reports it.
  sendRef.current = (text: string) => {
    sent.push({ text, onboarding: handle.onboardingFor(text) });
    handle.onQuestion(text);
  };
  return (
    <div>
      <div data-testid="bar">{h.tourBar}</div>
      {h.before}
      {h.after}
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
const qa = (id: string) => [...host!.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const ofKind = (event: string) => captured.filter((c) => c.event === event);

async function click(id: string) {
  await act(async () => q(id)!.click());
}

async function flush() {
  for (let i = 0; i < 4; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

async function advance(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

/** Each screen's timer is set by an effect after the move before it: one step at a time. */
async function walk(screens: number) {
  for (let i = 0; i < screens; i++) await advance(DEMO_TOUR_STEP_MS);
}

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

/** The script stored at the tour, as a reload finds it. */
function atTour(extra: Partial<DaptiScriptState['data']> = {}): DaptiScriptState {
  const s = advanceScript(GENERAL_SCRIPT, startScript(GENERAL_SCRIPT, { start: 'leads', demo: DEMO, formId: DEMO.formId }, Date.now(), 'demo'), 'demo');
  return { ...s, data: { ...s.data, ...extra } };
}

beforeEach(() => {
  window.localStorage.clear();
  sent = [];
  captured.length = 0;
  reducedMotion = false;
  brandAction.mockReset();
  demoAction.mockReset();
  publishAction.mockReset();
  previewFetch.mockReset();
  fetchSpy.mockReset();
  showPreview.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') ? reducedMotion : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  window.matchMedia = globalThis.matchMedia;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('arriving with a demo', () => {
  it('shows Dapti writing, then building it one capability at a time, then the form and the three buttons', async () => {
    vi.useFakeTimers();
    await mount({ arrival: ARRIVAL });
    expect(handle.demoFormId).toBe('frm_demo');
    // Dapti writes first, with the dots of a turn; the preview is covered: nothing is built yet.
    expect(q('dapti-demo-typing')!.textContent).toContain(es.thinking);
    expect(q('dapti-demo-build-title')).toBeNull();
    expect(handle.building).toBe(true);
    expect(handle.previewVeil).toBe(d.previewBuilding);
    expect(handle.buildFocus).toBeNull();
    expect(handle.tourBarSlot).toBe(true);
    expect(q('dapti-demo-build-bar')!.textContent).toContain(d.previewBuilding);
    const { typingMs, itemMs, settleMs, totalMs } = demoBuildTiming(DEMO.capabilities.length);
    expect(totalMs - typingMs - settleMs).toBeGreaterThanOrEqual(6000);
    expect(totalMs - typingMs - settleMs).toBeLessThanOrEqual(10_000);
    await advance(typingMs);
    // The card: the first line in progress, nothing built, the rest laid out but not shown.
    expect(q('dapti-demo-build-title')!.textContent).toContain(d.buildTitle);
    const states = () => qa('dapti-demo-capabilities').flatMap((ul) => [...ul.querySelectorAll('li')].map((li) => li.dataset.state));
    expect(states()).toEqual(['working', ...DEMO.capabilities.slice(1).map(() => 'later')]);
    expect(qa('dapti-demo-capability')).toHaveLength(1);
    expect(qa('dapti-demo-capability')[0]!.textContent).toBe(d.capabilities.cover);
    expect(handle.previewVeil).toBe(d.previewBuilding);
    // The cover is built: its check, the cover in the preview, the next line in progress.
    await advance(itemMs);
    expect(states().slice(0, 3)).toEqual(['done', 'working', 'later']);
    expect(handle.previewVeil).toBeNull();
    expect(handle.buildFocus).toEqual({ key: DEMO_COVER_KEY, tick: expect.any(Number) });
    expect(q('dapti-demo-build-bar')!.textContent).toContain(d.capabilities.logo);
    // One line in progress at a time, each screen opened as it is built.
    const seen: (string | null)[] = [];
    for (let k = 2; k <= DEMO.capabilities.length; k++) {
      await advance(itemMs);
      expect(states().filter((x) => x === 'working').length).toBe(k < DEMO.capabilities.length ? 1 : 0);
      expect(states().filter((x) => x === 'done').length).toBe(k);
      seen.push(handle.buildFocus?.key ?? null);
    }
    expect(seen).toContain('servicio');
    expect(seen).toContain('presupuesto');
    expect(seen).toContain('analizando');
    expect(q('dapti-demo-shown')).toBeNull();
    // A short beat, then the form is ready and the preview rests on its first screen.
    await advance(settleMs);
    expect(qa('dapti-demo-capability').map((li) => li.dataset.capability)).toEqual(DEMO.capabilities);
    expect(q('dapti-demo-build-title')!.textContent).toContain(d.buildDone);
    expect(handle.building).toBe(false);
    expect(handle.buildFocus!.key).toBe(DEMO_COVER_KEY);
    expect(q('dapti-demo-shown')!.textContent).toBe(d.shown);
    expect(q('dapti-demo-adapt')!.textContent).toBe(d.adapt);
    expect(q('dapti-demo-change')!.textContent).toBe(d.change);
    expect(q('dapti-demo-publish')!.textContent).toBe(d.publish);
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'tour', data: { demo: DEMO, formId: 'frm_demo' } });
    expect(ofKind('onboarding_script_demo_shown')).toHaveLength(1);
    expect(ofKind('onboarding_script_demo_shown')[0]!.props).toMatchObject({ form_id: 'frm_demo', capabilities: DEMO.capabilities });
    expect(ofKind('onboarding_script_demo_build_animation_done')).toHaveLength(1);
    expect(ofKind('onboarding_script_demo_build_animation_done')[0]!.props).toMatchObject({ animated: true, walked: false });
    // Nothing reached Dapti.
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('has no way to skip the build: no button and nothing to click while it runs', async () => {
    vi.useFakeTimers();
    await mount({ arrival: ARRIVAL });
    const { typingMs, itemMs } = demoBuildTiming(DEMO.capabilities.length);
    await advance(typingMs + itemMs * 2);
    expect(host!.querySelectorAll('button')).toHaveLength(0);
    expect(host!.textContent).not.toMatch(/saltar|skip/i);
  });

  it('watched beside the chat, the build was the walk: it does not play again by itself, "Replay the tour" stays', async () => {
    vi.useFakeTimers();
    await mount({ arrival: ARRIVAL, previewInSight: true });
    const { totalMs } = demoBuildTiming(DEMO.capabilities.length);
    // While it builds, the walk does not start over it.
    await advance(totalMs - 1);
    expect(handle.tourFocus).toBeNull();
    expect(ofKind('onboarding_script_demo_tour_started')).toHaveLength(0);
    await advance(1);
    expect(readScript(WS)).toMatchObject({ step: 'tour', data: { tour: 'completed' } });
    expect(ofKind('onboarding_script_demo_build_animation_done')[0]!.props).toMatchObject({ animated: true, walked: true });
    await advance(DEMO_TOUR_STEP_MS * 2);
    expect(handle.tourFocus).toBeNull();
    expect(ofKind('onboarding_script_demo_tour_started')).toHaveLength(0);
    expect(q('dapti-demo-actions')).not.toBeNull();
    expect(q('dapti-demo-tour-open')!.textContent).toBe(d.tourReplay);
    // The replay is newer than every screen the build opened.
    const last = handle.buildFocus!.tick;
    await click('dapti-demo-tour-open');
    expect(handle.tourFocus!.tick).toBeGreaterThan(last);
    expect(ofKind('onboarding_script_demo_tour_started')[0]!.props).toMatchObject({ trigger: 'replay' });
  });

  it('on a phone builds in the chat and leaves "See the tour" for the Preview tab', async () => {
    vi.useFakeTimers();
    await mount({ arrival: ARRIVAL, phone: true });
    await advance(demoBuildTiming(DEMO.capabilities.length).totalMs);
    expect(readScript(WS)!.step).toBe('tour');
    expect(readScript(WS)!.data.tour).toBeUndefined();
    expect(q('dapti-demo-tour-open')!.textContent).toBe(d.tourOpen);
  });

  it('with reduced motion draws the whole list at once', async () => {
    reducedMotion = true;
    await mount({ arrival: ARRIVAL });
    expect(qa('dapti-demo-capability')).toHaveLength(DEMO.capabilities.length);
    expect(q('dapti-demo-typing')).toBeNull();
    expect(q('dapti-demo-shown')).not.toBeNull();
    expect(handle.building).toBe(false);
    expect(handle.previewVeil).toBeNull();
    expect(readScript(WS)!.step).toBe('tour');
    expect(ofKind('onboarding_script_demo_build_animation_done')).toHaveLength(1);
    expect(ofKind('onboarding_script_demo_build_animation_done')[0]!.props).toMatchObject({ animated: false, walked: false });
  });

  it('is drawn on the server render already: Dapti writing, the preview covered', () => {
    const html = renderToStaticMarkup(<Harness arrival={ARRIVAL} />);
    expect(html).toContain('dapti-demo-typing');
    expect(html).toContain(es.thinking);
    expect(handle.running).toBe(true);
    expect(handle.previewVeil).toBe(d.previewBuilding);
  });

  it('without a demo the general script starts as before', async () => {
    await mount({ arrival: { flow: 'general', useCase: 'leads', demo: null } });
    expect(q('dapti-script-website')).not.toBeNull();
    expect(host!.textContent).toContain(es.script.websiteAsk);
    expect(q('dapti-demo-capabilities')).toBeNull();
    expect(handle.demoFormId).toBeNull();
    expect(readScript(WS)).toMatchObject({ step: 'website', data: { start: 'leads' } });
    expect(readScript(WS)!.data.demo).toBeUndefined();
  });
});

describe('the walk through the preview', () => {
  it('plays by itself on a desktop, a screen every 3 s, with its bar, then the buttons', async () => {
    vi.useFakeTimers();
    reducedMotion = true;
    await mount({ arrival: ARRIVAL, previewInSight: true });
    expect(handle.tourFocus).toEqual({ key: DEMO_COVER_KEY, tick: expect.any(Number) });
    expect(q('dapti-demo-tour-label')!.textContent).toBe(d.capabilities.cover);
    expect(q('dapti-demo-tour-position')!.textContent).toBe(`1 de ${DEMO.stops.length}`);
    expect(q('dapti-demo-touring')).not.toBeNull();
    expect(q('dapti-demo-actions')).toBeNull();
    expect(ofKind('onboarding_script_demo_tour_started')[0]!.props).toMatchObject({ trigger: 'auto' });
    await advance(DEMO_TOUR_STEP_MS);
    expect(handle.tourFocus!.key).toBe(DEMO.stops[1]!.key);
    expect(q('dapti-demo-tour-label')!.textContent).toBe(d.capabilities[DEMO.stops[1]!.capability]);
    await walk(DEMO.stops.length);
    expect(handle.tourFocus).toBeNull();
    expect(q('dapti-demo-tour-bar')).toBeNull();
    expect(q('dapti-demo-actions')).not.toBeNull();
    expect(readScript(WS)!.data.tour).toBe('completed');
    expect(ofKind('onboarding_script_demo_tour_completed')).toHaveLength(1);
    // Once: "Replay the tour" is there, nothing plays again by itself.
    expect(q('dapti-demo-tour-open')!.textContent).toBe(d.tourReplay);
  });

  it('stops when the person touches the preview, and the buttons show', async () => {
    vi.useFakeTimers();
    reducedMotion = true;
    await mount({ arrival: ARRIVAL, previewInSight: true });
    await advance(DEMO_TOUR_STEP_MS);
    act(() => handle.onPreviewInteract());
    expect(handle.tourFocus).toBeNull();
    expect(q('dapti-demo-actions')).not.toBeNull();
    expect(readScript(WS)!.data.tour).toBe('stopped');
    expect(ofKind('onboarding_script_demo_tour_stopped')[0]!.props).toMatchObject({ screen: 1, by: 'interaction' });
    await advance(DEMO_TOUR_STEP_MS * 3);
    expect(handle.tourFocus).toBeNull();
  });

  it('pauses and resumes from its bar, and closes', async () => {
    vi.useFakeTimers();
    reducedMotion = true;
    await mount({ arrival: ARRIVAL, previewInSight: true });
    await click('dapti-demo-tour-pause');
    expect(q('dapti-demo-tour-bar')!.dataset.paused).toBeDefined();
    // Paused, the buttons are there to use.
    expect(q('dapti-demo-actions')).not.toBeNull();
    await advance(DEMO_TOUR_STEP_MS * 2);
    expect(handle.tourFocus!.key).toBe(DEMO_COVER_KEY);
    await click('dapti-demo-tour-pause');
    await advance(DEMO_TOUR_STEP_MS);
    expect(handle.tourFocus!.key).toBe(DEMO.stops[1]!.key);
    await click('dapti-demo-tour-close');
    expect(q('dapti-demo-tour-bar')).toBeNull();
    expect(ofKind('onboarding_script_demo_tour_stopped')[0]!.props).toMatchObject({ by: 'close' });
  });

  it('on a phone never moves by itself: "See the tour" opens Preview and plays it, and stays there at the end', async () => {
    vi.useFakeTimers();
    reducedMotion = true;
    await mount({ arrival: ARRIVAL, phone: true });
    expect(handle.tourFocus).toBeNull();
    expect(q('dapti-demo-actions')).not.toBeNull();
    expect(q('dapti-demo-tour-open')!.textContent).toBe(d.tourOpen);
    await advance(DEMO_TOUR_STEP_MS * 3);
    expect(ofKind('onboarding_script_demo_tour_started')).toHaveLength(0);
    await click('dapti-demo-tour-open');
    expect(showPreview).toHaveBeenCalledWith(true);
    expect(handle.tourFocus!.key).toBe(DEMO_COVER_KEY);
    expect(ofKind('onboarding_script_demo_tour_started')[0]!.props).toMatchObject({ trigger: 'chip' });
    await walk(DEMO.stops.length + 1);
    expect(handle.tourFocus).toBeNull();
    // No one asked for Chat: the preview stays, and says the buttons wait there.
    expect(showPreview).not.toHaveBeenCalledWith(false);
    expect(handle.waitsOnChat).toBe(true);
    // Closing the walk is a tap: that one goes back to Chat.
    await click('dapti-demo-tour-open');
    await click('dapti-demo-tour-close');
    expect(showPreview).toHaveBeenLastCalledWith(false);
  });

  it('with the preview out of sight on a desktop it waits for "See the tour" too', async () => {
    reducedMotion = true;
    await mount({ arrival: ARRIVAL, previewInSight: false });
    expect(handle.tourFocus).toBeNull();
    expect(q('dapti-demo-tour-open')!.textContent).toBe(d.tourOpen);
  });
});

describe('the three buttons', () => {
  beforeEach(() => {
    reducedMotion = true;
  });

  it('"Adapt it to my business" asks for the website, reads the brand, then edits the demo', async () => {
    brandAction.mockResolvedValue({ ok: true, brand: { primaryColor: '#123456' }, applied: true });
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-adapt');
    expect(host!.textContent).toContain(d.websiteAsk);
    expect(ofKind('onboarding_script_demo_action_clicked')[0]!.props).toMatchObject({ action: 'adapt', form_id: 'frm_demo' });
    await typeWebsite('acme.co');
    await flush();
    expect(sent).toEqual([
      { text: d.adapt, onboarding: { flow: 'general', demo: 'frm_demo', website: 'https://acme.co', brand: 'applied' } },
    ]);
    const block = daptiContextFor({ kind: 'home' }, [], null, sent[0]!.onboarding);
    expect(block).toContain('- Onboarding: website=https://acme.co brand=applied onboarding_demo=frm_demo onboarding_flow=general');
    expect(block).not.toContain('onboarding_start');
    // Dapti edits that form: its turn ends on the next steps for it.
    act(() => handle.onConversation('conv-1'));
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ step: 'next', data: { formId: 'frm_demo', demoAction: 'adapt' } });
  });

  it("an adaptation that closes on the demo's extras (dforms-demo-extras) leaves them alone: no next steps under them", async () => {
    brandAction.mockResolvedValue({ ok: true, brand: { primaryColor: '#123456' }, applied: true });
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-adapt');
    await typeWebsite('dapta.ai');
    await flush();
    act(() => handle.onConversation('conv-1'));
    await mount({ arrival: null, conversationId: 'conv-1' });
    // Only the closing the next steps replace is hidden; the extras are not.
    expect(handle.scriptedAnswer).toMatchObject({ hideClosingSelect: true, replacesSelectIds: ['dforms-onboarding'] });
    act(() => handle.onTurnEnd(true, undefined, { wrote: true, closingId: 'dforms-demo-extras' }));
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'finished', data: { formId: 'frm_demo' } });
    expect(q('dapti-script-next')).toBeNull();
    expect(ofKind('onboarding_script_engine_closing')[0]!.props).toMatchObject({ closing_id: 'dforms-demo-extras' });
  });

  it('an adaptation that closes on dforms-onboarding moves to the next steps as before', async () => {
    brandAction.mockResolvedValue({ ok: true, brand: { primaryColor: '#123456' }, applied: true });
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-adapt');
    await typeWebsite('dapta.ai');
    await flush();
    act(() => handle.onConversation('conv-1'));
    await mount({ arrival: null, conversationId: 'conv-1' });
    act(() => handle.onTurnEnd(true, undefined, { wrote: true, closingId: 'dforms-onboarding' }));
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'next' });
    expect(q('dapti-script-next')).not.toBeNull();
  });

  it('"I don\'t have a website" answered with a question (nothing written): no next steps, no "Your form is adapted"', async () => {
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-adapt');
    await click('dapti-script-no-website');
    act(() => handle.onConversation('conv-1'));
    await mount({ arrival: null, conversationId: 'conv-1' });
    const asked = { id: 'a1', role: 'assistant', text: '¿A qué se dedica tu negocio?', tools: [], status: 'done' } as unknown as Parameters<
      NonNullable<typeof handle.scriptedAnswer>['steps']
    >[0];
    // The chat's own steps under a question, never the adaptation's checklist.
    expect(handle.scriptedAnswer!.steps(asked)).toBeUndefined();
    act(() => handle.onTurnEnd(true, undefined, { wrote: false }));
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'finished' });
    expect(q('dapti-script-next')).toBeNull();
    // A turn that did write still draws the checklist.
    const adapted = { ...asked, tools: [{ name: 'dforms_update_form', status: 'done' }] } as typeof asked;
    expect(handle.scriptedAnswer?.steps(adapted) ?? 'gone').not.toBeUndefined();
  });

  it('"Adapt it to my business" with no website goes with the demo alone', async () => {
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-adapt');
    await click('dapti-script-no-website');
    // In words too: the engine in production asks for the website unless told there is none.
    expect(sent).toEqual([{ text: d.adaptNoWebsite, onboarding: { flow: 'general', demo: 'frm_demo', noWebsite: true } }]);
    expect(d.adaptNoWebsite.startsWith(d.adapt)).toBe(true);
    expect(daptiContextFor({ kind: 'home' }, [], null, sent[0]!.onboarding)).toContain(
      '- Onboarding: no_website=1 onboarding_demo=frm_demo onboarding_flow=general',
    );
  });

  it('"Adapt it to my business" with the website known skips the question', async () => {
    storeScript(WS, atTour({ website: 'https://acme.co', brand: null, tour: 'completed' }));
    await mount({ arrival: null });
    await click('dapti-demo-adapt');
    expect(q('dapti-script-website')).toBeNull();
    expect(sent).toEqual([{ text: d.adapt, onboarding: { flow: 'general', demo: 'frm_demo', website: 'https://acme.co' } }]);
  });

  it('"Change the questions" sends that, about the demo, and the script ends after its turn', async () => {
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-change');
    expect(sent).toEqual([{ text: d.change, onboarding: { flow: 'general', demo: 'frm_demo' } }]);
    act(() => handle.onConversation('conv-1'));
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'finished', conversationId: 'conv-1' });
    // Dapti asks what to change: no build checklist over its answer.
    expect(handle.scriptedAnswer).toBeNull();
    // The person answers in that conversation: it still names the demo.
    await mount({ arrival: null, conversationId: 'conv-1' });
    expect(handle.onboardingFor('Quita la pregunta del presupuesto')).toEqual({ flow: 'general', demo: 'frm_demo' });
    // Not in another one.
    await mount({ arrival: null, conversationId: 'conv-2' });
    expect(handle.onboardingFor('Hola')).toBeNull();
  });

  it('"Publish as is" publishes without Dapti and shows the link with copy', async () => {
    publishAction.mockResolvedValue({ ok: true, live: true });
    previewFetch.mockResolvedValue({ id: 'frm_demo', slug: 'diagnostico', name: 'Diagnóstico', config: DEMO_LEADS_CONFIG, hasDraft: false, updatedAt: 1 });
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-publish');
    await flush();
    expect(publishAction).toHaveBeenCalledWith('frm_demo');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
    expect(q('dapti-script-link')!.textContent).toBe(`${window.location.origin}/acme/f/diagnostico`);
    expect(q('dapti-script-copy')).not.toBeNull();
    expect(host!.textContent).toContain(es.script.published);
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'next', data: { demoAction: 'publish', published: { formId: 'frm_demo' } } });
    expect(ofKind('onboarding_script_demo_action_clicked')[0]!.props).toMatchObject({ action: 'publish' });
    expect(ofKind('onboarding_script_demo_published')[0]!.props).toMatchObject({ form_id: 'frm_demo', copied: true });
    // The next steps' "Change the questions" is the conversation's first turn, about the demo.
    await click('dapti-script-change-questions');
    expect(sent).toEqual([{ text: es.script.changeQuestionsMessage, onboarding: { flow: 'general', demo: 'frm_demo' } }]);
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'finished', firstTurnAt: expect.any(Number) });
    act(() => handle.onConversation('conv-9'));
    expect(readScript(WS)!.conversationId).toBe('conv-9');
  });

  it('a publish that fails says so and keeps the buttons', async () => {
    publishAction.mockResolvedValue({ ok: false });
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-publish');
    await flush();
    expect(q('dapti-demo-publish-failed')!.textContent).toBe(es.script.publishFailed);
    expect(readScript(WS)!.step).toBe('tour');
  });
});

describe('the bar\'s room over the preview', () => {
  beforeEach(() => {
    reducedMotion = true;
  });

  // The preview keeps its place and the phone its scale on each of the three
  // buttons: the bar's room does not go away while the demo is still shown.
  it('stays on "Adapt it to my business", through the website step and the turn that edits the demo', async () => {
    await mount({ arrival: ARRIVAL, activeFormId: 'frm_demo' });
    expect(handle.tourBarSlot).toBe(true);
    await click('dapti-demo-adapt');
    expect(readScript(WS)).toMatchObject({ step: 'website' });
    expect(handle.tourBarSlot).toBe(true);
    await click('dapti-script-no-website');
    expect(readScript(WS)).toMatchObject({ step: 'build' });
    expect(handle.tourBarSlot).toBe(true);
    act(() => handle.onConversation('conv-1'));
    await mount({ arrival: null, conversationId: 'conv-1', activeFormId: 'frm_demo' });
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ step: 'next' });
    expect(handle.tourBarSlot).toBe(true);
  });

  it('stays on "Change the questions", while Dapti answers and after the script ends', async () => {
    await mount({ arrival: ARRIVAL, activeFormId: 'frm_demo' });
    await click('dapti-demo-change');
    expect(handle.tourBarSlot).toBe(true);
    act(() => handle.onConversation('conv-1'));
    await mount({ arrival: null, conversationId: 'conv-1', activeFormId: 'frm_demo' });
    act(() => handle.onTurnEnd(true));
    expect(readScript(WS)).toMatchObject({ status: 'done' });
    expect(handle.tourBarSlot).toBe(true);
  });

  it('stays on "Publish as is" and its next steps', async () => {
    publishAction.mockResolvedValue({ ok: true, live: true });
    previewFetch.mockResolvedValue({ id: 'frm_demo', slug: 'diagnostico', name: 'Diagnóstico', config: DEMO_LEADS_CONFIG, hasDraft: false, updatedAt: 1 });
    await mount({ arrival: ARRIVAL, activeFormId: 'frm_demo' });
    await click('dapti-demo-publish');
    await flush();
    expect(readScript(WS)).toMatchObject({ step: 'next' });
    expect(handle.tourBarSlot).toBe(true);
  });

  it('is not kept once another form is in the preview, nor in another conversation', async () => {
    await mount({ arrival: ARRIVAL, activeFormId: 'frm_other' });
    await click('dapti-demo-change');
    expect(handle.tourBarSlot).toBe(false);
    act(() => handle.onConversation('conv-1'));
    await mount({ arrival: null, conversationId: 'conv-2', activeFormId: 'frm_demo' });
    expect(handle.tourBarSlot).toBe(false);
  });
});

describe('the context on every turn', () => {
  beforeEach(() => {
    reducedMotion = true;
  });

  it('free text cuts the script anywhere and still names the demo, then every turn after', async () => {
    await mount({ arrival: ARRIVAL });
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Puedo cambiar los colores?')));
    expect(turn).toEqual({ flow: 'general', demo: 'frm_demo' });
    expect(readScript(WS)).toMatchObject({ status: 'done', endedBy: 'cut' });
    expect(ofKind('onboarding_script_cut')[0]!.props).toMatchObject({ step: 'tour' });
    expect(q('dapti-demo-actions')).toBeNull();
    // Before Dapti names the conversation, and after, in it.
    expect(handle.onboardingFor('Otra cosa')).toEqual({ flow: 'general', demo: 'frm_demo' });
    act(() => handle.onConversation('conv-1'));
    await mount({ arrival: null, conversationId: 'conv-1' });
    expect(handle.onboardingFor('Y otra')).toEqual({ flow: 'general', demo: 'frm_demo' });
  });

  it('the website rides every turn once known, typed ones included', async () => {
    brandAction.mockResolvedValue({ ok: false });
    await mount({ arrival: ARRIVAL });
    await click('dapti-demo-adapt');
    await typeWebsite('https://acme.co');
    await flush();
    expect(sent[0]!.onboarding).toEqual({ flow: 'general', demo: 'frm_demo', website: 'https://acme.co' });
    act(() => handle.onConversation('conv-1'));
    act(() => handle.onTurnEnd(true));
    await mount({ arrival: null, conversationId: 'conv-1' });
    // On the next steps, a message of the person's own.
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('Ahora ponle un fondo oscuro')));
    expect(turn).toEqual({ flow: 'general', demo: 'frm_demo', website: 'https://acme.co' });
    expect(handle.onboardingFor('Y publica')).toEqual({ flow: 'general', demo: 'frm_demo', website: 'https://acme.co' });
  });

  it('"New conversation" leaves the demo behind', async () => {
    await mount({ arrival: ARRIVAL });
    act(() => handle.leave());
    expect(handle.onboardingFor('Hola')).toBeNull();
    expect(handle.demoFormId).toBeNull();
  });
});

describe('a reload', () => {
  beforeEach(() => {
    reducedMotion = false;
  });

  it('in the middle of the build animation draws the whole list and moves on', async () => {
    storeScript(WS, startScript(GENERAL_SCRIPT, { start: 'leads', demo: DEMO, formId: DEMO.formId }, Date.now(), 'demo'));
    await mount({ arrival: null });
    expect(qa('dapti-demo-capability')).toHaveLength(DEMO.capabilities.length);
    expect(q('dapti-demo-typing')).toBeNull();
    expect(handle.building).toBe(false);
    expect(handle.previewVeil).toBeNull();
    expect(readScript(WS)!.step).toBe('tour');
    expect(ofKind('onboarding_script_demo_shown')).toHaveLength(0);
    expect(ofKind('onboarding_script_demo_build_animation_done')).toHaveLength(1);
    expect(ofKind('onboarding_script_demo_build_animation_done')[0]!.props).toMatchObject({ animated: false });
    expect(ofKind('onboarding_script_step_shown')).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it('in the middle of the build, with the arrival still in the address, never builds it again', async () => {
    vi.useFakeTimers();
    await mount({ arrival: ARRIVAL });
    const { typingMs, itemMs } = demoBuildTiming(DEMO.capabilities.length);
    await advance(typingMs + itemMs * 3);
    expect(readScript(WS)!.step).toBe('demo');
    captured.length = 0;
    // The page loads again with `?start=chat` still on it: the kept script wins.
    await mount({ arrival: ARRIVAL });
    expect(qa('dapti-demo-capability')).toHaveLength(DEMO.capabilities.length);
    expect(handle.building).toBe(false);
    expect(readScript(WS)!.step).toBe('tour');
    await advance(10_000);
    expect(ofKind('onboarding_script_demo_shown')).toHaveLength(0);
    expect(ofKind('onboarding_script_demo_build_animation_done')).toHaveLength(1);
    expect(ofKind('onboarding_script_demo_build_animation_done')[0]!.props).toMatchObject({ animated: false });
    expect(sent).toHaveLength(0);
  });

  it('on the tour after the walk started never plays it again', async () => {
    storeScript(WS, atTour({ tour: 'started' }));
    await mount({ arrival: null, previewInSight: true });
    expect(handle.tourFocus).toBeNull();
    expect(q('dapti-demo-actions')).not.toBeNull();
    expect(q('dapti-demo-tour-open')!.textContent).toBe(d.tourReplay);
    expect(handle.demoFormId).toBe('frm_demo');
  });

  it('on the website step after "Adapt" stays there', async () => {
    storeScript(WS, advanceScript(GENERAL_SCRIPT, atTour({ tour: 'completed' }), 'tour', { demoAction: 'adapt' }));
    await mount({ arrival: null });
    expect(q('dapti-script-website')).not.toBeNull();
    expect(host!.textContent).toContain(d.websiteAsk);
    expect(q('dapti-demo-actions')).toBeNull();
  });

  it('after the turn went out never sends it again', async () => {
    const s = advanceScript(GENERAL_SCRIPT, atTour(), 'tour', { demoAction: 'change' });
    storeScript(WS, markFirstTurn(s));
    await mount({ arrival: null });
    expect(sent).toHaveLength(0);
  });

  it('on the next steps after "Publish as is" shows the link', async () => {
    storeScript(
      WS,
      advanceScript(GENERAL_SCRIPT, atTour(), 'tour', { demoAction: 'publish', published: { formId: 'frm_demo', url: 'https://x.test/acme/f/d' } }),
    );
    await mount({ arrival: null });
    expect(q('dapti-script-link')!.textContent).toBe('https://x.test/acme/f/d');
    expect(q('dapti-script-publish')).toBeNull();
  });
});

describe('a demo that is gone', () => {
  beforeEach(() => {
    reducedMotion = true;
  });

  it('falls back to the general script at its website question', async () => {
    await mount({ arrival: ARRIVAL });
    act(() => handle.onFormGone('frm_other'));
    expect(readScript(WS)!.step).toBe('tour');
    act(() => handle.onFormGone('frm_demo'));
    expect(readScript(WS)).toMatchObject({ status: 'running', step: 'website' });
    expect(readScript(WS)!.data.demo).toBeUndefined();
    expect(q('dapti-demo-capabilities')).toBeNull();
    expect(host!.textContent).toContain(es.script.websiteAsk);
    expect(handle.demoFormId).toBeNull();
    await click('dapti-script-no-website');
    expect(sent).toEqual([{ text: es.script.firstTurn.leads, onboarding: { flow: 'general', start: 'leads', noWebsite: true } }]);
  });
});

describe('the resource hub', () => {
  const recursos = (): DaptiScriptArrival => {
    const r: RecursosArrival = {
      guide: 'hook-de-dolor',
      useCase: 'leads',
      pdf: false,
      context: {
        guide: { slug: 'hook-de-dolor', title: 'Hook de dolor', summary: 'Resumen', category: 'ventas', locale: 'es' },
        recs: [],
        handle: null,
        name: 'Ana',
        offer: 'feedback',
      },
    };
    return { flow: 'recursos', useCase: 'feedback', recursos: r };
  };

  beforeEach(() => {
    reducedMotion = true;
  });

  it('taking the offer makes its demo and follows this script from the start', async () => {
    demoAction.mockResolvedValue({ ok: true, formId: 'frm_fb' });
    previewFetch.mockResolvedValue({ id: 'frm_fb', slug: 'fb', name: 'Feedback', config: DEMO_FEEDBACK_CONFIG, hasDraft: true, updatedAt: 1 });
    await mount({ arrival: recursos() });
    await click('dapti-recursos-accept');
    await flush();
    expect(demoAction).toHaveBeenCalledWith('feedback', WS);
    expect(qa('dapti-demo-capability').map((li) => li.dataset.capability)).toEqual(['cover', 'image_options', 'long_text', 'contact']);
    expect(readScript(WS)).toMatchObject({ flow: 'recursos', step: 'tour', data: { offerAccepted: true, start: 'feedback', formId: 'frm_fb' } });
    expect(handle.demoFormId).toBe('frm_fb');
    await click('dapti-demo-change');
    expect(sent).toEqual([{ text: d.change, onboarding: { flow: 'recursos', demo: 'frm_fb', guide: 'hook-de-dolor' } }]);
  });

  it('with no demo (the API made none) goes on with the website question as before', async () => {
    demoAction.mockResolvedValue({ ok: false });
    await mount({ arrival: recursos() });
    await click('dapti-recursos-accept');
    await flush();
    expect(readScript(WS)!.step).toBe('website');
    expect(host!.textContent).toContain(es.script.websiteAsk);
  });

  it('the kept script names its demo after a reload', () => {
    const r = recursos() as { recursos: RecursosArrival };
    const s = startRecursosScript(recursosData('feedback', r.recursos));
    expect(s.step).toBe('offer');
  });
});

describe('the shell while the demo runs', () => {
  it('holds back its interruptions on every step of it', async () => {
    reducedMotion = true;
    await mount({ arrival: ARRIVAL });
    expect(scriptOnScreen(WS, '/admin', '')).toBe(true);
    publishAction.mockResolvedValue({ ok: true, live: true });
    previewFetch.mockResolvedValue(null);
    await click('dapti-demo-publish');
    await flush();
    expect(readScript(WS)!.step).toBe('next');
    expect(scriptOnScreen(WS, '/admin', '')).toBe(true);
    expect(scriptOnScreen(WS, '/admin/forms', '')).toBe(false);
  });
});
