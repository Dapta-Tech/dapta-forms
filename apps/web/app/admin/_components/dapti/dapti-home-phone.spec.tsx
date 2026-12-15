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
  frm_1: form('frm_1', 'Leads Q1', { version: 1, steps: [{ key: 'a', type: 'text', question: 'Uno' }] }),
};

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let narrow = true;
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
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') ? true : narrow,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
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
    const card = q('dapti-form-card')!;
    expect(card.textContent).toContain('Leads Q1');
    expect(card.textContent).toContain(messages.home.daptiHome.viewForm);
    expect(q('dapti-log')!.contains(card)).toBe(true);
    await tap('dapti-form-card');
    expect(tab()).toBe('preview');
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
    const kept = startScript(GENERAL_SCRIPT, { start: 'leads', website: null, kit: null, questions: [{ label: '¿Cómo te llamas?' }] });
    storeScript('acme', { ...kept, step: 'questions', trail: ['website', 'questions'] });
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
