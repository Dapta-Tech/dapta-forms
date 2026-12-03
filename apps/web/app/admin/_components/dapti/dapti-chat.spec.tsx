// @vitest-environment happy-dom
/**
 * The home's chat with Dapti, driven in a DOM with the stream mocked: the
 * empty chat offers form suggestions; a message streams back as markdown and
 * blocks in dForms' look; a block answers by sending a message in the same
 * conversation; an invented block type reads as text; a Dapti that cannot be
 * reached sends the person to the builder; nothing secret is ever sent from
 * the browser.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { CREDITS_EXHAUSTED_PAYWALL, createFormTurn, gatedTurn, sseText } from '@/lib/dapti/fixtures';
import { CSV_FILE_BASE64, USAGE_FREE, csvExportTurn, failedToolTurn, toolPending } from '@/lib/dapti/fixtures';
import { DaptiChat } from './dapti-chat';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const es = getMessages('es').admin.home.dapti;

function sseResponse(text: string): Response {
  return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;
const fetchMock = vi.fn();

async function mount() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl="https://app.example.com" />);
  });
}

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const q = (sel: string) => host!.querySelector(sel);
const qa = (sel: string) => [...host!.querySelectorAll(sel)];

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  vi.unstubAllGlobals();
});

describe('DaptiChat', () => {
  it('opens empty with the form suggestions, in the person\'s language', async () => {
    await mount();
    const chips = qa('[data-testid="dapti-suggestions"] button').map((b) => b.textContent);
    expect(chips).toEqual(es.suggestions);
    expect(chips).toContain('Crea un form de leads para mi negocio');
  });

  it('sends a suggestion and draws the streamed answer with its blocks', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(createFormTurn('conv-7'))));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/dapti/stream');
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ question: 'Crea un form de leads para mi negocio', conversationId: null, formId: null });
    // The browser sends the message and where it is, nothing else.
    expect(Object.keys(sent).sort()).toEqual(['conversationId', 'formId', 'liteUpgradeAck', 'question', 'timezone']);
    expect(JSON.stringify(init.headers).toLowerCase()).not.toContain('authorization');

    expect(q('[data-testid="dapti-user-message"]')?.textContent).toContain('Crea un form de leads');
    const answer = q('[data-testid="dapti-assistant-message"]')!;
    expect(answer.getAttribute('data-status')).toBe('done');
    expect(answer.querySelector('[data-testid="dapti-markdown"]')?.textContent).toContain('Listo, creé el form Leads Q1');
    expect(answer.querySelector('strong')?.textContent).toBe('Leads Q1');
    expect(qa('[data-testid="dapti-block"]').map((b) => b.getAttribute('data-dcb-type'))).toEqual(['dcb-card', 'dcb-select']);
    expect(answer.querySelector('a[href="/admin/forms/frm_01example/edit"]')?.textContent).toContain('Abrir en el builder');
    expect(q('[data-testid="dapti-tool"]')?.textContent).toBe('Listo: create form');
  });

  it('answers a select by sending its label in the same conversation, then shows it chosen', async () => {
    fetchMock
      .mockResolvedValueOnce(sseResponse(sseText(createFormTurn('conv-7'))))
      .mockResolvedValueOnce(sseResponse(sseText([{ data: { type: 'final_response', content: 'Publicado.' } }, { data: { type: 'done' } }])));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const option = qa('[data-dcb-type="dcb-select"] button').find((b) => b.textContent?.includes('Publicarlo')) as HTMLButtonElement;
    await act(async () => option.click());
    await settle();

    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toMatchObject({ question: 'Publicarlo', conversationId: 'conv-7' });
    const chosen = qa('[data-dcb-type="dcb-select"] button').find((b) => b.textContent?.includes('Publicarlo'))!;
    expect(chosen.getAttribute('aria-pressed')).toBe('true');
    expect((chosen as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows an invented block type as text', async () => {
    const text = 'Mira esto:\n```dcb-hologram\ntitle: Algo que dForms no dibuja\n```';
    fetchMock.mockResolvedValueOnce(sseResponse(sseText([{ data: { type: 'final_response', content: text } }, { data: { type: 'done' } }])));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[1] as HTMLButtonElement).click());
    await settle();
    const raw = q('[data-testid="dapti-raw-block"]');
    expect(raw?.getAttribute('data-dcb-type')).toBe('dcb-hologram');
    expect(raw?.textContent).toBe('title: Algo que dForms no dibuja');
    expect(q('[data-testid="dapti-block"]')).toBeNull();
  });

  it('sends the person to the builder when Dapti is down', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'DAPTI_UNAVAILABLE' }), { status: 502, headers: { 'content-type': 'application/json' } }),
    );
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const box = q('[data-testid="dapti-unavailable"]');
    expect(box?.textContent).toContain('Dapti no está disponible, sigue en el builder.');
    expect(box?.querySelector('a[href="/admin/forms"]')?.textContent).toContain('Ir al builder');
  });

  it('says why a turn stopped by the credits ran nothing, and offers to send it again', async () => {
    fetchMock
      .mockResolvedValueOnce(sseResponse(sseText(gatedTurn(CREDITS_EXHAUSTED_PAYWALL))))
      .mockResolvedValueOnce(sseResponse(sseText([{ data: { type: 'final_response', content: 'Listo.' } }, { data: { type: 'done' } }])));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const answer = q('[data-testid="dapti-assistant-message"]')!;
    expect(answer.getAttribute('data-status')).toBe('limit');
    expect(answer.querySelector('[data-testid="dapti-markdown"]')).toBeNull();
    // The limit screen says it in place of the plain line (dapti-usage.tsx).
    expect(answer.querySelector('[data-testid="dapti-limit"]')).toBeNull();
    const screen = answer.querySelector('[data-testid="dapti-limit-screen"]')!;
    expect(screen.getAttribute('data-gate')).toBe('paywall_unavailable');
    expect(screen.textContent).toContain(es.usage.paywallUnavailable);

    const retry = screen.querySelector('[data-testid="dapti-limit-retry"]') as HTMLButtonElement;
    await act(async () => retry.click());
    await settle();
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body).question).toBe('Crea un form de leads para mi negocio');
  });

  it('confirms with the protocol words and marks a cut-off answer', async () => {
    const confirm = '```dcb-confirm\ntitle: Publicar Leads Q1\ndescription: Lo verán quienes tengan el link\nconfirm: Publicar\ncancel: Editar\n```';
    fetchMock
      .mockResolvedValueOnce(sseResponse(sseText([{ data: { type: 'final_response', content: confirm } }, { data: { type: 'done' } }])))
      .mockResolvedValueOnce(sseResponse(sseText([{ data: { type: 'llm_token', data: { token: 'Publican' } } }])));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const button = qa('[data-dcb-type="dcb-confirm"] button').find((b) => b.textContent === 'Publicar') as HTMLButtonElement;
    await act(async () => button.click());
    await settle();
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body).question).toBe('Confirmo: Publicar');
    const last = qa('[data-testid="dapti-assistant-message"]').at(-1)!;
    expect(last.getAttribute('data-status')).toBe('interrupted');
    expect(last.querySelector('[data-testid="dapti-error"]')?.textContent).toContain('La respuesta se cortó.');
  });

  it('shows a step as soon as Dapti picks the tool, and stops its spinner when the tool fails', async () => {
    const encoder = new TextEncoder();
    let push!: (frames: Parameters<typeof sseText>[0]) => void;
    let close!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (frames) => controller.enqueue(encoder.encode(sseText(frames)));
        close = () => controller.close();
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();

    await act(async () => push([USAGE_FREE, toolPending('dforms_list_forms')]));
    await settle();
    expect(qa('[data-testid="dapti-tool"]').map((t) => t.getAttribute('data-tool-status'))).toEqual(['running']);
    expect(q('[data-testid="dapti-thinking"]')).toBeNull();

    const [, ...rest] = failedToolTurn();
    await act(async () => {
      push(rest);
      close();
    });
    await settle();
    expect(qa('[data-testid="dapti-tool"]').map((t) => t.getAttribute('data-tool-status'))).toEqual(['failed']);
    expect(q('[data-testid="dapti-assistant-message"]')?.getAttribute('data-status')).toBe('done');
  });

  /**
   * A stream the test feeds by hand, that errors like a real fetch body when
   * the request is aborted (Stop) or when the test cuts the connection.
   */
  function manualStream() {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      init.signal?.addEventListener('abort', () => ctrl.error(new DOMException('The operation was aborted.', 'AbortError')));
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    return {
      push: (frames: Parameters<typeof sseText>[0]) => ctrl.enqueue(encoder.encode(sseText(frames))),
      cut: () => ctrl.error(new TypeError('network error')),
    };
  }

  const runningPublish = [
    USAGE_FREE,
    toolPending('dforms_publish_form'),
    { data: { type: 'tool_started', data: { tool: 'dforms_publish_form' } } },
  ];

  it('never says a running write failed when the person presses Stop', async () => {
    const stream = manualStream();
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    await act(async () => stream.push(runningPublish));
    await settle();
    expect(qa('[data-testid="dapti-tool"]').map((t) => t.getAttribute('data-tool-status'))).toEqual(['running']);

    await act(async () => (q(`button[aria-label="${es.stop}"]`) as HTMLButtonElement).click());
    await settle();
    const chip = q('[data-testid="dapti-tool"]')!;
    expect(chip.getAttribute('data-tool-status')).toBe('unknown');
    expect(chip.textContent).toBe(es.toolUnknown.replace('{tool}', 'publish form'));
    expect(chip.textContent).not.toContain('Falló');
  });

  it('never says a running write failed when the connection drops', async () => {
    const stream = manualStream();
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    await act(async () => stream.push(runningPublish));
    await settle();
    await act(async () => stream.cut());
    await settle();
    expect(q('[data-testid="dapti-assistant-message"]')?.getAttribute('data-status')).toBe('interrupted');
    const chip = q('[data-testid="dapti-tool"]')!;
    expect(chip.getAttribute('data-tool-status')).toBe('unknown');
    expect(chip.textContent).not.toContain('Falló');
  });

  it('never draws the base64 of a CSV the answer carries as text', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(csvExportTurn('conv-8'))));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const answer = q('[data-testid="dapti-assistant-message"]')!;
    expect(answer.getAttribute('data-status')).toBe('done');
    expect(answer.textContent).toContain('Listo, aquí tienes las respuestas de Leads Q1 en CSV.');
    expect(host!.textContent).not.toContain(CSV_FILE_BASE64);
  });
});
