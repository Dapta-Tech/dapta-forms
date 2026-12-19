// @vitest-environment happy-dom
/**
 * The phone's home with a form in it: the person reaches the form with one
 * tap, the page never changes the tab by itself, and the browser's back closes
 * the preview.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { sseText, USAGE_FREE, type SseFrame } from '@/lib/dapti/fixtures';
import { resetHomeSnapshotsForTests } from '@/lib/dapti/home-snapshot';
import { resetLiveTurnsForTests } from '@/lib/dapti/live-turn';
import { DAPTI_RECOVERY_TIMING } from '@/lib/dapti/recovery';
import { scriptKey, startScript, storeScript } from '@/lib/dapti/script';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';
import { resetRailAutoCollapseForTests } from '@/lib/rail-auto-collapse';
import { DaptiHome } from './dapti-home';
import type { DaptiScriptArrival } from './dapti-script';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));

const messages = getMessages('es').admin;
/** Arriving from the wizard. */
const ARRIVAL: DaptiScriptArrival = { flow: 'general', useCase: 'leads' };
const form = (id: string, name: string, config: unknown) => ({ id, name, slug: id, config, hasDraft: true, updatedAt: 1 });
const FORMS: Record<string, unknown> = {
  // Question 3 changes over what is published.
  frm_5: {
    ...form('frm_5', 'Registro', { version: 1, steps: [1, 2, 3, 4].map((n) => ({ key: `s${n}`, type: 'text', question: n === 3 ? 'Nueva' : `P${n}` })) }),
    liveConfig: { version: 1, steps: [1, 2, 3, 4].map((n) => ({ key: `s${n}`, type: 'text', question: `P${n}` })) },
  },
  // Question 3 changes, and only shows for one answer.
  frm_6: {
    ...form('frm_6', 'Con lógica', { version: 1, steps: [1, 2, 3, 4].map((n) => ({ key: `s${n}`, type: 'text', question: n === 3 ? 'Nueva' : `P${n}`, ...(n === 3 ? { showWhen: { field: 's1', values: ['x'] } } : {}) })) }),
    liveConfig: { version: 1, steps: [1, 2, 3, 4].map((n) => ({ key: `s${n}`, type: 'text', question: `P${n}`, ...(n === 3 ? { showWhen: { field: 's1', values: ['x'] } } : {}) })) },
  },
  // Three questions and the result's screen.
  frm_7: form('frm_7', 'Con resultado', { version: 1, steps: [...[1, 2, 3].map((n) => ({ key: `s${n}`, type: 'text', question: `P${n}` })), { key: 'r', type: 'reveal' }] }),
  frm_1: form('frm_1', 'Leads Q1', { version: 1, steps: [{ key: 'a', type: 'text', question: 'Uno' }] }),
  frm_2: form('frm_2', 'Leads Q2', { version: 1, steps: [{ key: 'a', type: 'text', question: 'Dos' }] }),
};

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let narrow = true;
/** What listens to the width: a turn of the phone tells them. */
const widthListeners = new Set<() => void>();
async function turnPhone(phone: boolean) {
  narrow = phone;
  await act(async () => widthListeners.forEach((fn) => fn()));
  await settle();
}
let streams: (Response | Promise<Response>)[] = [];
/** The conversation as Dapti keeps it, and what its read waits for. */
let stored: unknown[] = [];
let storedHeld: Promise<void> | null = null;
const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const sse = (frames: SseFrame[]) => new Response(sseText(frames), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const turn = (tool: string, data: Record<string, unknown>): SseFrame[] => [
  USAGE_FREE,
  { data: { type: 'tool_started', conversation_id: 'conv-1', data: { tool } } },
  { data: { type: 'tool_result', data: { tool, success: true, ...data } } },
  { data: { type: 'final_response', conversation_id: 'conv-1', content: 'Listo.' } },
  { data: { type: 'done' } },
];
const writes = () => sse(turn('dforms_update_form', { input: { form_id: 'frm_1' } }));

const q = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const qa = (id: string) => [...host!.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)];
/** The onboarding script kept on its list of questions: one tap from the build. */
function onTheList() {
  const kept = startScript(GENERAL_SCRIPT, { start: 'leads', website: null, kit: null, questions: [{ label: '¿Cómo te llamas?' }] });
  storeScript('acme', { ...kept, step: 'questions', trail: ['website', 'questions'] });
}
const tab = () => q('dapti-home')!.getAttribute('data-tab');
const tap = (id: string) => act(async () => q(id)!.click());
async function settle() {
  for (let i = 0; i < 8; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}
async function mount(arrival: DaptiScriptArrival | null = null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await draw(arrival);
}
/** Mounted already, it is the page the server sends again (`router.refresh`). */
async function draw(arrival: DaptiScriptArrival | null = null) {
  await act(async () =>
    root!.render(
      <DaptiHome
        m={messages.home.dapti}
        home={messages.home.daptiHome}
        previewM={messages.editor.preview}
        builderHref="/admin/forms"
        daptaUrl={null}
        accountId="acme"
        accountCode="acme-code"
        locale="es"
        timeZone="UTC"
        showAttribution
        analytics={{ signupCohort: null, firstForm: true, fromOnboarding: Boolean(arrival) }}
        onboardingArrival={arrival}
      />,
    ),
  );
  await settle();
}
async function type(id: string, text: string) {
  const input = q(id) as HTMLInputElement | HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function ask(text: string) {
  await type('dapti-input', text);
  await tap('dapti-send');
  await settle();
}
const lastBody = () => JSON.parse(String(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream').at(-1)![1].body)) as Record<string, unknown>;

beforeEach(() => {
  narrow = true;
  streams = [];
  stored = [];
  storedHeld = null;
  sessionStorage.clear();
  localStorage.removeItem(scriptKey('acme'));
  resetHomeSnapshotsForTests();
  resetLiveTurnsForTests();
  resetRailAutoCollapseForTests();
  window.history.replaceState(null, '', '/admin');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  widthListeners.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query.includes('reduce') ? true : narrow;
    },
    media: query,
    addEventListener: (_type: string, fn: () => void) => widthListeners.add(fn),
    removeEventListener: (_type: string, fn: () => void) => widthListeners.delete(fn),
  }));
  window.matchMedia = globalThis.matchMedia;
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/dapti/stream') return streams.shift() ?? json({ error: 'x' }, 502);
    if (url === '/api/dapti/conversations/conv-1') {
      await storedHeld;
      return json({ conversationId: 'conv-1', messages: stored });
    }
    const found = FORMS[/^\/api\/dapti\/forms\/(.+)$/.exec(url)?.[1] ?? ''];
    return found ? json(found) : json({ error: 'NOT_FOUND' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  resetLiveTurnsForTests();
  localStorage.removeItem(scriptKey('acme'));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the form is one tap away', () => {
  it('a turn that wrote a form leaves its card in the chat, and one tap opens the preview', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    expect(tab()).toBe('chat');
    const card = q('dapti-form-card-frame')!;
    expect(card.textContent).toContain('Leads Q1');
    expect(card.textContent).toContain('1 pregunta');
    expect(card.textContent).toContain(messages.home.daptiHome.viewForm);
    expect(q('dapti-log')!.contains(card)).toBe(true);
    await tap('dapti-form-card');
    expect(tab()).toBe('preview');
  });

  it('counts the questions, not the screen of the result', async () => {
    streams.push(sse(turn('dforms_update_form', { input: { form_id: 'frm_7' } })));
    await mount();
    await ask('Crea el form');
    expect(q('dapti-form-card-frame')!.textContent).toContain('3 preguntas');
  });

  it('keeps one card, on the last answer that changed the form', async () => {
    streams.push(writes(), sse(turn('dforms_list_forms', {})), writes());
    await mount();
    await ask('Crea el form');
    await ask('¿Cuántos forms tengo?');
    const answers = () => qa('dapti-assistant-message');
    expect(qa('dapti-form-card')).toHaveLength(1);
    expect(answers()[0]!.contains(q('dapti-form-card'))).toBe(true);
    await ask('Cambia el título');
    expect(qa('dapti-form-card')).toHaveLength(1);
    expect(answers()[2]!.contains(q('dapti-form-card'))).toBe(true);
  });

  it('brings back a form the person closed', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    await tap('dapti-tab-preview');
    const more = q('dapti-preview-more')!;
    more.getBoundingClientRect = () => new DOMRect(330, 8, 32, 44);
    await act(async () => more.click());
    await act(async () => document.querySelector<HTMLElement>('[data-testid="dapti-preview-close"]')!.click());
    expect(q('dapti-preview')).toBeNull();
    await tap('dapti-form-card');
    await settle();
    expect(tab()).toBe('preview');
  });

  it('the form the onboarding builds has its card under the answer that built it', async () => {
    onTheList();
    streams.push(writes());
    await mount();
    await tap('dapti-script-approve');
    await settle();
    expect(tab()).toBe('chat');
    expect(q('dapti-assistant-message')!.contains(q('dapti-form-card'))).toBe(true);
    await tap('dapti-form-card');
    expect(tab()).toBe('preview');
  });

  it('draws no card on a desktop, where the form is beside the chat', async () => {
    narrow = false;
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    expect(q('dapti-preview')).not.toBeNull();
    expect(q('dapti-form-card')).toBeNull();
  });
});

