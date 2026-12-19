// @vitest-environment happy-dom
/**
 * The scripted onboarding on the Dapti home (`dapti-script.tsx`,
 * `lib/dapti/script.ts`): its steps in order, what each one tells Dapti, what
 * a reload or a message typed in the middle keeps, and the way every failed
 * turn leaves a button. Only two messages go to Dapti (the questions, the
 * build); every other step is drawn by the page.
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
import { advanceScript, readScript, startScript, storeScript, type DaptiScriptData, type DaptiScriptState } from '@/lib/dapti/script';
import { storeInflight } from '@/lib/dapti/conversation-store';
import { waitingBlock } from '@/lib/dapti/dcb';
import type { DaptiChatMessage } from '@/lib/dapti/chat-state';
import { svgDataUrl } from '@/lib/download-blob';
import { QR_EXPORT_PX, qrSvg } from '@/lib/qr-code';
import { IS_DAPTA_BRAND } from '@/components/brand/brand';

const { brandAction, kitAction, saveAction, findAction, laterAction, celebrateAction, saveBlobSpy, publishAction, previewFetch, downloadSpy, pollSpy, runsSpy, captured } = vi.hoisted(() => ({
  brandAction: vi.fn(),
  kitAction: vi.fn(),
  saveAction: vi.fn(),
  findAction: vi.fn(),
  laterAction: vi.fn(),
  celebrateAction: vi.fn(),
  saveBlobSpy: vi.fn(),
  downloadSpy: vi.fn(),
  publishAction: vi.fn(),
  previewFetch: vi.fn(),
  pollSpy: vi.fn(),
  runsSpy: vi.fn(),
  captured: [] as { event: string; props: Record<string, unknown> }[],
}));
vi.mock('../../dapti-onboarding-actions', () => ({
  readOnboardingBrandAction: brandAction,
  readWorkspaceBrandAction: kitAction,
  saveOnboardingBrandAction: saveAction,
  findOnboardingFormAction: findAction,
}));
vi.mock('../../onboarding-exit-actions', () => ({ finishOnboardingLaterAction: laterAction, claimOnboardingCelebrationAction: celebrateAction }));
vi.mock('@/lib/download-blob', async (original) => ({
  ...(await original<typeof import('@/lib/download-blob')>()),
  saveBlob: saveBlobSpy,
  svgToPngBlob: async () => new Blob(['png'], { type: 'image/png' }),
}));
vi.mock('../../actions', () => ({ publishFormAction: publishAction }));
vi.mock('@/lib/dapti/preview-form', () => ({ fetchPreviewForm: previewFetch }));
vi.mock('@/lib/dapti/recovery', async (original) => ({
  ...(await original<typeof import('@/lib/dapti/recovery')>()),
  pollStoredReply: pollSpy,
  turnStillRunning: runsSpy,
}));
vi.mock('@/components/playbooks/playbook-pdf', () => ({ startDownload: downloadSpy }));
vi.mock('@/lib/product-analytics', () => ({
  captureEvent: (event: string, props: Record<string, unknown>) => captured.push({ event, props }),
}));

import { BUILT_PAUSE_MS, BUILT_SCREEN } from '@/lib/dapti/build-stages';
import { LOST_BUILD_TIMING, STOPPED_BUILD_TIMING, useDaptiScript, type DaptiScriptArrival, type DaptiScriptHandle, type DaptiScriptTurnEnd } from './dapti-script';
import type { DaptiSend } from './dapti-chat';
import { RECURSOS_SCRIPT, recursosData, startRecursosScript, type RecursosArrival, type RecursosContext } from '@/lib/dapti/script-recursos';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const es = getMessages('es').admin.home.dapti;
const w = es.script;
const WS = 'acc_1';

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let handle: DaptiScriptHandle;
let sent: { text: string; onboarding: DaptiOnboardingTurn | null; formId?: string }[] = [];
/** The chat takes no message now (another turn runs): `send` drops it. */
let chatBusy = false;
const fetchSpy = vi.fn();
const onForm = vi.fn();
const onExit = vi.fn();
const onPublished = vi.fn();
const onMovedOn = vi.fn();

/** A child whose mount runs before the hook's own (as `DaptiChat` replaying a turn left running). */
function ChildMount({ run }: { run: (h: DaptiScriptHandle) => void }) {
  useEffect(() => run(handle), [run]);
  return null;
}

