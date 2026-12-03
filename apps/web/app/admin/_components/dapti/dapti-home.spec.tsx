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
import { DaptiHome, type DaptiAnalyticsContext } from './dapti-home';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

function writeTurn(tool: string, data: Record<string, unknown>, conversationId = 'conv-1'): SseFrame[] {
  return [
    USAGE_FREE,
    { data: { type: 'tool_started', conversation_id: conversationId, data: { tool } } },
    { data: { type: 'tool_result', data: { tool, success: true, ...data } } },
    { data: { type: 'final_response', conversation_id: conversationId, content: 'Listo.' } },
    { data: { type: 'done' } },
  ];
}

const FORMS: Record<string, { id: string; name: string; slug: string; config: unknown; hasDraft: boolean; updatedAt: number }> = {
  frm_1: { id: 'frm_1', name: 'Leads Q1', slug: 'leads-q1', config: { version: 1, steps: [{ key: 'a', type: 'text', question: 'Uno' }] }, hasDraft: true, updatedAt: 1 },
  frm_2: { id: 'frm_2', name: 'Encuesta', slug: 'encuesta', config: { version: 1, steps: [] }, hasDraft: false, updatedAt: 2 },
};

const FORMS_AT_START = structuredClone(FORMS);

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

async function mount(allowance: DaptiAllowance = null) {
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
        accountCode="acme"
        locale="es"
        timeZone="UTC"
        showAttribution
        analytics={analytics}
        allowance={allowance}
      />,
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
const qa = (sel: string) => [...host!.querySelectorAll(sel)];

beforeEach(() => {
  for (const id of Object.keys(FORMS)) FORMS[id] = structuredClone(FORMS_AT_START[id]!);
  fetchMock.mockReset();
  capture.mockReset();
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

  it('on a phone, ends a turn that changed a form on the Preview tab', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_list_forms', {})));
    await mount();
    await ask('Agrega una pregunta');
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('preview');
    expect(q('[data-testid="dapti-tab-preview"]')!.getAttribute('aria-selected')).toBe('true');
    expect(q('#dapti-panel-chat')!.className).toContain('hidden');

    // Back to the chat; a turn that only reads stays there.
    await act(async () => (q('[data-testid="dapti-tab-chat"]') as HTMLButtonElement).click());
    await ask('¿Cuántos forms tengo?');
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('chat');
  });

  it('on a phone, draws the form at the panel size, with Copy link and Open in the preview header', async () => {
    narrow = true;
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Agrega una pregunta');
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-tab')).toBe('preview');
    // No address bar and no device switch: Copy link and Open live in the header.
    expect(q('[data-testid="preview-copy-link"]')).toBeNull();
    expect(q('[data-testid="preview-device-mobile"]')).toBeNull();
    expect(q('[data-testid="dapti-preview-copy-link"]')!.getAttribute('aria-label')).toBe(messages.editor.preview.copyLink);
    const open = q('[data-testid="dapti-preview-open"]')!;
    expect(open.getAttribute('href')).toBe('/acme/f/leads-q1');
    expect(open.getAttribute('target')).toBe('_blank');
    expect(q('[data-testid="dapti-open-builder"]')!.getAttribute('href')).toBe('/admin/forms/frm_1/edit');
    // The form at its real size, and the short position.
    expect((q('[data-testid="preview-iframe"]') as HTMLElement).style.transform).toBe('scale(1)');
    expect(q('[data-testid="preview-position"]')!.textContent).toBe('1/1');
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

  it('drops a deleted form from the preview', async () => {
    streams.push(sse(writeTurn('dforms_update_form', { input: { form_id: 'frm_1' } })));
    streams.push(sse(writeTurn('dforms_delete_form', { input: { form_id: 'frm_1' } })));
    await mount();
    await ask('Uno');
    expect(q('[data-testid="dapti-preview"]')).not.toBeNull();
    await ask('Bórralo');
    expect(q('[data-testid="dapti-preview"]')).toBeNull();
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

  it('draws the tool steps of each answer, as they ended', async () => {
    await openResumed();
    const answers = qa('[data-testid="dapti-assistant-message"]');
    expect(answers).toHaveLength(2);
    const steps = (el: Element) => [...el.querySelectorAll('[data-testid="dapti-tool"]')].map((c) => c.getAttribute('data-tool-status'));
    expect(steps(answers[0]!)).toEqual(['done', 'done']);
    expect(steps(answers[1]!)).toEqual(['done', 'failed']);
    expect(answers[0]!.querySelector('[data-testid="dapti-tool"]')!.textContent).toContain('list forms');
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
