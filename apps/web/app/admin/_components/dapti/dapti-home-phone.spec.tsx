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
import type { FormConfig } from '@quill/engine';
import { demoFromConfig } from '@/lib/dapti/demo-tour';
import { DEMO_LEADS_CONFIG, sseText, USAGE_FREE, type SseFrame } from '@/lib/dapti/fixtures';
import { resetHomeSnapshotsForTests } from '@/lib/dapti/home-snapshot';
import { resetLiveTurnsForTests } from '@/lib/dapti/live-turn';
import { scriptKey } from '@/lib/dapti/script';
import { resetRailAutoCollapseForTests } from '@/lib/rail-auto-collapse';
import { DaptiHome } from './dapti-home';
import type { DaptiScriptArrival } from './dapti-script';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));

const messages = getMessages('es').admin;
const DEMO = demoFromConfig('frm_demo', DEMO_LEADS_CONFIG as unknown as FormConfig);
const form = (id: string, name: string, config: unknown) => ({ id, name, slug: id, config, hasDraft: true, updatedAt: 1 });
const FORMS: Record<string, unknown> = {
  frm_1: form('frm_1', 'Leads Q1', { version: 1, steps: [{ key: 'a', type: 'text', question: 'Uno' }] }),
  frm_demo: form('frm_demo', 'Demo', DEMO_LEADS_CONFIG),
};

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let narrow = true;
let streams: (Response | Promise<Response>)[] = [];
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
async function ask(text: string) {
  const input = q('dapti-input') as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await tap('dapti-send');
  await settle();
}
const lastBody = () => JSON.parse(String(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream').at(-1)![1].body)) as Record<string, unknown>;

beforeEach(() => {
  narrow = true;
  streams = [];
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

  it('the onboarding form has its card under "Take a look"', async () => {
    await mount({ flow: 'general', useCase: 'leads', demo: DEMO });
    expect(q('dapti-demo-tour-message')!.contains(q('dapti-form-card'))).toBe(true);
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

  it('a turn the script sends by itself leaves Preview open', async () => {
    await mount({ flow: 'general', useCase: 'leads', demo: DEMO });
    let release!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (release = r)));
    streams.push(new Promise<Response>(() => {}));
    await tap('dapti-demo-adapt');
    const none = q('dapti-script-no-website')!;
    await tap('dapti-tab-preview');
    // The step ends behind the preview; the script sends its turn alone.
    await act(async () => none.click());
    await settle();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/dapti/stream')).toBe(true);
    expect(tab()).toBe('preview');
    release?.(json({}, 502));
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