function Harness({
  arrival,
  conversationId = null,
  restoring = false,
  hasLiveForm = false,
  badgeOffer = null,
  chatRecovering = false,
  childMount,
  device,
  staff = false,
  locale = 'es',
  formOnScreen = null,
  previewForm = null,
}: {
  arrival: OnboardingUseCase | DaptiScriptArrival | null;
  conversationId?: string | null;
  restoring?: boolean;
  hasLiveForm?: boolean;
  badgeOffer?: { link: string; count: number; goal: number } | null;
  chatRecovering?: boolean;
  childMount?: (h: DaptiScriptHandle) => void;
  device?: 'mobile' | 'desktop';
  staff?: boolean;
  locale?: string;
  formOnScreen?: string | null;
  /** The form the preview last read. */
  previewForm?: Parameters<typeof useDaptiScript>[0]['previewForm'];
}) {
  const sendRef = useRef<DaptiSend | null>(null);
  const h = useDaptiScript({
    workspace: WS,
    accountCode: 'acme',
    m: es,
    arrival: typeof arrival === 'string' ? { flow: 'general', useCase: arrival } : arrival,
    hasLiveForm,
    badgeOffer,
    conversationId,
    restoring,
    messageCount: () => sent.length * 2,
    sendRef,
    chatRecovering,
    previewForm,
    previewInSight: true,
    eventProps: () => ({ surface: 'home', ...(device ? { device } : {}) }),
    locale,
    staff,
    formOnScreen,
    onForm,
    onPublished,
    onShowPreview: () => {},
    onExit,
    onMovedOn,
  });
  handle = h;
  // What `DaptiChat.send` does with a message: asks what it tells Dapti, then reports it.
  sendRef.current = (text, opts) => {
    if (chatBusy) return;
    sent.push({ text, onboarding: handle.onboardingFor(text), ...(opts?.formId ? { formId: opts.formId } : {}) });
    handle.onQuestion(text);
  };
  return (
    <div>
      {[...h.at].map(([at, views]) => (
        <div key={at} data-slot={at}>
          {views}
        </div>
      ))}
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
  await rerender(props);
}
/** The home drawn again, as when a phone's keyboard opens. */
async function rerender(props: Parameters<typeof Harness>[0]) {
  await act(async () => root!.render(<Harness {...props} />));
}

const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const all = (id: string) => [...host!.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
const events = () => captured.map((c) => c.event);
const script = () => readScript(WS)!;

async function type(id: string, value: string) {
  const input = q(id) as HTMLInputElement | HTMLTextAreaElement;
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function submit(id: string) {
  await act(async () => {
    (q(id) as HTMLInputElement).form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}
async function typeWebsite(value: string) {
  await type('dapti-script-website', value);
  await submit('dapti-script-website');
}
async function click(id: string) {
  await act(async () => q(id)!.click());
}
/** Let the mocked promises settle. */
async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const QUESTIONS_BLOCK = waitingBlock(
  [
    'Estas son.',
    '```dcb-select',
    'id: dforms-onboarding-questions',
    'question: "Estas son las preguntas de tu form"',
    'multiple: true',
    'options:',
    '  - label: "¿Qué carro buscas?"',
    '    description: "Sedán, SUV, Pickup"',
    '  - label: "¿Cómo te llamas?"',
    '```',
  ].join('\n'),
);
const READY_BLOCK = waitingBlock(
  ['Listo.', '```dcb-select', 'id: dforms-onboarding', 'form_id: "f1"', 'question: "¿Qué quieres hacer ahora?"', 'options:', '  - label: Publicar', '```'].join('\n'),
);
async function end(e: DaptiScriptTurnEnd) {
  await act(async () => handle.onTurnEnd(e));
  await flush();
}

/** A form as the preview reads it. */
const draft = (over: { steps?: number; ending?: boolean; updatedAt?: number; live?: boolean } = {}) => ({
  id: 'f1',
  name: 'Autos Ejemplo',
  slug: 'autos-ejemplo',
  config: {
    version: 1,
    steps: Array.from({ length: over.steps ?? 0 }, (_, i) => ({ key: `q${i}`, type: 'question' })),
    ...(over.ending ? { ending: { headline: 'Gracias' } } : {}),
  },
  hasDraft: !over.live,
  liveConfig: null,
  updatedAt: over.updatedAt ?? 1,
});

const LIST = [{ label: '¿Qué carro buscas?', description: 'Sedán, SUV, Pickup' }, { label: '¿Cómo te llamas?' }];
/** A kept script on this step, as the tab stored it. */
function keep(step: string, data: Partial<DaptiScriptData> = {}, over: Partial<DaptiScriptState> = {}) {
  const base = startScript(GENERAL_SCRIPT, { start: 'leads', website: null, kit: null, questions: LIST, ...data });
  storeScript(WS, { ...base, step, trail: ['website', step], ...over });
}
/** On the list, a tap on "Así está bien": the build is out. */
async function building(data: Partial<DaptiScriptData> = {}) {
  keep('questions', data);
  await mount({ arrival: null });
  await click('dapti-script-approve');
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  sent = [];
  chatBusy = false;
  captured.length = 0;
  for (const fn of [brandAction, kitAction, saveAction, findAction, laterAction, celebrateAction, saveBlobSpy, publishAction, previewFetch, downloadSpy, pollSpy, runsSpy, fetchSpy, onForm, onExit, onPublished, onMovedOn])
    fn.mockReset();
  kitAction.mockResolvedValue({ kit: null, pageLive: false });
  saveAction.mockResolvedValue({ ok: true });
  findAction.mockResolvedValue(null);
  laterAction.mockResolvedValue({ ok: true });
  celebrateAction.mockResolvedValue({ celebrate: false });
  previewFetch.mockResolvedValue(null);
  pollSpy.mockResolvedValue(null);
  runsSpy.mockResolvedValue(false);
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('starting', () => {
  it('starts on arrival from the wizard with the website question', async () => {
    await mount({ arrival: 'leads' });
    expect(q('dapti-script-website')).not.toBeNull();
    expect(host!.textContent).toContain(w.websiteAsk);
    expect(script()).toMatchObject({ status: 'running', step: 'website', data: { start: 'leads' } });
    expect(events()).toEqual(['onboarding_script_step_shown', 'onb_website_asked']);
    expect(captured[0]!.props).toMatchObject({ step: 'website', flow: 'general', surface: 'home' });
    expect(handle.active).toBe(true);
  });

  it('the domain of a company email comes written, and waits for the person to send it', async () => {
    await mount({ arrival: { flow: 'general', useCase: 'leads', domain: 'acme.co' } });
    expect((q('dapti-script-website') as HTMLInputElement).value).toBe('acme.co');
    expect(brandAction).not.toHaveBeenCalled();
    expect(script().step).toBe('website');
  });

  it('starts only once per workspace: a second arrival keeps the script it had', async () => {
    await mount({ arrival: 'leads' });
    const first = script();
    await mount({ arrival: 'feedback' });
    expect(script()).toEqual(first);
    expect(captured.filter((c) => c.event === 'onboarding_script_step_shown')).toHaveLength(1);
  });

  it('never starts again once it ended', async () => {
    await mount({ arrival: 'leads' });
    act(() => handle.leave());
    expect(script()).toMatchObject({ status: 'done', endedBy: 'left' });
    await mount({ arrival: 'leads' });
    expect(q('dapti-script-website')).toBeNull();
    expect(script()).toMatchObject({ status: 'done', endedBy: 'left' });
  });

  it('a script kept on a step that no longer exists (the demo) is closed, and never starts again', async () => {
    storeScript(WS, { ...startScript(GENERAL_SCRIPT, { start: 'leads' }), step: 'tour', trail: ['demo', 'tour'] });
    await mount({ arrival: 'leads' });
    expect(script()).toMatchObject({ status: 'done', endedBy: 'expired' });
    expect(q('dapti-script-website')).toBeNull();
  });

  describe('with a form published already', () => {
    it.each(['website', 'questions'])('a script kept on %s, before its own form, ends: nobody is asked for a first form', async (step) => {
      keep(step, step === 'website' ? { website: undefined } : {});
      await mount({ arrival: null, hasLiveForm: true });
      expect(host!.textContent).toBe('');
      expect(script()).toMatchObject({ status: 'done', endedBy: 'published' });
      expect(handle.running).toBe(false);
      expect(sent).toHaveLength(0);
    });

    it('a script with its own form stays, with the link it was published on', async () => {
      const url = 'https://forms.example.com/acme/f/autos-ejemplo';
      keep('next', { formId: 'f1', ready: true, published: { formId: 'f1', url } });
      await mount({ arrival: null, hasLiveForm: true });
      expect(q('dapti-script-link')!.textContent).toBe(url);
      expect(script().status).toBe('running');
    });

    it('a build that is out is never dropped: its form may be there already', async () => {
      keep('build', {}, { turn: { kind: 'build', text: 'x', at: 1 }, buildTexts: ['x'], conversationId: 'c1' });
      runsSpy.mockReturnValue(new Promise(() => {}));
      await mount({ arrival: null, conversationId: 'c1', hasLiveForm: true });
      expect(script()).toMatchObject({ status: 'running', step: 'build' });
    });
  });

  it('starts nothing without an arrival', async () => {
    await mount({ arrival: null });
    expect(host!.textContent).toBe('');
    expect(readScript(WS)).toBeNull();
    expect(handle.active).toBe(false);
    expect(handle.running).toBe(false);
  });

  it('says it is running from the first render of an arrival, and not once it ended', async () => {
    // The server's render: nothing stored yet, the arrival already drawn.
    renderToStaticMarkup(<Harness arrival="leads" />);
    expect(handle.running).toBe(true);
    expect(readScript(WS)).toBeNull();
    await mount({ arrival: 'leads' });
    expect(handle.running).toBe(true);
    act(() => handle.leave());
    expect(handle.running).toBe(false);
  });
});

describe('the website step', () => {
  it('the field keeps its 44 px on a phone, where the row is a column', async () => {
    await mount({ arrival: 'leads' });
    const classes = q('dapti-script-website')!.className.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['h-11', 'shrink-0', 'sm:flex-1']));
    expect(classes).not.toContain('flex-1');
  });

  it.each(['No tengo', 'test', 'Ana', 'notengositio.com'])('"%s" is not a website: the step asks for a real address', async (text) => {
    await mount({ arrival: 'leads' });
    await typeWebsite(text);
    expect(q('dapti-script-website-invalid')!.textContent).toBe('Revisa la dirección: debe verse como tunegocio.com');
    expect(script().step).toBe('website');
    expect(brandAction).not.toHaveBeenCalled();
  });

  it('a social profile goes on to the business, without trying to read it', async () => {
    await mount({ arrival: 'leads' });
    await typeWebsite('instagram.com/acme');
    expect(script()).toMatchObject({ step: 'business', data: { website: null, noWebsite: 'social', social: 'instagram.com/acme' } });
    expect(host!.textContent).toContain(w.businessAskSocial);
    expect(brandAction).not.toHaveBeenCalled();
  });

  it('"No tengo web" asks for the business, then for the logo', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    expect(host!.textContent).toContain(w.businessAskNone);
    // All three are asked: what it is called alone does not go on.
    await type('dapti-script-business', 'Autos Ejemplo');
    expect((q('dapti-script-business-submit') as HTMLButtonElement).disabled).toBe(true);
    await type('dapti-script-sells', 'carros usados');
    await type('dapti-script-customers', 'familias');
    await submit('dapti-script-customers');
    expect(script()).toMatchObject({ step: 'logo', data: { about: { business: 'Autos Ejemplo', sells: 'carros usados', customers: 'familias' } } });
    await type('dapti-script-logo', 'mi logo');
    await submit('dapti-script-logo');
    expect(q('dapti-script-logo-invalid')).not.toBeNull();
    await click('dapti-script-logo-skip');
    expect(script()).toMatchObject({ step: 'brand', data: { logo: null } });
  });

  it('a website that cannot be read asks for the business, and Dapti hears neither a website nor the lack of one', async () => {
    brandAction.mockResolvedValue({ ok: false, kit: null, pageLive: false });
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    expect(script()).toMatchObject({ step: 'business', data: { website: 'https://acme.co', unread: true } });
    expect(host!.textContent).toContain('No pude leer acme.co.');
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('hola')));
    expect(turn).toEqual({ flow: 'general', useCase: 'leads' });
  });

  it('a read that throws or hangs up goes on the same way', async () => {
    brandAction.mockRejectedValue(new Error('Failed to fetch'));
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    expect(script().step).toBe('business');
  });
});

describe('their own questions', () => {
  it('pasted: the list is theirs, Dapti proposes none, and only the build goes out', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-own-questions');
    await type('dapti-script-paste', '1. ¿Qué carro buscas?\n- Sedán\n- SUV\n\n2) ¿Cómo te llamas?');
    await submit('dapti-script-paste');
    // Only the name of the business, and it can be skipped.
    expect(q('dapti-script-sells')).toBeNull();
    await click('dapti-script-business-skip');
    await click('dapti-script-logo-skip');
    await click('dapti-script-brand-confirm');
    await flush();
    expect(sent).toHaveLength(0);
    expect(all('dapti-script-question')).toHaveLength(2);
    await click('dapti-script-approve');
    expect(sent).toEqual([
      {
        text: `${w.buildRequest}\n1. ¿Qué carro buscas? (Sedán, SUV)\n2. ¿Cómo te llamas?`,
        onboarding: { flow: 'general', start: 'leads', questions: 2 },
      },
    ]);
  });

  it('a change typed to Dapti never adds to a pasted list: it stays as it was, and the card says how to change it', async () => {
    const own = ['¿Qué carro buscas?', '¿Cómo te llamas?', '¿Cuál es tu correo?'].map((label) => ({ label, own: true as const }));
    keep('questions', { own: true, pasted: own.map((x) => x.label).join('\n'), questions: own });
    await mount({ arrival: null });
    expect(q('dapti-script-questions-kept')).toBeNull();
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('quita la 2')));
    expect(turn).toMatchObject({ useCase: 'leads', step: 'questions' });
    const proposal = waitingBlock(
      '```dcb-select\nid: dforms-onboarding-questions\nquestion: "q"\nmultiple: true\noptions:\n  - label: "¿Cuál es tu presupuesto?"\n  - label: "¿Cuál es tu WhatsApp?"\n```',
    );
    await end({ how: 'finished', closing: proposal });
    expect(script().data.questions).toEqual(own);
    expect(q('dapti-script-questions-kept')!.textContent).toBe(w.questionsKept);
    // Never the questions it proposed beside theirs.
    expect(handle.scriptedAnswer?.replaces(proposal as never, 'quita la 2')).toBe(true);
    // Theirs to change, here: with the x, and with one more.
    await act(async () => all('dapti-script-question-remove')[1]!.click());
    expect(script().data.questions!.map((x) => x.label)).toEqual(['¿Qué carro buscas?', '¿Cuál es tu correo?']);
    expect(q('dapti-script-questions-kept')).toBeNull();
    await click('dapti-script-approve');
    expect(sent[0]!.text).toBe(`${w.buildRequest}\n1. ¿Qué carro buscas?\n2. ¿Cuál es tu correo?`);
  });

  it('a list pasted in place of a proposal that did not come is kept the same way', async () => {
    keep('questions', { questions: undefined, askFailed: 'failed' });
    await mount({ arrival: null });
    await click('dapti-script-questions-write');
    await type('dapti-script-paste', '¿Cómo te llamas?\n¿Cuál es tu correo?');
    await submit('dapti-script-paste');
    act(() => void handle.onboardingFor('cambia la 1'));
    await end({ how: 'finished', closing: QUESTIONS_BLOCK });
    expect(script().data.questions!.map((x) => x.label)).toEqual(['¿Cómo te llamas?', '¿Cuál es tu correo?']);
  });

  it('past the limit it asks for a shorter text, and loses nothing of it', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-own-questions');
    const many = Array.from({ length: 31 }, (_, i) => `¿Pregunta ${i + 1}?`).join('\n');
    await type('dapti-script-paste', many);
    await submit('dapti-script-paste');
    expect(q('dapti-script-paste-error')!.textContent).toContain('30');
    expect((q('dapti-script-paste') as HTMLTextAreaElement).value).toBe(many);
    expect(script().step).toBe('paste');
    await click('dapti-script-paste-back');
    expect(q('dapti-script-website')).not.toBeNull();
  });
});