describe('the publish card opens the form', () => {
  const card = (id = 'frm_5') =>
    sse([
      USAGE_FREE,
      { data: { type: 'tool_started', conversation_id: 'conv-1', data: { tool: 'dforms_update_form' } } },
      { data: { type: 'tool_result', data: { tool: 'dforms_update_form', success: true, input: { form_id: id } } } },
      { data: { type: 'final_response', conversation_id: 'conv-1', content: 'Listo.\n\n```dcb-confirm\ntitle: "Publicar los cambios"\nconfirm: Publicar\ncancel: Descartar cambios\n```' } },
      { data: { type: 'done' } },
    ]);
  const position = () => q('preview-position')!.textContent;

  it('on a phone, in the Preview tab, on the question that changed', async () => {
    streams.push(card());
    await mount();
    await ask('Cambia la tres');
    expect(tab()).toBe('chat');
    await tap('dapti-publish-open');
    await settle();
    expect(tab()).toBe('preview');
    expect(position()).toContain('3');
    // The keyboard goes with it: its tab hid the button that had the focus.
    expect(document.activeElement).toBe(q('dapti-preview'));
    // Nothing was published.
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream')).toHaveLength(1);
  });

  it('on a desktop, back on that question and back in sight once it was closed', async () => {
    narrow = false;
    streams.push(card());
    await mount();
    await ask('Cambia la tres');
    await act(async () => document.querySelector<HTMLElement>('[data-testid="preview-next"]')!.click());
    expect(position()).toContain('4');
    await tap('dapti-publish-open');
    await settle();
    expect(position()).toContain('3');
    await tap('dapti-preview-close');
    expect(q('dapti-preview')).toBeNull();
    await tap('dapti-publish-open');
    await settle();
    expect(q('dapti-preview')).not.toBeNull();
    expect(position()).toContain('3');
  });

  it('a question that waits for an answer opens the nearest one before it', async () => {
    streams.push(card('frm_6'));
    await mount();
    await ask('Cambia la tres');
    await tap('dapti-publish-open');
    await settle();
    expect(position()).toContain('2');
  });

  it('a tap once is a move once: the preview brought back later stays with the person', async () => {
    narrow = false;
    streams.push(card());
    await mount();
    await ask('Cambia la tres');
    await tap('dapti-publish-open');
    await settle();
    await tap('dapti-preview-close');
    await tap('dapti-preview-show');
    await settle();
    expect(document.activeElement).not.toBe(q('dapti-preview'));
  });
});

