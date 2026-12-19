// @vitest-environment happy-dom
/**
 * The home's chat with its live preview, history and analytics, driven in a
 * DOM with Dapti's stream mocked:
 *
 *  - a dForms write shows the form beside the chat in the builder's preview
 *    frame, and the next write updates that same frame without reloading it;
 *  - on a phone the chat and the preview are tabs, and a turn that changed a
 *    form ends on Preview;
 *  - on a phone the preview draws the form at the panel's size, with Copy link
 *    and Open in its header;
 *  - a new read of the same form opens the preview on the step that changed;
 *  - "Open in the builder" points at the form's editor;
 *  - the history lists dForms conversations and opening one resumes it;
 *  - chat_started, form_created_in_chat and dapta_action_in_chat go out with
 *    the device and the cohort.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { PREVIEW_CHANNEL } from '@/app/preview/protocol';
import { sseText, USAGE_FREE, type SseFrame } from '@/lib/dapti/fixtures';
import type { DaptiAllowance } from '@/lib/dapti/usage';
import { DaptiInfoContext, type DaptiInfo } from '@/components/announcement/dapti-info';
import { DaptiHome, type DaptiAnalyticsContext } from './dapti-home';
import { LOST_BUILD_TIMING } from './dapti-script';
import { DAPTI_RECOVERY_TIMING } from '@/lib/dapti/recovery';
import { resetHomeSnapshotsForTests } from '@/lib/dapti/home-snapshot';
import { resetLiveTurnsForTests } from '@/lib/dapti/live-turn';
import { GENERAL_SCRIPT } from '@/lib/dapti/script-general';
import { advanceScript, nameScriptConversation, readScript, scriptKey, startScript, startTurn, storeScript } from '@/lib/dapti/script';
import { railAutoCollapsed, resetRailAutoCollapseForTests } from '@/lib/rail-auto-collapse';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The page data (`router.refresh`): what the home calls after Dapti wrote. */
const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));

const messages = getMessages('es').admin;
const capture = vi.fn();

class FakeResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

function sse(frames: SseFrame[]): Response {
  return new Response(sseText(frames), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function writeTurn(tool: string, data: Record<string, unknown>, conversationId = 'conv-1', content = 'Listo.'): SseFrame[] {
  return [
    USAGE_FREE,
    { data: { type: 'tool_started', conversation_id: conversationId, data: { tool } } },
    { data: { type: 'tool_result', data: { tool, success: true, ...data } } },
    { data: { type: 'final_response', conversation_id: conversationId, content } },
    { data: { type: 'done' } },
  ];
}

/** The three questions Dapti ends a turn on and waits for the person. */
const WAITING_ANSWERS = {
  'dcb-select':
    'Agregué la pregunta de talla.\n\n```dcb-select\nquestion: ¿Publicamos el cambio?\noptions:\n  - label: Publicar ahora\n  - label: Dejar en borrador\n```',
  'dcb-confirm': 'Listo el borrador.\n\n```dcb-confirm\ntitle: Publicar Leads Q1\nconfirm: Publicar\ncancel: Cancelar\n```',
  'dcb-template-select': '```dcb-template-select\nquestion: ¿Con qué plantilla seguimos?\noptions:\n  - label: Contacto\n  - label: Evento\n```',
} as const;

const FORMS: Record<
  string,
  { id: string; name: string; slug: string; config: unknown; hasDraft: boolean; updatedAt: number; liveConfig?: unknown }
> = {
  frm_1: { id: 'frm_1', name: 'Leads Q1', slug: 'leads-q1', config: { version: 1, steps: [{ key: 'a', type: 'text', question: 'Uno' }] }, hasDraft: true, updatedAt: 1 },
  frm_2: { id: 'frm_2', name: 'Encuesta', slug: 'encuesta', config: { version: 1, steps: [] }, hasDraft: false, updatedAt: 2 },
};

const FORMS_AT_START = structuredClone(FORMS);

/** The block that ends the onboarding's build: the form is whole. */
const READY = '```dcb-select\nid: dforms-onboarding\nform_id: "frm_1"\nquestion: "¿Qué quieres hacer ahora?"\noptions:\n  - label: Publicar y copiar el link\n```';

/**
 * Stands in for the preview document: records every config posted into the
 * frame, and says `ready` as the real one does on load.
 */
async function listenToFrame(): Promise<{ screen?: unknown; config?: { steps: unknown[] } }[]> {
  const frame = q('[data-testid="preview-iframe"]') as HTMLIFrameElement;
  const posted: { screen?: unknown; config?: { steps: unknown[] } }[] = [];
  const target = { postMessage: (data: unknown) => posted.push(data as { screen?: unknown }) } as unknown as Window;
  Object.defineProperty(frame, 'contentWindow', { configurable: true, get: () => target });
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent('message', { data: { channel: PREVIEW_CHANNEL, type: 'ready' }, origin: window.location.origin, source: target }),
    );
  });
  return posted;
}

/** Steps of `frm_1` as Dapti rewrites it: `a` keeps the question it started with. */
const stepsOf = (...keys: string[]) => keys.map((key) => ({ key, type: 'text', question: key === 'a' ? 'Uno' : `Pregunta ${key}` }));

let root: Root | undefined;
let host: HTMLDivElement | undefined;
const fetchMock = vi.fn();
let streams: Response[] = [];
let narrow = false;

const analytics: DaptiAnalyticsContext = { signupCohort: '2026-11', firstForm: true, fromOnboarding: false };

async function mount(allowance: DaptiAllowance = null, info: DaptiInfo | null = null) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <DaptiInfoContext.Provider value={info}>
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
          analytics={analytics}
          allowance={allowance}
        />
      </DaptiInfoContext.Provider>,
    );
  });
}