describe('the brand step', () => {
  const read = { ok: true, brand: { siteName: 'Acme', logo: 'https://acme.co/logo.png', primaryColor: '#0B7285', fontFamily: 'poppins' }, kit: null, pageLive: false };

  it('shows what was read and saves nothing until it is confirmed', async () => {
    brandAction.mockResolvedValue(read);
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    expect(brandAction).toHaveBeenCalledWith('https://acme.co', WS);
    expect(host!.textContent).toContain(w.brandAsk);
    expect(q('dapti-script-brand-logo')!.getAttribute('src')).toBe('https://acme.co/logo.png');
    expect(saveAction).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
    await click('dapti-script-brand-confirm');
    await flush();
    expect(saveAction).toHaveBeenCalledWith({ logo: 'https://acme.co/logo.png', primaryColor: '#0B7285', fontFamily: 'poppins' }, WS);
    expect(script().data.brandApplied).toBe(true);
    expect(sent[0]!.onboarding).toEqual({ flow: 'general', useCase: 'leads', step: 'questions', website: 'https://acme.co', brand: 'applied' });
  });

  it('what they change is what is saved', async () => {
    brandAction.mockResolvedValue(read);
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    await type('dapti-script-brand-color', '#ff0000');
    await click('dapti-script-brand-logo-edit');
    await click('dapti-script-brand-logo-remove');
    await click('dapti-script-brand-confirm');
    expect(saveAction).toHaveBeenCalledWith({ logo: undefined, primaryColor: '#FF0000', fontFamily: 'poppins' }, WS);
  });

  it('a kit the workspace already had wins over the site; confirmed as it is, nothing is saved again', async () => {
    const kit = { logo: 'https://acme.co/kit.png', primaryColor: '#111111' };
    brandAction.mockResolvedValue({ ...read, kit, pageLive: true });
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    expect(host!.textContent).toContain(w.brandAskKit);
    expect(q('dapti-script-brand-page')!.textContent).toBe(w.brandPageNote);
    expect(q('dapti-script-brand-logo')!.getAttribute('src')).toBe(kit.logo);
    await click('dapti-script-brand-confirm');
    await flush();
    expect(saveAction).not.toHaveBeenCalled();
    expect(sent[0]!.onboarding).toMatchObject({ brand: 'applied' });
  });

  it('a brand that could not be saved says so in one line, and Dapti is not told it was', async () => {
    brandAction.mockResolvedValue(read);
    saveAction.mockResolvedValue({ ok: false });
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    await click('dapti-script-brand-confirm');
    await flush();
    expect(host!.textContent).toContain(w.brandFailed);
    expect(sent[0]!.onboarding!.brand).toBeUndefined();
  });
});

describe('the questions step', () => {
  const asked = async () => {
    keep('brand', { questions: undefined });
    await mount({ arrival: null });
    await click('dapti-script-brand-confirm');
    await flush();
  };

  it('asks Dapti once, and draws one card with the list', async () => {
    await asked();
    expect(sent).toEqual([{ text: w.questionsRequest, onboarding: { flow: 'general', useCase: 'leads', step: 'questions', noWebsite: true } }]);
    await end({ how: 'finished', closing: QUESTIONS_BLOCK });
    expect(all('dapti-script-question').map((li) => li.textContent)).toEqual(['1.¿Qué carro buscas?Sedán, SUV, Pickup', '2.¿Cómo te llamas?']);
    expect(q('dapti-script-approve')!.textContent).toBe('Así está bien');
    expect(q('dapti-script-add-question')!.textContent).toBe('Agregar otra');
    // Dapti's own card steps aside for this one, in this answer and while it streams.
    expect(handle.scriptedAnswer!.replaces(QUESTIONS_BLOCK as never, w.questionsRequest)).toBe(true);
    expect(handle.scriptedAnswer!.replaces(null, w.questionsRequest)).toBe(true);
    expect(handle.scriptedAnswer!.replaces(null, 'otra cosa')).toBe(false);
    expect(sent).toHaveLength(1);
  });

  it('"Agregar otra" adds it here, with no message to Dapti, and a new proposal keeps it', async () => {
    await asked();
    await end({ how: 'finished', closing: QUESTIONS_BLOCK });
    await click('dapti-script-add-question');
    await type('dapti-script-question-new', '¿Cuándo puedes venir?');
    await submit('dapti-script-question-new');
    expect(all('dapti-script-question')).toHaveLength(3);
    expect(sent).toHaveLength(1);
    act(() => void handle.onboardingFor('quita la del carro'));
    const shorter = { ...(QUESTIONS_BLOCK as { options: { label: string }[] }), options: [{ label: '¿Cómo te llamas?' }] };
    await end({ how: 'finished', closing: shorter as never });
    expect(script().data.questions!.map((x) => x.label)).toEqual(['¿Cómo te llamas?', '¿Cuándo puedes venir?']);
  });

  it('approving sends the build with the list, and a double tap sends one', async () => {
    keep('questions', { brandApplied: true, about: { business: 'Autos Ejemplo' } });
    await mount({ arrival: null });
    const button = q('dapti-script-approve')!;
    await act(async () => {
      button.click();
      button.click();
    });
    expect(sent).toEqual([
      {
        text: `${w.buildRequest}\n1. ¿Qué carro buscas? (Sedán, SUV, Pickup)\n2. ¿Cómo te llamas?`,
        onboarding: { flow: 'general', start: 'leads', questions: 2, noWebsite: true, brand: 'applied', about: { business: 'Autos Ejemplo' } },
      },
    ]);
    expect(daptiContextFor({ kind: 'home' }, [], null, sent[0]!.onboarding)).toContain(
      '- Onboarding: onboarding_start=leads questions=2 no_website=1 brand=applied onboarding_flow=general',
    );
    expect(script()).toMatchObject({ step: 'build', turn: { kind: 'build' } });
  });

  it('a question typed and never added goes with the list that is approved', async () => {
    keep('questions');
    await mount({ arrival: null });
    await click('dapti-script-add-question');
    await type('dapti-script-question-new', '¿Cuándo puedes venir?');
    await click('dapti-script-approve');
    expect(sent[0]!.text).toContain('3. ¿Cuándo puedes venir?');
    expect(sent[0]!.onboarding).toMatchObject({ start: 'leads', questions: 3 });
  });

  it('a chat that is busy drops the message: the button stays', async () => {
    chatBusy = true;
    await building();
    expect(sent).toHaveLength(0);
    expect(script().turn).toBeUndefined();
    expect(q('dapti-script-approve')).not.toBeNull();
  });

  it.each([
    ['finished with no list', { how: 'finished' }],
    ['stopped', { how: 'stopped' }],
    ['refused', { how: 'refused' }],
    ['lost', { how: 'lost' }],
  ] as [string, DaptiScriptTurnEnd][])('%s: ask again or write them', async (_name, how) => {
    await asked();
    await end(how);
    expect(q('dapti-script-questions-failed')!.textContent).toBe(w.questionsFailed);
    await click('dapti-script-questions-write');
    await type('dapti-script-paste', '¿Cómo te llamas?');
    await submit('dapti-script-paste');
    expect(all('dapti-script-question')).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('with no free messages left it says so, and the button asks again later', async () => {
    await asked();
    await end({ how: 'finished', gated: true });
    expect(q('dapti-script-questions-failed')!.textContent).toBe(w.questionsGate);
    await click('dapti-script-questions-retry');
    expect(sent).toHaveLength(2);
    await end({ how: 'finished', closing: QUESTIONS_BLOCK });
    expect(all('dapti-script-question')).toHaveLength(2);
  });

  it('an engine that builds the form at once: it is theirs, and the script goes on with it', async () => {
    await asked();
    act(() => handle.onFormCreated('f1'));
    await end({ how: 'finished', closing: READY_BLOCK });
    expect(script()).toMatchObject({ step: 'next', data: { formId: 'f1', ready: true } });
    expect(q('dapti-script-publish')).not.toBeNull();
  });

  it('after two turns that failed, "Lo termino después" shows', async () => {
    await asked();
    await end({ how: 'finished' });
    expect(q('dapti-script-later')).toBeNull();
    await click('dapti-script-questions-retry');
    await end({ how: 'refused' });
    await click('dapti-script-later');
    await flush();
    expect(laterAction).toHaveBeenCalledTimes(1);
    expect(laterAction).not.toHaveBeenCalledWith({ declinedOffer: true });
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(script()).toMatchObject({ status: 'done', endedBy: 'later' });
  });
});

describe('the build', () => {
  it('ready: the form, "Publicar" and "Lo termino después"', async () => {
    await building();
    expect(q('dapti-script-after')).toBeNull();
    act(() => handle.onFormCreated('f1'));
    await end({ how: 'finished', closing: READY_BLOCK });
    expect(script()).toMatchObject({ step: 'next', data: { formId: 'f1', ready: true } });
    expect(q('dapti-script-publish')!.textContent).toBe(w.publish);
    expect(q('dapti-script-later')!.textContent).toBe('Lo termino después');
    expect(q('dapti-script-later')!.hasAttribute('data-onboarding-exit')).toBe(true);
  });

  it('the form comes from the stream, else the stored answer, else the block', async () => {
    await building();
    await end({ how: 'recovered', formIds: ['f9'], closing: READY_BLOCK });
    expect(script().data.formId).toBe('f9');
    window.localStorage.clear();
    await building();
    await end({ how: 'finished', closing: READY_BLOCK });
    expect(script().data.formId).toBe('f1');
  });

  it.each([
    ['finished with no ready block', { how: 'finished' }],
    ['stopped', { how: 'stopped' }],
    ['refused', { how: 'refused' }],
    ['with no free messages left', { how: 'finished', gated: true }],
  ] as [string, DaptiScriptTurnEnd][])('%s, and no form: back to the list', async (_name, how) => {
    await building();
    await end(how);
    expect(script()).toMatchObject({ step: 'questions', data: { questions: LIST } });
    expect(q('dapti-script-approve')).not.toBeNull();
  });

  it.each([
    ['finished with no ready block', { how: 'finished' }],
    ['stopped', { how: 'stopped' }],
    ['with no free messages left', { how: 'finished', gated: true }],
  ] as [string, DaptiScriptTurnEnd][])('%s, and half a form: finish it, publish it only with a question, or later', async (_name, how) => {
    await building();
    act(() => handle.onFormCreated('f1'));
    previewFetch.mockResolvedValue(draft({ steps: 0 }));
    await end(how);
    expect(q('dapti-script-finish')!.textContent).toBe('Terminar de armar');
    expect(q('dapti-script-later')).not.toBeNull();
    expect(q('dapti-script-publish')).toBeNull();
    // "Terminar de armar" names the form, so Dapti never makes another.
    await click('dapti-script-finish');
    expect(sent[1]).toEqual({ ...sent[0]!, formId: 'f1' });
    previewFetch.mockResolvedValue(draft({ steps: 2 }));
    await end(how);
    expect(q('dapti-script-publish')).not.toBeNull();
  });

  it('stopped before its form was named: approving again looks for it once, and goes on with that form', async () => {
    await building();
    await end({ how: 'stopped' });
    expect(q('dapti-script-approve')).not.toBeNull();
    expect(findAction).not.toHaveBeenCalled();
    let found!: (id: string | null) => void;
    findAction.mockReturnValue(new Promise((r) => (found = r)));
    await click('dapti-script-approve');
    // Nothing goes out while it looks, and it says what it does.
    expect(sent).toHaveLength(1);
    expect(q('dapti-script-checking')).not.toBeNull();
    const [sentAgo, ws, stoppedAgo] = findAction.mock.calls[0] as [number, string, number];
    expect(ws).toBe(WS);
    expect(sentAgo).toBeGreaterThanOrEqual(stoppedAgo);
    await act(async () => found('f1'));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ ...sent[0]!, formId: 'f1' });
    expect(onForm).toHaveBeenCalledWith('f1');
    expect(script()).toMatchObject({ step: 'build', data: { formId: 'f1' }, turn: { kind: 'build' } });
    expect(findAction).toHaveBeenCalledTimes(1);
  });

  it('stopped with no form made: a plain build goes out once the stop has settled, also after a reload', async () => {
    await building();
    await end({ how: 'stopped' });
    await mount({ arrival: null });
    vi.useFakeTimers();
    await click('dapti-script-approve');
    await act(async () => void (await vi.advanceTimersByTimeAsync(STOPPED_BUILD_TIMING.windowMs)));
    expect(findAction.mock.calls.length).toBeGreaterThan(1);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.formId).toBeUndefined();
    // Long after the stop, one look is enough.
    await act(async () => handle.onTurnEnd({ how: 'stopped' }));
    findAction.mockClear();
    vi.setSystemTime(Date.now() + STOPPED_BUILD_TIMING.windowMs);
    await click('dapti-script-approve');
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(findAction).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(3);
  });

  it('after a reload, while the chat still looks for a lost answer, the list says why its button waits', async () => {
    keep('questions', { buildFailed: true });
    // The chat takes no message while it looks: a tap would do nothing.
    chatBusy = true;
    await mount({ arrival: null, chatRecovering: true });
    expect(q('dapti-script-approve')).toBeNull();
    expect(q('dapti-script-held')!.textContent).toBe(w.waitingReply);
    chatBusy = false;
    await rerender({ arrival: null, chatRecovering: false });
    expect(q('dapti-script-held')).toBeNull();
    await click('dapti-script-approve');
    expect(sent).toHaveLength(1);
  });

  it('approved again right after a stop: the form the stopped build is still saving is found, never a second one', async () => {
    await building();
    await end({ how: 'stopped' });
    vi.useFakeTimers();
    // The stopped turn saves its form a few seconds after the stop.
    findAction.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue('f1');
    await click('dapti-script-approve');
    await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(sent).toHaveLength(1);
    expect(q('dapti-script-checking')).not.toBeNull();
    await act(async () => void (await vi.advanceTimersByTimeAsync(STOPPED_BUILD_TIMING.pollMs * 2)));
    expect(findAction).toHaveBeenCalledTimes(3);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ ...sent[0]!, formId: 'f1' });
    expect(onForm).toHaveBeenCalledWith('f1');
  });

  it('a lost build waits while the draft changes, then goes on when it is whole: never two builds', async () => {
    await building();
    act(() => handle.onFormCreated('f1'));
    act(() => handle.onConversation('c1'));
    await mount({ arrival: null, conversationId: 'c1' });
    vi.useFakeTimers();
    const step = async (ms: number) => void (await act(async () => void (await vi.advanceTimersByTimeAsync(ms))));
    previewFetch.mockResolvedValue(draft({ steps: 0, updatedAt: Date.now() }));
    await act(async () => handle.onTurnEnd({ how: 'lost' }));
    await step(0);
    expect(q('dapti-script-checking')).not.toBeNull();
    expect(q('dapti-script-finish')).toBeNull();
    previewFetch.mockResolvedValue(draft({ steps: 3, updatedAt: Date.now() + 1 }));
    await step(LOST_BUILD_TIMING.pollMs);
    expect(onForm).toHaveBeenCalledWith('f1');
    previewFetch.mockResolvedValue(draft({ steps: 3, ending: true, updatedAt: Date.now() + 2 }));
    await step(LOST_BUILD_TIMING.pollMs);
    expect(script()).toMatchObject({ step: 'next', data: { ready: true } });
    expect(sent).toHaveLength(1);
  });

  it('a lost build that stopped changing for a minute is half built; one Dapti still runs is waited for', async () => {
    await building();
    act(() => handle.onFormCreated('f1'));
    act(() => handle.onConversation('c1'));
    await mount({ arrival: null, conversationId: 'c1' });
    vi.useFakeTimers();
    const step = async (ms: number) => void (await act(async () => void (await vi.advanceTimersByTimeAsync(ms))));
    previewFetch.mockResolvedValue(draft({ steps: 2, updatedAt: Date.now() }));
    runsSpy.mockResolvedValue(true);
    await act(async () => handle.onTurnEnd({ how: 'lost' }));
    await step(LOST_BUILD_TIMING.quietMs * 2);
    expect(q('dapti-script-checking')).not.toBeNull();
    runsSpy.mockResolvedValue(false);
    await step(LOST_BUILD_TIMING.pollMs);
    expect(q('dapti-script-checking')).toBeNull();
    expect(q('dapti-script-finish')).not.toBeNull();
    expect(q('dapti-script-publish')).not.toBeNull();
  });

  it('a build lost before anything named its form finds the one it made, and finishes that one', async () => {
    await building();
    vi.useFakeTimers();
    const step = async (ms: number) => void (await act(async () => void (await vi.advanceTimersByTimeAsync(ms))));
    findAction.mockResolvedValue('f1');
    previewFetch.mockResolvedValue(draft({ steps: 1, updatedAt: Date.now() }));
    await act(async () => handle.onTurnEnd({ how: 'lost' }));
    await step(LOST_BUILD_TIMING.quietMs + LOST_BUILD_TIMING.pollMs);
    expect(findAction).toHaveBeenCalledWith(expect.any(Number), WS);
    expect(script()).toMatchObject({ data: { formId: 'f1' } });
    expect(q('dapti-script-finish')).not.toBeNull();
  });

  it('a message typed while a lost build is looked for leaves a button too', async () => {
    await building();
    act(() => handle.onFormCreated('f1'));
    previewFetch.mockResolvedValue(draft({ steps: 2, updatedAt: Date.now() }));
    await act(async () => handle.onTurnEnd({ how: 'lost' }));
    act(() => void handle.onboardingFor('¿ya quedó?'));
    await end({ how: 'finished' });
    expect(q('dapti-script-finish')).not.toBeNull();
  });

  it('the stages it draws: four, and the tool names when the form came in one write', async () => {
    await building();
    const answer = (writes: string[]): DaptiChatMessage =>
      ({
        id: 'a',
        role: 'assistant',
        text: '',
        status: 'streaming',
        tools: writes.map((name, i) => ({ id: String(i), name, status: 'done' })),
      }) as never;
    const drawn = (m: DaptiChatMessage) => renderToStaticMarkup(<>{handle.scriptedAnswer!.steps(m, sent[0]!.text)}</>);
    const html = drawn(answer(['dforms_create_form', 'dforms_update_form']));
    expect([...html.matchAll(/data-stage="(\w+)" data-status="(\w+)"/g)].map((x) => `${x[1]}:${x[2]}`)).toEqual([
      'cover:done',
      'brand:done',
      'questions:running',
      'ending:pending',
    ]);
    // Any other answer keeps the chat's own steps.
    expect(handle.scriptedAnswer!.steps(answer(['dforms_create_form']), 'otra cosa')).toBeUndefined();
  });

  it('a turn replayed before the hook mounted (the person came back to the home) keeps its form and its end', async () => {
    await building();
    await mount({
      arrival: null,
      childMount: (h) => {
        h.onFormCreated('f1');
        h.onTurnEnd({ how: 'finished', closing: READY_BLOCK });
      },
    });
    expect(script()).toMatchObject({ step: 'next', data: { formId: 'f1' } });
  });

  it('a form deleted elsewhere takes the script back to the list', async () => {
    keep('next', { formId: 'f1', ready: true });
    await mount({ arrival: null });
    act(() => handle.onFormGone('f1'));
    expect(script().step).toBe('questions');
    expect(script().data.formId).toBeUndefined();
    expect(all('dapti-script-question')).toHaveLength(2);
    expect(sent).toHaveLength(0);
  });
});