describe('the tab only changes on a tap', () => {
  it.each(['dforms_update_form', 'dforms_create_folder'])('a turn (%s) that ends with Preview open leaves it open', async (tool) => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    let release!: (r: Response) => void;
    streams.push(new Promise<Response>((r) => (release = r)));
    await ask('Y ahora otra cosa');
    expect(tab()).toBe('chat');
    await tap('dapti-tab-preview');
    await act(async () => release(sse(turn(tool, { input: { form_id: 'frm_1' } }))));
    await settle();
    expect(tab()).toBe('preview');
    // Seen as it changed: nothing new to point at from Chat.
    await tap('dapti-tab-chat');
    expect(q('dapti-preview-dot')).toBeNull();
  });

  it('an answer found again after a dropped connection leaves Preview open', async () => {
    const timing = { ...DAPTI_RECOVERY_TIMING };
    Object.assign(DAPTI_RECOVERY_TIMING, { pollMs: 10, dropWindowMs: 2_000 });
    try {
      streams.push(writes());
      await mount();
      await ask('Crea el form');
      let release!: (r: Response) => void;
      streams.push(new Promise<Response>((r) => (release = r)));
      await ask('Crea una carpeta');
      await tap('dapti-tab-preview');
      const reply = { role: 'assistant', text: 'Creé la carpeta.', tools: [], formIds: [], previewAside: true, documents: [], artifacts: [] };
      stored = [
        { role: 'user', text: 'Crea una carpeta', createdAt: Date.now() },
        { ...reply, createdAt: Date.now() + 1 },
      ];
      // The stream ends with the tool still running: no answer in it.
      await act(async () => release(sse(turn('dforms_create_folder', {}).slice(0, 2))));
      await vi.waitFor(async () => {
        await settle();
        expect(qa('dapti-assistant-message').at(-1)!.textContent).toContain('Creé la carpeta.');
      });
      expect(tab()).toBe('preview');
    } finally {
      Object.assign(DAPTI_RECOVERY_TIMING, timing);
    }
  });

  it('a conversation read again behind the page leaves Preview open', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    // Away and back: drawn from what the home showed, then read again.
    await act(async () => root!.unmount());
    host!.remove();
    let answer!: () => void;
    storedHeld = new Promise<void>((r) => (answer = r));
    stored = [
      { role: 'user', text: 'Crea el form', createdAt: 1 },
      { role: 'assistant', text: 'Listo.', createdAt: 2, tools: [], formIds: ['frm_1'], documents: [], artifacts: [] },
      { role: 'user', text: 'Crea una carpeta', createdAt: 3 },
      { role: 'assistant', text: 'Creé la carpeta.', createdAt: 4, tools: [], formIds: [], previewAside: true, documents: [], artifacts: [] },
    ];
    await mount();
    await tap('dapti-tab-preview');
    expect(tab()).toBe('preview');
    await act(async () => answer());
    await settle();
    expect(qa('dapti-assistant-message')).toHaveLength(2);
    expect(tab()).toBe('preview');
  });

  it('a turn the script sends by itself leaves Preview open', async () => {
    // A form is in the preview already: they asked for one over the script.
    streams.push(writes());
    await mount(ARRIVAL);
    await ask('Crea el form');
    await tap('dapti-script-no-website');
    for (const id of ['business', 'sells', 'customers']) await type(`dapti-script-${id}`, 'Autos');
    await tap('dapti-script-business-submit');
    await tap('dapti-script-logo-skip');
    await settle();
    const confirm = q('dapti-script-brand-confirm')!;
    await tap('dapti-tab-preview');
    streams.push(new Promise<Response>(() => {}));
    // The step ends behind the preview; the script asks for the questions alone.
    await act(async () => confirm.click());
    await settle();
    expect(lastBody().question).toBe(messages.home.dapti.script.questionsRequest);
    expect(tab()).toBe('preview');
  });
});