async function settle() {
  for (let i = 0; i < 8; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

async function ask(text: string) {
  const input = host!.querySelector('[data-testid="dapti-input"]') as HTMLTextAreaElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => (host!.querySelector('[data-testid="dapti-send"]') as HTMLButtonElement).click());
  await settle();
}

const q = (sel: string) => host!.querySelector(sel);
/**
 * Opens the phone preview's More. Its panel hangs off the button
 * (`AnchoredMenu`), which closes itself on a button of no size, as jsdom
 * draws every box: give this one the bar's 32x44.
 */
async function openMore() {
  const more = q('[data-testid="dapti-preview-more"]') as HTMLButtonElement;
  more.getBoundingClientRect = () => new DOMRect(330, 8, 32, 44);
  await act(async () => more.click());
  return more;
}
/** A control of the More panel, which lives at the end of <body>. */
const inMenu = (sel: string) => document.querySelector(`[data-testid="dapti-preview-menu"] ${sel}`);
const qa = (sel: string) => [...host!.querySelectorAll(sel)];

beforeEach(() => {
  for (const id of Object.keys(FORMS)) FORMS[id] = structuredClone(FORMS_AT_START[id]!);
  fetchMock.mockReset();
  capture.mockReset();
  // The chat keeps its conversation in the tab: every case starts with a clean one.
  sessionStorage.clear();
  resetHomeSnapshotsForTests();
  resetLiveTurnsForTests();
  resetRailAutoCollapseForTests();
  document.documentElement.className = '';
  streams = [];
  narrow = false;
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('posthog', { capture });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: narrow,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  window.matchMedia = globalThis.matchMedia;
  (window as unknown as { posthog: unknown }).posthog = { capture };
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/dapti/stream') return streams.shift() ?? json({ error: 'x' }, 502);
    const form = /^\/api\/dapti\/forms\/(.+)$/.exec(url);
    if (form) {
      const found = FORMS[decodeURIComponent(form[1]!)];
      return found ? json(found) : json({ error: 'NOT_FOUND' }, 404);
    }
    if (url === '/api/dapti/conversations')
      return json({ conversations: [{ conversationId: 'c-old', title: 'Form de leads', updatedAt: Date.parse('2026-12-01T15:00:00Z') }] });
    if (url === '/api/dapti/conversations/c-old')
      return json({
        conversationId: 'c-old',
        messages: [
          { role: 'user', text: 'Crea un form de leads' },
          { role: 'assistant', text: 'Listo.\n\n```dcb-card\ntitle: Encuesta\nlink: /admin/forms/frm_2/edit\n```' },
        ],
      });
    return json({ error: 'NOT_FOUND' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  // The page goes too: a turn the chat left running ends with it.
  resetLiveTurnsForTests();
  delete (window as unknown as { posthog?: unknown }).posthog;
  vi.unstubAllGlobals();
});

describe('DaptiHome', () => {
  it('opens as the chat alone: no preview and no tabs before there is a form', async () => {
    await mount();
    expect(q('[data-testid="dapti-chat"]')).not.toBeNull();
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    expect(q('[data-testid="dapti-tabs"]')).toBeNull();
  });

  it('shows each write in the same preview frame, without reloading it', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');

    const preview = q('[data-testid="dapti-preview"]')!;
    expect(preview.getAttribute('data-form-id')).toBe('frm_1');
    expect(q('[data-testid="dapti-preview-name"]')!.textContent).toBe('Leads Q1');
    expect(fetchMock).toHaveBeenCalledWith('/api/dapti/forms/frm_1', expect.anything());
    const frame = q('[data-testid="preview-iframe"]');
    expect(frame?.getAttribute('src')).toBe('/preview');
    expect(q('[data-testid="dapti-open-builder"]')!.getAttribute('href')).toBe('/admin/forms/frm_1/edit');

    // A second write: the draft is read again, the frame is the same element.
    streams.push(sse(writeTurn('dforms_create_form', { output: 'Created "Encuesta" (frm_2).' })));
    await ask('Ahora una encuesta');
    expect(q('[data-testid="preview-iframe"]')).toBe(frame);
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(q('[data-testid="dapti-preview-name"]')!.textContent).toBe('Encuesta');
    // Two forms touched: the switcher lists both.
    expect(qa('[data-testid="dapti-preview-forms"] button').map((b) => b.textContent)).toEqual(['Leads Q1', 'Encuesta']);
  });

  it('tells Dapti which form the person is looking at', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_get_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Uno');
    await ask('Dos');
    const bodies = fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream').map(([, init]) => JSON.parse(init.body));
    expect(bodies[0].formId).toBeNull();
    expect(bodies[1].formId).toBe('frm_1');
    expect(bodies[1].conversationId).toBe('conv-1');
  });

  it('on a phone, ends a turn that changed a form on Chat, with a dot on the Preview tab and no sheet', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    await mount();
    await ask('Agrega una pregunta');
    // The answer stays in sight; Preview is one tap away and says it changed.
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
    expect(q('[data-testid="dapti-tab-chat"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('[data-testid="dapti-log"]')!.hasAttribute('hidden')).toBe(false);
    const dot = q('[data-testid="dapti-preview-dot"]')!;
    expect(q('[data-testid="dapti-tab-preview"]')!.contains(dot)).toBe(true);
    expect(dot.textContent).toBe('1');
    expect(dot.getAttribute('aria-label')).toBe(`${messages.home.daptiHome.previewUpdated}: 1`);
    // It asked nothing: nothing waits.
    expect(q('[data-testid="dapti-waiting-dot"]')).toBeNull();
    expect(q('[data-testid="dapti-waiting-bar"]')).toBeNull();

    // Seen: the dot goes. Back on Chat, a turn that only lists forms adds none.
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-preview-dot"]')).toBeNull();
    await act(async () => (q('[data-testid="dapti-tab-chat"]') as HTMLButtonElement).click());
    await ask('¿Cuántos forms tengo?');
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
    expect(q('[data-testid="dapti-preview-dot"]')).toBeNull();
  });

  it('on a phone, the Preview tab counts the answers that changed the form, and starts over once seen', async () => {
    narrow = true;
    for (let i = 0; i < 3; i++) streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    await ask('Cambia el color');
    expect(q('[data-testid="dapti-preview-dot"]')!.textContent).toBe('2');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    await act(async () => (q('[data-testid="dapti-tab-chat"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-preview-dot"]')).toBeNull();
    await ask('Cambia el titulo');
    expect(q('[data-testid="dapti-preview-dot"]')!.textContent).toBe('1');
  });

  it.each(Object.keys(WAITING_ANSWERS) as (keyof typeof WAITING_ANSWERS)[])(
    'on a phone, a turn that changed a form and ends on a %s stays on Chat, and Preview says Dapti is waiting',
    async (type) => {
      narrow = true;
      streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } }, 'conv-1', WAITING_ANSWERS[type])));
      streams.push(sse(writeTurn('dforms_publish_form', { input: { form_id: 'frm_1' } })));
      await mount();
      await ask('agrega una pregunta de talla de camiseta');
      expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
      expect(q(`[data-dcb-type="${type}"]`)).not.toBeNull();
      expect(q('[data-testid="dapti-log"]')!.hasAttribute('hidden')).toBe(false);
      // On Chat the question is in view: no dot, no bar.
      expect(q('[data-testid="dapti-waiting-dot"]')).toBeNull();

      // The person opens Preview before answering.
      await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
      const dot = q('[data-testid="dapti-waiting-dot"]')!;
      expect(dot).not.toBeNull();
      expect(q('[data-testid="dapti-tab-chat"]')!.contains(dot)).toBe(true);
      expect(dot.getAttribute('aria-label')).toBe(messages.home.daptiHome.waiting.dot);
      const bar = q('[data-testid="dapti-waiting-bar"]')!;
      expect(bar.textContent).toContain(messages.home.daptiHome.waiting.bar);

      // "Go to chat" goes back to the question.
      await act(async () => (q('[data-testid="dapti-waiting-go"]') as HTMLButtonElement).click());
      expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
      expect(q('[data-testid="dapti-waiting-bar"]')).toBeNull();

      // Answered (typed here): nothing waits any more, and that answer asked nothing.
      await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
      await ask('Publicar ahora');
      expect(q('[data-testid="dapti-waiting-dot"]')).toBeNull();
      expect(q('[data-testid="dapti-waiting-bar"]')).toBeNull();
      // The answer is on Chat; Preview only says the form changed.
      expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
      expect(q('[data-testid="dapti-preview-dot"]')).not.toBeNull();
    },
  );

  it('on a phone, keeps the composer on the Preview tab: it sends to the same conversation and goes back to Chat', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } }, 'conv-9')));
    await mount();
    await ask('Crea el form');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('preview');
    const dock = q('[data-testid="dapti-dock"]')!;
    expect(dock).not.toBeNull();
    const input = dock.querySelector('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    expect(input.disabled).toBe(false);

    // A slow answer: the person sees Dapti work on the Chat tab.
    let release!: (r: Response) => void;
    streams.push(new Promise<Response>((r) => (release = r)) as unknown as Response);
    fetchMock.mockImplementationOnce(async () => streams.shift() as unknown as Promise<Response>);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(input, 'Cambia el título');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
    const posted = fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream');
    expect(JSON.parse(posted.at(-1)![1].body)).toMatchObject({ question: 'Cambia el título', conversationId: 'conv-9' });
    await act(async () => release(sse(writeTurn('dforms_list_forms', {}, 'conv-9'))));
    await settle();
  });

  it('on a desktop, docks nothing and never shows the waiting dot or bar', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } }, 'conv-1', WAITING_ANSWERS['dcb-select'])));
    await mount();
    await ask('agrega una pregunta');
    expect(q('[data-testid="dapti-dock"]')).toBeNull();
    expect(q('[data-testid="dapti-tabs"]')).toBeNull();
    expect(q('[data-testid="dapti-waiting-dot"]')).toBeNull();
    expect(q('[data-testid="dapti-waiting-bar"]')).toBeNull();
  });

  it('on a phone, docks the composer before the first message', async () => {
    narrow = true;
    await mount();
    expect(q('[data-testid="dapti-dock"] [data-testid="dapti-input"]')).not.toBeNull();
  });

  it('on a phone, draws the form at the panel size, with Copy link and Open in the preview header', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('preview');
    // No address bar and no device switch: Copy link and Open live in the header.
    expect(q('[data-testid="preview-copy-link"]')).toBeNull();
    expect(q('[data-testid="preview-device-mobile"]')).toBeNull();
    expect(q('[data-testid="dapti-preview-copy-link"]')!.getAttribute('aria-label')).toBe(messages.editor.preview.copyLink);
    const open = q('[data-testid="dapti-preview-open"]')!;
    expect(open.getAttribute('href')).toBe('/acme-code/f/leads-q1');
    expect(open.getAttribute('target')).toBe('_blank');
    expect(q('[data-testid="dapti-open-builder"]')!.getAttribute('href')).toBe('/admin/forms/frm_1/edit');
    // The form at its real size, and the short position.
    expect((q('[data-testid="preview-iframe"]') as HTMLElement).style.transform).toBe('scale(1)');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe('1/1');
  });

  it('on a phone, puts the preview header in one row: status dot, name, actions, pager and More', async () => {
    narrow = true;
    FORMS.frm_1!.liveConfig = { version: 1, steps: stepsOf('a') };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    const bar = q('[data-testid="dapti-preview-bar"]')!;
    expect(q('[data-testid="dapti-preview"]')!.hasAttribute('data-compact')).toBe(true);
    // Every control of the row lives in the one bar, in this order.
    const order = ['dapti-preview-status', 'dapti-preview-name', 'dapti-preview-copy-link', 'dapti-preview-open', 'dapti-open-builder', 'preview-prev', 'preview-position', 'preview-next', 'dapti-preview-more'];
    const found = [...bar.querySelectorAll('[data-testid]')].map((el) => el.getAttribute('data-testid')).filter((id) => order.includes(id!));
    expect(found).toEqual(order);
    // The toolbar row of the framed preview is gone; its Restart and note are in More.
    expect(q('[data-testid="preview-restart"]')).toBeNull();
    expect(q('[data-testid="preview-inert"]')).toBeNull();
    // The status is a dot with its words for a screen reader and on hover.
    const status = q('[data-testid="dapti-preview-status"]')!;
    expect(status.getAttribute('data-status')).toBe('draft');
    expect(status.getAttribute('title')).toBe(messages.home.daptiHome.draftPending);
    expect(status.querySelector('.sr-only')!.textContent).toBe(messages.home.daptiHome.draftPending);
    // Icon buttons carry their names.
    const builder = q('[data-testid="dapti-open-builder"]')!;
    expect(builder.textContent).toBe(messages.home.daptiHome.openInBuilder);
    expect(builder.querySelector('.sr-only')).not.toBeNull();
    expect(q('[data-testid="dapti-preview-open"]')!.getAttribute('aria-label')).toBe(messages.editor.preview.openForm);
    const more = q('[data-testid="dapti-preview-more"]') as HTMLButtonElement;
    more.getBoundingClientRect = () => new DOMRect(330, 8, 32, 44);
    expect(more.getAttribute('aria-label')).toBe(messages.home.daptiHome.previewMore);
    expect(more.getAttribute('aria-expanded')).toBe('false');

    // More: Restart, Close and the note that nothing is submitted, in a panel
    // portalled to <body> (on iOS the form's iframe paints over anything
    // positioned inside the card).
    const menuEl = () => document.querySelector<HTMLElement>('[data-testid="dapti-preview-menu"]');
    await act(async () => more.click());
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const menu = menuEl()!;
    expect(host!.contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(more.getAttribute('aria-controls')).toBe(menu.id);
    expect(menu.getAttribute('aria-label')).toBe(messages.home.daptiHome.previewMore);
    expect(menu.querySelector('[data-testid="preview-restart"]')!.textContent).toContain('Reiniciar la vista previa');
    expect(menu.querySelector('[data-testid="dapti-preview-close"]')!.textContent).toContain(messages.home.daptiHome.closePreview);
    expect(menu.querySelector('[data-testid="preview-inert"]')!.textContent).toBe(messages.editor.preview.inert);
    // Copy link and Open are in the bar, so not in the menu.
    expect(q('[data-testid="dapti-preview-copy-link"]')!.className).toContain('@max-[20rem]/bar:hidden');
    expect(menu.querySelector('[data-testid="dapti-preview-menu-copy-link"]')).toBeNull();
    // Restart closes the menu and keeps the preview.
    await act(async () => (menu.querySelector('[data-testid="preview-restart"]') as HTMLButtonElement).click());
    expect(menuEl()).toBeNull();
    expect(q('[data-testid="dapti-preview"]')).not.toBeNull();
    // Escape closes it and gives focus back to More.
    await act(async () => more.click());
    (menuEl()!.querySelector('[data-testid="preview-restart"]') as HTMLButtonElement).focus();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(menuEl()).toBeNull();
    expect(document.activeElement).toBe(more);
    // A tap elsewhere closes it too.
    await act(async () => more.click());
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(menuEl()).toBeNull();
    // A keyboard or VoiceOver reaches it: focus opens on its first button, the
    // arrows move through it, and Tab past the end closes it, back on More.
    await act(async () => more.click());
    for (let i = 0; i < 3; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(menuEl()!.querySelector('[data-testid="preview-restart"]'));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(document.activeElement).toBe(menuEl()!.querySelector('[data-testid="dapti-preview-close"]'));
    await act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    expect(menuEl()).toBeNull();
    expect(document.activeElement).toBe(more);
    // A tap on the form lands in its iframe: the page only sees its window lose focus.
    await act(async () => more.click());
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    frame.focus();
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(menuEl()).toBeNull();
    frame.remove();
    // On a 320 px phone the bar hides Copy link and Open (its container
    // query); More then carries them.
    (q('[data-testid="dapti-preview-copy-link"]') as HTMLElement).style.display = 'none';
    await act(async () => more.click());
    expect(menuEl()!.querySelector('[data-testid="dapti-preview-menu-copy-link"]')).not.toBeNull();
    expect(menuEl()!.querySelector('[data-testid="dapti-preview-menu-open"]')!.getAttribute('href')).toMatch(/\/f\//);
    await act(async () => more.click());
    expect(menuEl()).toBeNull();
  });

  it('on a phone, tells published, draft and never published apart by the dot', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    const status = q('[data-testid="dapti-preview-status"]')!;
    const kind = status.getAttribute('data-status');
    const dot = status.querySelector('span[aria-hidden]')!;
    const expected: Record<string, [string, string]> = {
      published: ['bg-signal', messages.home.daptiHome.published],
      draft: ['border-warning', messages.home.daptiHome.draftPending],
      unpublished: ['border-muted-foreground', messages.home.daptiHome.notPublished],
    };
    expect(Object.keys(expected)).toContain(kind);
    expect(dot.className).toContain(expected[kind!]![0]);
    expect(status.textContent).toBe(expected[kind!]![1]);
    // Told apart by shape too, not color alone: full dot, half-filled ring, empty ring.
    if (kind === 'draft') expect(dot.className).toContain('linear-gradient');
    if (kind === 'published') expect(dot.className).not.toContain('border');
  });

  it('on a phone with the top bar, moves the Chat and Preview tabs into it, and out again when the preview goes', async () => {
    narrow = true;
    const slot = document.createElement('div');
    slot.id = 'admin-top-bar-tabs';
    document.body.appendChild(slot);
    try {
      streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
      await mount();
      // No preview yet: no tabs, the bar keeps its wordmark (the slot stays empty).
      expect(slot.childElementCount).toBe(0);
      await ask('Agrega una pregunta');
      const tabs = slot.querySelector('[data-testid="dapti-tabs"]')!;
      expect(tabs).not.toBeNull();
      expect(tabs.getAttribute('role')).toBe('tablist');
      expect(tabs.hasAttribute('data-top-bar-tabs')).toBe(true);
      // Not drawn a second time in the page.
      expect(q('[data-testid="dapti-tabs"]')).toBeNull();
      // The dot on Preview, and the tabs still switch the panels.
      expect(slot.querySelector('[data-testid="dapti-tab-preview"] [data-testid="dapti-preview-dot"]')).not.toBeNull();
      await act(async () => (slot.querySelector('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
      expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('preview');
      expect(slot.querySelector('[data-testid="dapti-preview-dot"]')).toBeNull();
      // Closed: no tabs, and the slot is empty again.
      await openMore();
      await act(async () => (inMenu('[data-testid="dapti-preview-close"]') as HTMLButtonElement).click());
      expect(slot.childElementCount).toBe(0);
    } finally {
      slot.remove();
    }
  });

  it('on a desktop, leaves the top bar slot empty and keeps the preview header as it was', async () => {
    const slot = document.createElement('div');
    slot.id = 'admin-top-bar-tabs';
    document.body.appendChild(slot);
    try {
      streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
      await mount();
      await ask('Agrega una pregunta');
      expect(slot.childElementCount).toBe(0);
      expect(q('[data-testid="dapti-preview-bar"]')).toBeNull();
      expect(q('[data-testid="dapti-preview-more"]')).toBeNull();
      expect(q('[data-testid="dapti-open-builder"]')!.textContent).toBe(messages.home.daptiHome.openInBuilder);
      expect(q('[data-testid="preview-restart"]')).not.toBeNull();
      expect(q('[data-testid="preview-device-mobile"]')).not.toBeNull();
    } finally {
      slot.remove();
    }
  });

  it('on a phone, offers no Copy link or Open for a form never published', async () => {
    narrow = true;
    // Created unpublished: the draft holds the questions, the live version none.
    FORMS.frm_1!.liveConfig = { version: 1, steps: [] };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-preview-status"]')!.textContent).toBe(messages.home.daptiHome.notPublished);
    expect(q('[data-testid="dapti-preview-copy-link"]')).toBeNull();
    expect(q('[data-testid="dapti-preview-open"]')).toBeNull();
    expect(q('[data-testid="dapti-open-builder"]')).not.toBeNull();
  });

  it('on a desktop, says beside the link that a form never published is not published', async () => {
    FORMS.frm_1!.liveConfig = { version: 1, steps: [] };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    expect(q('[data-testid="preview-not-live"]')!.textContent).toContain(messages.editor.preview.notLive);
  });

  it('says nothing of the kind for a form that is live', async () => {
    FORMS.frm_1!.liveConfig = { version: 1, steps: stepsOf('a') };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    expect(q('[data-testid="preview-copy-link"]')).not.toBeNull();
    expect(q('[data-testid="preview-not-live"]')).toBeNull();
  });

  it('keeps the framed preview with its address bar on a desktop', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    expect(q('[data-testid="preview-copy-link"]')).not.toBeNull();
    expect(q('[data-testid="preview-device-mobile"]')).not.toBeNull();
    expect(q('[data-testid="dapti-preview-copy-link"]')).toBeNull();
    expect(q('[data-testid="dapti-preview-open"]')).toBeNull();
  });

  it('opens the preview on the step a write added, and keeps the place on a style change', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Crea el form');
    // A first read starts where the preview always starts.
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${messages.editor.preview.step} 1 ${messages.editor.preview.of} 1`);
    const posted = await listenToFrame();

    // Dapti adds a third question after two: the preview opens on it.
    FORMS.frm_1!.config = { version: 1, steps: stepsOf('a', 'b', 'c') };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await ask('Agrega dos preguntas');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${messages.editor.preview.step} 2 ${messages.editor.preview.of} 3`);
    expect(posted.at(-1)!.screen).toBe(1);
    expect(posted.filter((p) => p.config?.steps.length === 3).map((p) => p.screen)).toEqual([1]);

    // Edit the third: the preview opens on it.
    FORMS.frm_1!.config = { version: 1, steps: [...stepsOf('a', 'b'), { key: 'c', type: 'text', question: 'Cambiada' }] };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await ask('Cambia la tercera');
    expect(posted.at(-1)!.screen).toBe(2);

    // The person walks back to the first step; a colour change keeps them there.
    await act(async () => (q('[data-testid="preview-prev"]') as HTMLButtonElement).click());
    await act(async () => (q('[data-testid="preview-prev"]') as HTMLButtonElement).click());
    expect(posted.at(-1)!.screen).toBe(0);
    FORMS.frm_1!.config = { ...(FORMS.frm_1!.config as object), theme: { primary: '#3DDC84' } };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await ask('Ponlo verde');
    expect(posted.at(-1)!.screen).toBe(0);
    expect((posted.at(-1)!.config as unknown as { theme?: unknown }).theme).toEqual({ primary: '#3DDC84' });
  });

  it('opens a first read on the step the turn changed, from what the draft changed against the published form', async () => {
    // A published form of three questions; the conversation's first write edits the third.
    FORMS.frm_1!.liveConfig = { version: 1, steps: stepsOf('a', 'b', 'c') };
    FORMS.frm_1!.config = { version: 1, steps: [...stepsOf('a', 'b'), { key: 'c', type: 'text', question: 'Cambiada' }] };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Cambia la tercera pregunta');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${messages.editor.preview.step} 3 ${messages.editor.preview.of} 3`);
    const posted = await listenToFrame();
    expect(posted.at(-1)!.screen).toBe(2);
  });

  it('starts a first read on step 1 when the change is on step 1, the form is new, or nothing was published', async () => {
    // The change is on the first step: the preview starts there anyway.
    FORMS.frm_1!.liveConfig = { version: 1, steps: stepsOf('a', 'b') };
    FORMS.frm_1!.config = { version: 1, steps: [{ key: 'a', type: 'text', question: 'Otra' }, ...stepsOf('b')] };
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    // A form the turn created: its first read starts on step 1, whatever its draft says.
    FORMS.frm_2!.liveConfig = { version: 1, steps: stepsOf('a', 'b') };
    FORMS.frm_2!.config = { version: 1, steps: stepsOf('a', 'b', 'c') };
    FORMS.frm_2!.hasDraft = true;
    streams.push(sse(writeTurn('dforms_create_form', { output: { form: { id: 'frm_2' } } })));
    await mount();
    await ask('Cambia la primera');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${messages.editor.preview.step} 1 ${messages.editor.preview.of} 2`);
    await ask('Crea otro');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${messages.editor.preview.step} 1 ${messages.editor.preview.of} 3`);
  });

  it('starts a conversation opened from the history on step 1, and only the turn that edits a form opens it on its change', async () => {
    // The history's conversation shows frm_2, whose pending draft changed its third step.
    FORMS.frm_2!.liveConfig = { version: 1, steps: stepsOf('a', 'b', 'c') };
    FORMS.frm_2!.config = { version: 1, steps: [...stepsOf('a', 'b'), { key: 'c', type: 'text', question: 'Cambiada' }] };
    FORMS.frm_2!.hasDraft = true;
    // A turn edits frm_1 (focus on its third step), then a later turn only reads.
    FORMS.frm_1!.liveConfig = { version: 1, steps: stepsOf('a', 'b', 'c') };
    FORMS.frm_1!.config = { version: 1, steps: [...stepsOf('a', 'b'), { key: 'c', type: 'text', question: 'Otra' }] };
    await mount();
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${messages.editor.preview.step} 1 ${messages.editor.preview.of} 3`);

    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } }, 'c-old')));
    await ask('Cambia la tercera de Leads');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe(`${messages.editor.preview.step} 3 ${messages.editor.preview.of} 3`);
  });

  it('drops a deleted form from the preview', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_delete_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Uno');
    expect(q('[data-testid="dapti-preview"]')).not.toBeNull();
    await ask('Bórralo');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
  });

  it('opens the preview on the one form a turn read, never on a list-type question', async () => {
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    streams.push(sse(writeTurn('dforms_get_form_analytics', { input: { form_ids: ['frm_1', 'frm_2'] } })));
    streams.push(sse(writeTurn('dforms_get_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('¿Cuántos forms tengo?');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    await ask('Compara mis forms');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    await ask('¿Qué preguntas tiene Leads Q1?');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
    // Its pending draft, said as such.
    expect(q('[data-testid="dapti-preview-status"]')!.textContent).toBe(messages.home.daptiHome.draftPending);
    // The header stays one line whatever the status says (the name gives
    // way, the status is kept whole): a row that wraps for a longer status
    // moves the phone under it and changes its scale.
    const header = q('[data-testid="dapti-preview-header"]')!;
    expect(header.className).not.toContain('flex-wrap');
    expect(q('[data-testid="dapti-preview-status"]')!.className).toContain('shrink-0');
    expect(q('[data-testid="dapti-preview-name"]')!.className).toContain('truncate');
  });

  it('opens nothing when a turn read two different forms', async () => {
    const twoReads: SseFrame[] = [
      USAGE_FREE,
      { data: { type: 'tool_result', conversation_id: 'conv-1', data: { tool: 'dforms_get_form', success: true, input: { form_id: 'frm_1' } } } },
      { data: { type: 'tool_result', data: { tool: 'dforms_get_form', success: true, input: { form_id: 'frm_2' } } } },
      { data: { type: 'final_response', conversation_id: 'conv-1', content: 'Listo.' } },
      { data: { type: 'done' } },
    ];
    streams.push(sse(twoReads));
    await mount();
    await ask('¿En qué se parecen Leads Q1 y Encuesta?');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
  });

  it('draws the draft right after a write, then the published form after publish_form or discard_draft', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_publish_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_discard_draft', { input: { form_id: 'frm_1' } })));
    const status = () => q('[data-testid="dapti-preview-status"]')!;
    await mount();
    await ask('Agrega una pregunta');
    expect(status().textContent).toBe(messages.home.daptiHome.draftPending);
    expect(status().hasAttribute('data-draft')).toBe(true);
    FORMS.frm_1!.hasDraft = false;
    await ask('Publícalo');
    expect(status().textContent).toBe(messages.home.daptiHome.published);
    expect(status().hasAttribute('data-draft')).toBe(false);
    FORMS.frm_1!.hasDraft = true;
    await ask('Cambia el título');
    expect(status().textContent).toBe(messages.home.daptiHome.draftPending);
    FORMS.frm_1!.hasDraft = false;
    await ask('Descarta el borrador');
    expect(status().textContent).toBe(messages.home.daptiHome.published);
  });

  it('never says Published over a read still in flight', async () => {
    FORMS.frm_1!.hasDraft = false;
    streams.push(sse(writeTurn('dforms_publish_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Publícalo');
    expect(q('[data-testid="dapti-preview-status"]')!.textContent).toBe(messages.home.daptiHome.published);
    // The next read hangs: "Published" would now be stale, so no label shows.
    let release!: (r: Response) => void;
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === '/api/dapti/forms/frm_1' ? new Promise<Response>((r) => (release = r)) : base(url, init),
    );
    await ask('Cambia el título');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-state')).toBe('loading');
    expect(q('[data-testid="dapti-preview-status"]')).toBeNull();
    FORMS.frm_1!.hasDraft = true;
    await act(async () => release(json(FORMS.frm_1)));
    await settle();
    expect(q('[data-testid="dapti-preview-status"]')!.textContent).toBe(messages.home.daptiHome.draftPending);
  });

  it('keeps a closed form closed after a resume, and never gives its closed list to another conversation', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_2' } }, 'c-new')));
    sessionStorage.setItem('dapti:closed:c-old', JSON.stringify(['frm_2']));
    await mount();
    // c-old's last form is frm_2, closed in it: it opens aside.
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (q('[data-testid="dapti-history-row"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    expect(q('[data-testid="dapti-preview-show"]')).not.toBeNull();
    // A new conversation starts with nothing closed, and c-old keeps its list.
    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    await ask('Edita la encuesta');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(JSON.parse(sessionStorage.getItem('dapti:closed:c-old')!)).toEqual(['frm_2']);
    expect(sessionStorage.getItem('dapti:closed:c-new')).toBeNull();
  });

  it('on a phone, a write to a closed form adds no dot, and a deleted form never falls back to a closed one', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_2' } })));
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_delete_form', { input: { form_id: 'frm_2' } })));
    await mount();
    await ask('Uno');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    // On a phone Close sits in the preview bar's More menu.
    await openMore();
    await act(async () => (inMenu('[data-testid="dapti-preview-close"]') as HTMLButtonElement).click());
    await settle();
    // Focus lands on the button that brings it back.
    expect(document.activeElement).toBe(q('[data-testid="dapti-preview-show"]'));
    await ask('Dos');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    await act(async () => (q('[data-testid="dapti-tab-chat"]') as HTMLButtonElement).click());
    await ask('Tres');
    expect(q('[data-testid="dapti-preview-dot"]')).toBeNull();
    await ask('Borra la encuesta');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    expect(q('[data-testid="dapti-tabs"]')).toBeNull();
  });

  it('never reopens a form the person closed in this conversation, until they bring it back', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_get_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_2' } })));
    await mount();
    await ask('Agrega una pregunta');
    const close = q('[data-testid="dapti-preview-close"]') as HTMLButtonElement;
    expect(close.getAttribute('aria-label')).toBe(messages.home.daptiHome.closePreview);
    await act(async () => close.click());
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    expect(JSON.parse(sessionStorage.getItem('dapti:closed:conv-1')!)).toEqual(['frm_1']);
    // Another write to it, or a turn about it: still closed.
    await ask('Cambia el título');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    await ask('¿Qué tiene Leads Q1?');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    // A write to another form opens that one.
    await ask('Ahora la encuesta');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    // Closed again, then brought back by the person: open, and no longer closed.
    await act(async () => (q('[data-testid="dapti-preview-close"]') as HTMLButtonElement).click());
    await act(async () => (q('[data-testid="dapti-preview-show"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(JSON.parse(sessionStorage.getItem('dapti:closed:conv-1')!)).toEqual(['frm_1']);
  });

  it('lists the dForms conversations and resumes one, with its last form in the preview', async () => {
    await mount();
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    const rows = qa('[data-testid="dapti-history-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('Form de leads');

    await act(async () => (rows[0] as HTMLButtonElement).click());
    await settle();
    expect(qa('[data-testid="dapti-user-message"]').map((el) => el.textContent)).toEqual([
      `${messages.home.dapti.you}Crea un form de leads`,
    ]);
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');

    // The next message continues that conversation.
    streams.push(sse(writeTurn('dforms_list_forms', {}, 'c-old')));
    await ask('Sigue');
    const last = fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream').at(-1)!;
    expect(JSON.parse(last[1].body).conversationId).toBe('c-old');
    // A resumed conversation is not a new one.
    expect(capture.mock.calls.filter(([name]) => name === 'forms_chat_started')).toHaveLength(0);
  });

  it('keeps the latest counter and shows the memory note once across new chats and resumed ones', async () => {
    const allowance = {
      usage: { mode: 'free' as const, freeUsed: 0, freeLimit: 25, balance: null },
      links: { claude: '/c', chatgpt: '/g', memory: '/m' },
      showMemoryNotice: true,
      locale: 'es' as const,
    };
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    await mount(Promise.resolve(allowance));
    await settle();
    const usageText = () => q('[data-testid="dapti-usage-text"]')?.textContent ?? '';
    expect(usageText()).toContain('0 de 25');
    expect(q('[data-testid="dapti-memory-notice"]')).not.toBeNull();
    await ask('Uno');
    expect(usageText()).toContain('12 de 25');

    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    await settle();
    expect(usageText()).toContain('12 de 25');
    expect(q('[data-testid="dapti-memory-notice"]')).toBeNull();

    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
    expect(usageText()).toContain('12 de 25');
    expect(q('[data-testid="dapti-memory-notice"]')).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/memory-notice')).toHaveLength(1);
  });

  it('sends the chat analytics with the device and the cohort', async () => {
    streams.push(sse(writeTurn('dforms_create_form', { output: 'Created "Encuesta" (frm_2).' })));
    streams.push(sse(writeTurn('voice-agents_create_voice_agent', {})));
    await mount();
    await ask('Crea una encuesta');
    await ask('Y un agente de voz');
    const base = { device: 'desktop', signup_cohort: '2026-11', first_form: true, from_onboarding: false };
    expect(capture).toHaveBeenCalledWith('forms_chat_started', base);
    expect(capture).toHaveBeenCalledWith('forms_form_created_in_chat', { ...base, form_id: 'frm_2' });
    expect(capture).toHaveBeenCalledWith('forms_dapta_action_in_chat', { ...base, tool: 'voice-agents_create_voice_agent' });
    expect(capture.mock.calls.filter(([name]) => name === 'forms_chat_started')).toHaveLength(1);
  });
});

describe('DaptiHome, a resumed conversation', () => {
  /** What the resume route answers for a conversation whose last answer only linked the public form. */
  const RESUMED = {
    conversationId: 'c-trace',
    messages: [
      { role: 'user', text: 'Crea un form de leads', createdAt: 1 },
      {
        role: 'assistant',
        text: 'Listo.',
        createdAt: 2,
        tools: [
          { name: 'dforms_list_forms', status: 'done' },
          { name: 'dforms_update_form', status: 'done' },
        ],
        formIds: ['frm_1'],
        documents: [],
        artifacts: [],
      },
      { role: 'user', text: 'Ahora una encuesta y exporta las respuestas', createdAt: 3 },
      {
        role: 'assistant',
        text: 'Lista: [Abre el formulario público](https://forms.example.com/acme/f/encuesta)',
        createdAt: 4,
        tools: [
          { name: 'dforms_create_form', status: 'done' },
          { name: 'generate_csv', status: 'failed' },
        ],
        formIds: ['frm_2'],
        documents: [{ fileName: 'leads.csv', fileBase64: 'ZW1haWwK', kind: 'csv', title: 'Leads', rowCount: 3, columnCount: 2 }],
        artifacts: [{ id: 'art-1', title: 'Resumen de leads' }],
      },
    ],
  };

  async function openResumed() {
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: unknown) => {
      if (url === '/api/dapti/conversations')
        return json({ conversations: [{ conversationId: 'c-trace', title: 'Form de leads', updatedAt: Date.parse('2026-12-01T15:00:00Z') }] });
      if (url === '/api/dapti/conversations/c-trace') return json(RESUMED);
      return base(url, init);
    });
    await mount();
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
  }

  it('on a phone, a resumed conversation that ended on a question says Dapti is waiting from Preview', async () => {
    narrow = true;
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: unknown) => {
      if (url === '/api/dapti/conversations')
        return json({ conversations: [{ conversationId: 'c-wait', title: 'Talla', updatedAt: Date.parse('2026-12-01T15:00:00Z') }] });
      if (url === '/api/dapti/conversations/c-wait')
        return json({
          conversationId: 'c-wait',
          messages: [
            { role: 'user', text: 'agrega una pregunta de talla', createdAt: 1 },
            {
              role: 'assistant',
              text: WAITING_ANSWERS['dcb-select'],
              createdAt: 2,
              tools: [{ name: 'dforms_update_form', status: 'done' }],
              formIds: ['frm_1'],
              documents: [],
              artifacts: [],
            },
          ],
        });
      return base(url, init);
    });
    await mount();
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
    await act(async () => (q('[data-testid="dapti-tab-preview"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-waiting-dot"]')).not.toBeNull();
    expect(q('[data-testid="dapti-waiting-bar"]')).not.toBeNull();

    // "New conversation" starts with nothing waiting.
    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-waiting-dot"]')).toBeNull();
    expect(q('[data-testid="dapti-waiting-bar"]')).toBeNull();
  });

  it('draws the tool steps of each answer, as they ended', async () => {
    await openResumed();
    const answers = qa('[data-testid="dapti-assistant-message"]');
    expect(answers).toHaveLength(2);
    const steps = (el: Element) => [...el.querySelectorAll('[data-testid="dapti-tool"]')].map((c) => c.getAttribute('data-tool-status'));
    expect(steps(answers[0]!)).toEqual(['done', 'done']);
    expect(steps(answers[1]!)).toEqual(['done', 'failed']);
    expect(answers[0]!.querySelector('[data-testid="dapti-tool"]')!.textContent).toBe(messages.home.dapti.steps.groups.readForms.done);
  });

  it('shows the last form the conversation touched, even when the answer only linked the public form', async () => {
    await openResumed();
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    // Both forms are in the switcher; a form not opened yet shows its id until it loads.
    expect(qa('[data-testid="dapti-preview-forms"] button').map((b) => b.textContent)).toEqual(['frm_1', 'Encuesta']);
  });

  it('brings back the files and reports of the conversation as cards', async () => {
    await openResumed();
    const answers = qa('[data-testid="dapti-assistant-message"]');
    expect(answers[0]!.querySelector('[data-testid="dapti-file"]')).toBeNull();
    expect(answers[1]!.querySelectorAll('[data-testid="dapti-file"]')).toHaveLength(1);
    expect(answers[1]!.querySelector('[data-testid="dapti-file"]')!.textContent).toContain('leads.csv');
    expect(answers[1]!.querySelectorAll('[data-testid="dapti-artifact"]')).toHaveLength(1);
    // The file is never drawn as text.
    expect(host!.textContent).not.toContain('ZW1haWwK');
  });
});

describe('DaptiHome, a reload or a back navigation mid conversation', () => {
  const timing = { ...DAPTI_RECOVERY_TIMING };
  const QUESTION = 'Crea un form QA con 3 preguntas';
  const stored = (withReply: boolean) => ({
    conversationId: 'c-fly',
    messages: [
      { role: 'user', text: 'Hola', createdAt: Date.now() - 60_000 },
      { role: 'assistant', text: 'Hola, ¿qué creamos?', createdAt: Date.now() - 59_000, tools: [], formIds: [], documents: [], artifacts: [] },
      { role: 'user', text: QUESTION, createdAt: Date.now() },
      ...(withReply
        ? [
            {
              role: 'assistant',
              text: 'Listo, creé **Leads Q1**.',
              createdAt: Date.now(),
              tools: [{ name: 'dforms_create_form', status: 'done' }],
              formIds: ['frm_1'],
              documents: [],
              artifacts: [],
            },
          ]
        : []),
    ],
  });

  beforeEach(() => {
    Object.assign(DAPTI_RECOVERY_TIMING, { pollMs: 5, dropWindowMs: 80, reloadWindowMs: 80 });
  });
  afterEach(() => {
    Object.assign(DAPTI_RECOVERY_TIMING, timing);
  });

  /** The tab keeps the chat by workspace id; the workspace code (its public path) never names a key. */
  async function mountIn(accountId = 'acme', context: Partial<DaptiAnalyticsContext> = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <DaptiHome
          m={messages.home.dapti}
          home={messages.home.daptiHome}
          previewM={messages.editor.preview}
          builderHref="/admin/forms"
          daptaUrl={null}
          accountId={accountId}
          accountCode={`${accountId}-code`}
          locale="es"
          timeZone="UTC"
          showAttribution
          analytics={{ ...analytics, ...context }}
        />,
      );
    });
    await settle();
  }

  /** The page goes away (a reload, a link followed in the same tab) and comes back. */
  async function remount(accountId = 'acme', context: Partial<DaptiAnalyticsContext> = {}) {
    await act(async () => root!.unmount());
    host?.remove();
    // A reload starts a new page: nothing of the last one is in memory.
    resetHomeSnapshotsForTests();
    resetLiveTurnsForTests();
    await mountIn(accountId, context);
  }

  /** The person goes to another page of the app and back, in the same page life (a client navigation). */
  async function navigateBack(accountId = 'acme') {
    await act(async () => root!.unmount());
    host?.remove();
    await mountIn(accountId);
  }

  async function waitFor(check: () => boolean) {
    for (let i = 0; i < 60 && !check(); i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
  }

  const inflight = (conversationId: string | null, question = QUESTION) =>
    sessionStorage.setItem('dapti:inflight:acme', JSON.stringify({ conversationId, question, sentAt: Date.now() }));
  const streamPosts = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream');
  const userTexts = () => qa('[data-testid="dapti-user-message"]').map((el) => el.textContent?.replace(messages.home.dapti.you, ''));
  const lastAnswer = () => qa('[data-testid="dapti-assistant-message"]').at(-1);

  /**
   * The resume route answers the stored conversation, without then with the
   * reply after `looksBeforeReply` looks, or once the test calls `land()`.
   */
  function serveFlight(looksBeforeReply: number) {
    const base = fetchMock.getMockImplementation()!;
    let looks = 0;
    let landed = false;
    fetchMock.mockImplementation(async (url: string, init?: unknown) => {
      if (url === '/api/dapti/conversations/c-fly') return json(stored(landed || ++looks > looksBeforeReply));
      return base(url, init);
    });
    return { land: () => (landed = true) };
  }

  it('keeps the conversation of the tab and reopens it after a reload', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } }, 'c-old')));
    await mountIn();
    await ask('Agrega una pregunta');
    expect(sessionStorage.getItem('dapti:conv:acme')).toBe('c-old');
    // The turn ended: no marker is left behind.
    expect(sessionStorage.getItem('dapti:inflight:acme')).toBeNull();

    await remount();
    expect(fetchMock).toHaveBeenCalledWith('/api/dapti/conversations/c-old', expect.anything());
    expect(userTexts()).toEqual(['Crea un form de leads']);
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    // The id never goes into the address.
    expect(window.location.href).not.toContain('c-old');
  });

  it('shows the question and "still working" after a reload mid answer, then the answer and its form', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-fly');
    inflight('c-fly');
    const flight = serveFlight(Number.POSITIVE_INFINITY);
    await mountIn();

    expect(userTexts()).toEqual(['Hola', QUESTION]);
    const waiting = lastAnswer()!;
    expect(waiting.getAttribute('data-status')).toBe('still_working');
    expect(waiting.textContent).toContain(messages.home.dapti.recovery.stillWorking);

    flight.land();
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé Leads Q1.');
    expect(userTexts()).toEqual(['Hola', QUESTION]);
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(streamPosts()).toHaveLength(0);
    expect(sessionStorage.getItem('dapti:inflight:acme')).toBeNull();
  });

  it('opens straight on the answer when it landed before the page came back', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-fly');
    inflight('c-fly');
    serveFlight(0);
    await mountIn();
    expect(lastAnswer()!.getAttribute('data-status')).toBe('done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé Leads Q1.');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(sessionStorage.getItem('dapti:inflight:acme')).toBeNull();
  });

  it('says the answer was lost on reload when nothing lands in time, and Check again never resends', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-fly');
    inflight('c-fly');
    serveFlight(Number.POSITIVE_INFINITY);
    await mountIn();
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'lost');
    expect(q('[data-testid="dapti-lost"]')!.textContent).toContain(messages.home.dapti.recovery.lostReload);
    await act(async () => (q('[data-testid="dapti-check-again"]') as HTMLButtonElement).click());
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'lost');
    expect(lastAnswer()!.getAttribute('data-status')).toBe('lost');
    expect(streamPosts()).toHaveLength(0);
  });

  it('finds a first answer by its title when the page reloaded before the conversation had an id', async () => {
    inflight(null);
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: unknown) => {
      if (url === '/api/dapti/conversations')
        return json({ conversations: [{ conversationId: 'c-fly', title: QUESTION, updatedAt: Date.now() }] });
      if (url === '/api/dapti/conversations/c-fly') return json(stored(true));
      return base(url, init);
    });
    await mountIn();
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé Leads Q1.');
    expect(sessionStorage.getItem('dapti:conv:acme')).toBe('c-fly');

    // The next message continues that conversation.
    streams.push(sse(writeTurn('dforms_list_forms', {}, 'c-fly')));
    await ask('Gracias');
    expect(JSON.parse(streamPosts().at(-1)![1].body).conversationId).toBe('c-fly');
  });

  it('brings the conversation back after leaving the page mid answer', async () => {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    streams.push(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            ctrl = c;
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    await mountIn();
    await ask(QUESTION);
    await act(async () =>
      ctrl.enqueue(encoder.encode(sseText([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'c-fly' } }]))),
    );
    await settle();
    expect(JSON.parse(sessionStorage.getItem('dapti:inflight:acme')!)).toMatchObject({ conversationId: 'c-fly', question: QUESTION });

    serveFlight(1);
    await remount();
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé Leads Q1.');
    expect(streamPosts()).toHaveLength(1);
  });

  it('keeps waiting for a conversation too new for the history', async () => {
    inflight('c-fly');
    const base = fetchMock.getMockImplementation()!;
    let listed = false;
    fetchMock.mockImplementation(async (url: string, init?: unknown) => {
      if (url === '/api/dapti/conversations/c-fly') return listed ? json(stored(true)) : json({ error: 'NOT_FOUND' }, 404);
      return base(url, init);
    });
    await mountIn();
    expect(userTexts()).toEqual([QUESTION]);
    expect(lastAnswer()!.getAttribute('data-status')).toBe('still_working');
    listed = true;
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé Leads Q1.');
    expect(sessionStorage.getItem('dapti:conv:acme')).toBe('c-fly');
  });

  /** The resume route holds `c-slow` until the test lets it answer, as a slow network would. */
  function holdSlowConversation() {
    const base = fetchMock.getMockImplementation()!;
    let answer!: () => void;
    const answered = new Promise<void>((r) => (answer = r));
    fetchMock.mockImplementation(async (url: string, init?: unknown) => {
      if (url === '/api/dapti/conversations/c-slow') {
        await answered;
        return json({ conversationId: 'c-slow', messages: [{ role: 'user', text: 'Hola de antes' }] });
      }
      return base(url, init);
    });
    return async () => {
      answer();
      await settle();
    };
  }

  it('keeps a message sent before the stored conversation came back, with its marker', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-slow');
    const release = holdSlowConversation();
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    streams.push(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            ctrl = c;
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    await mountIn();
    await ask(QUESTION);
    await act(async () =>
      ctrl.enqueue(encoder.encode(sseText([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'c-new' } }]))),
    );
    await settle();

    await release();
    // The turn the person sent is still on screen and still being listened to.
    expect(userTexts()).toEqual([QUESTION]);
    const signal = (streamPosts()[0]![1] as RequestInit).signal;
    expect(signal?.aborted ?? false).toBe(false);
    // A reload still knows the turn was running, in its own conversation.
    expect(JSON.parse(sessionStorage.getItem('dapti:inflight:acme')!)).toMatchObject({ conversationId: 'c-new', question: QUESTION });
    expect(sessionStorage.getItem('dapti:conv:acme')).toBe('c-new');

    await act(async () => {
      ctrl.enqueue(encoder.encode(sseText([{ data: { type: 'final_response', conversation_id: 'c-new', content: 'Listo.' } }, { data: { type: 'done' } }])));
      ctrl.close();
    });
    await settle();
  });

  it('keeps a conversation opened from the history before the stored one came back', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-slow');
    const release = holdSlowConversation();
    await mountIn();
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
    expect(userTexts()).toEqual(['Crea un form de leads']);

    await release();
    expect(userTexts()).toEqual(['Crea un form de leads']);
    expect(sessionStorage.getItem('dapti:conv:acme')).toBe('c-old');
  });

  it('starts "New conversation" empty, and it stays empty after a reload', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-old');
    await mountIn();
    expect(userTexts()).toEqual(['Crea un form de leads']);
    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    await settle();
    expect(userTexts()).toEqual([]);
    expect(sessionStorage.getItem('dapti:conv:acme')).toBeNull();

    await remount();
    expect(userTexts()).toEqual([]);
    expect(q('[data-testid="dapti-suggestions"]')).not.toBeNull();
  });

  it('never reopens a conversation of another workspace', async () => {
    sessionStorage.setItem('dapti:conv:otra', 'c-old');
    sessionStorage.setItem('dapti:inflight:otra', JSON.stringify({ conversationId: 'c-old', question: 'Hola', sentAt: Date.now() }));
    await mountIn('acme');
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/dapti/conversations'))).toBe(false);
    expect(userTexts()).toEqual([]);
    // Switching workspace leaves nothing of the other one in the tab.
    expect(sessionStorage.getItem('dapti:conv:otra')).toBeNull();
    expect(sessionStorage.getItem('dapti:inflight:otra')).toBeNull();
  });

  it('starts empty when the person comes from the onboarding wizard', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-old');
    await mountIn('acme', { fromOnboarding: true });
    expect(userTexts()).toEqual([]);
    expect(sessionStorage.getItem('dapti:conv:acme')).toBeNull();
  });

  it('never scrolls the page to bring the chat up: the home is one screen', async () => {
    const native = Element.prototype.scrollIntoView;
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    } as Element['scrollIntoView'];
    try {
      sessionStorage.setItem('dapti:conv:acme', 'c-fly');
      inflight('c-fly');
      serveFlight(Number.POSITIVE_INFINITY);
      await mountIn();
      expect(userTexts()).toEqual(['Hola', QUESTION]);
      expect(scrolled.filter((el) => el === q('[data-testid="dapti-home"]'))).toHaveLength(0);
    } finally {
      Element.prototype.scrollIntoView = native;
    }
  });

  it('draws the conversation at once when the person comes back to the home, without the empty start page', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } }, 'c-old')));
    await mountIn();
    await ask('Agrega una pregunta');
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    const reads = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/conversations/c-old').length;
    const before = reads();

    // A client navigation away and back: the first render is already the conversation.
    await act(async () => root!.unmount());
    host?.remove();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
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
          analytics={analytics}
        />,
      );
    });
    expect(q('[data-testid="dapti-greeting"]')).toBeNull();
    expect(userTexts()).toEqual(['Agrega una pregunta']);
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-dapti-full')).toBe('true');
    expect(railAutoCollapsed()).toBe(true);
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');

    // The stored copy is read again behind it; it went on differently here
    // (the stub stores another exchange), so it replaces what is on screen.
    await waitFor(() => userTexts()[0] === 'Crea un form de leads');
    expect(reads()).toBe(before + 1);

    // Again: drawn at once from that copy, and the same stored copy leaves it as it is.
    await navigateBack();
    expect(userTexts()).toEqual(['Crea un form de leads']);
    const chat = q('[data-testid="dapti-chat"]');
    await waitFor(() => reads() === before + 2);
    await settle();
    expect(q('[data-testid="dapti-chat"]')).toBe(chat);
    // A reload has no memory of it: the stored conversation is read again.
    await remount();
    expect(reads()).toBe(before + 3);
    expect(userTexts()).toEqual(['Crea un form de leads']);
  });

  it('draws a reload with a kept conversation as a conversation loading, never the start page', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-slow');
    const release = holdSlowConversation();
    await mountIn();
    expect(q('[data-testid="dapti-greeting"]')).toBeNull();
    expect(q('[data-testid="dapti-loading"]')).not.toBeNull();
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-dapti-full')).toBe('true');
    expect(q('[data-testid="dapti-new-chat"]')).not.toBeNull();
    expect(railAutoCollapsed()).toBe(true);
    await release();
    expect(q('[data-testid="dapti-loading"]')).toBeNull();
    expect(userTexts()).toEqual(['Hola de antes']);
  });

  it('shows the start page once a kept conversation turns out to be gone', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-gone');
    await mountIn();
    await waitFor(() => q('[data-testid="dapti-greeting"]') !== null);
    expect(q('[data-testid="dapti-loading"]')).toBeNull();
    expect(q('[data-testid="dapti-suggestions"]')).not.toBeNull();
    expect(railAutoCollapsed()).toBe(false);
  });

  const createdEvents = () => capture.mock.calls.filter(([name]) => name === 'forms_form_created_in_chat');

  it('reports the form a recovered answer created and, on a phone, stays on Chat with a dot on Preview', async () => {
    narrow = true;
    sessionStorage.setItem('dapti:conv:acme', 'c-fly');
    inflight('c-fly');
    const flight = serveFlight(Number.POSITIVE_INFINITY);
    await mountIn();
    expect(createdEvents()).toHaveLength(0);

    flight.land();
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
    expect(q('[data-testid="dapti-preview-dot"]')).not.toBeNull();
    expect(createdEvents()).toEqual([
      [
        'forms_form_created_in_chat',
        { device: 'mobile', signup_cohort: '2026-11', first_form: true, from_onboarding: false, form_id: 'frm_1', recovered: true },
      ],
    ]);
  });

  it('reports the form of an answer that landed before the page came back', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-fly');
    inflight('c-fly');
    serveFlight(0);
    await mountIn();
    expect(lastAnswer()!.getAttribute('data-status')).toBe('done');
    expect(createdEvents()).toHaveLength(1);
    expect(createdEvents()[0]![1]).toMatchObject({ form_id: 'frm_1', recovered: true });
  });

  it('never reports twice a form the page saw created before it went away', async () => {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    streams.push(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            ctrl = c;
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    await mountIn();
    await ask(QUESTION);
    await act(async () =>
      ctrl.enqueue(
        encoder.encode(
          sseText([
            USAGE_FREE,
            { data: { type: 'conversation_id', conversation_id: 'c-fly' } },
            { data: { type: 'tool_started', conversation_id: 'c-fly', data: { tool: 'dforms_create_form' } } },
            { data: { type: 'tool_result', data: { tool: 'dforms_create_form', success: true, output: 'Created "Leads Q1" (frm_1).' } } },
          ]),
        ),
      ),
    );
    await settle();
    expect(createdEvents()).toHaveLength(1);

    serveFlight(1);
    await remount();
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé Leads Q1.');
    expect(createdEvents()).toHaveLength(1);
  });

  const emptyEvents = () => capture.mock.calls.filter(([name]) => name === 'forms_dapti_turn_empty');

  it('reports a turn Dapti ended with no text once, and never again after a reload', async () => {
    streams.push(
      sse([
        USAGE_FREE,
        { data: { type: 'tool_started', conversation_id: 'c-old', data: { tool: 'dforms_update_form' } } },
        { data: { type: 'tool_result', data: { tool: 'dforms_update_form', success: true, input: { form_id: 'frm_1' } } } },
        { data: { type: 'final_response', conversation_id: 'c-old', content: '', agent: 'dapti-lite', model_variant: 'lite-a', message_id: 'msg-7' } },
        { data: { type: 'done' } },
      ]),
    );
    streams.push(sse(writeTurn('dforms_list_forms', {}, 'c-old', 'Tienes 2 forms.')));
    await mountIn();
    await ask('Agrega una pregunta');
    expect(emptyEvents()).toEqual([
      [
        'forms_dapti_turn_empty',
        {
          device: 'desktop',
          signup_cohort: '2026-11',
          first_form: true,
          from_onboarding: false,
          conversation_id: 'c-old',
          last_tool: 'dforms_update_form',
          agent: 'dapti-lite',
          model_variant: 'lite-a',
          has_files: false,
          surface: 'home',
          in_script: false,
        },
      ],
    ]);
    // A turn with text says nothing.
    await ask('¿Cuántos forms tengo?');
    expect(emptyEvents()).toHaveLength(1);
    await remount();
    await settle();
    expect(emptyEvents()).toHaveLength(1);
  });

  it('reports an empty answer found after a reload once, as recovered', async () => {
    const at = Date.now();
    const conversation = {
      conversationId: 'c-fly',
      messages: [
        { role: 'user', text: QUESTION, createdAt: at },
        { role: 'assistant', text: '', createdAt: at + 1, tools: [{ name: 'dforms_create_form', status: 'done' }], formIds: [], documents: [], artifacts: [] },
      ],
    };
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: unknown) =>
      url === '/api/dapti/conversations/c-fly' ? json(conversation) : base(url, init),
    );
    sessionStorage.setItem('dapti:conv:acme', 'c-fly');
    inflight('c-fly');
    await mountIn();
    await waitFor(() => emptyEvents().length > 0);
    expect(emptyEvents()).toHaveLength(1);
    expect(emptyEvents()[0]![1]).toMatchObject({ conversation_id: 'c-fly', last_tool: 'dforms_create_form', recovered: true, surface: 'home' });
    // The same answer read again (the marker gone, or back after a drop) is not a new report.
    inflight('c-fly');
    await remount();
    await settle();
    expect(emptyEvents()).toHaveLength(1);
  });

  it('spends the resource hub arrival in the address, the PDF asked for included', async () => {
    window.history.replaceState(null, '', '/admin?start=chat&flow=recursos&guide=hook-de-dolor&use_case=leads&pdf=1&tab=x');
    await mountIn('acme', { fromOnboarding: true });
    const params = new URL(window.location.href).searchParams;
    for (const key of ['start', 'flow', 'guide', 'use_case', 'pdf']) expect(params.has(key)).toBe(false);
    expect(params.get('tab')).toBe('x');
  });

  it('clears the chat from the onboarding wizard only once: a reload mid answer keeps the turn', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-old');
    window.history.replaceState(null, '', '/admin?start=chat');
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    streams.push(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            ctrl = c;
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    try {
      await mountIn('acme', { fromOnboarding: true });
      expect(userTexts()).toEqual([]);
      // The arrival is spent: a reload of the address does not say it again.
      expect(new URL(window.location.href).searchParams.has('start')).toBe(false);

      await ask(QUESTION);
      await act(async () =>
        ctrl.enqueue(encoder.encode(sseText([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'c-fly' } }]))),
      );
      await settle();

      // The page comes back with the props it was first rendered with (a back
      // navigation restores them from the router's cache).
      serveFlight(Number.POSITIVE_INFINITY);
      await remount('acme', { fromOnboarding: true });
      expect(userTexts()).toEqual(['Hola', QUESTION]);
      expect(lastAnswer()!.getAttribute('data-status')).toBe('still_working');
      expect(JSON.parse(sessionStorage.getItem('dapti:inflight:acme')!)).toMatchObject({ conversationId: 'c-fly', question: QUESTION });
      expect(streamPosts()).toHaveLength(1);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('forgets a stored conversation the history no longer has', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-gone');
    await mountIn();
    expect(userTexts()).toEqual([]);
    expect(q('[role="alert"]')).toBeNull();
    expect(sessionStorage.getItem('dapti:conv:acme')).toBeNull();
  });

  /** A stream the test feeds by hand, that errors when the request is aborted, as a real fetch does. */
  function heldStream() {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    streams.push(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const signal = () => (streamPosts()[0]![1] as RequestInit).signal!;
    let armed = false;
    return {
      push: (frames: SseFrame[]) => {
        // Sent by now: an abort of the request errors the body, as a real fetch does.
        if (!armed) {
          armed = true;
          signal().addEventListener('abort', () => ctrl.error(new DOMException('aborted', 'AbortError')));
        }
        ctrl.enqueue(encoder.encode(sseText(frames)));
      },
      close: () => ctrl.close(),
      signal,
    };
  }
  const flightReads = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/conversations/c-fly').length;

  it('keeps the turn running through a visit to another page, and shows it live on the way back', async () => {
    const stream = heldStream();
    await mountIn();
    await ask(QUESTION);
    await act(async () =>
      stream.push([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'c-fly' } }, { data: { type: 'llm_token', data: { token: 'Creando el form' } } }]),
    );
    await settle();

    await navigateBack();
    // The request was never aborted: Dapti's answer still comes in.
    expect(stream.signal().aborted).toBe(false);
    expect(userTexts()).toEqual([QUESTION]);
    expect(lastAnswer()!.getAttribute('data-status')).toBe('streaming');
    expect(lastAnswer()!.textContent).toContain('Creando el form');
    expect(q(`button[aria-label="${messages.home.dapti.stop}"]`)).not.toBeNull();

    await act(async () => {
      stream.push([{ data: { type: 'final_response', conversation_id: 'c-fly', content: 'Listo, creé el form.' } }, { data: { type: 'done' } }]);
      stream.close();
    });
    await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé el form.');
    // The turn ended on screen: no marker left, nothing looked for, nothing sent twice.
    expect(sessionStorage.getItem('dapti:inflight:acme')).toBeNull();
    expect(sessionStorage.getItem('dapti:conv:acme')).toBe('c-fly');
    expect(flightReads()).toBe(0);
    expect(streamPosts()).toHaveLength(1);
  });

  it('shows the answer of a turn that ended while the person was on another page', async () => {
    const stream = heldStream();
    await mountIn();
    await ask(QUESTION);
    await act(async () => stream.push([USAGE_FREE]));
    await settle();

    // Away: the turn names its conversation, writes a form and ends.
    await act(async () => root!.unmount());
    host?.remove();
    await act(async () => {
      stream.push([
        { data: { type: 'conversation_id', conversation_id: 'c-fly' } },
        { data: { type: 'tool_started', conversation_id: 'c-fly', data: { tool: 'dforms_create_form' } } },
        { data: { type: 'tool_result', data: { tool: 'dforms_create_form', success: true, output: 'Created "Leads Q1" (frm_1).' } } },
        { data: { type: 'final_response', conversation_id: 'c-fly', content: 'Listo, creé Leads Q1.' } },
        { data: { type: 'done' } },
      ]);
      stream.close();
    });
    await settle();
    // A reload now would find it: the marker learned the conversation.
    expect(JSON.parse(sessionStorage.getItem('dapti:inflight:acme')!)).toMatchObject({ conversationId: 'c-fly', question: QUESTION });

    await mountIn();
    expect(lastAnswer()!.getAttribute('data-status')).toBe('done');
    expect(lastAnswer()!.textContent).toContain('Listo, creé Leads Q1.');
    // What the page missed is done now, once: the form shows, the marker goes.
    await waitFor(() => q('[data-testid="dapti-preview"]')?.getAttribute('data-form-id') === 'frm_1');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(createdEvents()).toHaveLength(1);
    expect(sessionStorage.getItem('dapti:inflight:acme')).toBeNull();
    expect(sessionStorage.getItem('dapti:conv:acme')).toBe('c-fly');
    expect(flightReads()).toBe(0);
  });

  describe("the onboarding script's build", () => {
    /** On the list of questions, waiting for "Así está bien". */
    const atQuestions = () => {
      const s = startScript(GENERAL_SCRIPT, { start: 'leads', website: null, kit: null, questions: [{ label: '¿Cómo te llamas?' }] });
      return { ...s, step: 'questions', trail: ['website', 'questions'] };
    };
    beforeEach(() => {
      localStorage.removeItem(scriptKey('acme'));
      // The form as the build leaves it: its questions and its ending.
      (FORMS.frm_1!.config as Record<string, unknown>).ending = { headline: 'Gracias' };
    });
    afterEach(() => localStorage.removeItem(scriptKey('acme')));

    it('shows the next steps when its answer landed before a reload', async () => {
      storeScript('acme', nameScriptConversation(startTurn(advanceScript(GENERAL_SCRIPT, atQuestions(), 'questions'), 'build', QUESTION), 'c-fly'));
      sessionStorage.setItem('dapti:conv:acme', 'c-fly');
      inflight('c-fly');
      serveFlight(0);
      await mountIn();
      expect(lastAnswer()!.getAttribute('data-status')).toBe('done');
      expect(readScript('acme')).toMatchObject({ status: 'running', step: 'next', data: { formId: 'frm_1' } });
      expect(q('[data-testid="dapti-script-next"]')).not.toBeNull();
      expect(streamPosts()).toHaveLength(0);
    });

    it('a build never found again leaves its buttons, not a script that waits for ever', async () => {
      storeScript('acme', nameScriptConversation(startTurn(advanceScript(GENERAL_SCRIPT, atQuestions(), 'questions'), 'build', QUESTION), 'c-fly'));
      sessionStorage.setItem('dapti:conv:acme', 'c-fly');
      inflight('c-fly');
      serveFlight(Number.POSITIVE_INFINITY);
      const lost = { ...LOST_BUILD_TIMING };
      Object.assign(LOST_BUILD_TIMING, { pollMs: 5, quietMs: 0 });
      try {
        await mountIn();
        await waitFor(() => lastAnswer()?.getAttribute('data-status') === 'lost');
        await waitFor(() => q('[data-testid="dapti-script-approve"]') !== null);
      } finally {
        Object.assign(LOST_BUILD_TIMING, lost);
      }
      expect(readScript('acme')).toMatchObject({ status: 'running', step: 'questions', turnFailed: true, data: { buildFailed: true } });
      expect(readScript('acme')!.turn).toBeUndefined();
      expect(streamPosts()).toHaveLength(0);
    });

    it.each([
      ['not found', 404],
      ['not readable now', 502],
    ])('a reload whose conversation is %s keeps the step and goes on in the empty chat', async (_why, status) => {
      storeScript('acme', nameScriptConversation({ ...atQuestions(), firstTurnAt: Date.now() }, 'c-away'));
      sessionStorage.setItem('dapti:conv:acme', 'c-away');
      const base = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((...args: unknown[]) =>
        String(args[0]).startsWith('/api/dapti/conversations/c-away') ? Promise.resolve(new Response('{}', { status })) : base(...args),
      );
      await mountIn();
      expect(q('[data-testid="dapti-script-approve"]')).not.toBeNull();
      expect(readScript('acme')).toMatchObject({ status: 'running', step: 'questions', conversationId: null });
      expect(sessionStorage.getItem('dapti:conv:acme')).toBeNull();
      // And again: it does not depend on that conversation any more.
      await remount();
      expect(q('[data-testid="dapti-script-approve"]')).not.toBeNull();
    });

    it('the way out is kept as offered when Dapti answers nothing, and still is after a reload', async () => {
      // No stream pushed: the route answers 502.
      storeScript('acme', { ...atQuestions(), data: { ...atQuestions().data, questions: undefined } });
      await mountIn();
      expect(streamPosts()).toHaveLength(1);
      expect(readScript('acme')).toMatchObject({ status: 'running', step: 'questions', turnFailed: true, data: { askFailed: 'failed' } });
      await remount();
      expect(streamPosts()).toHaveLength(1);
      expect(readScript('acme')).toMatchObject({ status: 'running', step: 'questions', turnFailed: true });
    });

    it('keeps the form and the end of a turn that ended while the person was on another page', async () => {
      const stream = heldStream();
      storeScript('acme', atQuestions());
      await mountIn();
      await act(async () => (q('[data-testid="dapti-script-approve"]') as HTMLButtonElement).click());
      await settle();
      expect(streamPosts()).toHaveLength(1);
      expect(userTexts()).toEqual([`${messages.home.dapti.script.buildRequest}\n1. ¿Cómo te llamas?`]);
      await act(async () => stream.push([USAGE_FREE]));
      await settle();

      // Away: the turn names its conversation, creates the form and ends.
      await act(async () => root!.unmount());
      host?.remove();
      await act(async () => {
        stream.push([
          { data: { type: 'conversation_id', conversation_id: 'c-fly' } },
          { data: { type: 'tool_started', conversation_id: 'c-fly', data: { tool: 'dforms_create_form' } } },
          { data: { type: 'tool_result', data: { tool: 'dforms_create_form', success: true, output: 'Created "Leads Q1" (frm_1).' } } },
          { data: { type: 'final_response', conversation_id: 'c-fly', content: 'Listo, creé Leads Q1.' } },
          { data: { type: 'done' } },
        ]);
        stream.close();
      });
      await settle();

      // Back: the chat replays it before the script's own mount, and none of it is lost.
      await mountIn();
      expect(lastAnswer()!.getAttribute('data-status')).toBe('done');
      expect(readScript('acme')).toMatchObject({ status: 'running', step: 'next', conversationId: 'c-fly', data: { formId: 'frm_1' } });
      expect(q('[data-testid="dapti-script-next"]')).not.toBeNull();
      expect(streamPosts()).toHaveLength(1);
    });
  });

  it('stops a turn picked up on the way back with Stop', async () => {
    const stream = heldStream();
    await mountIn();
    await ask(QUESTION);
    await act(async () => stream.push([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'c-fly' } }]));
    await settle();
    await navigateBack();
    await act(async () => (q(`button[aria-label="${messages.home.dapti.stop}"]`) as HTMLButtonElement).click());
    await settle();
    expect(stream.signal().aborted).toBe(true);
    expect(sessionStorage.getItem('dapti:inflight:acme')).toBeNull();
    expect(q(`button[aria-label="${messages.home.dapti.stop}"]`)).toBeNull();
  });

  it('drops a turn left running when the person starts a new conversation', async () => {
    const stream = heldStream();
    await mountIn();
    await ask(QUESTION);
    await act(async () => stream.push([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'c-fly' } }]));
    await settle();
    await navigateBack();
    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    await settle();
    expect(stream.signal().aborted).toBe(true);
    expect(userTexts()).toEqual([]);
    // Nothing of it comes back on the next visit.
    await navigateBack();
    expect(userTexts()).toEqual([]);
  });
});

describe('DaptiHome, the workspace the tab shows', () => {
  const pinOf = (init: RequestInit | undefined) => new Headers(init?.headers).get('x-dapti-workspace');
  let switchWorkspace: ReturnType<typeof vi.fn>;

  async function mountNamed() {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <DaptiHome
          m={messages.home.dapti}
          home={messages.home.daptiHome}
          previewM={messages.editor.preview}
          builderHref="/admin/forms"
          daptaUrl={null}
          accountId="acme"
          accountName="Acme"
          accountCode="acme-code"
          locale="es"
          timeZone="UTC"
          showAttribution
          analytics={analytics}
          switchWorkspace={switchWorkspace}
        />,
      );
    });
  }

  beforeEach(() => {
    switchWorkspace = vi.fn(async () => {
      // A switch that went through redirects, as the server action does.
      throw Object.assign(new Error('NEXT_REDIRECT'), { digest: 'NEXT_REDIRECT;replace;/admin;307;' });
    });
  });

  it('pins the tab\'s workspace on the message, the preview, the history and a resumed conversation', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mountNamed();
    await ask('Agrega una pregunta');
    const stream = fetchMock.mock.calls.find(([url]) => url === '/api/dapti/stream')!;
    expect(JSON.parse(stream[1].body).workspaceId).toBe('acme');
    const formCall = fetchMock.mock.calls.find(([url]) => url === '/api/dapti/forms/frm_1')!;
    expect(pinOf(formCall[1])).toBe('acme');

    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    const list = fetchMock.mock.calls.find(([url]) => url === '/api/dapti/conversations')!;
    expect(pinOf(list[1])).toBe('acme');
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
    const one = fetchMock.mock.calls.find(([url]) => url === '/api/dapti/conversations/c-old')!;
    expect(pinOf(one[1])).toBe('acme');
  });

  it('names both workspaces when another tab switched dForms, and "Stay" switches back to this tab\'s one', async () => {
    streams.push(json({ error: 'WORKSPACE_CHANGED', current: { accountId: 'other', name: 'Otra' } }, 409));
    await mountNamed();
    await ask('Crea un form');
    const card = q('[data-testid="dapti-workspace-changed"]')!;
    expect(card.textContent).toContain(messages.home.dapti.workspace.changed.replace('{tab}', 'Acme').replace('{current}', 'Otra'));
    await act(async () => (q('[data-testid="dapti-workspace-stay"]') as HTMLButtonElement).click());
    await settle();
    expect(switchWorkspace).toHaveBeenCalledWith('acme');
    expect(q('[data-testid="dapti-workspace-changed"]')).toBeNull();
    expect((q('[data-testid="dapti-input"]') as HTMLTextAreaElement).value).toBe('Crea un form');
    // Nothing was sent again.
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream')).toHaveLength(1);
  });

  it('keeps the card when the switch back is refused', async () => {
    switchWorkspace.mockResolvedValueOnce({ error: 'forbidden' });
    streams.push(json({ error: 'WORKSPACE_CHANGED', current: { accountId: 'other', name: 'Otra' } }, 409));
    await mountNamed();
    await ask('Crea un form');
    await act(async () => (q('[data-testid="dapti-workspace-stay"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-workspace-changed"]')?.textContent).toContain(
      messages.home.dapti.workspace.stayFailed.replace('{tab}', 'Acme'),
    );
  });
});

describe('DaptiHome, the page keeps up with Dapti', () => {
  beforeEach(() => refresh.mockReset());

  it('refreshes the page data (forms, submissions, recent activity) after a turn that created a form, never after a read', async () => {
    streams.push(sse(writeTurn('dforms_create_form', { output: 'Created "Encuesta" (frm_2).' })));
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    await mount();
    await ask('Crea una encuesta');
    expect(refresh).toHaveBeenCalledTimes(1);
    await ask('¿Qué forms tengo?');
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each(['dforms_delete_response', 'dforms_delete_responses', 'dforms_delete_form', 'dforms_duplicate_form'])(
    'refreshes it after %s too',
    async (tool) => {
      streams.push(sse(writeTurn(tool, { input: { form_id: 'frm_1' } })));
      await mount();
      await ask('Hazlo');
      expect(refresh).toHaveBeenCalledTimes(1);
    },
  );

  it('does not refresh after a write that failed, nor in the middle of a turn', async () => {
    streams.push(sse(writeTurn('dforms_delete_form', { success: false, input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Bórralo');
    expect(refresh).not.toHaveBeenCalled();

    // One refresh per turn, at its end, however many writes it made.
    streams.push(
      sse([
        USAGE_FREE,
        { data: { type: 'tool_result', conversation_id: 'conv-1', data: { tool: 'dforms_delete_response', success: true, input: { form_id: 'frm_1' } } } },
        { data: { type: 'tool_result', data: { tool: 'dforms_delete_response', success: true, input: { form_id: 'frm_1' } } } },
        { data: { type: 'final_response', conversation_id: 'conv-1', content: 'Listo.' } },
        { data: { type: 'done' } },
      ]),
    );
    await ask('Borra dos respuestas');
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('DaptiHome, the Conversations panel', () => {
  let rows: { conversationId: string; title: string; updatedAt: number }[];
  const open = async () => {
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
  };

  beforeEach(() => {
    rows = [];
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      url === '/api/dapti/conversations' ? json({ conversations: rows }) : base(url, init),
    );
  });

  it('shows a new conversation in the open panel after its first answer', async () => {
    streams.push(sse(writeTurn('dforms_list_forms', {}, 'conv-new')));
    await mount();
    await open();
    expect(q('[data-testid="dapti-history-empty"]')).not.toBeNull();
    rows = [{ conversationId: 'conv-new', title: 'Qué forms tengo', updatedAt: Date.now() }];
    await ask('¿Qué forms tengo?');
    const listed = qa('[data-testid="dapti-history-row"]');
    expect(listed.map((r) => r.getAttribute('data-conversation-id'))).toEqual(['conv-new']);
    expect(listed[0]!.getAttribute('aria-current')).toBe('true');
  });

  it('shows the time for today and yesterday, so two rows with the same title read apart', async () => {
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    rows = [
      { conversationId: 'a', title: 'Resume las respuestas', updatedAt: now - 60_000 },
      { conversationId: 'b', title: 'Resume las respuestas', updatedAt: now - 3 * 60_000 },
      { conversationId: 'c', title: 'Viejo', updatedAt: now - 5 * day },
    ];
    await mount();
    await open();
    const stamps = qa('[data-testid="dapti-history-when"]').map((el) => el.textContent);
    const time = (at: number) => new Intl.DateTimeFormat('es', { timeStyle: 'short', timeZone: 'UTC' }).format(new Date(at));
    const date = (at: number) => new Intl.DateTimeFormat('es', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(at));
    // Right after midnight UTC a minute ago is yesterday: either way it carries the time.
    expect(stamps[0]).toContain(time(now - 60_000));
    expect(stamps[1]).toContain(time(now - 3 * 60_000));
    expect(stamps[0]).not.toBe(stamps[1]);
    expect(stamps[2]).toBe(date(now - 5 * day));
  });

  it('floats over the chat, and closes with Escape or a click outside it', async () => {
    rows = [{ conversationId: 'a', title: 'Uno', updatedAt: Date.now() }];
    await mount();
    await open();
    const panel = q('[data-testid="dapti-history"]')!;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.className).toMatch(/\babsolute\b|\bfixed\b/);
    // The chat stays where it was: the panel is not in the page's flow before it.
    expect(q('[data-testid="dapti-history-anchor"]')!.contains(panel)).toBe(true);

    // A click inside keeps it open.
    await act(async () => panel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(q('[data-testid="dapti-history"]')).not.toBeNull();
    await act(async () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(q('[data-testid="dapti-history"]')).toBeNull();
    expect(q('[data-testid="dapti-history-toggle"]')!.getAttribute('aria-expanded')).toBe('false');

    await open();
    await act(async () => q('[data-testid="dapti-chat"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
    expect(q('[data-testid="dapti-history"]')).toBeNull();

    // The close button, for a phone's sheet.
    await open();
    await act(async () => (q('[data-testid="dapti-history-close"]') as HTMLButtonElement).click());
    expect(q('[data-testid="dapti-history"]')).toBeNull();
  });
});

describe('DaptiHome, what the preview follows', () => {
  /** One turn that makes several writes, in order. */
  function writesTurn(writes: [tool: string, input: Record<string, unknown>][], conversationId = 'conv-1'): SseFrame[] {
    return [
      USAGE_FREE,
      ...writes.map(([tool, input]) => ({ data: { type: 'tool_result', conversation_id: conversationId, data: { tool, success: true, input } } })),
      { data: { type: 'final_response', conversation_id: conversationId, content: 'Listo.' } },
      { data: { type: 'done' } },
    ];
  }

  const formReads = (id: string) => fetchMock.mock.calls.filter(([url]) => url === `/api/dapti/forms/${id}`).length;

  it.each(['dforms_update_form_notification', 'dforms_set_destinations', 'dforms_set_form_slug', 'dforms_move_form', 'dforms_delete_responses'])(
    'leaves the layout as it was after %s: no preview opens beside the chat',
    async (tool) => {
      streams.push(sse(writeTurn(tool, { input: { form_id: 'frm_1' } })));
      await mount();
      await ask('Apaga su correo de nuevas respuestas');
      expect(q('[data-testid="dapti-preview"]')).toBeNull();
      expect(q('[data-testid="dapti-tabs"]')).toBeNull();
      expect(formReads('frm_1')).toBe(0);
    },
  );

  it('on a phone, a notification change neither opens the preview nor leaves Chat', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_update_form_notification', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    await act(async () => (q('[data-testid="dapti-tab-chat"]') as HTMLButtonElement).click());
    const reads = formReads('frm_1');
    await ask('Apaga su correo de nuevas respuestas');
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
    // The form on screen is the one it changed: read again, in place.
    expect(formReads('frm_1')).toBe(reads + 1);
  });

  it('reads the form on screen again only when the quiet write is about it', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_set_form_slug', { input: { form_id: 'frm_2' } })));
    await mount();
    await ask('Uno');
    const reads = formReads('frm_1');
    await ask('Cambia el link de la encuesta');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(formReads('frm_1')).toBe(reads);
    expect(formReads('frm_2')).toBe(0);
  });

  it('puts the preview aside when a turn works on a folder or a link page, and brings it back on request', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_delete_responses', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writesTurn([['dforms_delete_folder', { folder_id: 'fld_1' }], ['dforms_delete_link_page', { link_page_id: 'lp_1' }]])));
    await mount();
    await ask('Agrega una pregunta');
    await ask('Borra sus respuestas');
    // Deleting responses changes nothing the form draws: it stays as it was.
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');

    await ask('Borra la carpeta y la página de links');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    const show = q('[data-testid="dapti-preview-show"]') as HTMLButtonElement;
    expect(show).not.toBeNull();
    expect(show.textContent).toContain(messages.home.daptiHome.aside.show);

    // The form is kept: one click shows it again, with the switcher as it was.
    await act(async () => show.click());
    await settle();
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
    expect(q('[data-testid="dapti-preview-show"]')).toBeNull();
  });

  it('keeps the preview when the same turn also changed a form, and a later form write brings it back', async () => {
    streams.push(sse(writesTurn([['dforms_update_form', { form_id: 'frm_1' }], ['dforms_create_folder', { name: 'Q1' }]])));
    streams.push(sse(writesTurn([['dforms_rename_folder', { folder_id: 'fld_1' }]])));
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_2' } })));
    await mount();
    await ask('Cambia el título y crea una carpeta');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');

    await ask('Renombra la carpeta');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();

    await ask('Ahora cambia la encuesta');
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_2');
    expect(q('[data-testid="dapti-preview-show"]')).toBeNull();
  });

  it('on a phone, a folder turn ends on Chat with no tabs, and "Show the form" opens Preview', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_create_link_page', { input: { title: 'Links' } })));
    await mount();
    await ask('Agrega una pregunta');
    await act(async () => (q('[data-testid="dapti-tab-chat"]') as HTMLButtonElement).click());
    await ask('Crea una página de links');
    expect(q('[data-testid="dapti-tabs"]')).toBeNull();
    expect(q('[data-testid="dapti-log"]')!.hasAttribute('hidden')).toBe(false);

    await act(async () => (q('[data-testid="dapti-preview-show"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('preview');
  });

  it('resumes a conversation whose last turn worked on a folder with its preview aside', async () => {
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: unknown) => {
      if (url === '/api/dapti/conversations')
        return json({ conversations: [{ conversationId: 'c-aside', title: 'Carpetas', updatedAt: Date.parse('2026-12-01T15:00:00Z') }] });
      if (url === '/api/dapti/conversations/c-aside')
        return json({
          conversationId: 'c-aside',
          messages: [
            { role: 'user', text: 'Cambia el título', createdAt: 1 },
            { role: 'assistant', text: 'Listo.', createdAt: 2, tools: [], formIds: ['frm_1'], documents: [], artifacts: [] },
            { role: 'user', text: 'Borra la carpeta', createdAt: 3 },
            { role: 'assistant', text: 'Borrada.', createdAt: 4, tools: [], formIds: [], previewAside: true, documents: [], artifacts: [] },
          ],
        });
      return base(url, init);
    });
    await mount();
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    await act(async () => (q('[data-testid="dapti-preview-show"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');
  });
});

describe('DaptiHome, the chat height on a desktop', () => {
  const nativeScrollIntoView = Element.prototype.scrollIntoView;
  let scrolled: Element[] = [];
  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    } as Element['scrollIntoView'];
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = nativeScrollIntoView;
  });

  it('keeps its compact first look before the first message', async () => {
    await mount();
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    expect(panels.className).not.toContain('md:flex-1');
    expect(panels.style.height).toBe('');
  });

  it('takes the home’s box with CSS once the chat is going, and never scrolls the page', async () => {
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    await mount();
    await ask('¿Qué forms tengo?');
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    const home = q('[data-testid="dapti-home"]') as HTMLElement;
    // A column of flex boxes down to the message list: nothing measured in JS.
    expect(home.className).toContain('md:flex-1');
    expect(home.className).toContain('md:min-h-0');
    expect(panels.className).toContain('md:flex-1');
    expect(panels.className).toContain('md:min-h-0');
    expect(panels.style.getPropertyValue('--dapti-desktop-h')).toBe('');
    expect(home.style.minHeight).toBe('');
    expect(scrolled.filter((el) => el === home)).toHaveLength(0);
  });

  it('carries the "What is Dapti?" button on the start page and in a conversation, only where the shell offers it', async () => {
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    const opened: (HTMLElement | null)[] = [];
    await mount(null, { label: '¿Qué es Dapti?', open: (opener) => opened.push(opener) });
    const button = () => q('[data-testid="dapti-actions"] [data-testid="dapti-info"]') as HTMLButtonElement | null;
    expect(button()!.getAttribute('aria-label')).toBe('¿Qué es Dapti?');
    await ask('¿Qué forms tengo?');
    expect(q('[data-testid="dapti-actions"]')!.getAttribute('data-bar')).toBe('true');
    await act(async () => button()!.click());
    expect(opened).toEqual([button()]);
    await act(async () => root!.unmount());
    host!.remove();
    await mount();
    expect(button()).toBeNull();
  });

  it('pins the chat’s bar at the top in a conversation: its own surface and a line under it', async () => {
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    await mount();
    const bar = () => q('[data-testid="dapti-actions"]') as HTMLElement;
    expect(bar().hasAttribute('data-bar')).toBe(false);
    await ask('¿Qué forms tengo?');
    expect(bar().getAttribute('data-bar')).toBe('true');
    expect(bar().className).toContain('md:border-b');
    expect(bar().className).toContain('md:bg-sidebar');
    expect(bar().className).toContain('md:shrink-0');
    // The bar is outside the messages' scroll region.
    expect(q('[data-testid="dapti-log"]')!.contains(bar())).toBe(false);
  });

  it('keeps a tall preview inside its own row: the grid row never grows past the box', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    expect(q('[data-testid="dapti-preview"]')).not.toBeNull();
    expect(panels.className).toContain('md:grid-rows-[minmax(0,1fr)]');
  });

  it('puts the home’s box back at its top between the start page and a conversation', async () => {
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    await mount();
    const box = document.createElement('div');
    box.setAttribute('data-dapti-home', '');
    host!.parentElement!.insertBefore(box, host!);
    box.appendChild(host!);
    box.scrollTop = 240;
    Object.defineProperty(box, 'scrollTop', { value: 240, writable: true, configurable: true });
    await ask('¿Qué forms tengo?');
    expect(box.scrollTop).toBe(0);
    box.scrollTop = 120;
    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    await settle();
    expect(box.scrollTop).toBe(0);
    document.body.appendChild(host!);
    box.remove();
  });

  it('opens a conversation from the history without scrolling the page', async () => {
    await mount();
    await act(async () => (q('[data-testid="dapti-history-toggle"]') as HTMLButtonElement).click());
    await settle();
    await act(async () => (qa('[data-testid="dapti-history-row"]')[0] as HTMLButtonElement).click());
    await settle();
    const home = q('[data-testid="dapti-home"]') as HTMLElement;
    expect(home.getAttribute('data-dapti-full')).toBe('true');
    expect(scrolled.filter((el) => el === home)).toHaveLength(0);
    expect(railAutoCollapsed()).toBe(true);
  });
});

describe('DaptiHome, the signal an open builder listens to', () => {
  /** Every message posted on a `BroadcastChannel`, with its channel name. */
  let posted: { channel: string; data: unknown }[];
  beforeEach(() => {
    posted = [];
    class FakeChannel {
      onmessage: ((e: MessageEvent) => void) | null = null;
      constructor(readonly name: string) {}
      postMessage(data: unknown) {
        posted.push({ channel: this.name, data });
      }
      close() {}
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
  });

  const signals = () => posted.filter((p) => p.channel === 'dforms:form-writes').map((p) => p.data);

  it.each([
    ['dforms_update_form', { input: { form_id: 'frm_1' } }, 'frm_1'],
    ['dforms_delete_form', { input: { form_id: 'frm_1' } }, 'frm_1'],
    ['dforms_set_form_slug', { input: { form_id: 'frm_1' } }, 'frm_1'],
    ['dforms_create_form', { output: 'Created "Encuesta" (frm_2).' }, 'frm_2'],
  ])('posts one signal with the form id after %s', async (tool, data, formId) => {
    streams.push(sse(writeTurn(tool, data)));
    await mount();
    await ask('Hazlo');
    expect(signals()).toEqual([{ v: 1, formId, via: 'dapti', at: expect.any(Number) }]);
  });

  it('posts none for a failed write, a read, a tool outside dForms or a write that names no form', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { success: false, input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_get_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('commit_update_flow', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_update_brand_kit', { input: {} })));
    await mount();
    await ask('Uno');
    await ask('Dos');
    await ask('Tres');
    await ask('Cuatro');
    expect(signals()).toEqual([]);
  });
});

describe('DaptiHome, arriving from the onboarding', () => {
  const streamPosts = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream');
  const lastBody = () => JSON.parse(String((streamPosts().at(-1)![1] as RequestInit).body)) as { onboarding?: unknown };
  const click = async (id: string) => {
    await act(async () => (q(`[data-testid="${id}"]`) as HTMLElement).click());
    await settle();
  };

  beforeEach(() => {
    localStorage.removeItem(scriptKey('acme'));
    (FORMS.frm_1!.config as Record<string, unknown>).ending = { headline: 'Gracias' };
  });
  afterEach(() => {
    localStorage.removeItem(scriptKey('acme'));
    window.history.replaceState(null, '', '/');
  });

  async function arrive(over: Partial<Parameters<typeof DaptiHome>[0]> = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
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
          analytics={{ ...analytics, fromOnboarding: true }}
          onboardingArrival={{ flow: 'general', useCase: 'leads', domain: null, about: { purpose: 'agendar visitas' } }}
          {...over}
        />,
      );
    });
    await settle();
  }
  /** On the list of questions, as the tab kept it. */
  const keepQuestions = () => {
    const s = startScript(GENERAL_SCRIPT, { start: 'leads', website: null, kit: null, questions: [{ label: '¿Cómo te llamas?' }] });
    storeScript('acme', { ...s, step: 'questions', trail: ['website', 'questions'] });
  };

  it('opens on the website question with no form, no suggestions and the address spent', async () => {
    // The demo of an older address is nobody's: it is neither read nor kept.
    window.history.replaceState(null, '', '/admin?start=chat&use_case=leads&demo=frm_demo');
    await arrive();
    expect(q('[data-testid="dapti-script-website"]')).not.toBeNull();
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
    expect(q('[data-testid="dapti-suggestions"]')).toBeNull();
    expect(q('[data-dapti-script-running]')).not.toBeNull();
    const params = new URL(window.location.href).searchParams;
    for (const key of ['start', 'use_case', 'demo']) expect(params.has(key)).toBe(false);
    expect(streamPosts()).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('frm_demo'))).toBe(false);
  });

  it('tells the onboarding funnel whether the person is on the team, from what /v1/me said', async () => {
    const asked = () => capture.mock.calls.filter(([event]) => event === 'forms_onb_website_asked').map(([, props]) => props);
    await arrive({ analytics: { ...analytics, fromOnboarding: true, staff: true } });
    expect(asked().at(-1)).toMatchObject({ is_staff: true });
    await act(async () => root!.unmount());
    host?.remove();
    localStorage.removeItem(scriptKey('acme'));
    capture.mockClear();
    await arrive();
    expect(asked().at(-1)).toMatchObject({ is_staff: false });
  });

  it('with a form published since, a script kept before its own form gives way to the start page', async () => {
    await arrive();
    expect(readScript('acme')).toMatchObject({ status: 'running', step: 'website' });
    await act(async () => root!.unmount());
    host?.remove();
    await arrive({ onboardingArrival: null, hasLiveForm: true });
    expect(q('[data-testid="dapti-script-website"]')).toBeNull();
    expect(q('[data-testid="dapti-suggestions"]')).not.toBeNull();
    expect(readScript('acme')).toMatchObject({ status: 'done', endedBy: 'published' });
  });

  it('a message typed on a step carries what is known, and the step waits under the answer', async () => {
    streams.push(sse(writeTurn('dforms_list_forms', {}, 'c-1', 'Es gratis.')));
    await arrive();
    await ask('¿Cuánto cuesta?');
    expect(lastBody().onboarding).toEqual({ flow: 'general', useCase: 'leads', about: { purpose: 'agendar visitas' } });
    expect(readScript('acme')).toMatchObject({ status: 'running', step: 'website', conversationId: 'c-1' });
    const order = qa('[data-testid="dapti-user-message"], [data-testid="dapti-assistant-message"], [data-testid="dapti-script-website"]');
    expect(order.map((el) => el.getAttribute('data-testid'))).toEqual(['dapti-user-message', 'dapti-assistant-message', 'dapti-script-website']);
  });

  it('approving builds, and publishing from the card of Dapti publishes for the script too', async () => {
    keepQuestions();
    streams.push(sse(writeTurn('dforms_create_form', { output: 'Created "Leads Q1" (frm_1).' }, 'c-1', `Listo.\n\n${READY}`)));
    await arrive();
    await click('dapti-script-approve');
    expect(lastBody().onboarding).toEqual({ flow: 'general', start: 'leads', questions: 1, noWebsite: true });
    expect(readScript('acme')).toMatchObject({ step: 'next', data: { formId: 'frm_1', ready: true } });
    // The card of Dapti steps aside for the script's own next steps.
    expect(qa('[data-dcb-type="dcb-select"]')).toHaveLength(0);
    expect(q('[data-testid="dapti-script-publish"]')).not.toBeNull();
    expect(q('[data-testid="dapti-preview"]')!.getAttribute('data-form-id')).toBe('frm_1');

    Object.assign(FORMS.frm_1!, { hasDraft: false, updatedAt: 5 });
    streams.push(sse(writeTurn('dforms_publish_form', { input: { form_id: 'frm_1' } }, 'c-1', 'Publicado.')));
    await ask('Publícalo');
    expect(readScript('acme')!.data.published).toMatchObject({ formId: 'frm_1', url: expect.stringMatching(/\/acme-code\/f\/leads-q1$/) });
    expect(q('[data-testid="dapti-script-published"]')).not.toBeNull();
  });

  describe('a focus in the preview while Dapti builds', () => {
    /** The build running, with its form in the preview and the composer focused. */
    async function building() {
      keepQuestions();
      const encoder = new TextEncoder();
      let ctrl!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
      streams.push(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
      await arrive();
      await click('dapti-script-approve');
      await act(async () =>
        ctrl.enqueue(encoder.encode(sseText(writeTurn('dforms_create_form', { output: 'Created "Leads Q1" (frm_1).' }, 'c-1').slice(0, 3)))),
      );
      await settle();
      const frame = q('[data-testid="preview-iframe"]') as HTMLIFrameElement;
      const doc = document.implementation.createHTMLDocument('preview');
      Object.defineProperty(frame, 'contentDocument', { configurable: true, get: () => doc });
      await act(async () => void frame.dispatchEvent(new Event('load')));
      const chatBox = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
      chatBox.focus();
      return { frame, doc, chatBox };
    }
    const blurIntoFrame = async (frame: HTMLIFrameElement) => {
      frame.focus();
      await act(async () => void window.dispatchEvent(new Event('blur')));
      await act(async () => new Promise((r) => setTimeout(r, 40)));
    };

    it('a screen focusing its own field gives it back: what is typed stays in the chat', async () => {
      const { frame, chatBox } = await building();
      await blurIntoFrame(frame);
      expect(document.activeElement).toBe(chatBox);
    });

    it.each(['pointerdown', 'touchstart', 'keydown'])('a %s in the form is the person: the focus stays there', async (type) => {
      const { frame, doc } = await building();
      await act(async () => void doc.body.dispatchEvent(new Event(type, { bubbles: true })));
      await blurIntoFrame(frame);
      expect(document.activeElement).toBe(frame);
    });
  });
});