describe('the preview once the build is over', () => {
  /** A read of the form, as the preview hands it over: a new object each time. */
  const read = (over: { id?: string; steps?: number; ending?: boolean; updatedAt?: number } = {}) =>
    ({ ...draft({ steps: 2, ending: true, ...over }), id: over.id ?? 'f1' }) as never;
  const wait = async (ms: number) => void (await act(async () => void (await vi.advanceTimersByTimeAsync(ms))));
  const shows = () => handle.buildFocus?.key;
  /** The build drew a stage, ended, and its last draft (the whole form) was read after it: the preview on its last screen. */
  async function builtAndOver() {
    await building();
    act(() => handle.onFormCreated('f1'));
    await rerender({ arrival: null, previewForm: read({ steps: 1, ending: false }) });
    await end({ how: 'finished', closing: READY_BLOCK });
    vi.useFakeTimers();
    await rerender({ arrival: null, previewForm: read() });
    expect(shows()).toBe('q0');
  }

  it('untouched, it goes back to the start after the pause, once: later reads of the form never send it back again', async () => {
    await builtAndOver();
    await wait(BUILT_PAUSE_MS - 1);
    expect(shows()).toBe('q0');
    await wait(1);
    expect(shows()).toBe(BUILT_SCREEN);
    const { tick } = handle.buildFocus!;
    // Dapti edits the form later: the preview is the person's.
    await rerender({ arrival: null, previewForm: read({ steps: 3, updatedAt: 2 }) });
    await wait(BUILT_PAUSE_MS * 3);
    expect(handle.buildFocus!.tick).toBe(tick);
  });

  it('another read of the form during the pause does not put it off', async () => {
    await builtAndOver();
    await wait(BUILT_PAUSE_MS - 500);
    await rerender({ arrival: null, previewForm: read({ updatedAt: 2 }) });
    await wait(500);
    expect(shows()).toBe(BUILT_SCREEN);
  });

  it('the person took the preview during the pause (moved in it, a card opened a question): it stays, also after a later edit', async () => {
    await builtAndOver();
    await wait(BUILT_PAUSE_MS - 500);
    act(() => handle.holdPreview());
    await wait(BUILT_PAUSE_MS * 3);
    expect(shows()).toBe('q0');
    await rerender({ arrival: null, previewForm: read({ steps: 3, updatedAt: 2 }) });
    await wait(BUILT_PAUSE_MS * 3);
    expect(shows()).toBe('q0');
  });

  it('the person took the preview while it was being built: its stages still show, and it does not go back to the start', async () => {
    await building();
    act(() => handle.onFormCreated('f1'));
    await rerender({ arrival: null, previewForm: read({ steps: 1, ending: false }) });
    act(() => handle.holdPreview());
    await end({ how: 'finished', closing: READY_BLOCK });
    vi.useFakeTimers();
    await rerender({ arrival: null, previewForm: read() });
    expect(shows()).toBe('q0');
    await wait(BUILT_PAUSE_MS * 3);
    expect(shows()).toBe('q0');
  });

  it('another form in front ends it for good: back on the built one, a later edit does not send it to the start', async () => {
    await builtAndOver();
    await wait(BUILT_PAUSE_MS - 500);
    await rerender({ arrival: null, previewForm: read({ id: 'f2' }) });
    await wait(BUILT_PAUSE_MS * 3);
    expect(shows()).toBe('q0');
    await rerender({ arrival: null, previewForm: read({ steps: 3, updatedAt: 2 }) });
    await wait(BUILT_PAUSE_MS * 3);
    expect(shows()).toBe('q0');
  });
});