describe('the count on the Preview tab', () => {
  const timing = { ...DAPTI_RECOVERY_TIMING };
  beforeEach(() => void Object.assign(DAPTI_RECOVERY_TIMING, { pollMs: 10, dropWindowMs: 2_000, reloadWindowMs: 2_000 }));
  afterEach(() => void Object.assign(DAPTI_RECOVERY_TIMING, timing));

  const count = () => q('dapti-preview-dot')?.textContent ?? null;
  /** An answer as Dapti keeps it: the forms it showed, or the ones its text links to. */
  const reply = (over: Record<string, unknown>) => ({
    role: 'assistant',
    text: 'Aquí está tu form.',
    createdAt: Date.now() + 1,
    tools: [],
    formIds: ['frm_1'],
    documents: [],
    artifacts: [],
    ...over,
  });
  const answered = (text: string) =>
    vi.waitFor(async () => {
      await settle();
      expect(qa('dapti-assistant-message').at(-1)!.textContent).toContain(text);
    });
  /** A turn whose stream drops before its answer, found again in the stored conversation. */
  async function dropAndRecover(question: string, over: Record<string, unknown>, before: SseFrame[] = []) {
    streams.push(sse([{ data: { type: 'conversation_id', conversation_id: 'conv-1' } }, ...before]));
    stored = [{ role: 'user', text: question, createdAt: Date.now() }, reply(over)];
    await ask(question);
    await answered('Aquí está tu form.');
  }

  it('is cleared by turning the phone sideways, where the form shows beside the chat', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    expect(count()).toBe('1');
    await turnPhone(false);
    await turnPhone(true);
    expect(count()).toBeNull();
  });

  it('is cleared when Dapti deletes the form it counted: the next form on screen has no news', async () => {
    streams.push(writes(), sse(turn('dforms_update_form', { input: { form_id: 'frm_2' } })), sse(turn('dforms_delete_form', { input: { form_id: 'frm_2' } })));
    await mount();
    await ask('Crea el form');
    await ask('Cambia el otro');
    expect(q('dapti-preview')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(count()).toBe('2');
    await ask('Borra el otro');
    expect(q('dapti-preview')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(count()).toBeNull();
  });

  it('adds one for a turn stopped after it changed the form', async () => {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      init.signal?.addEventListener('abort', () => ctrl.error(new DOMException('aborted', 'AbortError')));
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    await mount();
    await type('dapti-input', 'Crea el form');
    await tap('dapti-send');
    await act(async () => ctrl.enqueue(encoder.encode(sseText(turn('dforms_update_form', { input: { form_id: 'frm_1' } }).slice(0, 3)))));
    await settle();
    await act(async () => host!.querySelector<HTMLButtonElement>(`button[aria-label="${messages.home.dapti.stop}"]`)!.click());
    await settle();
    expect(count()).toBe('1');
  });

  it('says 9+ past nine, and the exact number to a screen reader', async () => {
    for (let i = 0; i < 10; i++) streams.push(writes());
    await mount();
    for (let i = 0; i < 9; i++) await ask(`Cambio ${i}`);
    expect(count()).toBe('9');
    await ask('Otro cambio');
    expect(count()).toBe('9+');
    expect(q('dapti-preview-dot')!.getAttribute('aria-label')).toBe(`${messages.home.daptiHome.previewUpdated}: 10`);
  });

  it('adds one for an answer found again that changed the form', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    expect(count()).toBe('1');
    await dropAndRecover('Cambia el color', { tools: [{ name: 'dforms_update_form', status: 'done' }] });
    expect(count()).toBe('2');
  });

  it.each([
    ['no step at all', []],
    ['a read', [{ name: 'dforms_get_form', status: 'done' }]],
    ['its notifications', [{ name: 'dforms_update_form_notification', status: 'done' }]],
    ['a write that failed', [{ name: 'dforms_update_form', status: 'failed' }]],
  ])('adds none for an answer found again that only links to the form in the preview (%s)', async (_name, tools) => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    await dropAndRecover('¿Dónde está?', { tools });
    expect(count()).toBe('1');
  });

  it('adds one for an answer found again that changed the brand kit, and reads the form in the preview again', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    const reads = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/forms/frm_1').length;
    const before = reads();
    await dropAndRecover('Cambia mi marca', { formIds: [], tools: [{ name: 'dforms_update_brand_kit', status: 'done' }] });
    expect(count()).toBe('2');
    expect(reads()).toBe(before + 1);
  });

  it.each([
    ['a write that failed', [{ name: 'dforms_update_brand_kit', status: 'failed' }]],
    ['the notifications of the workspace', [{ name: 'dforms_update_notification', status: 'done' }]],
    ['a list of forms', [{ name: 'dforms_list_forms', status: 'done' }]],
  ])('adds none for an answer found again that names no form and left the preview as it was (%s)', async (_name, tools) => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    await dropAndRecover('Otra cosa', { formIds: [], tools });
    expect(count()).toBe('1');
  });

  it('adds none for a brand kit found again with no form in the preview', async () => {
    await mount();
    await dropAndRecover('Cambia mi marca', { formIds: [], tools: [{ name: 'dforms_update_brand_kit', status: 'done' }] });
    streams.push(writes());
    await ask('Crea el form');
    expect(count()).toBe('1');
  });

  it('adds one, not two, for a change the stream told before it dropped', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    const told = turn('dforms_update_form', { input: { form_id: 'frm_1' } }).slice(1, 3);
    // The stored answer kept no step of it: what the stream said still counts.
    await dropAndRecover('Cambia el color', { tools: [] }, told);
    expect(count()).toBe('2');
    await dropAndRecover('Cambia la letra', { tools: [{ name: 'dforms_update_form', status: 'done' }] }, told);
    expect(count()).toBe('3');
  });

  it('adds one for an answer found again that opens another form', async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    await dropAndRecover('Muéstrame el otro', { formIds: ['frm_2'] });
    expect(q('dapti-preview')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(count()).toBe('2');
  });

  it.each([
    ['only linked to the form it already had', [], null],
    ['changed it', [{ name: 'dforms_update_form', status: 'done' }], '1'],
  ])('after a reload, for an answer that landed meanwhile and %s', async (_name, tools, expected) => {
    const sentAt = Date.now();
    sessionStorage.setItem('dapti:conv:acme', 'conv-1');
    sessionStorage.setItem('dapti:inflight:acme', JSON.stringify({ conversationId: 'conv-1', question: '¿Y mi form?', sentAt }));
    stored = [
      { role: 'user', text: 'Crea el form', createdAt: sentAt - 2000 },
      reply({ text: 'Listo.', createdAt: sentAt - 1000, tools: [{ name: 'dforms_create_form', status: 'done' }] }),
      { role: 'user', text: '¿Y mi form?', createdAt: sentAt },
      reply({ tools }),
    ];
    await mount();
    await answered('Aquí está tu form.');
    expect(q('dapti-preview')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(count()).toBe(expected);
  });

  it("marks the onboarding's form with a 1", async () => {
    onTheList();
    streams.push(writes());
    await mount();
    expect(count()).toBeNull();
    await tap('dapti-script-approve');
    await settle();
    expect(count()).toBe('1');
  });

  it('starts over when forward opens the preview', async () => {
    streams.push(writes(), writes());
    await mount();
    await ask('Crea el form');
    await tap('dapti-tab-preview');
    const entry = window.history.state;
    const go = (state: unknown) => act(async () => window.dispatchEvent(new PopStateEvent('popstate', { state })));
    await go(null);
    await ask('Cambia el color');
    expect(count()).toBe('1');
    await go(entry);
    expect(tab()).toBe('preview');
    await go(null);
    expect(tab()).toBe('chat');
    expect(count()).toBeNull();
  });

  it('starts over with a conversation opened from the history', async () => {
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/dapti/conversations'
        ? json({ conversations: [{ conversationId: 'conv-2', title: 'Otra', updatedAt: Date.now() }] })
        : url === '/api/dapti/conversations/conv-2'
          ? json({ conversationId: 'conv-2', messages: [{ role: 'user', text: 'Hola', createdAt: 1 }, reply({ createdAt: 2 })] })
          : base(url),
    );
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    expect(count()).toBe('1');
    await tap('dapti-history-toggle');
    await settle();
    await tap('dapti-history-row');
    await settle();
    expect(q('dapti-tab-preview')).not.toBeNull();
    expect(count()).toBeNull();
  });

  it('starts over with a new conversation', async () => {
    streams.push(writes(), writes());
    await mount();
    await ask('Crea el form');
    expect(count()).toBe('1');
    await tap('dapti-new-chat');
    await settle();
    await ask('Crea otro form');
    expect(count()).toBe('1');
  });
});