describe('the steps never reach Dapti', () => {
  it('everything but the questions and the build is drawn by the page: no stream, no free message', async () => {
    brandAction.mockResolvedValue({ ok: false, kit: null, pageLive: false });
    await mount({ arrival: 'leads' });
    await typeWebsite('acme.co');
    await flush();
    for (const id of ['business', 'sells', 'customers']) await type(`dapti-script-${id}`, 'x');
    await submit('dapti-script-business');
    await click('dapti-script-logo-skip');
    expect(q('dapti-script-brand-confirm')).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
});

/** Every step the person answers, and the mark of it on screen. */
const STEPS: [string, Partial<DaptiScriptData>, string][] = [
  ['website', { website: undefined }, 'dapti-script-website'],
  ['paste', { own: true, website: undefined }, 'dapti-script-paste'],
  ['business', { noWebsite: 'skipped' }, 'dapti-script-business'],
  ['logo', { businessGiven: true, about: { business: 'Autos Ejemplo' } }, 'dapti-script-logo'],
  ['brand', { logo: null }, 'dapti-script-brand-confirm'],
  ['questions', {}, 'dapti-script-approve'],
  ['build', { formId: 'f1', partial: { publishable: false } }, 'dapti-script-finish'],
  ['next', { formId: 'f1', ready: true }, 'dapti-script-publish'],
];

describe('a reload on every step', () => {
  it.each(STEPS)('%s: the same step with everything answered, and nothing sent', async (step, data, mark) => {
    keep(step, data);
    const before = script();
    await mount({ arrival: null });
    await flush();
    expect(q(mark)).not.toBeNull();
    expect(script().step).toBe(step);
    expect(script().data).toMatchObject(before.data);
    expect(sent).toHaveLength(0);
  });

  it('reading: the website is read again', async () => {
    brandAction.mockReturnValue(new Promise(() => {}));
    keep('reading', { website: 'https://acme.co' });
    await mount({ arrival: null });
    expect(q('dapti-script-scanning')!.textContent).toBe('Leyendo la marca de acme.co');
    expect(brandAction).toHaveBeenCalledTimes(1);
  });

  it('what was being typed comes back', async () => {
    await mount({ arrival: 'leads' });
    await type('dapti-script-website', 'acme');
    await mount({ arrival: null });
    expect((q('dapti-script-website') as HTMLInputElement).value).toBe('acme');
    await click('dapti-script-no-website');
    await type('dapti-script-business', 'Autos');
    await mount({ arrival: null });
    expect((q('dapti-script-business') as HTMLInputElement).value).toBe('Autos');
  });

  it('what was being typed outlives the home drawn again, then the next step saved, a message typed and a reload', async () => {
    let kitRead!: (v: unknown) => void;
    kitAction.mockReturnValue(new Promise((r) => (kitRead = r)));
    await mount({ arrival: 'leads' });
    await click('dapti-script-no-website');
    await type('dapti-script-business', 'Autos Ejemplo');
    await type('dapti-script-sells', 'carros usados');
    await rerender({ arrival: 'leads' });
    // The workspace's kit lands behind the field, and is kept with what is in it.
    await act(async () => kitRead({ kit: null, pageLive: false }));
    const typed = { business: 'Autos Ejemplo', sells: 'carros usados' };
    expect(script().data).toMatchObject({ kit: null, drafts: { business: typed } });

    await type('dapti-script-customers', 'familias');
    await rerender({ arrival: 'leads' });
    act(() => void handle.onboardingFor('¿Esto cuánto cuesta?'));
    await end({ how: 'finished' });
    const fields = () => ['business', 'sells', 'customers'].map((id) => (q(`dapti-script-${id}`) as HTMLInputElement).value);
    expect(fields()).toEqual(['Autos Ejemplo', 'carros usados', 'familias']);
    await mount({ arrival: null });
    expect(fields()).toEqual(['Autos Ejemplo', 'carros usados', 'familias']);
  });

  it('a pasted text outlives the home drawn again and a message typed', async () => {
    await mount({ arrival: 'leads' });
    await click('dapti-script-own-questions');
    await type('dapti-script-paste', '¿Qué carro buscas?\n¿Cómo te llamas?');
    await rerender({ arrival: 'leads' });
    act(() => void handle.onboardingFor('¿Esto cuánto cuesta?'));
    await end({ how: 'finished' });
    expect((q('dapti-script-paste') as HTMLTextAreaElement).value).toBe('¿Qué carro buscas?\n¿Cómo te llamas?');
  });

  it('with the questions out: their stored answer is used, and they are not asked again', async () => {
    keep('questions', { questions: undefined }, { conversationId: 'c1', turn: { kind: 'questions', text: w.questionsRequest, at: 1 }, askTexts: [w.questionsRequest] });
    const text = '```dcb-select\nid: dforms-onboarding-questions\nquestion: "q"\nmultiple: true\noptions:\n  - label: "¿Cómo te llamas?"\n```';
    pollSpy.mockResolvedValue({ conversationId: 'c1', reply: { text, formIds: [], tools: [] } });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    expect(all('dapti-script-question')).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it('with the questions out and no answer: the buttons', async () => {
    keep('questions', { questions: undefined }, { turn: { kind: 'questions', text: w.questionsRequest, at: 1 } });
    await mount({ arrival: null });
    await flush();
    expect(q('dapti-script-questions-retry')).not.toBeNull();
    expect(sent).toHaveLength(0);
  });

  it('with the build out: nothing is sent, and what was saved decides', async () => {
    keep('build', { formId: 'f1' }, { turn: { kind: 'build', text: 'x', at: 1 }, buildTexts: ['x'] });
    previewFetch.mockResolvedValue(draft({ steps: 2, ending: true }));
    await mount({ arrival: null });
    await flush();
    expect(script().step).toBe('next');
    expect(sent).toHaveLength(0);
  });
});

describe('two tabs on the same script', () => {
  /** What the other tab stored since: the same script, further along. */
  const elsewhere = (step: string, data: Partial<DaptiScriptData>, over: Partial<DaptiScriptState> = {}) => {
    const s = script();
    storeScript(WS, { ...s, step, trail: [...s.trail, step], data: { ...s.data, ...data }, ...over });
    return script();
  };
  beforeEach(async () => {
    keep('brand', { logo: null, questions: undefined });
    await mount({ arrival: null });
  });

  it('a tab left behind changes nothing and sends nothing: the page is read again', async () => {
    const ahead = elsewhere('next', { questions: LIST, formId: 'f1', ready: true }, { conversationId: 'c1' });
    await click('dapti-script-brand-confirm');
    await flush();
    expect(script()).toEqual(ahead);
    expect(sent).toHaveLength(0);
    expect(saveAction).not.toHaveBeenCalled();
    expect(onMovedOn).toHaveBeenCalled();
  });

  it('what is typed in it, and a script the other tab ended, stay as the other tab left them', async () => {
    const ended = elsewhere('brand', {}, { status: 'done', endedBy: 'later' });
    await type('dapti-script-brand-color', '#ff0000');
    expect(script()).toEqual(ended);
    expect(onMovedOn).toHaveBeenCalled();
  });

  it('a message typed in it goes out as any other, and its end moves nothing', async () => {
    const ahead = elsewhere('questions', { questions: LIST }, { conversationId: 'c1', turn: { kind: 'typed', text: 'hola', at: 1 } });
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Esto cuánto cuesta?')));
    expect(turn).toBeNull();
    act(() => handle.onConversation('c2'));
    await end({ how: 'finished' });
    expect(script()).toEqual(ahead);
    expect(onMovedOn).not.toHaveBeenCalled();
    // A new conversation there does not end the script either.
    act(() => handle.leave());
    expect(script()).toEqual(ahead);
    expect(handle.running).toBe(false);
  });

  it('a tab that is not behind goes on as always', async () => {
    const s = script();
    storeScript(WS, { ...s, data: { ...s.data, drafts: { add: 'x' } } });
    await click('dapti-script-brand-confirm');
    await flush();
    expect(script().step).toBe('questions');
    expect(onMovedOn).not.toHaveBeenCalled();
  });
});

describe('a message typed on every step', () => {
  it.each(STEPS)('%s: Dapti answers, and the same step waits under it with everything answered', async (step, data, mark) => {
    keep(step, data);
    await mount({ arrival: null });
    await flush();
    const before = script().data;
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Esto cuánto cuesta?')));
    expect(turn === null || !('start' in (turn as object))).toBe(true);
    if (step === 'build' || step === 'next') expect(turn).toBeNull();
    else expect(turn).toMatchObject({ flow: 'general', useCase: 'leads' });
    // While Dapti answers, the card steps aside.
    expect(q(mark)).toBeNull();
    act(() => handle.onConversation('c1'));
    previewFetch.mockResolvedValue(draft({ steps: 0 }));
    await end({ how: 'finished' });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    expect(q(mark)).not.toBeNull();
    const { cardOpen: _cardOpen, ...after } = script().data;
    expect(after).toMatchObject(before);
    expect(script()).toMatchObject({ status: 'running', step });
    expect(sent).toHaveLength(0);
  });

  it('the steps answered stay where they were answered, above and below what was typed', async () => {
    await mount({ arrival: 'leads' });
    sent.push({ text: 'hola', onboarding: null });
    act(() => void handle.onboardingFor('hola'));
    await end({ how: 'finished' });
    await click('dapti-script-no-website');
    expect(host!.querySelector('[data-slot="2"]')!.textContent).toContain(w.websiteNone);
    expect(host!.querySelector('[data-slot="0"]')).toBeNull();
  });

  it('with a card of Dapti waiting under the next steps, theirs does not show: never two Publish', async () => {
    keep('next', { formId: 'f1', ready: true });
    await mount({ arrival: null });
    act(() => void handle.onboardingFor('quita la última'));
    await end({ how: 'finished', closing: waitingBlock('```dcb-confirm\ntitle: "¿Publico?"\nconfirm: Publicar\nform_id: f1\n```') });
    expect(q('dapti-script-publish')).toBeNull();
    act(() => void handle.onboardingFor('Publicar'));
    await end({ how: 'finished' });
    expect(q('dapti-script-publish')).not.toBeNull();
  });

  it.each(['share', 'badge', 'connect'] as const)('%s: words already typed before the build get the card Dapti answers with', async (step) => {
    const words = '¿Qué fuentes hay?';
    keep(step, { formId: 'f1', ready: true });
    storeScript(WS, { ...script(), typedTexts: [words, 'otra'] });
    await mount({ arrival: null });
    act(() => void handle.onboardingFor(words));
    const choice = waitingBlock('```dcb-select\nid: fonts\nquestion: "q"\noptions:\n  - label: Inter\n  - label: Poppins\n```');
    await end({ how: 'finished', closing: choice });
    expect(script().data.cardOpen).toBe(true);
    expect(handle.scriptedAnswer!.replaces(choice as never, words)).toBe(false);
    expect(script().typedTexts).toEqual(['otra']);
  });

  it('before the build, a choice of Dapti under what they typed is left out: the step keeps the only card', async () => {
    keep('business', { website: 'https://acme.co', unread: true, brand: null });
    await mount({ arrival: null });
    act(() => void handle.onboardingFor('¿Qué fuentes hay?'));
    const choice = waitingBlock('```dcb-select\nid: fonts\nquestion: "q"\noptions:\n  - label: Inter\n  - label: Poppins\n```');
    expect(handle.scriptedAnswer!.replaces(choice as never, '¿Qué fuentes hay?')).toBe(true);
    expect(handle.scriptedAnswer!.replaces(null, '¿Qué fuentes hay?')).toBe(true);
    await end({ how: 'finished', closing: choice });
    expect(q('dapti-script-sells')).not.toBeNull();
  });

  it('a website corrected in the chat is read, instead of the card of the one that could not be', async () => {
    keep('business', { website: 'https://acme.comacme.co', unread: true, brand: null });
    await mount({ arrival: null });
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('Mi web es acme.co')));
    expect(turn).toMatchObject({ website: 'https://acme.co' });
    brandAction.mockReset();
    brandAction.mockResolvedValue({ ok: true, brand: { primaryColor: '#112233' }, kit: null, pageLive: false });
    await end({ how: 'finished' });
    await flush();
    expect(brandAction).toHaveBeenCalledWith('https://acme.co', WS);
    expect(script()).toMatchObject({ step: 'brand', data: { website: 'https://acme.co' } });
    expect(host!.textContent).not.toContain('acme.comacme.co');
  });

  it('after publishing, a card of Dapti that waits takes the place of the script\'s, which comes back once answered', async () => {
    keep('connect', { formId: 'f1', ready: true, published: { formId: 'f1', url: 'https://x.co/f' } });
    await mount({ arrival: null });
    expect(host!.textContent).toContain(w.after.connectAsk);
    act(() => void handle.onboardingFor('¿A dónde llegan las respuestas?'));
    await end({ how: 'finished', closing: waitingBlock('```dcb-select\nquestion: "¿A dónde?"\noptions:\n  - label: HubSpot\n  - label: Correo\n```') });
    expect(host!.textContent).not.toContain(w.after.connectAsk);
    act(() => void handle.onboardingFor('Correo'));
    await end({ how: 'finished' });
    expect(host!.textContent).toContain(w.after.connectAsk);
  });

  describe('with no form yet, the shell offers its own way out once a turn failed (`turnFailed`)', () => {
    const asked = { kind: 'questions' as const, text: es.script.questionsRequest, at: Date.now() };
    const built = { kind: 'build' as const, text: 'x', at: Date.now() };

    it('not while it is out, nor when it brings the questions', async () => {
      keep('questions', { questions: undefined }, { turn: asked, askTexts: [asked.text] });
      storeInflight(WS, { conversationId: null, question: asked.text, sentAt: asked.at });
      await mount({ arrival: null });
      expect(script().turnFailed).toBeUndefined();
      storeInflight(WS, null);
      await end({ how: 'finished', closing: QUESTIONS_BLOCK });
      expect(script().data.questions).toHaveLength(2);
      expect(script().turnFailed).toBeUndefined();
    });

    it.each([
      ['the proposal failed', 'questions', asked, { how: 'refused' }],
      ['the proposal was stopped', 'questions', asked, { how: 'stopped' }],
      ['there are no free messages left', 'questions', asked, { how: 'finished', gated: true }],
      ['the build failed', 'build', built, { how: 'refused' }],
      ['the build was stopped', 'build', built, { how: 'stopped' }],
      ['what they typed got no answer', 'questions', { kind: 'typed' as const, text: 'hola', at: Date.now() }, { how: 'refused' }],
    ] as const)('%s', async (_why, step, turn, how) => {
      keep(step, turn.kind === 'questions' ? { questions: undefined } : {}, { turn });
      storeInflight(WS, { conversationId: null, question: turn.text, sentAt: turn.at });
      await mount({ arrival: null });
      await end(how);
      expect(script()).toMatchObject({ status: 'running', turnFailed: true });
      // It stays once offered: trying again does not take it away.
      act(() => void handle.onboardingFor('otra cosa'));
      expect(script().turnFailed).toBe(true);
    });

    it('a build that failed with its form saved does not: the form has its own buttons', async () => {
      keep('build', { formId: 'f1' }, { turn: built });
      storeInflight(WS, { conversationId: null, question: built.text, sentAt: built.at });
      previewFetch.mockResolvedValue(draft({ steps: 1 }));
      await mount({ arrival: null });
      await end({ how: 'refused' });
      expect(script().turnFailed).toBeUndefined();
    });
  });
});

describe('the next steps', () => {
  const copied: string[] = [];
  beforeEach(async () => {
    copied.length = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    keep('next', { formId: 'f1', ready: true }, { conversationId: 'c1' });
    previewFetch.mockResolvedValue(draft({ steps: 2, ending: true, live: true }));
    await mount({ arrival: null, conversationId: 'c1' });
  });

  it('"Publicar" publishes and copies the public link', async () => {
    publishAction.mockResolvedValue({ ok: true, live: true });
    await click('dapti-script-publish');
    await flush();
    expect(publishAction).toHaveBeenCalledWith('f1');
    expect(q('dapti-script-link')!.textContent).toMatch(/\/acme\/f\/autos-ejemplo$/);
    expect(copied).toEqual([q('dapti-script-link')!.textContent]);
    expect(onPublished).toHaveBeenCalledWith('f1');
    expect(q('dapti-script-publish')).toBeNull();
    expect(script().data.published).toMatchObject({ formId: 'f1' });
  });

  it('a failed publish says so and keeps the button', async () => {
    publishAction.mockResolvedValue({ ok: false });
    await click('dapti-script-publish');
    await flush();
    expect(q('dapti-script-publish-failed')).not.toBeNull();
    expect(q('dapti-script-publish')).not.toBeNull();
  });

  it('publishing from the card of Dapti counts the same, with the same link', async () => {
    act(() => handle.onFormPublished('other'));
    await flush();
    expect(script().data.published).toBeUndefined();
    act(() => handle.onFormPublished('f1'));
    await flush();
    expect(script().data.published!.url).toMatch(/\/acme\/f\/autos-ejemplo$/);
    expect(q('dapti-script-published')).not.toBeNull();
    expect(captured.find((c) => c.event === 'onboarding_script_published')!.props).toMatchObject({ by: 'dapti' });
  });

  it('a form that is not live is never taken for published', async () => {
    previewFetch.mockResolvedValue(draft({ steps: 2, ending: true }));
    act(() => handle.onFormPublished('f1'));
    await flush();
    expect(script().data.published).toBeUndefined();
  });

  it('"Lo termino después" that was not saved says so and stays', async () => {
    laterAction.mockResolvedValue({ ok: false });
    await click('dapti-script-later');
    await flush();
    expect(q('dapti-script-later-failed')!.textContent).toBe(w.laterFailed);
    expect(script().status).toBe('running');
    expect(onExit).not.toHaveBeenCalled();
  });

  it('"Usar otro formato" opens the format card, and a pick goes to Dapti', async () => {
    await click('dapti-script-other-format');
    expect(script().data.panel).toBe('layout');
    const option = [...host!.querySelectorAll('button')].find((b) => b.textContent!.includes(es.choice.layoutVertical))!;
    await act(async () => option.click());
    expect(sent).toEqual([{ text: w.layoutVerticalMessage, onboarding: null }]);
  });
});

describe('after publishing: confetti, where to share it, the badge and the connections', () => {
  const a = w.after;
  const URL_ = 'http://localhost:3000/acme/f/autos-ejemplo';
  const copied: string[] = [];
  let reducedMotion = false;
  const PUBLISHED = { formId: 'f1', ready: true, published: { formId: 'f1', url: URL_ } };
  beforeEach(() => {
    copied.length = 0;
    reducedMotion = false;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('reduce') ? reducedMotion : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    window.matchMedia = globalThis.matchMedia;
    previewFetch.mockResolvedValue(draft({ steps: 2, ending: true, live: true }));
  });
  const tab = async (name: 'link' | 'embed' | 'qr') => click(`dapti-after-tab-${name}`);

  it('"Publicar" celebrates with confetti and a short line, then asks where it goes, with no message to Dapti', async () => {
    keep('next', { formId: 'f1', ready: true }, { conversationId: 'c1' });
    celebrateAction.mockResolvedValue({ celebrate: true });
    publishAction.mockResolvedValue({ ok: true, live: true });
    await mount({ arrival: null, conversationId: 'c1' });
    await click('dapti-script-publish');
    await flush();
    expect(script()).toMatchObject({ status: 'running', step: 'share' });
    expect(celebrateAction).toHaveBeenCalledTimes(1);
    expect(script().data.celebrated).toBe(true);
    expect(q('dapti-confetti')).not.toBeNull();
    expect(q('dapti-after-celebrate')!.textContent).toBe(a.celebrate);
    expect(host!.textContent).toContain(a.shareAsk);
    expect(q('dapti-script-link')!.textContent).toBe(URL_);
    expect(sent).toHaveLength(0);
  });

  it('with reduced motion, only the line: no confetti at all', async () => {
    reducedMotion = true;
    keep('next', PUBLISHED, { conversationId: 'c1' });
    celebrateAction.mockResolvedValue({ celebrate: true });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    expect(script().step).toBe('share');
    expect(q('dapti-confetti')).toBeNull();
    expect(q('dapti-after-celebrate')!.textContent).toBe(a.celebrate);
  });

  it('a reload in the middle never celebrates again: the claim is asked once, and the server has the last word', async () => {
    keep('share', { ...PUBLISHED, celebrated: true }, { conversationId: 'c1', trail: ['website', 'build', 'next', 'share'] });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    expect(celebrateAction).not.toHaveBeenCalled();
    expect(q('dapti-confetti')).toBeNull();
    // Reloaded before its answer was kept: the server says it was claimed already.
    keep('share', PUBLISHED, { conversationId: 'c1', trail: ['website', 'build', 'next', 'share'] });
    celebrateAction.mockResolvedValue({ celebrate: false });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    expect(celebrateAction).toHaveBeenCalledTimes(1);
    expect(q('dapti-confetti')).toBeNull();
    expect(script().data.celebrated).toBe(false);
  });

  it('publishing from the card of Dapti leads to the same steps', async () => {
    keep('next', { formId: 'f1', ready: true }, { conversationId: 'c1' });
    celebrateAction.mockResolvedValue({ celebrate: true });
    await mount({ arrival: null, conversationId: 'c1' });
    act(() => handle.onFormPublished('f1'));
    await flush();
    expect(script().step).toBe('share');
    expect(q('dapti-confetti')).not.toBeNull();
  });

  it('back from publishing in the builder (the preview\'s link), the page finds the form live and goes on the same way', async () => {
    keep('next', { formId: 'f1', ready: true }, { conversationId: 'c1' });
    await mount({ arrival: null, conversationId: 'c1', hasLiveForm: true });
    await flush();
    expect(script().data.published).toMatchObject({ formId: 'f1', url: URL_ });
    expect(script().step).toBe('share');
    expect(captured.find((c) => c.event === 'onboarding_script_published')!.props).toMatchObject({ by: 'builder' });
    expect(captured.find((c) => c.event === 'onb_published')!.props).toMatchObject({ by: 'builder' });
    expect(celebrateAction).toHaveBeenCalledTimes(1);
  });

  it('the embed code is copied in the chat, and opens the published form', async () => {
    keep('next', PUBLISHED, { conversationId: 'c1' });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    await tab('embed');
    const code = q('dapti-after-embed-code')!.textContent!;
    expect(code).toContain(`src="${URL_}?embed=1"`);
    expect(code).toContain('title="Autos Ejemplo"');
    await click('dapti-after-embed-copy');
    expect(copied).toEqual([code]);
    expect(q('dapti-after-embed-copy')!.textContent).toBe(a.embedCopied);
    expect(captured.find((c) => c.event === 'onboarding_script_shared')!.props).toMatchObject({ via: 'embed' });
  });

  it('the embed code copied before the form name is read still names its frame', async () => {
    previewFetch.mockReturnValue(new Promise(() => {}));
    keep('share', PUBLISHED, { conversationId: 'c1', trail: ['website', 'build', 'next', 'share'] });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    await tab('embed');
    await click('dapti-after-embed-copy');
    expect(copied[0]).toContain('title="Autos ejemplo"');
  });

  it('the QR encodes the public link and downloads in the chat, as PNG or SVG', async () => {
    keep('next', PUBLISHED, { conversationId: 'c1' });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    await tab('qr');
    // The builder's own generator, on exactly the published link.
    expect(q('dapti-after-qr')!.getAttribute('src')).toBe(svgDataUrl(qrSvg(URL_, QR_EXPORT_PX, { logo: IS_DAPTA_BRAND })));
    expect(q('dapti-after-qr')!.getAttribute('alt')).toBe(a.qrAlt);
    await click('dapti-after-qr-png');
    await flush();
    expect(saveBlobSpy).toHaveBeenCalledWith(expect.any(Blob), 'autos-ejemplo-qr.png');
    await click('dapti-after-qr-svg');
    expect(saveBlobSpy).toHaveBeenLastCalledWith(expect.any(Blob), 'autos-ejemplo-qr.svg');
  });

  it('the badge step offers the referral link, ready to copy, with the progress', async () => {
    keep('next', PUBLISHED, { conversationId: 'c1' });
    await mount({ arrival: null, conversationId: 'c1', badgeOffer: { link: 'https://forms.example.com/r/abc', count: 2, goal: 5 } });
    await flush();
    await click('dapti-after-skip');
    expect(script().step).toBe('badge');
    expect(q('dapti-after-badge-title')!.textContent).toBe('Quita el badge invitando a 5 amigos');
    expect(q('dapti-after-badge-progress')!.textContent).toBe('2 de 5 amigos');
    expect((q('referral-link') as HTMLInputElement).value).toBe('https://forms.example.com/r/abc');
    await click('referral-copy');
    expect(copied).toEqual(['https://forms.example.com/r/abc']);
  });

  it('each connection opens the exact screen of that form', async () => {
    keep('next', PUBLISHED, { conversationId: 'c1' });
    await mount({ arrival: null, conversationId: 'c1' });
    await flush();
    await click('dapti-after-skip');
    expect(script().step).toBe('connect');
    expect(q('dapti-after-connect-crm')!.getAttribute('href')).toBe('/admin/forms/f1/edit?tab=connect&focus=crm');
    expect(q('dapti-after-connect-email')!.getAttribute('href')).toBe('/admin/forms/f1/edit?tab=connect&focus=emails');
    expect(q('dapti-after-connect-calendar')!.getAttribute('href')).toBe('/admin/integrations?focus=calendar');
  });

  it('skipping the three steps leaves the person in the chat, the script over and the page read again for its menu', async () => {
    keep('next', PUBLISHED, { conversationId: 'c1', firstTurnAt: 1 });
    await mount({ arrival: null, conversationId: 'c1', badgeOffer: { link: 'https://forms.example.com/r/abc', count: 0, goal: 5 } });
    await flush();
    for (const step of ['share', 'badge', 'connect']) {
      expect(script().step).toBe(step);
      await click('dapti-after-skip');
    }
    expect(script()).toMatchObject({ status: 'done', endedBy: 'finished' });
    expect(handle.running).toBe(false);
    expect(handle.after).toBeNull();
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(0);
    // What was said stays in the conversation: the celebration and the link.
    expect(q('dapti-after-celebrate')).not.toBeNull();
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
    act(() => handle.onTurnEnd({ how: 'finished' }));
    expect(readScript(WS)).toMatchObject({ step: 'offer', data: { recsTurn: 'done' } });
    // Once, under the recommendations (never above the conversation).
    expect(host!.querySelectorAll('[data-testid="dapti-recursos-offer"]')).toHaveLength(1);
    expect(q('dapti-script-after')!.querySelector('[data-testid="dapti-recursos-offer"]')).not.toBeNull();
    expect(q('dapti-script-before')!.querySelector('[data-testid="dapti-recursos-offer"]')).toBeNull();
    expect(q('dapti-recursos-offer')!.textContent).toBe(r.offerLeads);
    expect(ofKind('onb_recursos_offer_shown')[0]!.props).toMatchObject({ offer: 'leads' });
    // Sent once: nothing sends it again.
    expect(sent).toHaveLength(1);
    // The recommendations started the script's conversation: its steps stay in it.
    act(() => handle.onConversation('conv-recs'));
    expect(readScript(WS)!.conversationId).toBe('conv-recs');
  });

  it('after the recommendations, a form taken goes on with the steps that build it, under them', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onTurnEnd({ how: 'finished' }));
    await click('dapti-recursos-accept');
    expect(q('dapti-script-between')!.textContent).toContain(r.offerYes);
    expect(q('dapti-script-after')!.textContent).toContain(w.websiteAsk);
    expect(sent).toHaveLength(1);
  });

  it('a recommendations turn that did not finish still moves on to the offer', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onTurnEnd({ how: 'stopped' }));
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

  it('a question typed at the offer after the recommendations carries the guide, and the offer waits under the answer', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onTurnEnd({ how: 'finished' }));
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Y la guía de Meta Ads de qué trata?')));
    expect(turn).toEqual({ flow: 'recursos', useCase: 'leads', guide: 'hook-de-dolor' });
    act(() => handle.onTurnEnd({ how: 'finished' }));
    expect(q('dapti-recursos-accept')).not.toBeNull();
  });

  it('"No, thanks" after the recommendations: the next message in that conversation carries the guide', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-yes');
    act(() => handle.onConversation('conv-recs'));
    act(() => handle.onTurnEnd({ how: 'finished' }));
    await mount({ arrival: null, conversationId: 'conv-recs' });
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

  it('a form taken asks for the website as the general script does, then both turns carry the guide', async () => {
    await mount({ arrival: recursos({ useCase: 'feedback' }, { offer: 'feedback' }) });
    await click('dapti-recursos-recs-no');
    expect(q('dapti-recursos-offer')!.textContent).toBe(r.offerFeedback);
    await click('dapti-recursos-accept');
    expect(ofKind('onb_recursos_offer_accepted')).toHaveLength(1);
    expect(ofKind('onb_recursos_offer_accepted')[0]!.props).toMatchObject({ offer: 'feedback', guide: 'hook-de-dolor' });
    brandAction.mockResolvedValue({ ok: true, brand: { primaryColor: '#123456' }, kit: null, pageLive: false });
    await typeWebsite('acme.co');
    await flush();
    await click('dapti-script-brand-confirm');
    await flush();
    const known = { flow: 'recursos', website: 'https://acme.co', brand: 'applied', guide: 'hook-de-dolor' };
    expect(sent[0]!.onboarding).toEqual({ ...known, useCase: 'feedback', step: 'questions' });
    await end({ how: 'finished', closing: QUESTIONS_BLOCK });
    await click('dapti-script-approve');
    expect(sent[1]!.onboarding).toEqual({ ...known, start: 'feedback', questions: 2 });
  });

  it('with a form published already: the guide and the recommendations, never the offer', async () => {
    await mount({ arrival: recursos({ noOffer: true }) });
    expect(q('dapti-recursos-guide-title')).not.toBeNull();
    await click('dapti-recursos-recs-yes');
    act(() => handle.onTurnEnd({ how: 'finished' }));
    expect(q('dapti-recursos-offer')).toBeNull();
    expect(script()).toMatchObject({ status: 'done', endedBy: 'finished' });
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

  it('a form taken opens the website step with what is known already: the company domain comes written', async () => {
    await mount({ arrival: { ...recursos(), domain: 'acme.co' } });
    await click('dapti-recursos-recs-no');
    await click('dapti-recursos-accept');
    expect(script().step).toBe('website');
    expect((q('dapti-script-website') as HTMLInputElement).value).toBe('acme.co');
    expect(brandAction).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });

  it('"No, thanks" gives the whole menu back: the guided onboarding ends, and the offer never comes again', async () => {
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    await click('dapti-recursos-decline');
    await flush();
    expect(q('dapti-recursos-declined')).not.toBeNull();
    expect(laterAction).toHaveBeenCalledTimes(1);
    // Stored as a "No, thanks", not only as the end: "Lo termino después" keeps the offer of a guide.
    expect(laterAction).toHaveBeenCalledWith({ declinedOffer: true });
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(ofKind('onb_recursos_offer_declined')).toHaveLength(1);
    expect(script()).toMatchObject({ status: 'done', endedBy: 'finished' });
    // A reload, or the same arrival again, draws no offer to answer.
    await mount({ arrival: null });
    expect(q('dapti-recursos-accept')).toBeNull();
    await mount({ arrival: recursos() });
    expect(q('dapti-recursos-accept')).toBeNull();
    expect(q('dapti-recursos-decline')).toBeNull();
    expect(laterAction).toHaveBeenCalledTimes(1);
  });

  it('"No, thanks" that could not end the guided onboarding still says goodbye, and leaves the shell its own way out', async () => {
    laterAction.mockResolvedValue({ ok: false });
    await mount({ arrival: recursos() });
    await click('dapti-recursos-recs-no');
    await click('dapti-recursos-decline');
    await flush();
    expect(q('dapti-recursos-declined')).not.toBeNull();
    expect(onExit).not.toHaveBeenCalled();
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

  it('a message typed on the guide goes with the guide and the use case; the guide stays, its question waits', async () => {
    await mount({ arrival: recursos({ useCase: 'event' }) });
    let turn: DaptiOnboardingTurn | null = null;
    act(() => void (turn = handle.onboardingFor('¿Qué guía me sirve para Meta?')));
    expect(turn).toEqual({ flow: 'recursos', useCase: 'event', guide: 'hook-de-dolor' });
    expect(q('dapti-recursos-guide-title')).not.toBeNull();
    expect(q('dapti-recursos-recs-yes')).toBeNull();
    act(() => handle.onTurnEnd({ how: 'finished' }));
    expect(script()).toMatchObject({ status: 'running', step: 'guide' });
    expect(q('dapti-recursos-recs-yes')).not.toBeNull();
    expect(all('dapti-recursos-guide-title')).toHaveLength(1);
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

describe('the onboarding funnel: one event per step, once per journey', () => {
  const funnel = () => captured.filter((c) => c.event.startsWith('onb_') && !c.event.startsWith('onb_recursos_'));
  const count = (event: string) => captured.filter((c) => c.event === event).length;
  const TYPED = ['acme.co', 'acme', '¿Cuándo puedes venir?', 'Autos Ejemplo', 'carros usados', 'familias', 'https://forms.example.com/r/abc', 'autos-ejemplo'];
  /** No property of a funnel event can be words, a link or an email: only closed tokens, booleans and counts. */
  const assertPrivate = () => {
    for (const { event, props } of funnel()) {
      for (const [key, value] of Object.entries(props)) {
        expect(['string', 'number', 'boolean'], `${event}.${key}`).toContain(typeof value);
        if (typeof value !== 'string') continue;
        expect(value, `${event}.${key}`).not.toMatch(/https?:\/\/|www\.|\.[a-z]{2,}(\/|$)|@|\s/i);
        for (const text of TYPED) expect(value.toLowerCase(), `${event}.${key}`).not.toContain(text.toLowerCase());
      }
      expect(Object.keys(props).sort(), event).toEqual(expect.arrayContaining(['device', 'is_staff', 'locale', 'path', 'use_case']));
    }
  };
  const copied: string[] = [];
  const noNavigation = (e: Event) => e.preventDefault();
  beforeEach(() => {
    copied.length = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    window.matchMedia = globalThis.matchMedia;
    document.addEventListener('click', noNavigation, true);
  });
  afterEach(() => document.removeEventListener('click', noNavigation, true));

  it('a whole journey on the general path, a reload included, sends each step once with closed properties only', async () => {
    const badgeOffer = { link: 'https://forms.example.com/r/abc', count: 0, goal: 5 };
    const props = { arrival: 'leads' as const, device: 'mobile' as const, badgeOffer, conversationId: null };
    brandAction.mockResolvedValue({ ok: true, brand: { siteName: 'Acme', logo: 'https://acme.co/logo.png', primaryColor: '#0B7285' }, kit: null, pageLive: false });
    await mount(props);
    expect(funnel().map((c) => c.event)).toEqual(['onb_website_asked']);
    expect(funnel()[0]!.props).toEqual({ device: 'mobile', locale: 'es', path: 'general', use_case: 'leads', is_staff: false });

    await type('dapti-script-website', 'no es una web');
    await submit('dapti-script-website');
    expect(count('onb_website_answered')).toBe(0);
    await typeWebsite('acme.co');
    await flush();
    await click('dapti-script-brand-confirm');
    await flush();
    await end({ how: 'finished', closing: QUESTIONS_BLOCK });
    await click('dapti-script-add-question');
    await type('dapti-script-question-new', '¿Cuándo puedes venir?');
    await submit('dapti-script-question-new');
    await click('dapti-script-approve');
    act(() => handle.onFormCreated('f1'));
    await end({ how: 'finished', closing: READY_BLOCK });
    expect(count('onb_form_seen')).toBe(0);
    await rerender({ ...props, formOnScreen: 'f1' });
    previewFetch.mockResolvedValue(draft({ steps: 2, ending: true, live: true }));
    publishAction.mockResolvedValue({ ok: true, live: true });
    await click('dapti-script-publish');
    await flush();
    expect(script().step).toBe('share');
    await click('dapti-script-copy');
    await flush();
    await click('dapti-after-skip');
    await click('referral-copy');
    await flush();
    await click('dapti-after-skip');
    await click('dapti-after-connect-crm');

    // The page loaded again: the same steps, the same taps, nothing sent twice.
    await mount({ ...props, arrival: null, formOnScreen: 'f1' });
    await flush();
    await click('dapti-after-connect-email');
    await mount({ ...props, formOnScreen: 'f1' });

    expect(funnel().map((c) => c.event)).toEqual([
      'onb_website_asked',
      'onb_website_answered',
      'onb_brand_confirmed',
      'onb_question_added',
      'onb_questions_approved',
      'onb_form_ready',
      'onb_form_seen',
      'onb_published',
      'onb_place_chosen',
      'onb_invite_copied',
      'onb_connection_opened',
    ]);
    const of = (event: string) => funnel().find((c) => c.event === event)!.props;
    expect(of('onb_website_answered')).toMatchObject({ answer: 'valid' });
    expect(of('onb_brand_confirmed')).toMatchObject({ choice: 'confirmed', applied: true });
    expect(of('onb_question_added')).toMatchObject({ count: 3 });
    expect(of('onb_questions_approved')).toMatchObject({ count: 3, own: 1 });
    expect(of('onb_published')).toMatchObject({ by: 'script' });
    expect(of('onb_place_chosen')).toMatchObject({ place: 'link' });
    expect(of('onb_connection_opened')).toMatchObject({ kind: 'crm' });
    assertPrivate();
  });

  it('no website, the business and "Lo termino después", on a desktop in English, for the team', async () => {
    const props = { arrival: 'feedback' as const, device: 'desktop' as const, locale: 'en', staff: true };
    await mount(props);
    await click('dapti-script-no-website');
    await type('dapti-script-business', 'Autos Ejemplo');
    await type('dapti-script-sells', 'carros usados');
    await type('dapti-script-customers', 'familias');
    await submit('dapti-script-customers');
    await click('dapti-script-logo-skip');
    await flush();
    const brand = funnel().map((c) => c.event);
    expect(brand).toEqual(['onb_website_asked', 'onb_website_answered', 'onb_business_answered']);
    expect(funnel()[1]!.props).toMatchObject({ answer: 'none' });
    expect(funnel()[2]!.props).toEqual({ device: 'desktop', locale: 'en', path: 'general', use_case: 'feedback', is_staff: true, skipped: false });

    captured.length = 0;
    keep('next', { formId: 'f1', ready: true });
    await mount({ ...props, arrival: null });
    await click('dapti-script-later');
    await flush();
    expect(funnel().map((c) => c.event)).toEqual(['onb_later']);
    expect(funnel()[0]!.props).toMatchObject({ step: 'next' });
    assertPrivate();
  });

  it('a social profile and their own questions are answers of their own kind', async () => {
    await mount({ arrival: 'leads', device: 'mobile' });
    await typeWebsite('instagram.com/acme');
    expect(funnel().find((c) => c.event === 'onb_website_answered')!.props).toMatchObject({ answer: 'social' });
    window.localStorage.clear();
    captured.length = 0;
    await mount({ arrival: 'leads', device: 'mobile' });
    await click('dapti-script-own-questions');
    expect(funnel().find((c) => c.event === 'onb_website_answered')!.props).toMatchObject({ answer: 'own' });
    assertPrivate();
  });

  it('a brand they change says so', async () => {
    brandAction.mockResolvedValue({ ok: true, brand: { primaryColor: '#0B7285' }, kit: null, pageLive: false });
    await mount({ arrival: 'leads', device: 'desktop' });
    await typeWebsite('acme.co');
    await flush();
    await type('dapti-script-brand-color', '#ff0000');
    await click('dapti-script-brand-confirm');
    await flush();
    expect(funnel().find((c) => c.event === 'onb_brand_confirmed')!.props).toMatchObject({ choice: 'changed' });
  });

  it('the guide path: the website is asked once the offer is taken, marked as the guide path', async () => {
    const arrival: DaptiScriptArrival = {
      flow: 'recursos',
      useCase: 'leads',
      recursos: {
        guide: 'hook-de-dolor',
        useCase: 'leads',
        pdf: false,
        context: { guide: { slug: 'hook-de-dolor', title: 'T', summary: 'S', category: 'ads', locale: 'es' }, recs: [], handle: null, name: null, offer: 'leads' },
      },
    };
    await mount({ arrival, device: 'mobile' });
    expect(funnel()).toHaveLength(0);
    await click('dapti-recursos-accept');
    expect(funnel().map((c) => c.event)).toEqual(['onb_website_asked']);
    expect(funnel()[0]!.props).toEqual({ device: 'mobile', locale: 'es', path: 'guide', use_case: 'leads', is_staff: false });
    await mount({ arrival, device: 'mobile' });
    expect(count('onb_website_asked')).toBe(1);
  });

  it('Dapti publishing it, or the builder, counts as published once', async () => {
    keep('next', { formId: 'f1', ready: true }, { conversationId: 'c1' });
    previewFetch.mockResolvedValue(draft({ steps: 2, ending: true, live: true }));
    await mount({ arrival: null, conversationId: 'c1' });
    act(() => handle.onFormPublished('f1'));
    await flush();
    await mount({ arrival: null, conversationId: 'c1', hasLiveForm: true });
    await flush();
    expect(count('onb_published')).toBe(1);
    expect(funnel().find((c) => c.event === 'onb_published')!.props).toMatchObject({ by: 'dapti' });
  });
});