describe("the browser's back", () => {
  it('closes the preview a tap opened, in one history entry', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    expect(push).not.toHaveBeenCalled();
    await tap('dapti-form-card');
    expect(push).toHaveBeenCalledTimes(1);
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
    expect(tab()).toBe('chat');
  });

  it('going to Chat by its tab takes that entry back out', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    await tap('dapti-tab-preview');
    await tap('dapti-tab-chat');
    expect(tab()).toBe('chat');
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('the entry of the preview, when it is not the plain back', () => {
  const go = (state: unknown) => act(async () => window.dispatchEvent(new PopStateEvent('popstate', { state })));
  const open = async () => {
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    await tap('dapti-tab-preview');
  };

  it('forward into it opens the preview again, and back closes it', async () => {
    await open();
    const entry = window.history.state;
    const push = vi.spyOn(window.history, 'pushState');
    await go(null);
    expect(tab()).toBe('chat');
    await go(entry);
    expect(tab()).toBe('preview');
    await go(null);
    expect(tab()).toBe('chat');
    expect(push).not.toHaveBeenCalled();
  });

  it('stays marked when the page is read again at the end of a turn', async () => {
    await open();
    const marked = window.history.state;
    expect(marked).toBeTruthy();
    // Next writes the entry over with its own state on a refresh.
    window.history.replaceState(null, '', window.location.href);
    await draw();
    await settle();
    expect(window.history.state).toEqual(marked);
  });

  it('a page loaded on it opens on Chat and leaves it once', async () => {
    await open();
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    await act(async () => root!.unmount());
    host!.remove();
    stored = [
      { role: 'user', text: 'Crea el form', createdAt: 1 },
      { role: 'assistant', text: 'Listo.', createdAt: 2, tools: [], formIds: ['frm_1'], documents: [], artifacts: [] },
    ];
    await mount();
    expect(tab()).toBe('chat');
    expect(back).toHaveBeenCalledTimes(1);
    await draw();
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('the keyboard', () => {
  let viewport: EventTarget & { height: number; scale: number };
  beforeEach(() => {
    viewport = Object.assign(new EventTarget(), { height: 700, scale: 1, offsetTop: 0 });
    vi.stubGlobal('visualViewport', viewport);
  });
  async function keyboard(open: boolean) {
    viewport.height = open ? 380 : 700;
    await act(async () => void viewport.dispatchEvent(new Event('resize')));
    await act(async () => new Promise((r) => setTimeout(r, 40)));
  }
  const dockHidden = () => q('dapti-dock')!.classList.contains('hidden');

  it("the website's field puts the docked box away and brings itself and its button into view", async () => {
    await mount(ARRIVAL);
    const field = q('dapti-script-website')!;
    const list = q('dapti-log')!;
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 200 });
    list.getBoundingClientRect = () => new DOMRect(0, 60, 375, 200);
    field.getBoundingClientRect = () => new DOMRect(0, 60 + 500 - list.scrollTop, 340, 44);
    q('dapti-script-website-submit')!.getBoundingClientRect = () => new DOMRect(0, 60 + 552 - list.scrollTop, 340, 44);
    list.scrollTop = 0;
    expect(dockHidden()).toBe(false);
    await act(async () => field.focus());
    await keyboard(true);
    expect(dockHidden()).toBe(true);
    // The button ends at 596, with 8 px of air under it.
    expect(list.scrollTop).toBe(404);
    await keyboard(false);
    expect(dockHidden()).toBe(false);
  });

  it("the composer's own keyboard leaves the docked box where it is", async () => {
    await mount();
    await act(async () => q('dapti-input')!.focus());
    await keyboard(true);
    expect(dockHidden()).toBe(false);
  });
});

describe('what Dapti is told', () => {
  it.each([
    [true, 'phone'],
    [false, 'desktop'],
  ])('a turn names the screen (phone: %s)', async (phone, device) => {
    narrow = phone;
    streams.push(writes());
    await mount();
    await ask('Crea el form');
    expect(lastBody().device).toBe(device);
  });
});
