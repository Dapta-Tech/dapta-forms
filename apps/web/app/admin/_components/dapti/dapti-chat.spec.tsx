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
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { CREDITS_EXHAUSTED_PAYWALL, createFormTurn, gatedTurn, sseText } from '@/lib/dapti/fixtures';
import { CSV_FILE_BASE64, USAGE_FREE, csvExportTurn, failedToolTurn, toolPending } from '@/lib/dapti/fixtures';
import { artifactTurn, handoffTurn, shortTurn } from '@/lib/dapti/fixtures';
import { ToastProvider } from '@/components/toast';
import { DaptiChat } from './dapti-chat';
import { daptiButton } from './dapti-buttons';
import { DaptiMarkdown } from './dapti-markdown';
import { DAPTI_RECOVERY_TIMING } from '@/lib/dapti/recovery';
import { resumedChatMessages } from '@/lib/dapti/resume';
import { liveTurnFor, resetLiveTurnsForTests } from '@/lib/dapti/live-turn';
import type { DaptiChatTurn } from './dapti-chat';
import { REPLAY_PRIVACY_JS } from '@/lib/replay-privacy';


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

/**
 * The counter's own re-reads (`/api/dapti/usage` with no query: on focus and
 * after a turn) answer here, so they never take a response queued for the
 * stream. Not found unless a case says otherwise: the counter stays.
 */
const usageMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  usageMock.mockReset();
  usageMock.mockImplementation(async () => new Response('{"error":"NOT_FOUND"}', { status: 404 }));
  vi.stubGlobal('fetch', (...args: unknown[]) => (args[0] === '/api/dapti/usage' ? usageMock(...args) : fetchMock(...args)));
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  // The page goes too: a turn the chat left running ends with it.
  resetLiveTurnsForTests();
  vi.unstubAllGlobals();
});

describe('DaptiChat', () => {
  it('draws one focus indicator on the composer, inside its box, never the global outline', async () => {
    await mount();
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    // Important utilities, so they win over the unlayered global
    // `:focus-visible` outline (2 px outside the box, cut at the column's
    // edge): one 2 px outline pulled inside the border.
    for (const cls of ['focus-visible:outline-2!', 'focus-visible:-outline-offset-2!', 'focus-visible:outline-solid!', 'focus-visible:outline-[var(--focus)]!']) {
      expect(input.className).toContain(cls);
    }
    // Never switched off: forced-colours mode keeps an outline.
    expect(input.style.outlineStyle).toBe('');
    expect(input.className).not.toContain('outline-none');
    expect(input.className).not.toContain('focus:border-foreground/40');
  });

  it('keeps the screen reader label of a message out of the row that pushes it right', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText([{ data: { type: 'final_response', content: 'Hola.' } }, { data: { type: 'done' } }])));
    await mount();
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, 'https://example.com/en?srsltid=AY6E9635MJonr1eJ-SNvZ1dxwyZi0oeE8A2HH1QxICxXeww7b8E3jtkr');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
    await settle();
    const message = q('[data-testid="dapti-user-message"]')!;
    const label = message.querySelector('.sr-only')!;
    // An absolute 1 px box at the end of a flex row stuck out past the
    // column and gave the message list a side-to-side scrollbar: the label is
    // a direct child of the plain message box, and the bubble's row is apart.
    expect(label.parentElement).toBe(message);
    expect(getComputedStyle(message).display).toBe('block');
    const row = message.querySelector('[data-testid="dapti-user-text"]')!.closest('.justify-end')!;
    expect(row.contains(label)).toBe(false);
    // A pasted address breaks anywhere instead of widening the bubble.
    expect(q('[data-testid="dapti-user-text"]')!.className).toContain('[overflow-wrap:anywhere]');
    // The list scrolls up and down only, and its column breaks long words.
    expect(q('[data-testid="dapti-log"]')!.className).toContain('overflow-x-hidden');
    expect(q('[data-testid="dapti-column"]')!.className).toContain('[overflow-wrap:anywhere]');
  });

  it('opens empty with the form suggestions, in the person\'s language', async () => {
    await mount();
    const chips = qa('[data-testid="dapti-suggestions"] button').map((b) => b.textContent);
    expect(chips).toEqual(es.suggestions.map((s) => s.label));
    expect(chips).toContain('Crea un form de feedback');
    // Each chip is one short line, never the full request it stands for.
    for (const s of es.suggestions) {
      expect(s.label.length).toBeLessThan(60);
      expect(s.prompt.length).toBeGreaterThan(s.label.length * 3);
    }
  });

  it('sends a suggestion and draws the streamed answer with its blocks', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(createFormTurn('conv-7'))));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/dapti/stream');
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ question: 'Crea un form de leads', conversationId: null, formId: null });
    // The browser sends the chip's short line and which chip it was, never the
    // full request: the server reads that from the catalog.
    expect(Object.keys(sent).sort()).toEqual(['conversationId', 'device', 'formId', 'liteUpgradeAck', 'question', 'suggestion', 'timezone']);
    expect(sent.suggestion).toEqual({ id: 'leads', locale: 'es' });
    expect(init.body).not.toContain(es.suggestions[0]!.prompt.slice(0, 40));
    expect(JSON.stringify(init.headers).toLowerCase()).not.toContain('authorization');

    expect(q('[data-testid="dapti-user-message"]')?.textContent).toContain('Crea un form de leads');
    const answer = q('[data-testid="dapti-assistant-message"]')!;
    expect(answer.getAttribute('data-status')).toBe('done');
    // Signed by Dapti's avatar (the robot on the green disc), decorative beside the name.
    const avatar = answer.querySelector('svg[data-dapti-avatar]')!;
    expect(avatar.getAttribute('aria-hidden')).toBe('true');
    expect(avatar.parentElement?.textContent).toBe('Dapti');
    expect(answer.querySelector('.pi-sparkles')).toBeNull();
    expect(answer.querySelector('[data-testid="dapti-markdown"]')?.textContent).toContain('Listo, creé el form Leads Q1');
    expect(answer.querySelector('strong')?.textContent).toBe('Leads Q1');
    expect(qa('[data-testid="dapti-block"]').map((b) => b.getAttribute('data-dcb-type'))).toEqual(['dcb-card', 'dcb-select']);
    expect(answer.querySelector('a[href="/admin/forms/frm_01example/edit"]')?.textContent).toContain('Abrir en el builder');
    expect(q('[data-testid="dapti-tool"]')?.textContent).toBe(es.steps.groups.createForm.done);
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
    // Sent again, it still says which chip it came from.
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toMatchObject({ question: 'Crea un form de leads', suggestion: { id: 'leads', locale: 'es' } });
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
    // The stream closed without Dapti's last event: its side ended the turn.
    expect(last.querySelector('[data-testid="dapti-error"]')?.textContent).toContain(es.recovery.endedMayHaveRun);
    expect(last.querySelector('[data-testid="dapti-error"]')?.textContent).not.toContain(es.recovery.droppedMayHaveRun);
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
    expect(chip.textContent).toBe(es.toolUnknown.replace('{tool}', es.steps.groups.publishForm.running));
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

describe('DaptiChat files, reports and the Dapta handoff', () => {
  const HANDOFF_PROMPT = 'Crea un agente de voz que llame a quienes respondan el form Leads Q1';

  async function mountWith(props: Partial<Parameters<typeof DaptiChat>[0]> = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <ToastProvider>
          <DaptiChat m={es} builderHref="/admin/forms" daptaUrl="https://www.example.com" daptaHandoff {...props} />
        </ToastProvider>,
      );
    });
  }

  async function ask(frames: Parameters<typeof sseText>[0]) {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(frames)));
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
  }

  /** A stand-in for the tab `window.open` gives: records where the chat sends it. */
  function fakeTab() {
    return { opener: {} as unknown, location: { href: 'about:blank' }, close: vi.fn() };
  }

  /** The toasts on screen, without their dismiss button. */
  const toasts = () =>
    [...document.querySelectorAll('[role="status"], [role="alert"]')].map((n) => (n.querySelector('.flex-1') ?? n).textContent ?? '');

  it('draws a CSV of the answer as a file card, and Download builds the file in the browser', async () => {
    const createObjectURL = vi.fn((_: Blob) => 'blob:dapti-1');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clicks: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this);
    });
    try {
      await mountWith();
      await ask(csvExportTurn('conv-9'));
      const card = q('[data-testid="dapti-file"]')!;
      expect(card).not.toBeNull();
      expect(card.textContent).toContain('leads-q1-responses.csv');
      expect(card.textContent).toContain('CSV · 2 filas · 2 columnas');
      expect(host!.textContent).not.toContain(CSV_FILE_BASE64);

      const download = card.querySelector('button')!;
      expect(download.textContent).toContain('Descargar');
      await act(async () => download.click());
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      const blob = createObjectURL.mock.calls[0]![0];
      expect(blob.type).toBe('text/csv;charset=utf-8');
      expect(await blob.text()).toBe('name,score\nA,10\nB,8\n');
      expect(clicks).toHaveLength(1);
      expect(clicks[0]!.download).toBe('leads-q1-responses.csv');
      expect(clicks[0]!.getAttribute('href')).toBe('blob:dapti-1');
    } finally {
      click.mockRestore();
    }
  });

  it('draws one card per file, under its own answer only', async () => {
    const second = { ...(csvExportTurn('conv-9')[8]!.data as Record<string, unknown>) };
    const frames = csvExportTurn('conv-9');
    frames[8] = {
      data: {
        ...second,
        research_docs: [
          (second.research_docs as unknown[])[0],
          { file_base64: CSV_FILE_BASE64, file_name: 'otro.csv', title: 'Otro', row_count: 1, column_count: 1 },
          { file_name: 'sin-archivo.csv', title: 'Sin archivo' },
        ],
      },
    };
    await mountWith();
    await ask(frames);
    const cards = qa('[data-testid="dapti-file"]');
    expect(cards.map((c) => c.getAttribute('data-file-name'))).toEqual(['leads-q1-responses.csv', 'otro.csv']);
    expect(cards[1]!.textContent).toContain('CSV · 1 fila · 1 columna');
  });

  it('says a report opens in Dapta instead of drawing nothing, with no link', async () => {
    await mountWith();
    await ask(artifactTurn('conv-10'));
    const cards = qa('[data-testid="dapti-artifact"]');
    expect(cards).toHaveLength(1);
    expect(cards[0]!.textContent).toContain('Summary of Leads Q1');
    expect(cards[0]!.textContent).toContain(es.cards.artifactBody);
    expect(cards[0]!.querySelector('a')).toBeNull();
  });

  it('draws the handoff card and opens Dapta in a new tab with the stored request', async () => {
    const tab = fakeTab();
    const open = vi.fn(() => tab);
    vi.stubGlobal('open', open);
    await mountWith();
    await ask(handoffTurn('conv-11'));

    const card = q('[data-dcb-type="dcb-dapta-handoff"]')!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain('Llamar a quienes respondan Leads Q1');
    expect(card.querySelector('[data-testid="dapti-handoff-prompt"]')?.textContent).toBe(HANDOFF_PROMPT);
    expect(card.querySelector('svg')).not.toBeNull();
    expect(host!.textContent).not.toContain('dcb-dapta-handoff');

    let answer!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (answer = r)));
    const button = card.querySelector('button')!;
    expect(button.textContent).toContain('Hazlo con Dapti');
    await act(async () => button.click());
    // The tab opens on the click itself, before the answer, so no popup blocker stops it.
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(url).toBe('/api/dapti/handoff');
    expect(init.method).toBe('POST');
    expect(init.headers['content-type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ prompt: HANDOFF_PROMPT });

    await act(async () => answer(Response.json({ url: 'https://app.example.com/home?prompt_token=tok-1' })));
    await settle();
    expect(tab.location.href).toBe('https://app.example.com/home?prompt_token=tok-1');
    expect(tab.close).not.toHaveBeenCalled();
    expect(toasts()).toEqual([]);
  });

  /**
   * A clipboard that behaves like Chrome's: it refuses while the new tab has
   * focus ("Document is not focused") and works once the person is back.
   */
  function focusBoundClipboard() {
    const state = { focused: true };
    const writeText = vi.fn(async (_text: string) => {
      if (!state.focused) throw new DOMException('Document is not focused.', 'NotAllowedError');
    });
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    return { state, writeText };
  }

  it('opens Dapta without the request and lets the person copy it from the card when they come back', async () => {
    const tab = fakeTab();
    const clip = focusBoundClipboard();
    // Opening the tab moves focus to it, as Chrome does.
    vi.stubGlobal('open', vi.fn(() => ((clip.state.focused = false), tab)));
    await mountWith();
    await ask(handoffTurn('conv-12'));
    fetchMock.mockResolvedValueOnce(Response.json({ url: 'https://app.example.com/', fallback: true }));
    await act(async () => (q('[data-testid="dapti-handoff-open"]') as HTMLButtonElement).click());
    await settle();
    expect(tab.location.href).toBe('https://app.example.com/');
    // Nothing is copied behind the person's back while the other tab has focus.
    expect(clip.writeText).not.toHaveBeenCalled();
    expect(toasts()).toContain(es.cards.handoffNoRequest);
    const fallback = q('[data-testid="dapti-handoff-fallback"]')!;
    expect(fallback).not.toBeNull();
    expect(fallback.querySelector('[data-testid="dapti-handoff-fallback-prompt"]')?.textContent).toBe(HANDOFF_PROMPT);

    // Back on dForms, Copy is a new click in a focused page.
    clip.state.focused = true;
    await act(async () => (fallback.querySelector('[data-testid="dapti-handoff-copy"]') as HTMLButtonElement).click());
    await settle();
    expect(clip.writeText).toHaveBeenCalledTimes(1);
    expect(clip.writeText).toHaveBeenCalledWith(HANDOFF_PROMPT);
    expect(toasts()).toContain(es.cards.handoffCopied);
  });

  it('closes the empty tab and keeps the request in the card when Dapta cannot be reached at all', async () => {
    const tab = fakeTab();
    const clip = focusBoundClipboard();
    vi.stubGlobal('open', vi.fn(() => ((clip.state.focused = false), tab)));
    await mountWith();
    await ask(handoffTurn('conv-13'));
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'RATE_LIMITED' }, { status: 429 }));
    await act(async () => (q('[data-testid="dapti-handoff-open"]') as HTMLButtonElement).click());
    await settle();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe('about:blank');
    expect(clip.writeText).not.toHaveBeenCalled();
    expect(toasts()).toContain(es.cards.handoffFailed);
    expect(q('[data-testid="dapti-handoff-fallback-prompt"]')?.textContent).toBe(HANDOFF_PROMPT);

    // The browser still refuses: the request stays on screen to select by hand.
    await act(async () => (q('[data-testid="dapti-handoff-copy"]') as HTMLButtonElement).click());
    await settle();
    expect(clip.writeText).toHaveBeenCalledWith(HANDOFF_PROMPT);
    expect(toasts()).toContain(es.cards.handoffNotCopied);
    expect(q('[data-testid="dapti-handoff-fallback-prompt"]')?.textContent).toBe(HANDOFF_PROMPT);
  });

  it('shows no copy box when the request reached Dapta', async () => {
    const tab = fakeTab();
    vi.stubGlobal('open', vi.fn(() => tab));
    await mountWith();
    await ask(handoffTurn('conv-19'));
    fetchMock.mockResolvedValueOnce(Response.json({ url: 'https://app.example.com/home?prompt_token=tok-4' }));
    await act(async () => (q('[data-testid="dapti-handoff-open"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-handoff-fallback"]')).toBeNull();
  });

  it('offers a link when the browser blocked the new tab', async () => {
    vi.stubGlobal('open', vi.fn(() => null));
    await mountWith();
    await ask(handoffTurn('conv-14'));
    fetchMock.mockResolvedValueOnce(Response.json({ url: 'https://app.example.com/home?prompt_token=tok-2' }));
    await act(async () => (q('[data-dcb-type="dcb-dapta-handoff"] button') as HTMLButtonElement).click());
    await settle();
    const link = q('[data-dcb-type="dcb-dapta-handoff"] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://app.example.com/home?prompt_token=tok-2');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noopener');
  });

  // The e2e boots name no Dapta app (no NEXT_PUBLIC_PLATFORM_URL), so the
  // handoff card has no button there: its look is checked here.
  it('draws the handoff buttons as the standard ones: Open is the primary action, the link and Copy secondary', async () => {
    vi.stubGlobal('open', vi.fn(() => null));
    await mountWith();
    await ask(handoffTurn('conv-20'));
    const open = q('[data-testid="dapti-handoff-open"]') as HTMLButtonElement;
    expect(open.className).toBe(daptiButton('primary'));
    fetchMock.mockResolvedValueOnce(Response.json({ url: 'https://app.example.com/', fallback: true }));
    await act(async () => open.click());
    await settle();
    expect((q('[data-dcb-type="dcb-dapta-handoff"] a') as HTMLAnchorElement).className).toBe(daptiButton('secondary'));
    expect((q('[data-testid="dapti-handoff-copy"]') as HTMLButtonElement).className).toBe(daptiButton('secondary', 'mt-3'));
  });

  it('never follows a link the route did not build for Dapta', async () => {
    const tab = fakeTab();
    vi.stubGlobal('open', vi.fn(() => tab));
    await mountWith();
    await ask(handoffTurn('conv-15'));
    fetchMock.mockResolvedValueOnce(Response.json({ url: 'javascript:alert(1)' }));
    await act(async () => (q('[data-dcb-type="dcb-dapta-handoff"] button') as HTMLButtonElement).click());
    await settle();
    expect(tab.location.href).toBe('about:blank');
    expect(tab.close).toHaveBeenCalled();
  });

  it('shows the handoff card without a button where this deployment has no Dapta app', async () => {
    await mountWith({ daptaHandoff: false });
    await ask(handoffTurn('conv-16'));
    const card = q('[data-dcb-type="dcb-dapta-handoff"]')!;
    expect(card.textContent).toContain('Llamar a quienes respondan Leads Q1');
    expect(card.querySelector('button')).toBeNull();
  });

  it('sends the request of a Dapta-only block through the same route, with the agent named', async () => {
    const tab = fakeTab();
    vi.stubGlobal('open', vi.fn(() => tab));
    await mountWith();
    await ask(shortTurn(USAGE_FREE, 'Pruébalo:\n\n```dcb-web-call\nagent_id: agent_1\nagent_name: Luna\n```', 'conv-17'));
    const card = q('[data-dcb-type="dcb-web-call"]')!;
    expect(card.textContent).toContain('Luna vive en Dapta');
    fetchMock.mockResolvedValueOnce(Response.json({ url: 'https://app.example.com/home?prompt_token=tok-3' }));
    await act(async () => (card.querySelector('button') as HTMLButtonElement).click());
    await settle();
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/dapti/handoff');
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toEqual({ prompt: 'Quiero probar mi agente Luna con una llamada web.' });
    expect(tab.location.href).toBe('https://app.example.com/home?prompt_token=tok-3');
  });

  it('keeps the plain Dapta link on a Dapta-only block where there is no handoff', async () => {
    await mountWith({ daptaHandoff: false });
    await ask(shortTurn(USAGE_FREE, '```dcb-phone-call\nagent_name: Luna\n```', 'conv-18'));
    const card = q('[data-dcb-type="dcb-phone-call"]')!;
    expect(card.querySelector('a')?.getAttribute('href')).toBe('https://www.example.com');
    expect(card.querySelector('button')).toBeNull();
  });
});

describe('DaptiChat confirm cards', () => {
  const CREATE = '```dcb-confirm\ntitle: Crear Leads Q1\ndescription: Un form de leads de 4 preguntas\nconfirm: Crear form\ncancel: Cancelar\n```';
  const DELETE = '```dcb-confirm\ntitle: Borrar la última respuesta\ndescription: No se puede deshacer\nconfirm: Borrar respuesta\ncancel: Cancelar\ntone: danger\n```';
  const answerTurn = (content: string, tools: { name: string; status: 'done' }[] = []) =>
    sseResponse(
      sseText([
        ...tools.flatMap((tool) => [
          { data: { type: 'tool_started', data: { tool: tool.name } } },
          { data: { type: 'tool_result', data: { tool: tool.name, success: true } } },
        ]),
        { data: { type: 'final_response', content } },
        { data: { type: 'done' } },
      ]),
    );

  async function mountWith(props: Partial<Parameters<typeof DaptiChat>[0]> = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl="https://app.example.com" {...props} />);
    });
  }

  async function type(text: string) {
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
    await settle();
  }

  const cards = () => qa('[data-dcb-type="dcb-confirm"]');
  const buttonsOf = (card: Element) => [...card.querySelectorAll('button')] as HTMLButtonElement[];
  const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call]![1].body).question;

  it('stays clickable, with no button chosen, after the person types something else', async () => {
    fetchMock.mockResolvedValueOnce(answerTurn(CREATE)).mockResolvedValueOnce(answerTurn('Eres Ana, en el workspace Demo.'));
    await mountWith();
    await type('Crea un form de leads');
    await type('¿Quién soy?');

    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('open');
    const buttons = buttonsOf(card);
    expect(buttons.map((b) => b.textContent)).toEqual(['Crear form', 'Cancelar']);
    expect(buttons.every((b) => !b.disabled)).toBe(true);
    expect(card.querySelector('[data-testid="dapti-confirm-outcome"]')).toBeNull();

    fetchMock.mockResolvedValueOnce(answerTurn('Listo, creé Leads Q1.', [{ name: 'dforms_create_form', status: 'done' }]));
    await act(async () => buttons[0]!.click());
    await settle();
    expect(sent(2)).toBe('Confirmo: Crear form');
  });

  it('replaces the buttons with one quiet Done line naming the chosen button once confirmed', async () => {
    fetchMock
      .mockResolvedValueOnce(answerTurn(CREATE))
      .mockResolvedValueOnce(answerTurn('Listo, creé Leads Q1.', [{ name: 'dforms_create_form', status: 'done' }]));
    await mountWith();
    await type('Crea un form de leads');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();

    expect(sent(1)).toBe('Confirmo: Crear form');
    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('confirmed');
    // No filled button is left to read as still clickable.
    expect(buttonsOf(card)).toEqual([]);
    const outcome = card.querySelector('[data-testid="dapti-confirm-outcome"]')!;
    expect(outcome.textContent).toBe('Hecho: Crear form');
    expect(outcome.querySelector('.pi-check')).not.toBeNull();
    expect(outcome.className).toContain('text-sm');
    expect(outcome.className).toContain('text-muted-foreground');
    // Announced, and keyboard focus lands on it instead of the page.
    expect(outcome.getAttribute('role')).toBe('status');
    expect(document.activeElement).toBe(outcome);
  });

  it('answers only the card the click came from: the phone and upgrade cards beside it stay unanswered', async () => {
    const MIXED = ['```dcb-phone-input\nlabel: Tu WhatsApp\n```', '```dcb-upgrade\ncontinue_message: Sigue en Lite\n```', CREATE].join('\n\n');
    fetchMock.mockResolvedValueOnce(answerTurn(MIXED)).mockResolvedValueOnce(answerTurn('Listo.'));
    await mountWith();
    await type('Crea un form de leads');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();
    expect(cards()[0]!.getAttribute('data-confirm-state')).toBe('confirmed');
    const phone = q('[data-dcb-type="dcb-phone-input"]')!;
    const upgrade = q('[data-dcb-type="dcb-upgrade"]')!;
    // Neither borrows the confirm card's words, nor says it was chosen.
    expect(phone.textContent).not.toContain('Confirmo');
    expect(phone.querySelector('[data-testid="dapti-confirm-outcome"]')).toBeNull();
    expect(upgrade.textContent).not.toContain(es.upgradeChosen);
    expect(upgrade.querySelector('[data-testid="dapti-confirm-outcome"]')).toBeNull();
    // Past the reply, they can no longer be clicked.
    expect((phone.querySelector('input') as HTMLInputElement).disabled).toBe(true);
    // The status line of the card that was answered holds keyboard focus.
    expect(document.activeElement).toBe(cards()[0]!.querySelector('[data-testid="dapti-confirm-outcome"]'));
  });

  it('marks the upgrade card chosen only when its own Lite button sent the reply', async () => {
    fetchMock.mockResolvedValueOnce(answerTurn('```dcb-upgrade\ncontinue_message: Sigue en Lite\n```')).mockResolvedValueOnce(answerTurn('Listo.'));
    await mountWith();
    await type('Hazme un form');
    const upgrade = () => q('[data-dcb-type="dcb-upgrade"]')!;
    await act(async () => ([...upgrade().querySelectorAll('button')].pop() as HTMLButtonElement).click());
    await settle();
    expect(upgrade().querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent).toBe(es.upgradeChosen);
  });

  it('says Working on it, never Done, while the turn that answers the yes still runs', async () => {
    let close!: () => void;
    const body = new ReadableStream<Uint8Array>({ start: (controller) => { close = () => controller.close(); } });
    fetchMock.mockResolvedValueOnce(answerTurn(CREATE)).mockResolvedValueOnce(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    await mountWith();
    await type('Crea un form de leads');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();
    expect(cards()[0]!.getAttribute('data-confirm-state')).toBe('running');
    expect(cards()[0]!.querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent).toBe('En curso: Crear form');
    await act(async () => close());
    await settle();
  });

  it('says Done alone when the confirm button had no name of its own', async () => {
    const unnamed = '```dcb-confirm\ntitle: Crear Leads Q1\ndescription: Un form de leads\n```';
    fetchMock.mockResolvedValueOnce(answerTurn(unnamed)).mockResolvedValueOnce(answerTurn('Listo.', [{ name: 'dforms_create_form', status: 'done' }]));
    await mountWith();
    await type('Crea un form de leads');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();
    expect(cards()[0]!.querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent).toBe(es.confirmCard.done);
  });

  it('says the confirmed change did not finish when the turn that answered it failed', async () => {
    fetchMock.mockResolvedValueOnce(answerTurn(CREATE)).mockResolvedValueOnce(new Response('nope', { status: 502 }));
    await mountWith();
    await type('Crea un form de leads');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();
    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('failed');
    expect(buttonsOf(card)).toEqual([]);
    const outcome = card.querySelector('[data-testid="dapti-confirm-outcome"]')!;
    expect(outcome.textContent).toBe('No se terminó: Crear form. El mensaje de abajo dice qué hacer.');
    expect(outcome.textContent).not.toContain(es.confirmCard.done);
    // What to do is right under, on the reply: its retry.
    expect(q('[data-testid="dapti-error"], [data-testid="dapti-unavailable"]')).not.toBeNull();
  });

  it('writes the outcome in the language the card is written in, whatever the platform language', async () => {
    const en = getMessages('en').admin.home.dapti;
    fetchMock.mockResolvedValueOnce(answerTurn(CREATE)).mockResolvedValueOnce(answerTurn('Listo.', [{ name: 'dforms_create_form', status: 'done' }]));
    await mountWith({ m: en });
    await type('Crea un form de leads');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();
    expect(cards()[0]!.querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent).toBe('Hecho: Crear form');
  });

  it('draws a card of figures and rows, and a file, in the language of the answer around it', async () => {
    const en = getMessages('en').admin.home.dapti;
    const es = getMessages('es').admin.home.dapti;
    fetchMock.mockResolvedValueOnce(
      answerTurn('Estas son las respuestas de tu form:\n\n```dcb-responses\nform_id: "f1"\nrows:\n  - response_id: "r1"\n    name: "Laura"\n```'),
    );
    await mountWith({ m: en });
    await type('Muéstrame las respuestas');
    expect(document.querySelector('[data-testid="dapti-responses-all"]')?.textContent).toContain(es.renders.responsesAll);
  });

  /**
   * The session recorder masks a text when it first records its node (the
   * snapshot, a node added, a text changed) and never sends it again, so what
   * counts is how each text reads the moment it is drawn. This keeps what a
   * replay shows for each text node, the way the recorder fills it.
   */
  function record() {
    const privacy = new Function(`return ${REPLAY_PRIVACY_JS}`)() as { text(s: string, e: Element | null): string };
    const shown = new Map<Node, string>();
    const take = (node: Node) => {
      const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let at: Node | null = node.nodeType === Node.TEXT_NODE ? node : texts.nextNode(); at; at = texts.nextNode())
        shown.set(at, privacy.text(at.nodeValue ?? '', at.parentElement));
    };
    take(document.body);
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') take(r.target);
        else if (r.type === 'childList') r.addedNodes.forEach(take);
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    onTestFinished(() => observer.disconnect());
    return (text: string) => {
      observer.takeRecords().forEach((r) => (r.type === 'characterData' ? take(r.target) : r.type === 'childList' ? r.addedNodes.forEach(take) : null));
      const node = qa('p').find((p) => p.textContent === text)!.firstChild!;
      return shown.get(node);
    };
  }

  it('reads in the recording: what the person types, sends and gets back, also when Dapti read responses', async () => {
    const encoder = new TextEncoder();
    const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
    const turn = () =>
      fetchMock.mockImplementationOnce(
        async () =>
          new Response(new ReadableStream<Uint8Array>({ start: (c) => void streams.push(c) }), {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          }),
      );
    const answer = (content: string, tool: string) => {
      const c = streams.at(-1)!;
      c.enqueue(
        encoder.encode(
          sseText([
            { data: { type: 'tool_started', data: { tool } } },
            { data: { type: 'tool_result', data: { tool, success: true } } },
            { data: { type: 'llm_token', data: { token: content.slice(0, 6) } } },
          ]),
        ),
      );
      return () => {
        c.enqueue(encoder.encode(sseText([{ data: { type: 'final_response', content } }, { data: { type: 'done' } }])));
        c.close();
      };
    };
    await mountWith();
    const shown = record();

    const privacy = new Function(`return ${REPLAY_PRIVACY_JS}`)() as { input(s: string, e: Element | null): string };
    expect(privacy.input('Crea un form de leads', document.querySelector('[data-testid="dapti-input"]'))).toBe('Crea un form de leads');

    for (const [question, reply, tool] of [
      ['Crea un form de leads', 'Listo, creé Leads Q1.', 'dforms_create_form'],
      ['¿Qué respondió Laura?', 'Laura respondió que sí.', 'dforms_list_responses'],
      ['Gracias', 'Con gusto.', 'dforms_get_form'],
    ] as const) {
      turn();
      await type(question);
      const end = answer(reply, tool);
      await settle();
      // Already while the turn runs.
      expect(shown(question)).toBe(question);
      await act(async () => end());
      await settle();
      expect([shown(question), shown(reply)]).toEqual([question, reply]);
    }
  });

  it('keeps the answer language over a card that names a form written in another one', async () => {
    const es = getMessages('es').admin.home.dapti;
    fetchMock.mockResolvedValueOnce(
      answerTurn('Here is what will be created for you:\n\n```dcb-confirm\ntitle: "Registro de clientes para la tienda"\nconfirm: Create\n```'),
    );
    await mountWith({ m: es });
    await type('Create the form');
    expect(buttonsOf(cards()[0]!).map((b) => b.textContent)).toEqual(['Create', 'Cancel']);
  });

  it('reads an English answer as English even when a link in it carries a Spanish slug', async () => {
    const es = getMessages('es').admin.home.dapti;
    fetchMock.mockResolvedValueOnce(
      answerTurn(
        'Your form is ready: https://acme.dforms.ai/f/encuesta-de-satisfaccion-del-cliente-en-la-tienda\n\n```dcb-confirm\ntitle: Publish it\nconfirm: Publish\n```',
      ),
    );
    await mountWith({ m: es });
    await type('Publish the survey');
    expect(buttonsOf(cards()[0]!).map((b) => b.textContent)).toEqual(['Publish', 'Cancel']);
  });

  it('writes the outcome in the platform language when the card does not say its own', async () => {
    const en = getMessages('en').admin.home.dapti;
    fetchMock
      .mockResolvedValueOnce(answerTurn('```dcb-confirm\ntitle: Leads Q1\nconfirm: OK\n```'))
      .mockResolvedValueOnce(answerTurn('Done.', [{ name: 'dforms_create_form', status: 'done' }]));
    await mountWith({ m: en });
    await type('Create a leads form');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();
    expect(cards()[0]!.querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent).toBe('Done: OK');
  });

  it('draws the web addresses of a card as links that stay inside the card', async () => {
    const url = 'https://forms.example.com/acme/f/leads-q1?utm_source=dapti&utm_campaign=una-campana-muy-larga';
    fetchMock.mockResolvedValueOnce(answerTurn(`\`\`\`dcb-confirm\ntitle: Cambiar a morado\ndescription: Tu form público ${url}.\nconfirm: Cambiar a morado\n\`\`\``));
    await mountWith();
    await type('Cámbialo a morado');
    const link = cards()[0]!.querySelector('a[data-testid="dapti-card-link"]') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe(url);
    expect(link.textContent).toBe(url);
    expect(link.className).toContain('truncate');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The period after it stays text.
    expect(cards()[0]!.textContent).toContain(`${url}.`);
  });

  it('sends Cancelo from Cancel, never "Quiero editar", and says Cancelled', async () => {
    fetchMock.mockResolvedValueOnce(answerTurn(DELETE)).mockResolvedValueOnce(answerTurn('Listo, no borré nada.'));
    await mountWith();
    await type('Borra la última respuesta de Leads Q1');
    const cancel = buttonsOf(cards()[0]!).find((b) => b.textContent === 'Cancelar')!;
    await act(async () => cancel.click());
    await settle();

    expect(sent(1)).toBe('Cancelo');
    expect(qa('[data-testid="dapti-user-message"]').at(-1)?.textContent).toContain('Cancelo');
    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('cancelled');
    expect(buttonsOf(card)).toEqual([]);
    const outcome = card.querySelector('[data-testid="dapti-confirm-outcome"]')!;
    expect(outcome.textContent).toBe(es.confirmCard.cancelled);
    expect(outcome.querySelector('.pi-times')).not.toBeNull();
  });

  it('says Cancel in an English conversation, on a Spanish platform, while still sending the protocol word Cancelo', async () => {
    const DELETE_EN =
      "This permanently deletes the form and its responses.\n\n```dcb-confirm\ntitle: Delete form\ndescription: \"Delete 'QA-REL contacto' for good. This cannot be undone.\"\nconfirm: Delete form\ncancel: Cancel\ntone: danger\n```";
    fetchMock.mockResolvedValueOnce(answerTurn(DELETE_EN)).mockResolvedValueOnce(answerTurn('OK, nothing was deleted.'));
    await mountWith({ m: es });
    await type('Delete the form QA-REL contacto');
    await act(async () => buttonsOf(cards()[0]!).find((b) => b.textContent === 'Cancel')!.click());
    await settle();

    // Dapti's skill keys on the exact word; the person reads their own language.
    expect(sent(1)).toBe('Cancelo');
    const bubble = qa('[data-testid="dapti-user-text"]').at(-1)!;
    expect(bubble.textContent).toBe('Cancel');
    expect(cards()[0]!.getAttribute('data-confirm-state')).toBe('cancelled');
    expect(cards()[0]!.querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent).toBe('Cancelled');
  });

  it('says Confirm: <label> for the main button of an English card', async () => {
    const CREATE_EN = 'Here is the form I will create for you:\n\n```dcb-confirm\ntitle: Create Leads Q1\ndescription: A 4 question leads form\nconfirm: Create form\ncancel: Cancel\n```';
    fetchMock.mockResolvedValueOnce(answerTurn(CREATE_EN)).mockResolvedValueOnce(answerTurn('Done, the form is created.', [{ name: 'dforms_create_form', status: 'done' }]));
    await mountWith({ m: es });
    await type('Create a leads form');
    await act(async () => buttonsOf(cards()[0]!)[0]!.click());
    await settle();
    expect(sent(1)).toBe('Confirmo: Create form');
    expect(qa('[data-testid="dapti-user-text"]').at(-1)!.textContent).toBe('Confirm: Create form');
  });

  it('records Descartar cambios as a discard: it sends the discard words, and its bubble, state and icon say it (issue #261)', async () => {
    const PUBLISH =
      'Guardé el cambio como borrador.\n\n```dcb-confirm\ntitle: Publicar QA-REL contacto\ndescription: "Descartar cambios borra el borrador; no se puede deshacer."\nconfirm: Publicar\ncancel: Descartar cambios\n```';
    fetchMock
      .mockResolvedValueOnce(answerTurn(PUBLISH))
      .mockResolvedValueOnce(answerTurn('Listo, descarté el borrador. El form publicado no cambió.', [{ name: 'dforms_discard_draft', status: 'done' }]));
    await mountWith({ m: getMessages('en').admin.home.dapti });
    await type('Cambia el título de QA-REL contacto');
    await act(async () => buttonsOf(cards()[0]!).find((b) => b.textContent === 'Descartar')!.click());
    await settle();

    // An order no model reads as "do nothing", in the card's language (Spanish here, on an English platform).
    expect(sent(1)).toBe('Descarta los cambios del borrador');
    expect(qa('[data-testid="dapti-user-text"]').at(-1)!.textContent).toBe('Descarto los cambios');
    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('discarded');
    const outcome = card.querySelector('[data-testid="dapti-confirm-outcome"]')!;
    expect(outcome.textContent).toBe(es.confirmCard.discarded);
    expect(outcome.querySelector('.pi-trash')).not.toBeNull();
  });

  it('sends Discard the draft changes from an English publish card', async () => {
    const PUBLISH_EN =
      'I saved the change as a draft.\n\n```dcb-confirm\ntitle: Publish the changes to QA-REL contact\ndescription: "Discard changes throws the draft away; it cannot be undone."\nconfirm: Publish\ncancel: Discard changes\n```';
    fetchMock
      .mockResolvedValueOnce(answerTurn(PUBLISH_EN))
      .mockResolvedValueOnce(answerTurn('Done, I discarded the draft.', [{ name: 'dforms_discard_draft', status: 'done' }]));
    await mountWith({ m: es });
    await type('Change the title of QA-REL contact');
    await act(async () => buttonsOf(cards()[0]!).find((b) => b.textContent === 'Discard')!.click());
    await settle();
    expect(sent(1)).toBe('Discard the draft changes');
    expect(qa('[data-testid="dapti-user-text"]').at(-1)!.textContent).toBe('Discard the changes');
    expect(cards()[0]!.getAttribute('data-confirm-state')).toBe('discarded');
  });

  it('takes the wire language from the card, not from its label, and sends Cancelo from a non-publish card labelled Descartar', async () => {
    // An English answer around a Spanish label: the card speaks English.
    const MIXED =
      'I saved the change as a draft.\n\n```dcb-confirm\ntitle: Publish the changes\nconfirm: Publish\ncancel: Descartar cambios\n```';
    fetchMock.mockResolvedValueOnce(answerTurn(MIXED)).mockResolvedValueOnce(answerTurn('Done, I discarded the draft.', [{ name: 'dforms_discard_draft', status: 'done' }]));
    await mountWith({ m: es });
    await type('Change the title of QA-REL contact');
    await act(async () => buttonsOf(cards()[0]!).at(-1)!.click());
    await settle();
    expect(sent(1)).toBe('Discard the draft changes');
  });

  it('sends Cancelo from a card that only looks like a discard (not a publish card)', async () => {
    const OTHER = 'Listo.\n\n```dcb-confirm\ntitle: Crear Leads Q1\nconfirm: Crear form\ncancel: Descartar\n```';
    fetchMock.mockResolvedValueOnce(answerTurn(OTHER)).mockResolvedValueOnce(answerTurn('Listo, no creé nada.'));
    await mountWith();
    await type('Crea un form de leads');
    await act(async () => buttonsOf(cards()[0]!).find((b) => b.textContent === 'Descartar')!.click());
    await settle();
    expect(sent(1)).toBe('Cancelo');
  });

  it('never says Cambios descartados when the turn after Descartar discarded nothing (issue #261, haiku)', async () => {
    const PUBLISH =
      'Guardé el cambio como borrador.\n\n```dcb-confirm\ntitle: Publicar QA-QA2 escapes\ndescription: "De rojo a morado. Puedes descartar los cambios después."\nconfirm: Publicar\ncancel: Descartar cambios\n```';
    fetchMock
      .mockResolvedValueOnce(answerTurn(PUBLISH))
      .mockResolvedValueOnce(answerTurn('Los cambios siguen en borrador y no se publicaron.'));
    await mountWith();
    await type('Cambia el color de QA-QA2 escapes a morado');
    await act(async () => buttonsOf(cards()[0]!).find((b) => b.textContent === 'Descartar')!.click());
    await settle();
    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('answered');
    const outcome = card.querySelector('[data-testid="dapti-confirm-outcome"]')!;
    expect(outcome.textContent).toBe(es.confirmCard.answered);
    expect(outcome.textContent).not.toBe(es.confirmCard.discarded);
    expect(outcome.querySelector('.pi-trash')).toBeNull();
  });

  it('names the Discard button, not Publish, while the discard runs, and never says discarded for a turn that failed', async () => {
    const PUBLISH =
      'Guardé el cambio como borrador.\n\n```dcb-confirm\ntitle: Publicar QA-REL contacto\nconfirm: Publicar\ncancel: Descartar cambios\n```';
    fetchMock.mockResolvedValueOnce(answerTurn(PUBLISH)).mockResolvedValueOnce(sseResponse('event: error\ndata: {"message": "boom"}\n\n'));
    await mountWith();
    await type('Cambia el título de QA-REL contacto');
    await act(async () => buttonsOf(cards()[0]!).find((b) => b.textContent === 'Descartar')!.click());
    await settle();
    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('failed');
    const outcome = card.querySelector('[data-testid="dapti-confirm-outcome"]')!.textContent!;
    expect(outcome).toContain('Descartar cambios');
    expect(outcome).not.toContain('Publicar');
    expect(outcome).not.toBe(es.confirmCard.discarded);
  });

  it('records Keep as draft as kept, in English', async () => {
    const PUBLISH_NEW =
      'The form is saved as a draft.\n\n```dcb-confirm\ntitle: Publish Leads Q1\ndescription: "It goes live at your public link."\nconfirm: Publish\ncancel: Keep as draft\n```';
    fetchMock.mockResolvedValueOnce(answerTurn(PUBLISH_NEW)).mockResolvedValueOnce(answerTurn('OK, the form stays an unpublished draft.'));
    await mountWith({ m: es });
    await type('Create a leads form');
    await act(async () => buttonsOf(cards()[0]!).find((b) => b.textContent === 'Keep as draft')!.click());
    await settle();
    expect(sent(1)).toBe('Cancelo');
    expect(qa('[data-testid="dapti-user-text"]').at(-1)!.textContent).toBe('Keep it as a draft');
    expect(cards()[0]!.getAttribute('data-confirm-state')).toBe('kept');
    expect(cards()[0]!.querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent).toBe('Kept as a draft');
  });

  it('replays a stored conversation with the protocol words in the card language, and a stored discard as discarded', async () => {
    type Tools = { name: string; label: string; status: 'done' }[];
    const msg = (id: string, role: 'user' | 'assistant', text: string, tools: Tools = []) => ({ id, role, text, tools, status: 'done' as const });
    const discardStep: Tools = [{ name: 'dforms_discard_draft', label: 'discard', status: 'done' }];
    const DELETE_EN = 'This deletes the form for good.\n\n```dcb-confirm\ntitle: Delete form\nconfirm: Delete form\ncancel: Cancel\ntone: danger\n```';
    const PUBLISH = 'Guardé el cambio como borrador.\n\n```dcb-confirm\ntitle: Publicar QA-REL contacto\nconfirm: Publicar\ncancel: Descartar cambios\n```';
    await mountWith({
      m: getMessages('en').admin.home.dapti,
      initialConversationId: 'conv-10',
      initialMessages: [
        msg('1', 'user', 'Delete the form QA-REL contacto'),
        msg('2', 'assistant', DELETE_EN),
        msg('3', 'user', 'Cancelo'),
        msg('4', 'assistant', 'OK, nothing was deleted.'),
        msg('5', 'user', 'Cambia el título de QA-REL contacto'),
        msg('6', 'assistant', PUBLISH),
        // Stored before #261: the discard button sent Cancelo.
        msg('7', 'user', 'Cancelo'),
        msg('8', 'assistant', 'Listo, descarté el borrador.', discardStep),
        msg('9', 'user', 'Cambia el color de QA-REL contacto'),
        msg('10', 'assistant', PUBLISH),
        msg('11', 'user', 'Descarta los cambios del borrador'),
        msg('12', 'assistant', 'Los cambios siguen en borrador.'),
      ],
    });
    expect(qa('[data-testid="dapti-user-text"]').map((b) => b.textContent)).toEqual([
      'Delete the form QA-REL contacto',
      'Cancel',
      'Cambia el título de QA-REL contacto',
      'Descarto los cambios',
      'Cambia el color de QA-REL contacto',
      'Descarto los cambios',
    ]);
    // A stored turn that ran no discard never says discarded.
    expect(cards().map((c) => c.getAttribute('data-confirm-state'))).toEqual(['cancelled', 'discarded', 'answered']);
  });

  it('draws the steps and "Writing the answer" in the language of the question, not the platform, before any word arrives', async () => {
    const en = getMessages('en').admin.home.dapti;
    const encoder = new TextEncoder();
    let push!: (frames: Parameters<typeof sseText>[0]) => void;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (frames) => controller.enqueue(encoder.encode(sseText(frames)));
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    await mountWith({ m: en });
    await type('Muéstrame las últimas respuestas de QA-SEED Leads');
    await act(async () =>
      push([
        { data: { type: 'tool_started', data: { tool: 'dforms_list_responses' } } },
        { data: { type: 'tool_result', data: { tool: 'dforms_list_responses', success: true } } },
      ]),
    );
    await settle();
    expect(q('[data-testid="dapti-tool"]')!.textContent).toContain(es.steps.groups.readResponses.done);
    expect(q('[data-testid="dapti-tool"]')!.textContent).not.toContain(en.steps.groups.readResponses.done);
    expect(q('[data-testid="dapti-thinking"]')!.textContent).toContain(es.steps.writing);
  });

  it('keeps the steps in the conversation language when the answer is mostly names and figures', async () => {
    const en = getMessages('en').admin.home.dapti;
    const msg = (id: string, role: 'user' | 'assistant', text: string, tools: { name: string; label: string; status: 'done' }[] = []) => ({
      id,
      role,
      text,
      tools,
      status: 'done' as const,
    });
    await mountWith({
      m: en,
      initialConversationId: 'conv-11',
      initialMessages: [
        msg('1', 'user', '¿Qué integraciones tengo conectadas?'),
        msg('2', 'assistant', 'HubSpot, Salesforce, HighLevel, Calendly.', [{ name: 'dforms_list_integrations', label: 'x', status: 'done' }]),
      ],
    });
    expect(q('[data-testid="dapti-tool"]')!.textContent).toContain(es.steps.groups.readIntegrations.done);
  });

  it('draws a danger card with Cancel first and the confirm in the destructive color', async () => {
    fetchMock.mockResolvedValueOnce(answerTurn(DELETE));
    await mountWith();
    await type('Borra la última respuesta de Leads Q1');
    const card = cards()[0]!;
    expect(card.getAttribute('data-tone')).toBe('danger');
    const buttons = buttonsOf(card);
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancelar', 'Borrar respuesta']);
    expect(buttons[1]!.className).toContain('destructive');
    expect(buttons[0]!.className).not.toContain('destructive');
    // Thumb sized on a phone.
    expect(buttons.every((b) => b.className.includes('h-11'))).toBe(true);
  });

  it('turns the older card neutral when Dapti shows a newer one', async () => {
    fetchMock.mockResolvedValueOnce(answerTurn(CREATE)).mockResolvedValueOnce(answerTurn(DELETE));
    await mountWith();
    await type('Crea un form de leads');
    await type('Mejor borra la última respuesta');

    const [older, newer] = cards();
    expect(older!.getAttribute('data-confirm-state')).toBe('stale');
    expect(buttonsOf(older!)).toHaveLength(2);
    expect(buttonsOf(older!).every((b) => b.disabled)).toBe(true);
    expect(older!.querySelector('[data-testid="dapti-confirm-outcome"]')).toBeNull();
    expect(newer!.getAttribute('data-confirm-state')).toBe('open');
    expect(buttonsOf(newer!).every((b) => !b.disabled)).toBe(true);
  });

  it('turns an open card neutral once a later turn already ran a change', async () => {
    fetchMock
      .mockResolvedValueOnce(answerTurn(CREATE))
      .mockResolvedValueOnce(answerTurn('Listo, creé Leads Q1.', [{ name: 'dforms_create_form', status: 'done' }]));
    await mountWith();
    await type('Crea un form de leads');
    await type('Sí, créalo');

    const card = cards()[0]!;
    expect(card.getAttribute('data-confirm-state')).toBe('stale');
    expect(buttonsOf(card)).toHaveLength(2);
    expect(buttonsOf(card).every((b) => b.disabled)).toBe(true);
  });

  it('replays a resumed conversation as it was: confirmed, cancelled, and a legacy "Quiero editar" as cancelled', async () => {
    const msg = (id: string, role: 'user' | 'assistant', text: string) => ({ id, role, text, tools: [], status: 'done' as const });
    await mountWith({
      initialConversationId: 'conv-9',
      initialMessages: [
        msg('1', 'user', 'Crea un form de leads'),
        msg('2', 'assistant', CREATE),
        msg('3', 'user', 'Confirmo: Crear form'),
        msg('4', 'assistant', DELETE),
        msg('5', 'user', 'Cancelo'),
        msg('6', 'assistant', CREATE),
        msg('7', 'user', 'Quiero editar'),
        msg('8', 'assistant', '¿Qué quieres cambiar?'),
      ],
    });
    expect(cards().map((c) => c.getAttribute('data-confirm-state'))).toEqual(['confirmed', 'cancelled', 'cancelled']);
    expect(cards().map((c) => buttonsOf(c).length)).toEqual([0, 0, 0]);
    expect(cards().map((c) => c.querySelector('[data-testid="dapti-confirm-outcome"]')?.textContent)).toEqual([
      'Hecho: Crear form',
      es.confirmCard.cancelled,
      es.confirmCard.cancelled,
    ]);
  });

  it('shows what is coming while a card streams in, never an empty grey box', async () => {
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
    await mountWith();
    await type('Crea un form de leads');

    await act(async () => push([{ data: { type: 'llm_token', data: { token: 'Te propongo:\n```dcb-confirm\ntitle: Crear' } } }]));
    await settle();
    let pending = q('[data-testid="dapti-block-pending"]')!;
    expect(pending.getAttribute('data-dcb-type')).toBe('dcb-confirm');
    expect(pending.textContent).toBe(es.confirmCard.preparingConfirm);
    expect(pending.textContent).not.toContain('title');

    await act(async () => push([{ data: { type: 'llm_token', data: { token: ' Leads\n```\n```dcb-select\nquestion: ¿Y' } } }]));
    await settle();
    pending = q('[data-testid="dapti-block-pending"]')!;
    expect(pending.getAttribute('data-dcb-type')).toBe('dcb-select');
    expect(pending.textContent).toBe(es.confirmCard.preparingOptions);
    expect(cards()).toHaveLength(1);

    await act(async () => close());
    await settle();
  });
});

describe('DaptiChat, a dropped connection', () => {
  const QUESTION = es.suggestions[0]!.label;
  const timing = { ...DAPTI_RECOVERY_TIMING };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  /** What the resume route answers: the question alone, then with its stored answer. */
  const pending = () => ({ conversationId: 'conv-9', messages: [{ role: 'user', text: QUESTION, createdAt: Date.now() }] });
  const answered = () => ({
    conversationId: 'conv-9',
    messages: [
      { role: 'user', text: QUESTION, createdAt: Date.now() },
      {
        role: 'assistant',
        text: 'Listo, publiqué **Leads Q1**.',
        createdAt: Date.now(),
        tools: [{ name: 'dforms_publish_form', status: 'done' }],
        formIds: ['frm_1'],
        documents: [],
        artifacts: [],
      },
    ],
  });

  beforeEach(() => {
    Object.assign(DAPTI_RECOVERY_TIMING, { pollMs: 5, dropWindowMs: 80, reloadWindowMs: 80 });
  });
  afterEach(() => {
    Object.assign(DAPTI_RECOVERY_TIMING, timing);
  });

  async function waitFor(check: () => boolean) {
    for (let i = 0; i < 60 && !check(); i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
  }

  /** A stream the test cuts like a dropped network, after Dapti named the conversation. */
  function droppingStream(conversationId: string | null) {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    fetchMock.mockImplementationOnce(async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const frames = [
      USAGE_FREE,
      ...(conversationId ? [{ data: { type: 'conversation_id', conversation_id: conversationId } }] : []),
      toolPending('dforms_publish_form'),
      { data: { type: 'tool_started', data: { tool: 'dforms_publish_form' } } },
    ];
    return {
      start: () => ctrl.enqueue(encoder.encode(sseText(frames))),
      cut: () => ctrl.error(new TypeError('network error')),
    };
  }

  const streamPosts = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream');
  const status = () => q('[data-testid="dapti-assistant-message"]')?.getAttribute('data-status');

  async function startAndCut(conversationId: string | null, onRecovery?: (found: unknown) => void, onRecovering?: (busy: boolean) => void) {
    const stream = droppingStream(conversationId);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} onRecovery={onRecovery} onRecovering={onRecovering} />);
    });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    await act(async () => stream.start());
    await settle();
    await act(async () => stream.cut());
    await settle();
  }

  it('checks what happened instead of saying Dapti is down, then shows the stored answer with its steps', async () => {
    let landed = false;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/dapti/conversations/conv-9') return json(landed ? answered() : pending());
      return json({ error: 'NOT_FOUND' }, 404);
    });
    const onRecovery = vi.fn();
    const onRecovering = vi.fn();
    await startAndCut('conv-9', onRecovery, onRecovering);

    expect(q('[data-testid="dapti-unavailable"]')).toBeNull();
    expect(status()).toBe('recovering');
    // The script's buttons, which send through this chat, are told to wait.
    expect(onRecovering.mock.calls).toEqual([[true]]);
    expect(q('[data-testid="dapti-recovering"]')!.textContent).toContain(es.recovery.checking);
    // While it looks, nothing can be sent in its place.
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(input, 'Hazlo otra vez');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect((q('[data-testid="dapti-send"]') as HTMLButtonElement).disabled).toBe(true);
    landed = true;
    await waitFor(() => status() === 'done');

    const answer = q('[data-testid="dapti-assistant-message"]')!;
    expect(answer.getAttribute('data-status')).toBe('done');
    expect(answer.querySelector('[data-testid="dapti-markdown"]')!.textContent).toContain('Listo, publiqué Leads Q1.');
    expect(qa('[data-testid="dapti-tool"]').map((t) => t.getAttribute('data-tool-status'))).toEqual(['done']);
    expect(q('[data-testid="dapti-recovering"]')).toBeNull();
    // Found by looking, never by sending the question again.
    expect(streamPosts()).toHaveLength(1);
    expect(onRecovery).toHaveBeenCalledWith(expect.objectContaining({ conversationId: 'conv-9', reply: expect.objectContaining({ formIds: ['frm_1'] }) }));
    expect(onRecovering.mock.calls).toEqual([[true], [false]]);
  });

  it('says the request may have run when nothing turns up, and Check again never resends', async () => {
    let stored = pending();
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/dapti/conversations/conv-9') return json(stored);
      return json({ error: 'NOT_FOUND' }, 404);
    });
    const onRecovery = vi.fn();
    await startAndCut('conv-9', onRecovery);
    await waitFor(() => status() === 'lost');

    const lost = q('[data-testid="dapti-lost"]')!;
    expect(lost.textContent).toContain(es.recovery.lostDrop);
    expect(onRecovery).toHaveBeenCalledWith(null);
    // No "Try again" here: it would run the write a second time.
    expect(q('[data-testid="dapti-unavailable"]')).toBeNull();
    expect(lost.textContent).not.toContain(es.retry);
    const chip = q('[data-testid="dapti-tool"]')!;
    expect(chip.getAttribute('data-tool-status')).toBe('unknown');

    // Still nothing: it stays lost.
    await act(async () => (q('[data-testid="dapti-check-again"]') as HTMLButtonElement).click());
    await waitFor(() => status() === 'lost');
    expect(status()).toBe('lost');

    // Now the answer is stored: Check again shows it.
    stored = answered();
    await act(async () => (q('[data-testid="dapti-check-again"]') as HTMLButtonElement).click());
    await waitFor(() => status() === 'done');
    expect(status()).toBe('done');
    expect(streamPosts()).toHaveLength(1);
  });

  it('keeps the retry, saying the request may have run, when the drop came before the conversation had an id', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const box = q('[data-testid="dapti-unavailable"]')!;
    expect(box.textContent).toContain(es.recovery.droppedMayHaveRun);
    expect(box.textContent).not.toContain(es.unavailable);
    expect(box.textContent).toContain(es.retry);
    expect(fetchMock.mock.calls.filter(([url]) => url !== '/api/dapti/stream')).toHaveLength(0);
  });

  it('says Dapti is not available in this workspace when the route says the workspace has no Dapta workspace', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'DAPTI_NOT_IN_WORKSPACE' }, 503));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const box = q('[data-testid="dapti-unavailable"]')!;
    expect(box.textContent).toContain(es.unavailableWorkspace);
    expect(box.textContent).not.toContain(es.unavailable);
    // Still the way out to the builder.
    expect(box.querySelector('a[href="/admin/forms"]')?.textContent).toContain('Ir al builder');
    // No Try again: it would only say the same.
    expect(box.textContent).not.toContain(es.retry);
    expect(box.querySelectorAll('button')).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['workspace_not_found', 'workspace_access_denied'])(
    'says Dapti is not available in this workspace, with no Try again, when the stream itself says %s',
    async (code) => {
      fetchMock.mockResolvedValueOnce(sseResponse(`event: error\ndata: {"error": "${code}"}\n\n`));
      await mount();
      await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
      await settle();
      expect(q('[data-testid="dapti-error"]')).toBeNull();
      const box = q('[data-testid="dapti-unavailable"]')!;
      expect(box.textContent).toContain(es.unavailableWorkspace);
      expect(box.textContent).not.toContain(es.error);
      expect(box.textContent).not.toContain(code);
      expect(box.textContent).not.toContain(es.retry);
    },
  );

  it('keeps the generic error and its Try again for any other stream error', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse('event: error\ndata: {"error": "workspace_validation_failed"}\n\n'));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const line = q('[data-testid="dapti-error"]')!;
    expect(line.textContent).toContain(es.error);
    expect(line.textContent).toContain(es.retry);
  });

  it('still says Dapti is not available when the route answered with an error', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: 'DAPTI_UNAVAILABLE' }, 502));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-unavailable"]')!.textContent).toContain(es.unavailable);
    expect(q('[data-testid="dapti-recovering"]')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  /** A turn whose stream Dapti's side closes cleanly, after naming the conversation, without its last event. */
  async function startAndEnd(extra: { data: Record<string, unknown> }[] = [], onTurnEnd?: (...a: unknown[]) => void) {
    const frames = [
      USAGE_FREE,
      { data: { type: 'conversation_id', conversation_id: 'conv-9' } },
      toolPending('dforms_delete_response'),
      { data: { type: 'tool_started', data: { tool: 'dforms_delete_response' } } },
      ...extra,
    ];
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/dapti/stream') return sseResponse(sseText(frames));
      if (url === '/api/dapti/conversations/conv-9') return json(pending());
      return json({ error: 'NOT_FOUND' }, 404);
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} onTurnEnd={onTurnEnd} />);
    });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
  }

  it.each([
    ['closes the stream with no last event', []],
    ['cuts the stream upstream (dforms_turn_cut)', [{ data: { type: 'dforms_turn_cut' } }]],
  ])('says Dapti ended the turn, not the connection, when its side %s, and looks for the answer the same way', async (_name, extra) => {
    const onTurnEnd = vi.fn();
    await startAndEnd(extra, onTurnEnd);
    expect(onTurnEnd).toHaveBeenCalledWith('dropped', { waiting: false, empty: null, closing: null, gated: false });
    expect(status()).toBe('recovering');
    const checking = q('[data-testid="dapti-recovering"]')!.textContent;
    expect(checking).toContain(es.recovery.checkingEnded);
    expect(checking).not.toContain(es.recovery.checking);
    await waitFor(() => status() === 'lost');
    const lost = q('[data-testid="dapti-lost"]')!;
    expect(lost.textContent).toContain(es.recovery.lostEnded);
    // The turn may have spent a message: the counter is read again.
    expect(usageMock).toHaveBeenCalled();
    expect(lost.textContent).not.toContain(es.recovery.lostDrop);
    expect(lost.textContent).not.toContain(es.retry);
    expect(q('[data-testid="dapti-check-again"]')).not.toBeNull();
    // It looked for the stored answer; it never sent the question again.
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/dapti/conversations/conv-9')).toBe(true);
    expect(streamPosts()).toHaveLength(1);
  });

  it('keeps saying the connection was lost when the browser\'s own stream fails', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/dapti/conversations/conv-9') return json(pending());
      return json({ error: 'NOT_FOUND' }, 404);
    });
    await startAndCut('conv-9');
    expect(q('[data-testid="dapti-recovering"]')!.textContent).toContain(es.recovery.checking);
    await waitFor(() => status() === 'lost');
    expect(q('[data-testid="dapti-lost"]')!.textContent).toContain(es.recovery.lostDrop);
  });

  it('reports how each turn ended, and leaves a cut one open while it looks', async () => {
    fetchMock.mockImplementation(async () => json(answered()));
    const onTurnEnd = vi.fn();
    const stream = droppingStream('conv-9');
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} onTurnEnd={onTurnEnd} />);
    });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    await act(async () => stream.start());
    await settle();
    await act(async () => stream.cut());
    await settle();
    expect(onTurnEnd).toHaveBeenCalledWith('dropped', { waiting: false, empty: null, closing: null, gated: false });

    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Listo.', 'conv-9'))));
    await waitFor(() => status() === 'done');
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(input, 'Gracias');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
    await settle();
    expect(onTurnEnd).toHaveBeenLastCalledWith('finished', { waiting: false, empty: null, closing: null, gated: false });
  });
});

describe('DaptiChat, the end of a turn', () => {
  const scrolled: { el: Element; opts: unknown }[] = [];
  let reduced = false;
  const nativeScrollIntoView = Element.prototype.scrollIntoView;

  beforeEach(() => {
    scrolled.length = 0;
    reduced = false;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    window.matchMedia = globalThis.matchMedia;
    Element.prototype.scrollIntoView = function (this: Element, opts?: unknown) {
      scrolled.push({ el: this, opts });
    } as Element['scrollIntoView'];
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = nativeScrollIntoView;
  });

  async function mountWith(props: Partial<Parameters<typeof DaptiChat>[0]> = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} {...props} />);
    });
  }

  async function type(text: string) {
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
    await settle();
  }

  it('says once per turn whether Dapti ended it on a question that waits for the person', async () => {
    const onTurnEnd = vi.fn();
    fetchMock
      .mockResolvedValueOnce(sseResponse(sseText(createFormTurn('conv-7'))))
      .mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Listo, publicado.', 'conv-7'))));
    await mountWith({ onTurnEnd });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    // The answer ends on "publish it?": a select that waits for the person.
    expect(onTurnEnd).toHaveBeenCalledTimes(1);
    expect(onTurnEnd).toHaveBeenLastCalledWith('finished', {
      waiting: true,
      empty: null,
      closing: expect.objectContaining({ type: 'dcb-select', question: '¿Qué hacemos ahora?' }),
      gated: false,
    });

    await type('Publícalo');
    expect(onTurnEnd).toHaveBeenCalledTimes(2);
    expect(onTurnEnd).toHaveBeenLastCalledWith('finished', { waiting: false, empty: null, closing: null, gated: false });
  });

  it('says a turn Dapti finished with no text is empty, with its last tool and model', async () => {
    const onTurnEnd = vi.fn();
    fetchMock.mockResolvedValueOnce(
      sseResponse(
        sseText([
          USAGE_FREE,
          { data: { type: 'tool_started', conversation_id: 'conv-3', data: { tool: 'dforms_get_form' } } },
          { data: { type: 'tool_result', data: { tool: 'dforms_get_form', success: true } } },
          { data: { type: 'final_response', conversation_id: 'conv-3', content: '', agent: 'dapti-lite', model_variant: 'lite-a', message_id: 'm-1' } },
          { data: { type: 'done' } },
        ]),
      ),
    );
    await mountWith({ onTurnEnd });
    await type('Revisa mi form');
    expect(onTurnEnd).toHaveBeenCalledTimes(1);
    expect(onTurnEnd).toHaveBeenLastCalledWith('finished', {
      waiting: false,
      closing: null,
      gated: false,
      empty: { lastTool: 'dforms_get_form', agent: 'dapti-lite', modelVariant: 'lite-a', messageId: 'm-1', conversationId: 'conv-3', hasFiles: false },
    });
  });

  it('never says a turn waits when it did not finish', async () => {
    const onTurnEnd = vi.fn();
    // The answer streams a select but the stream ends before Dapti closes the turn.
    const typeOf = (f: { data?: unknown }) => (f.data as { type?: string } | undefined)?.type;
    const cut = createFormTurn('conv-7').filter((f) => typeOf(f) !== 'final_response' && typeOf(f) !== 'done');
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(cut)));
    await mountWith({ onTurnEnd });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(onTurnEnd).toHaveBeenCalledTimes(1);
    // Dapti named the conversation: the chat looks for the stored answer.
    expect(onTurnEnd).toHaveBeenLastCalledWith('dropped', { waiting: false, empty: null, closing: null, gated: false });
    expect(scrolled).toHaveLength(0);
  });

  it('scrolls the question that waits into view once, at the end of the turn, never while tokens stream', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(createFormTurn('conv-7'))));
    await mountWith();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(scrolled).toHaveLength(1);
    const target = scrolled[0]!.el;
    expect(target.querySelector('[data-dcb-type="dcb-select"]')).not.toBeNull();
    // Its bottom edge, where the buttons are, even when the card is taller than the list.
    expect(scrolled[0]!.opts).toEqual({ block: 'end', behavior: 'smooth' });
  });

  it('scrolls without animation when the person asks for reduced motion', async () => {
    reduced = true;
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(createFormTurn('conv-7'))));
    await mountWith();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(scrolled.map((s) => s.opts)).toEqual([{ block: 'end', behavior: 'auto' }]);
  });

  it('does not scroll a turn that asks nothing', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Tienes 3 forms.', 'conv-7'))));
    await mountWith();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(scrolled).toHaveLength(0);
  });
});

describe('DaptiChat, following what comes in', () => {
  /** A stream the test feeds frame by frame. */
  function liveStream() {
    let push!: (text: string) => void;
    let close!: () => void;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder();
        push = (text) => c.enqueue(enc.encode(text));
        close = () => c.close();
      },
    });
    return { response: new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }), push, close };
  }

  /** The list's box as a browser lays it out: `height` of content in a 300 px window. */
  function geometry(log: HTMLElement) {
    const box = { height: 1000, top: 700 };
    Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => box.height });
    Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 300 });
    Object.defineProperty(log, 'scrollTop', {
      configurable: true,
      get: () => box.top,
      set: (v: number) => {
        box.top = Math.max(0, Math.min(v, box.height - 300));
      },
    });
    (log as unknown as { scrollTo: (o: { top: number }) => void }).scrollTo = ({ top }) => {
      box.top = Math.max(0, Math.min(top, box.height - 300));
    };
    return box;
  }

  async function send(text: string) {
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
    await settle();
  }

  it('keeps following when a card lands under a scroll to the end, before the list hears of that scroll', async () => {
    const live = liveStream();
    fetchMock.mockResolvedValueOnce(live.response);
    await mount();
    const log = q('[data-testid="dapti-log"]') as HTMLElement;
    const box = geometry(log);
    await send('Hola');
    await act(async () => live.push(sseText([USAGE_FREE, { data: { type: 'llm_token', data: { token: 'Uno. ' } } }])));
    await settle();
    expect(box.top).toBe(700);
    // The scroll to 700 is told once the content is already 170 px taller.
    box.height = 1170;
    await act(async () => log.dispatchEvent(new Event('scroll')));
    await act(async () => live.push(sseText([{ data: { type: 'llm_token', data: { token: 'Dos.' } } }])));
    await settle();
    expect(box.top).toBe(870);
    expect(q('[data-testid="dapti-new-messages"]')).toBeNull();
    await act(async () => live.close());
    await settle();
  });

  it('follows the answer only from the bottom: scrolled up to read, nothing moves and "New messages" takes them down', async () => {
    const live = liveStream();
    fetchMock.mockResolvedValueOnce(live.response);
    await mount();
    const log = q('[data-testid="dapti-log"]') as HTMLElement;
    const box = geometry(log);
    await send('Hola');
    // At the bottom: the list follows the answer as it grows.
    await act(async () => live.push(sseText([USAGE_FREE, { data: { type: 'llm_token', data: { token: 'Primera parte. ' } } }])));
    box.height = 1200;
    await act(async () => live.push(sseText([{ data: { type: 'llm_token', data: { token: 'Segunda parte. ' } } }])));
    await settle();
    expect(box.top).toBe(900);
    expect(q('[data-testid="dapti-new-messages"]')).toBeNull();
    // The person scrolls up to read: more comes in, and they stay where they are.
    box.top = 200;
    await act(async () => log.dispatchEvent(new Event('scroll')));
    box.height = 1500;
    await act(async () => live.push(sseText([{ data: { type: 'llm_token', data: { token: 'Tercera parte.' } } }])));
    await settle();
    expect(box.top).toBe(200);
    const button = q('[data-testid="dapti-new-messages"]') as HTMLButtonElement;
    expect(button.textContent).toContain(es.newMessages);
    // "New messages": down to the end, and the button goes.
    await act(async () => button.click());
    expect(box.top).toBe(1200);
    await act(async () => log.dispatchEvent(new Event('scroll')));
    expect(q('[data-testid="dapti-new-messages"]')).toBeNull();
    await act(async () => {
      live.push(sseText([{ data: { type: 'final_response', conversation_id: 'conv-1', content: 'Primera parte. Segunda parte. Tercera parte.' } }, { data: { type: 'done' } }]));
      live.close();
    });
    await settle();
  });

  it('a card that lands before the list followed the last words does not leave the person above it', async () => {
    const live = liveStream();
    fetchMock.mockResolvedValueOnce(live.response);
    await mount();
    const log = q('[data-testid="dapti-log"]') as HTMLElement;
    const box = geometry(log);
    await send('Hola');
    // The content came in and the browser moved the list on its own (a shorter
    // answer, then the card), all before this event: nobody scrolled.
    box.height = 1400;
    box.top = 650;
    await act(async () => log.dispatchEvent(new Event('scroll')));
    await act(async () => live.push(sseText([USAGE_FREE, { data: { type: 'llm_token', data: { token: 'Algo. ' } } }])));
    await settle();
    expect(box.top).toBe(1100);
    expect(q('[data-testid="dapti-new-messages"]')).toBeNull();
    // The same with their finger on the list is theirs: it stays where they left it.
    box.height = 1600;
    box.top = 400;
    await act(async () => {
      log.dispatchEvent(new Event('wheel', { bubbles: true }));
      log.dispatchEvent(new Event('scroll'));
    });
    await act(async () => live.push(sseText([{ data: { type: 'llm_token', data: { token: 'Más.' } } }])));
    await settle();
    expect(box.top).toBe(400);
    await act(async () => {
      live.push(sseText([{ data: { type: 'final_response', conversation_id: 'conv-1', content: 'Algo. Más.' } }, { data: { type: 'done' } }]));
      live.close();
    });
    await settle();
  });

  it('scrolled back down by hand, the button goes and the list follows again', async () => {
    const live = liveStream();
    fetchMock.mockResolvedValueOnce(live.response);
    await mount();
    const log = q('[data-testid="dapti-log"]') as HTMLElement;
    const box = geometry(log);
    await send('Hola');
    box.top = 100;
    await act(async () => log.dispatchEvent(new Event('scroll')));
    box.height = 1300;
    await act(async () => live.push(sseText([USAGE_FREE, { data: { type: 'llm_token', data: { token: 'Algo. ' } } }])));
    await settle();
    expect(q('[data-testid="dapti-new-messages"]')).not.toBeNull();
    box.top = 1000;
    await act(async () => log.dispatchEvent(new Event('scroll')));
    expect(q('[data-testid="dapti-new-messages"]')).toBeNull();
    box.height = 1400;
    await act(async () => live.push(sseText([{ data: { type: 'llm_token', data: { token: 'Más.' } } }])));
    await settle();
    expect(box.top).toBe(1100);
    await act(async () => {
      live.push(sseText([{ data: { type: 'final_response', conversation_id: 'conv-1', content: 'Algo. Más.' } }, { data: { type: 'done' } }]));
      live.close();
    });
    await settle();
  });

  it('sending a message takes the list down to it, wherever the person was', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Listo.', 'conv-1'))));
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Hecho.', 'conv-1'))));
    await mount();
    const log = q('[data-testid="dapti-log"]') as HTMLElement;
    const box = geometry(log);
    await send('Hola');
    box.top = 0;
    await act(async () => log.dispatchEvent(new Event('scroll')));
    box.height = 1600;
    await send('Otra cosa');
    expect(box.top).toBe(1300);
    expect(q('[data-testid="dapti-new-messages"]')).toBeNull();
  });

  it('an answer whose closing choice the script replaces never draws it, not even its outline while it streams', async () => {
    const live = liveStream();
    fetchMock.mockResolvedValueOnce(live.response);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} scriptedAnswer={{ steps: () => null, replaces: (_select, question) => question === 'Arma mi form' }} />,
      );
    });
    await send('Arma mi form');
    await act(async () => live.push(sseText([USAGE_FREE, { data: { type: 'llm_token', data: { token: 'Listo, tu form está armado.\n\n```dcb-select\nquestion: ¿Quieres agregar algo?\n' } } }])));
    await settle();
    expect(host!.textContent).toContain('Listo, tu form está armado.');
    expect(q('[data-testid="dapti-block-pending"]')).toBeNull();
    const text = 'Listo, tu form está armado.\n\n```dcb-select\nquestion: ¿Quieres agregar algo?\noptions:\n  - label: Sí\n  - label: No\n```';
    await act(async () => {
      live.push(sseText([{ data: { type: 'final_response', conversation_id: 'conv-1', content: text } }, { data: { type: 'done' } }]));
      live.close();
    });
    await settle();
    expect(q('[data-dcb-type="dcb-select"]')).toBeNull();
    expect(q('[data-testid="dapti-block-pending"]')).toBeNull();
  });

  it.each([
    ['dforms-onboarding', false],
    ['dforms-onboarding-questions', true],
    [null, true],
  ] as const)("an answer closing on a select with id %s: in sight %s, and the home gets the block", async (id, shown) => {
    const onTurnEnd = vi.fn();
    fetchMock.mockResolvedValueOnce(
      sseResponse(
        sseText([
          USAGE_FREE,
          {
            data: {
              type: 'final_response',
              conversation_id: 'conv-1',
              content: `Listo, lo adapté.\n\n\`\`\`dcb-select\n${id ? `id: ${id}\n` : ''}question: ¿Algo más?\nmultiple: true\noptions:\n  - label: Conectar mi CRM\n  - label: Agendar con dCal\n  - label: Nada por ahora\n\`\`\``,
            },
          },
          { data: { type: 'done' } },
        ]),
      ),
    );
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <DaptiChat
          m={es}
          builderHref="/admin/forms"
          daptaUrl={null}
          onTurnEnd={onTurnEnd}
          scriptedAnswer={{ steps: () => null, replaces: (select) => select?.id === 'dforms-onboarding' }}
        />,
      );
    });
    await send('Adaptarlo a mi empresa');
    await settle();
    expect(host!.textContent).toContain('Listo, lo adapté.');
    // Only the select the script names is left out; any other stays, as the card with several options.
    expect(q('[data-testid="dapti-multi-select"]') !== null).toBe(shown);
    expect(onTurnEnd).toHaveBeenCalledWith('finished', expect.objectContaining({ waiting: true, closing: expect.objectContaining({ type: 'dcb-select' }) }));
    expect(onTurnEnd.mock.calls[0]![1].closing.id).toBe(id ?? undefined);
  });

  it.each([
    ['dforms-onboarding-questions', false],
    ['dforms-formats', true],
  ] as const)('a line after a replaced select (%s) does not bring the card back; the line stays: %s', async (id, lineStays) => {
    // Seen in dev on 2026-12-23: Dapti wrote a line after its list, and the list was drawn twice.
    const live = liveStream();
    fetchMock.mockResolvedValueOnce(live.response);
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} scriptedAnswer={{ steps: () => null, replaces: (select) => !select || select.id === id }} />,
      );
    });
    await send('Propón las preguntas de mi form');
    const text = `Estas preguntas le hablan a tus pacientes.\n\n\`\`\`dcb-select\nid: ${id}\nquestion: Estas son las preguntas de tu form\nmultiple: true\noptions:\n  - label: ¿Cuál es tu correo?\n  - label: ¿Cuál es tu WhatsApp?\n\`\`\`\n\nPuedes marcar las que quieras y confirmar.`;
    const noCard = () => {
      expect(host!.textContent).toContain('Estas preguntas le hablan a tus pacientes.');
      expect(q('[data-testid="dapti-multi-select"]')).toBeNull();
      expect(q('[data-dcb-type="dcb-select"]')).toBeNull();
    };
    await act(async () => live.push(sseText([USAGE_FREE, { data: { type: 'llm_token', data: { token: text } } }])));
    await settle();
    noCard();
    await act(async () => {
      live.push(sseText([{ data: { type: 'final_response', conversation_id: 'conv-1', content: text } }, { data: { type: 'done' } }]));
      live.close();
    });
    await settle();
    noCard();
    expect(host!.textContent!.includes('Puedes marcar las que quieras')).toBe(lineStays);
  });

  it('a card stays the same card when the turn ends on it and when the next message goes out', async () => {
    const PUBLISH_TURN = 'Listo.\n\n```dcb-confirm\ntitle: "Publicar los cambios"\ndescription: "Color nuevo."\nconfirm: Publicar\ncancel: Descartar cambios\n```';
    const form = {
      id: 'frm_1',
      name: 'Registro',
      slug: 'registro',
      updatedAt: 1,
      hasDraft: true,
      config: { version: 1, branding: { primaryColor: '#7c3aed' }, steps: [{ key: 'q1', type: 'text', question: 'Hola' }] },
      liveConfig: { version: 1, branding: { primaryColor: '#ef4444' }, steps: [{ key: 'q1', type: 'text', question: 'Hola' }] },
    };
    const reads = vi.fn(async () => new Response(JSON.stringify(form), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', (...args: unknown[]) =>
      String(args[0]).startsWith('/api/dapti/forms/') ? reads() : args[0] === '/api/dapti/usage' ? usageMock(...args) : fetchMock(...args),
    );
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, PUBLISH_TURN, 'conv-1'))));
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Hecho.', 'conv-1'))));
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} conversationFormId="frm_1" />);
    });
    await send('Cambia el color');
    const card = q('[data-dcb-type="dcb-confirm"]');
    expect(card).not.toBeNull();
    expect(card!.closest('[data-dapti-waiting]')).not.toBeNull();
    const pictures = q('[data-testid="dapti-publish-preview"]');
    expect(pictures).not.toBeNull();
    // The next message: the card is no longer the one the turn waits on, and is not drawn anew.
    await send('Mejor otro color');
    expect(q('[data-dcb-type="dcb-confirm"]')).toBe(card);
    expect(card!.closest('[data-dapti-waiting]')).toBeNull();
    expect(q('[data-testid="dapti-publish-preview-loading"]')).toBeNull();
  });
});

describe('DaptiChat on a phone: docked and collapsed', () => {
  async function mountWith(props: Partial<Parameters<typeof DaptiChat>[0]> = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} allowance={{ usage: { mode: 'free', freeUsed: 3, freeLimit: 25, balance: null } } as never} {...props} />);
    });
  }

  it('keeps the composer and the counter together in the bar docked at the bottom of the screen', async () => {
    await mountWith({ dock: true });
    const dock = q('[data-testid="dapti-dock"]')!;
    expect(dock).not.toBeNull();
    expect(dock.querySelector('[data-testid="dapti-input"]')).not.toBeNull();
    expect(dock.querySelector('[data-testid="dapti-send"]')).not.toBeNull();
    // One composer only: no second copy outside the bar.
    expect(qa('[data-testid="dapti-input"]')).toHaveLength(1);
  });

  it('docks an opaque bar that also covers the page under it', async () => {
    await mountWith({ dock: true });
    const dock = q('[data-testid="dapti-dock"]')!;
    expect(dock.className).toContain('bg-muted');
    // Its first row draws the line between the bar and the conversation.
    expect(dock.querySelector('form')!.className).toContain('border-t');
    // Whatever the keyboard math leaves between the bar and the screen's
    // edge is the bar's color, never the page scrolling under it.
    const cover = dock.querySelector('[data-testid="dapti-dock-cover"]')!;
    expect(cover.className).toContain('top-full');
    expect(cover.className).toContain('bg-muted');
  });

  it('sets the composer on its own surface on a desktop too', async () => {
    await mountWith();
    const form = q('[data-testid="dapti-input"]')!.closest('form')!;
    expect(form.className).toContain('bg-muted');
    expect(form.className).toContain('border-t');
    expect(q('[data-testid="dapti-footer"]')!.className).toContain('bg-muted');
  });

  it('draws no docked bar on a desktop', async () => {
    await mountWith();
    expect(q('[data-testid="dapti-dock"]')).toBeNull();
    expect(q('[data-testid="dapti-input"]')).not.toBeNull();
  });

  it('collapsed, hides the conversation and keeps the composer, which still sends to the same conversation', async () => {
    fetchMock
      .mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Hola.', 'conv-3'))))
      .mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Hecho.', 'conv-3'))));
    await mountWith({ dock: true });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} dock collapsed />);
    });
    expect(q('[data-testid="dapti-log"]')!.hasAttribute('hidden')).toBe(true);
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    expect(input.disabled).toBe(false);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(input, 'Cambia el título');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
    await settle();
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body)).toMatchObject({ question: 'Cambia el título', conversationId: 'conv-3' });
  });
});

describe('DaptiChat steps', () => {
  /** A stream the test feeds by hand. */
  function feed() {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    return {
      push: (frames: Parameters<typeof sseText>[0]) => ctrl.enqueue(encoder.encode(sseText(frames))),
      close: () => ctrl.close(),
    };
  }

  const started = (tool: string) => ({ data: { type: 'tool_started', data: { tool } } });
  const result = (tool: string) => ({ data: { type: 'tool_result', data: { tool, success: true } } });
  const call = (tool: string) => [toolPending(tool), started(tool), result(tool)];
  const steps = () => qa('[data-testid="dapti-tool"]');
  const words = () => steps().map((s) => s.textContent);

  async function start() {
    const stream = feed();
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    return stream;
  }

  it('names each step with a plain phrase, hides internal helpers and merges repeats', async () => {
    const stream = await start();
    await act(async () =>
      stream.push([
        USAGE_FREE,
        ...call('load_skill'),
        ...call('dforms_get_form_guide'),
        ...call('dforms_list_forms'),
        ...call('workbench_read_file_paginated'),
        ...call('dforms_list_forms'),
        ...call('artifacts_create_artifact'),
        ...call('dforms_create_form'),
      ]),
    );
    await settle();
    expect(words()).toEqual([`${es.steps.groups.readForms.done}${es.steps.count.replace('{count}', '2')}`, es.steps.groups.createForm.done]);
    expect(host!.textContent).not.toMatch(/Dforms|dforms_|Workbench|workbench|load_skill|Artifact/);
    stream.close();
    await settle();
  });

  it('says "Writing the answer" once every step is done and the text has not come yet', async () => {
    const stream = await start();
    await act(async () => stream.push([USAGE_FREE, toolPending('dforms_create_form'), started('dforms_create_form')]));
    await settle();
    expect(words()).toEqual([es.steps.groups.createForm.running]);
    expect(q('[data-testid="dapti-thinking"]')).toBeNull();

    await act(async () => stream.push([result('dforms_create_form')]));
    await settle();
    expect(q('[data-testid="dapti-thinking"]')?.textContent).toContain(es.steps.writing);
    expect(q('[data-testid="dapti-thinking"]')?.textContent).not.toContain(es.thinking);

    await act(async () => stream.push([{ data: { type: 'llm_token', data: { token: 'Listo.' } } }]));
    await settle();
    expect(q('[data-testid="dapti-thinking"]')).toBeNull();
    stream.close();
    await settle();
  });

  it('folds many steps into the latest one plus the count of the others, and opens them on tap', async () => {
    const stream = await start();
    await act(async () =>
      stream.push([
        USAGE_FREE,
        ...call('dforms_list_forms'),
        ...call('dforms_create_form'),
        ...call('dforms_update_form'),
        ...call('dforms_publish_form'),
        { data: { type: 'final_response', content: 'Listo.' } },
        { data: { type: 'done' } },
      ]),
    );
    stream.close();
    await settle();
    expect(words()).toEqual([es.steps.groups.publishForm.done]);
    const more = q('[data-testid="dapti-steps-toggle"]') as HTMLButtonElement;
    expect(more.textContent).toBe(es.steps.moreOther.replace('{count}', '3'));
    expect(more.getAttribute('aria-expanded')).toBe('false');

    await act(async () => more.click());
    expect(words()).toEqual([
      es.steps.groups.readForms.done,
      es.steps.groups.createForm.done,
      es.steps.groups.updateForm.done,
      es.steps.groups.publishForm.done,
    ]);
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(more.textContent).toBe(es.steps.fewer);
  });

  it('keeps three steps or fewer unfolded', async () => {
    fetchMock.mockResolvedValueOnce(
      sseResponse(
        sseText([
          USAGE_FREE,
          ...call('dforms_list_forms'),
          ...call('dforms_create_form'),
          ...call('dforms_publish_form'),
          { data: { type: 'final_response', content: 'Listo.' } },
          { data: { type: 'done' } },
        ]),
      ),
    );
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(steps()).toHaveLength(3);
    expect(q('[data-testid="dapti-steps-toggle"]')).toBeNull();
  });

  describe('a long step', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('shows its elapsed time and that big forms take longer after 10 seconds', async () => {
      const stream = await start();
      await act(async () => stream.push([USAGE_FREE, toolPending('dforms_create_form'), started('dforms_create_form')]));
      await settle();
      await act(async () => vi.advanceTimersByTime(9_000));
      expect(q('[data-testid="dapti-step-elapsed"]')).toBeNull();
      expect(q('[data-testid="dapti-step-slow"]')).toBeNull();

      await act(async () => vi.advanceTimersByTime(3_000));
      expect(q('[data-testid="dapti-step-elapsed"]')?.textContent).toBe(es.steps.elapsed.replace('{seconds}', '12'));
      expect(q('[data-testid="dapti-step-slow"]')?.textContent).toBe(es.steps.slow);

      await act(async () => vi.advanceTimersByTime(30_000));
      expect(q('[data-testid="dapti-step-elapsed"]')?.textContent).toBe(es.steps.elapsed.replace('{seconds}', '42'));

      await act(async () => stream.push([result('dforms_create_form')]));
      await settle();
      expect(q('[data-testid="dapti-step-elapsed"]')).toBeNull();
      expect(q('[data-testid="dapti-step-slow"]')).toBeNull();
      stream.close();
      await settle();
    });

    it('folds to the step that runs now, with its spinner and time, when an earlier step runs again', async () => {
      const stream = await start();
      await act(async () =>
        stream.push([
          USAGE_FREE,
          ...call('dforms_list_forms'),
          ...call('dforms_create_form'),
          ...call('dforms_update_form'),
          ...call('dforms_publish_form'),
          toolPending('dforms_update_form'),
          started('dforms_update_form'),
        ]),
      );
      await settle();
      expect(words()).toEqual([`${es.steps.groups.updateForm.running}${es.steps.count.replace('{count}', '2')}`]);
      expect(steps()[0]!.getAttribute('data-tool-status')).toBe('running');
      expect(steps()[0]!.querySelector('.pi-spinner')).not.toBeNull();
      expect((q('[data-testid="dapti-steps-toggle"]') as HTMLButtonElement).textContent).toBe(es.steps.moreOther.replace('{count}', '3'));

      await act(async () => vi.advanceTimersByTime(12_000));
      expect(steps()[0]!.querySelector('[data-testid="dapti-step-elapsed"]')?.textContent).toBe(es.steps.elapsed.replace('{seconds}', '12'));
      expect(q('[data-testid="dapti-step-slow"]')?.textContent).toBe(es.steps.slow);

      await act(async () => stream.push([result('dforms_update_form')]));
      await settle();
      expect(words()).toEqual([`${es.steps.groups.updateForm.done}${es.steps.count.replace('{count}', '2')}`]);
      expect(q('[data-testid="dapti-step-slow"]')).toBeNull();
      stream.close();
      await settle();
    });
  });
});

describe('DaptiChat, the workspace the tab shows', () => {
  const TAB = { accountId: 'acc-1', name: 'dapta' };
  const changed = () =>
    new Response(JSON.stringify({ error: 'WORKSPACE_CHANGED', current: { accountId: 'acc-2', name: 'Acme' } }), {
      status: 409,
      headers: { 'content-type': 'application/json' },
    });
  const current = (accountId: string, name: string) =>
    new Response(JSON.stringify({ accountId, name }), { status: 200, headers: { 'content-type': 'application/json' } });
  const line = (tab: string, now: string) => es.workspace.changed.replace('{tab}', tab).replace('{current}', now);
  let stay: ReturnType<typeof vi.fn>;
  let reload: ReturnType<typeof vi.fn>;

  async function mountPinned() {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <DaptiChat m={es} builderHref="/admin/forms" daptaUrl="https://app.example.com" workspace={TAB} onStayInWorkspace={stay} onReloadWorkspace={reload} />,
      );
    });
  }

  async function type(text: string) {
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  beforeEach(() => {
    stay = vi.fn(async () => true);
    reload = vi.fn();
  });

  it('pins the tab\'s workspace on every message it sends', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(createFormTurn('conv-7'))));
    await mountPinned();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body)).toMatchObject({ workspaceId: 'acc-1' });
  });

  it('shows the card naming both workspaces in place of a turn the route refused, never the vague error', async () => {
    fetchMock.mockResolvedValueOnce(changed());
    await mountPinned();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const answer = q('[data-testid="dapti-assistant-message"]')!;
    expect(answer.getAttribute('data-status')).toBe('workspace_changed');
    const card = answer.querySelector('[data-testid="dapti-workspace-changed"]')!;
    expect(card.textContent).toContain(line('dapta', 'Acme'));
    expect(card.getAttribute('role')).toBe('alert');
    expect(q('[data-testid="dapti-unavailable"]')).toBeNull();
    // One card only, and Send waits for the person to pick.
    expect(qa('[data-testid="dapti-workspace-changed"]')).toHaveLength(1);
    await type('otra cosa');
    expect((q('[data-testid="dapti-send"]') as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('"Reload in" lands in the workspace dForms is on now, naming it', async () => {
    fetchMock.mockResolvedValueOnce(changed());
    await mountPinned();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const button = q('[data-testid="dapti-workspace-reload"]') as HTMLButtonElement;
    expect(button.textContent).toBe(es.workspace.reload.replace('{current}', 'Acme'));
    await act(async () => button.click());
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith({ accountId: 'acc-2', name: 'Acme' });
    expect(stay).not.toHaveBeenCalled();
  });

  it('"Stay on" moves dForms back, puts the message back in the composer and resends nothing', async () => {
    fetchMock.mockResolvedValueOnce(changed());
    await mountPinned();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const button = q('[data-testid="dapti-workspace-stay"]') as HTMLButtonElement;
    expect(button.textContent).toBe(es.workspace.stay.replace('{tab}', 'dapta'));
    await act(async () => button.click());
    await settle();
    expect(stay).toHaveBeenCalledTimes(1);
    expect(q('[data-testid="dapti-workspace-changed"]')).toBeNull();
    expect(q('[data-testid="dapti-assistant-message"]')?.textContent).toContain(es.workspace.sendAgain.replace('{tab}', 'dapta'));
    expect((q('[data-testid="dapti-input"]') as HTMLTextAreaElement).value).toBe(es.suggestions[0]!.label);
    expect((q('[data-testid="dapti-send"]') as HTMLButtonElement).disabled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('says so when the switch back fails, and keeps the card', async () => {
    stay.mockResolvedValueOnce(false);
    fetchMock.mockResolvedValueOnce(changed());
    await mountPinned();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    await act(async () => (q('[data-testid="dapti-workspace-stay"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-workspace-changed"]')?.textContent).toContain(es.workspace.stayFailed.replace('{tab}', 'dapta'));
  });

  it('checks the workspace when the tab comes back into view and warns above the composer before the next send', async () => {
    fetchMock.mockResolvedValueOnce(current('acc-2', 'Acme'));
    await mountPinned();
    await act(async () => window.dispatchEvent(new Event('focus')));
    await settle();
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/workspace/current');
    const card = q('[data-testid="dapti-workspace-changed"]')!;
    expect(card.textContent).toContain(line('dapta', 'Acme'));
    // Above the composer, not in a message: nothing was sent.
    expect(q('[data-testid="dapti-assistant-message"]')).toBeNull();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('clears the warning when the other tab switched back, and stays quiet when nothing changed', async () => {
    fetchMock.mockResolvedValueOnce(current('acc-2', 'Acme')).mockResolvedValueOnce(current('acc-1', 'dapta'));
    await mountPinned();
    await act(async () => window.dispatchEvent(new Event('focus')));
    await settle();
    expect(q('[data-testid="dapti-workspace-changed"]')).not.toBeNull();
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    await settle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(q('[data-testid="dapti-workspace-changed"]')).toBeNull();
  });

  it('never checks without a pinned workspace', async () => {
    await mount();
    await act(async () => window.dispatchEvent(new Event('focus')));
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('DaptiChat, long messages', () => {
  const type = async (text: string) => {
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(input, text);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const send = () => q('[data-testid="dapti-send"]') as HTMLButtonElement;

  it('folds a long message of the person after 8 lines, with Show more and Show less', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE))));
    await mount();
    await type('a'.repeat(5000));
    await act(async () => send().click());
    await settle();
    const bubble = q('[data-testid="dapti-user-text"]')!;
    expect(bubble.getAttribute('data-folded')).toBe('true');
    const toggle = q('[data-testid="dapti-user-fold"]') as HTMLButtonElement;
    expect(toggle.textContent).toBe(es.polish.showMore);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => toggle.click());
    expect(q('[data-testid="dapti-user-text"]')!.getAttribute('data-folded')).toBe('false');
    expect(toggle.textContent).toBe(es.polish.showLess);
    // The whole message is there either way: folding is only how it is drawn.
    expect(q('[data-testid="dapti-user-text"]')!.textContent).toHaveLength(5000);
  });

  it('keeps a short message unfolded, with no toggle', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE))));
    await mount();
    await type('Crea un form de leads');
    await act(async () => send().click());
    await settle();
    expect(q('[data-testid="dapti-user-text"]')!.hasAttribute('data-folded')).toBe(false);
    expect(q('[data-testid="dapti-user-fold"]')).toBeNull();
  });

  it('counts from 2,000 characters and refuses to send past 8,000, saying why', async () => {
    await mount();
    await type('a'.repeat(1999));
    expect(q('[data-testid="dapti-char-count"]')).toBeNull();
    await type('a'.repeat(2340));
    expect(q('[data-testid="dapti-char-count"]')!.textContent).toMatch(/^2[.,]340 \/ 8[.,]000$/);
    expect(send().disabled).toBe(false);
    expect(q('[data-testid="dapti-too-long"]')).toBeNull();

    await type('a'.repeat(8001));
    expect(send().disabled).toBe(true);
    expect(q('[data-testid="dapti-too-long"]')!.textContent).toMatch(/^Los mensajes pueden tener hasta 8[.,]000 caracteres\.$/);
    // Enter does not send it either.
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    await act(async () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the length line, not "Dapti is not available", when the server refuses the length', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'TOO_LONG' }), { status: 413, headers: { 'content-type': 'application/json' } }));
    await mount();
    await type('Crea un form');
    await act(async () => send().click());
    await settle();
    const answer = q('[data-testid="dapti-assistant-message"]')!;
    expect(answer.getAttribute('data-status')).toBe('too_long');
    expect(q('[data-testid="dapti-unavailable"]')).toBeNull();
    expect(answer.querySelector('[data-testid="dapti-too-long-turn"]')!.textContent).toMatch(/hasta 8[.,]000 caracteres/);
  });
});

describe('DaptiChat, links in an answer', () => {
  const answerWith = async (content: string) => {
    fetchMock.mockResolvedValueOnce(sseResponse(sseText([{ data: { type: 'final_response', content } }, { data: { type: 'done' } }])));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
  };

  it('makes a bare https address a link, without the period after it', async () => {
    await answerWith('La guía está en https://docs.example.com/dapti.');
    const link = q('[data-testid="dapti-markdown"] a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://docs.example.com/dapti');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(q('[data-testid="dapti-markdown"]')!.textContent).toBe('La guía está en https://docs.example.com/dapti.');
  });

  const LINKS = {
    origin: 'https://forms.example.com',
    open: es.polish.linkOpen,
    copy: es.polish.linkCopy,
    copied: es.polish.linkCopied,
    copyFailed: es.polish.linkCopyFailed,
    copyLink: es.polish.linkCopyLink,
    newTab: es.polish.linkNewTab,
  };
  const renderAlone = async (text: string, links: typeof LINKS | null = LINKS) => {
    const view = document.createElement('div');
    document.body.appendChild(view);
    const viewRoot = createRoot(view);
    await act(async () => viewRoot.render(<DaptiMarkdown text={text} links={links} />));
    return {
      view,
      rerender: async (next: string, nextLinks: typeof LINKS | null = LINKS) =>
        act(async () => viewRoot.render(<DaptiMarkdown text={next} links={nextLinks} />)),
      done: async () => {
        await act(async () => viewRoot.unmount());
        view.remove();
      },
    };
  };

  it('keeps a public form link inside a sentence as a link of the text, with a copy icon after it', async () => {
    const url = `${window.location.origin}/ab12cd/f/evento-demo`;
    // The test page is served over http, which is never autolinked: the
    // address as its own text is what a bare https address becomes.
    await answerWith(`El primer form está en [${url}](${url}). Su diseño es:`);
    expect(q('[data-testid="dapti-link-card"]')).toBeNull();
    const inline = q('[data-testid="dapti-link-inline"]')!;
    expect(inline.getAttribute('data-kind')).toBe('form');
    // In the paragraph, never a block of its own.
    expect(inline.parentElement!.tagName).toBe('P');
    const open = inline.querySelector('[data-testid="dapti-link-inline-open"]') as HTMLAnchorElement;
    expect(open.getAttribute('href')).toBe(url);
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.getAttribute('rel')).toBe('noopener noreferrer');
    expect(open.textContent).toBe(`evento-demo (${es.polish.linkNewTab})`);
    // The period stays glued to it, not alone at the start of a line.
    expect(inline.lastChild!.textContent).toBe('.');
    expect(q('[data-testid="dapti-markdown"] p')!.textContent).toBe(
      `El primer form está en evento-demo (${es.polish.linkNewTab})${es.polish.linkCopyLink}. Su diseño es:`,
    );

    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const copy = inline.querySelector('[data-testid="dapti-link-inline-copy"]') as HTMLButtonElement;
    expect(copy.getAttribute('title')).toBe(es.polish.linkCopyLink);
    expect(copy.textContent).toBe(es.polish.linkCopyLink);
    await act(async () => copy.click());
    await settle();
    expect(writeText).toHaveBeenCalledWith(url);
    expect(copy.getAttribute('title')).toBe(es.polish.linkCopied);
    expect(copy.textContent).toBe(es.polish.linkCopied);
  });

  it('names a public link with its own text when it has one, and with its slug when the text is the address', async () => {
    const r = await renderAlone('Mira [el formulario de eventos](https://forms.example.com/ab12cd/f/evento-demo) y https://forms.example.com/ab12cd/p/links.');
    const opens = [...r.view.querySelectorAll('[data-testid="dapti-link-inline-open"]')].map((a) => a.textContent);
    expect(opens).toEqual([`el formulario de eventos (${es.polish.linkNewTab})`, `links (${es.polish.linkNewTab})`]);
    expect([...r.view.querySelectorAll('[data-testid="dapti-link-inline"]')].map((e) => e.getAttribute('data-kind'))).toEqual(['form', 'page']);
    await r.done();
  });

  it('draws a public link alone in its paragraph as a card with Open and Copy', async () => {
    const r = await renderAlone('Aquí está:\n\nhttps://forms.example.com/ab12cd/f/evento-demo\n\nY nada más.');
    const card = r.view.querySelector('[data-testid="dapti-link-card"]')!;
    expect(card).not.toBeNull();
    expect(card.getAttribute('data-kind')).toBe('form');
    expect(card.querySelector('[data-testid="dapti-link-card-label"]')!.textContent).toBe('evento-demo');
    expect(card.textContent).toContain('forms.example.com/ab12cd/f/evento-demo');
    const open = card.querySelector('[data-testid="dapti-link-card-open"]') as HTMLAnchorElement;
    expect(open.getAttribute('href')).toBe('https://forms.example.com/ab12cd/f/evento-demo');
    expect(open.getAttribute('target')).toBe('_blank');
    expect(open.textContent).toContain(es.polish.linkOpen);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const copy = card.querySelector('[data-testid="dapti-link-card-copy"]') as HTMLButtonElement;
    expect(copy.textContent).toContain(es.polish.linkCopy);
    await act(async () => copy.click());
    await settle();
    expect(writeText).toHaveBeenCalledWith('https://forms.example.com/ab12cd/f/evento-demo');
    expect(copy.textContent).toContain(es.polish.linkCopied);
    // The paragraphs around it are text, without any public link in them.
    expect(r.view.querySelectorAll('[data-testid="dapti-link-inline"]')).toHaveLength(0);
    // A closing period alone does not keep it from being a card; a word does.
    await r.rerender('https://forms.example.com/ab12cd/f/evento-demo.');
    expect(r.view.querySelector('[data-testid="dapti-link-card"]')).not.toBeNull();
    await r.rerender('Abre https://forms.example.com/ab12cd/f/evento-demo');
    expect(r.view.querySelector('[data-testid="dapti-link-card"]')).toBeNull();
    expect(r.view.querySelector('[data-testid="dapti-link-inline"]')).not.toBeNull();
    await r.done();
  });

  it('keeps a public link in a list item, a quote or a table cell inline, even when it is all the item holds', async () => {
    const text = [
      '- https://forms.example.com/ab12cd/f/uno',
      '- Otro: https://forms.example.com/ab12cd/f/dos',
      '',
      '> https://forms.example.com/ab12cd/f/tres',
      '',
      '| Form | Link |',
      '| --- | --- |',
      '| Cuatro | https://forms.example.com/ab12cd/f/cuatro |',
    ].join('\n');
    const r = await renderAlone(text);
    expect(r.view.querySelector('[data-testid="dapti-link-card"]')).toBeNull();
    const inline = [...r.view.querySelectorAll('[data-testid="dapti-link-inline"]')];
    expect(inline.map((e) => e.querySelector('a')!.getAttribute('href')!.split('/').pop())).toEqual(['uno', 'dos', 'tres', 'cuatro']);
    expect(inline[3]!.closest('td')).not.toBeNull();
    await r.done();
  });

  it('draws a bare address of a public form as the same link, and as a plain link without the setup', async () => {
    const r = await renderAlone('Enlace público: https://forms.example.com/ab12cd/f/evento-demo.');
    const inline = r.view.querySelector('[data-testid="dapti-link-inline"]')!;
    expect(inline.querySelector('a')!.getAttribute('href')).toBe('https://forms.example.com/ab12cd/f/evento-demo');
    expect(r.view.textContent).toContain('evento-demo');
    await r.rerender('Enlace: https://forms.example.com/ab12cd/f/evento-demo', null);
    expect(r.view.querySelector('[data-testid="dapti-link-inline"]')).toBeNull();
    await r.rerender('https://forms.example.com/ab12cd/f/evento-demo', null);
    expect(r.view.querySelector('[data-testid="dapti-link-card"]')).toBeNull();
    expect(r.view.querySelector('a')!.getAttribute('href')).toBe('https://forms.example.com/ab12cd/f/evento-demo');
    await r.done();
  });

  it('keeps a public link inside the sentence: the brackets and punctuation around it wrap with it, never alone', async () => {
    const r = await renderAlone('Para verlo en el enlace público (https://forms.example.com/ab12cd/f/evento-demo), hay que publicarlo.');
    const group = r.view.querySelector('[data-testid="dapti-link-inline"]') as HTMLElement;
    expect(group.className).toContain('whitespace-nowrap');
    expect(group.firstChild!.textContent).toBe('(');
    expect(group.lastChild!.textContent).toBe('),');
    // Only the head of the name wraps; its last characters stay with the icons.
    const link = group.querySelector('a')!;
    expect(link.className).toContain('whitespace-nowrap');
    expect(link.firstElementChild!.className).toContain('whitespace-normal');
    expect(link.firstElementChild!.textContent).toBe('evento-');
    const paragraph = group.parentElement!;
    expect(paragraph.firstChild!.textContent).toBe('Para verlo en el enlace público ');
    expect(paragraph.lastChild!.textContent).toBe(' hay que publicarlo.');

    // Nothing glued to it, and an ordinary link, stay as they were.
    await r.rerender('Enlace: https://forms.example.com/ab12cd/f/evento-demo y [guía](https://docs.example.com/x).');
    const plain = r.view.querySelector('[data-testid="dapti-link-inline"]')!;
    expect(plain.firstChild!.nodeName).toBe('A');
    expect(plain.lastChild!.nodeName).toBe('BUTTON');
    expect(r.view.querySelector('a[href="https://docs.example.com/x"]')!.closest('[data-testid="dapti-link-inline"]')).toBeNull();
    expect(r.view.textContent).toContain(' y guía.');
    await r.done();
  });

  it('gives an opening quote between two public links to the second one', async () => {
    const r = await renderAlone('Los dos: "https://forms.example.com/ab12cd/f/uno","https://forms.example.com/ab12cd/f/dos".');
    const groups = [...r.view.querySelectorAll('[data-testid="dapti-link-inline"]')];
    expect(groups).toHaveLength(2);
    expect(groups[0]!.firstChild!.textContent).toBe('"');
    expect(groups[0]!.lastChild!.textContent).toBe('",');
    expect(groups[1]!.firstChild!.textContent).toBe('"');
    expect(groups[1]!.lastChild!.textContent).toBe('".');
    await r.done();
  });

  it('draws a public form address in a confirm card as the same link of the text', async () => {
    const url = `${window.location.origin}/ab12cd/f/evento-demo`;
    await answerWith(`\`\`\`dcb-confirm\ntitle: Publicar\nfields:\n  - label: Link\n    value: ${url}\nconfirm: Publicar\ncancel: Cancelar\n\`\`\``);
    const card = q('[data-dcb-type="dcb-confirm"]')!;
    const inline = card.querySelector('[data-testid="dapti-link-inline"]')!;
    expect(inline.querySelector('a')!.getAttribute('href')).toBe(url);
    expect(inline.querySelector('a')!.textContent).toBe(`evento-demo (${es.polish.linkNewTab})`);
    expect(card.querySelector('[data-testid="dapti-card-link"]')).toBeNull();
  });

  it('keeps a markdown link to a public page as a public link too, and every other link plain', async () => {
    await answerWith(`[Abre la página](/acme/p/links) o [el builder](/admin/forms/frm_1/edit), y javascript:alert(1)`);
    expect(qa('[data-testid="dapti-link-inline"]').map((c) => c.getAttribute('data-kind'))).toEqual(['page']);
    expect(q('[data-testid="dapti-markdown"] a[href="/admin/forms/frm_1/edit"]')).not.toBeNull();
    expect(q('a[href^="javascript"]')).toBeNull();
  });

  it('draws a public link alone as a card in bold too, and keeps it in the text when a question mark follows', async () => {
    for (const text of ['**[Evento](https://forms.example.com/ab12cd/f/evento-demo)**', '[Evento](https://forms.example.com/ab12cd/f/evento-demo)…']) {
      const r = await renderAlone(text);
      expect(r.view.querySelector('[data-testid="dapti-link-card-label"]')!.textContent).toBe('Evento');
      expect(r.view.querySelector('[data-testid="dapti-link-inline"]')).toBeNull();
      await r.done();
    }
    // "¿This one?": a card would drop the question.
    const r = await renderAlone('¿[Evento](https://forms.example.com/ab12cd/f/evento-demo)?');
    expect(r.view.querySelector('[data-testid="dapti-link-card"]')).toBeNull();
    expect(r.view.querySelector('p')!.textContent).toContain('?');
    await r.done();
  });

  it('keeps a public link that opens the last paragraph in the text while the answer is still arriving', async () => {
    const view = document.createElement('div');
    document.body.appendChild(view);
    const viewRoot = createRoot(view);
    const draw = (text: string, growing: boolean) =>
      act(async () => viewRoot.render(<DaptiMarkdown text={text} links={LINKS} growing={growing} />));
    const link = '[Evento](https://forms.example.com/ab12cd/f/evento-demo)';
    // Its sentence may go on: no card that would turn back into a link.
    await draw(`Listo.\n\n${link}`, true);
    expect(view.querySelector('[data-testid="dapti-link-card"]')).toBeNull();
    expect(view.querySelector('[data-testid="dapti-link-inline"]')).not.toBeNull();
    // A paragraph with more after it is whole: alone, it is a card already.
    await draw(`${link}\n\nY sigue`, true);
    expect(view.querySelector('[data-testid="dapti-link-card"]')).not.toBeNull();
    // The answer ended: the last paragraph is whole too.
    await draw(`Listo.\n\n${link}`, false);
    expect(view.querySelector('[data-testid="dapti-link-card"]')).not.toBeNull();
    await act(async () => viewRoot.unmount());
    view.remove();
  });

  it('keeps a public link in a heading a plain link, so the heading reads as its own words', async () => {
    const r = await renderAlone('## Tu form [Evento](https://forms.example.com/ab12cd/f/evento-demo)');
    const heading = r.view.querySelector('h3')!;
    expect(heading.querySelector('[data-testid="dapti-link-inline"]')).toBeNull();
    expect(heading.querySelector('a')!.getAttribute('href')).toBe('https://forms.example.com/ab12cd/f/evento-demo');
    expect(heading.textContent).toBe('Tu form Evento');
    await r.done();
  });

  it('copies through the page when the clipboard refuses, and says so when that fails too', async () => {
    const r = await renderAlone('Mira https://forms.example.com/ab12cd/f/evento-demo hoy');
    const copy = r.view.querySelector('[data-testid="dapti-link-inline-copy"]') as HTMLButtonElement;
    const clipboardBefore = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const execBefore = Object.getOwnPropertyDescriptor(document, 'execCommand');
    onTestFinished(() => {
      if (clipboardBefore) Object.defineProperty(navigator, 'clipboard', clipboardBefore);
      else delete (navigator as { clipboard?: unknown }).clipboard;
      if (execBefore) Object.defineProperty(document, 'execCommand', execBefore);
      else delete (document as { execCommand?: unknown }).execCommand;
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
    });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    await act(async () => copy.click());
    await settle();
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(copy.getAttribute('title')).toBe(es.polish.linkCopied);
    // No textarea left behind.
    expect(document.querySelector('textarea[readonly]')).toBeNull();

    execCommand.mockReturnValue(false);
    await act(async () => copy.click());
    await settle();
    expect(copy.getAttribute('title')).toBe(es.polish.linkCopyFailed);
    expect(copy.textContent).toBe(es.polish.linkCopyFailed);
    expect(copy.hasAttribute('data-copy-failed')).toBe(true);
    await r.done();
  });

  it('keeps the brackets and punctuation around a public address in a card with it', async () => {
    const url = `${window.location.origin}/ab12cd/f/evento-demo`;
    await answerWith(`\`\`\`dcb-confirm\ntitle: Publicar\ndescription: Se publica (${url}).\nconfirm: Publicar\ncancel: Cancelar\n\`\`\``);
    const inline = q('[data-dcb-type="dcb-confirm"] [data-testid="dapti-link-inline"]')!;
    expect(inline.firstChild!.textContent).toBe('(');
    expect(inline.lastChild!.textContent).toBe(').');
    expect(inline.parentElement!.textContent).toBe(`Se publica (evento-demo (${es.polish.linkNewTab})${es.polish.linkCopyLink}).`);
  });

  it('gives an opening quote between two public addresses in a card to the second one', async () => {
    const o = window.location.origin;
    await answerWith(`\`\`\`dcb-confirm\ntitle: Publicar\ndescription: Los dos "${o}/ab12cd/f/uno","${o}/ab12cd/f/dos" quedan.\nconfirm: Publicar\ncancel: Cancelar\n\`\`\``);
    const [first, second] = qa('[data-dcb-type="dcb-confirm"] [data-testid="dapti-link-inline"]');
    expect(first!.lastChild!.textContent).toBe('",');
    expect(second!.firstChild!.textContent).toBe('"');
    expect(second!.lastChild!.textContent).toBe('"');
  });
});

describe('DaptiChat, a turn that goes silent', () => {
  const QUESTION = es.suggestions[0]!.label;
  const timing = { ...DAPTI_RECOVERY_TIMING };
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const streamPosts = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream');
  const status = () => q('[data-testid="dapti-assistant-message"]')?.getAttribute('data-status');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    // One look at the stored conversation, no waiting window (the clock is fake).
    Object.assign(DAPTI_RECOVERY_TIMING, { pollMs: 5, dropWindowMs: 0, reloadWindowMs: 0 });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.assign(DAPTI_RECOVERY_TIMING, timing);
  });

  /** A stream that sends what the test gives it and errors when the request is aborted, as a real fetch does. */
  function silentStream(frames: unknown[]) {
    const encoder = new TextEncoder();
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(encoder.encode(sseText(frames as never)));
          init.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
  }

  async function sendFirst() {
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
  }

  it('says it is taking longer, then stops waiting and looks for the stored answer, never sending twice', async () => {
    silentStream([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'conv-9' } }]);
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/dapti/conversations/conv-9'
        ? json({ conversationId: 'conv-9', messages: [{ role: 'user', text: QUESTION, createdAt: Date.now() }] })
        : json({ error: 'NOT_FOUND' }, 404),
    );
    await sendFirst();
    expect(status()).toBe('streaming');
    expect(q('[data-testid="dapti-quiet"]')).toBeNull();

    await act(async () => vi.advanceTimersByTime(21_000));
    expect(q('[data-testid="dapti-quiet"]')?.textContent).toBe(es.steps.quiet);
    expect(status()).toBe('streaming');

    await act(async () => vi.advanceTimersByTime(100_000));
    await settle();
    expect(q('[data-testid="dapti-quiet"]')).toBeNull();
    for (let i = 0; i < 20 && status() !== 'lost'; i++) await settle();
    expect(status()).toBe('lost');
    expect(q('[data-testid="dapti-lost"]')!.textContent).toContain(es.recovery.lostStalled);
    expect(streamPosts()).toHaveLength(1);
    // Ask again only puts the question back in the composer.
    await act(async () => (q('[data-testid="dapti-ask-again"]') as HTMLButtonElement).click());
    expect((q('[data-testid="dapti-input"]') as HTMLTextAreaElement).value).toBe(QUESTION);
    expect(streamPosts()).toHaveLength(1);
    // The request was aborted, which cancels the turn upstream too.
    expect((streamPosts()[0]![1] as RequestInit).signal?.aborted).toBe(true);
  });

  it('gives up after a minute on a turn Dapti never starts after its opening counter', async () => {
    silentStream([USAGE_FREE]);
    await sendFirst();
    await act(async () => vi.advanceTimersByTime(55_000));
    expect(status()).toBe('streaming');
    await act(async () => vi.advanceTimersByTime(6_000));
    await settle();
    expect(status()).toBe('unavailable');
    expect(streamPosts()).toHaveLength(1);
  });

  it('gives up on a request that never comes back, with a retry that sends once', async () => {
    fetchMock.mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    );
    await sendFirst();
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(status()).toBe('streaming');
    await act(async () => vi.advanceTimersByTime(16_000));
    await settle();
    expect(status()).toBe('unavailable');
    expect(q('[data-testid="dapti-unavailable"]')!.textContent).toContain(es.recovery.stalledMayHaveRun);
    expect(streamPosts()).toHaveLength(1);
  });

  it('ends as finished when the last event came but the stream never closed', async () => {
    const onTurnEnd = vi.fn();
    const encoder = new TextEncoder();
    fetchMock.mockImplementationOnce(async (_url: string, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(encoder.encode(sseText([USAGE_FREE, { data: { type: 'final_response', content: 'Listo.' } }, { data: { type: 'done' } }])));
          init.signal?.addEventListener('abort', () => c.error(new DOMException('aborted', 'AbortError')));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} onTurnEnd={onTurnEnd} />);
    });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    // The composer is not held for long: a few seconds after the last event.
    await act(async () => vi.advanceTimersByTime(6_000));
    await settle();
    expect(status()).toBe('done');
    expect(onTurnEnd).toHaveBeenCalledWith('finished', expect.anything());
  });

  it('never gives up on a turn that keeps sending events, however long', async () => {
    const encoder = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    fetchMock.mockImplementationOnce(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          ctrl = c;
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    });
    await sendFirst();
    await act(async () => ctrl.enqueue(encoder.encode(sseText([USAGE_FREE, { data: { type: 'token', content: 'Ok' } }]))));
    for (let i = 0; i < 5; i++) {
      await act(async () => vi.advanceTimersByTime(100_000));
      await act(async () => ctrl.enqueue(encoder.encode(sseText([{ data: { type: 'token', content: '.' } }]))));
      await settle();
    }
    expect(status()).toBe('streaming');
    await act(async () => {
      ctrl.enqueue(encoder.encode(sseText([{ data: { type: 'final_response', content: 'Listo.' } }, { data: { type: 'done' } }])));
      ctrl.close();
    });
    await settle();
    expect(status()).toBe('done');
  });
});

describe('DaptiChat, a stored question with no answer', () => {
  const messagesOf = (list: { role: 'user' | 'assistant'; text: string }[]) => resumedChatMessages(list as never);

  async function mountResumed(list: { role: 'user' | 'assistant'; text: string }[]) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(
        <DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} initialConversationId="conv-3" initialMessages={messagesOf(list)} />,
      );
    });
  }

  it('says no answer was saved, instead of a bare question, and Ask again only fills the composer', async () => {
    await mountResumed([{ role: 'user', text: 'Build a customer satisfaction survey' }]);
    const lost = q('[data-testid="dapti-lost"]')!;
    expect(lost.getAttribute('data-lost-by')).toBe('history');
    expect(lost.textContent).toContain(es.recovery.lostHistory);
    await act(async () => (q('[data-testid="dapti-ask-again"]') as HTMLButtonElement).click());
    expect((q('[data-testid="dapti-input"]') as HTMLTextAreaElement).value).toBe('Build a customer satisfaction survey');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream')).toHaveLength(0);
  });

  it('finds the answer on Check again when it was stored after all', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/dapti/conversations/conv-3'
        ? new Response(
            JSON.stringify({
              conversationId: 'conv-3',
              messages: [
                { role: 'user', text: 'Hola', createdAt: 1 },
                { role: 'assistant', text: 'Aquí está.', createdAt: 2, tools: [], formIds: [], documents: [], artifacts: [] },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        : new Response('{}', { status: 404 }),
    );
    await mountResumed([{ role: 'user', text: 'Hola' }]);
    await act(async () => (q('[data-testid="dapti-check-again"]') as HTMLButtonElement).click());
    for (let i = 0; i < 10 && !host!.textContent!.includes('Aquí está.'); i++) await settle();
    expect(host!.textContent).toContain('Aquí está.');
    expect(q('[data-testid="dapti-lost"]')).toBeNull();
  });

  it('leaves an unanswered question in the middle of a conversation as it is (a stopped turn may store only its question)', async () => {
    await mountResumed([
      { role: 'user', text: 'Primero' },
      { role: 'user', text: 'Hy' },
      { role: 'assistant', text: 'Hola.' },
    ]);
    expect(q('[data-testid="dapti-lost"]')).toBeNull();
    expect(qa('[data-testid="dapti-user-message"]')).toHaveLength(2);
    expect(qa('[data-testid="dapti-assistant-message"]')).toHaveLength(1);
  });
});

describe('DaptiChat, a turn the person leaves', () => {
  const WORKSPACE = { accountId: 'acme', name: 'Acme' };
  const streamPosts = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream');
  const status = () => q('[data-testid="dapti-assistant-message"]')?.getAttribute('data-status');

  beforeEach(() => resetLiveTurnsForTests());

  /** A stream the test feeds by hand, that errors when the request is aborted, as a real fetch does. */
  function heldStream() {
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
    return {
      push: (frames: Parameters<typeof sseText>[0]) => ctrl.enqueue(encoder.encode(sseText(frames))),
      close: () => ctrl.close(),
      signal: () => (streamPosts()[0]![1] as RequestInit).signal!,
    };
  }

  async function mountChat(props: Partial<Parameters<typeof DaptiChat>[0]> = {}) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} workspace={WORKSPACE} {...props} />);
    });
  }

  async function leave() {
    await act(async () => root!.unmount());
    host?.remove();
    root = undefined;
  }

  it('does not abort the turn when the chat goes away without Stop, and the next chat shows it to its end', async () => {
    const stream = heldStream();
    const firstEnd = vi.fn();
    await mountChat({ onTurnEnd: firstEnd });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await act(async () => stream.push([USAGE_FREE, { data: { type: 'conversation_id', conversation_id: 'conv-7' } }]));
    await settle();

    await leave();
    expect(stream.signal().aborted).toBe(false);
    // Out of sight, the answer keeps coming in.
    await act(async () => stream.push([{ data: { type: 'llm_token', data: { token: 'Va ' } } }]));
    await settle();
    const turn = liveTurnFor('acme') as DaptiChatTurn | null;
    expect(turn?.conversationId).toBe('conv-7');
    expect(turn?.messages.at(-1)?.text).toBe('Va ');

    const onTurnEnd = vi.fn();
    const onStreamEvent = vi.fn();
    await mountChat({ liveTurn: turn, onTurnEnd, onStreamEvent, initialMessages: turn!.messages });
    expect(status()).toBe('streaming');
    expect(q('[data-testid="dapti-assistant-message"]')!.textContent).toContain('Va');
    // What the turn said while no chat showed it reaches this chat's home.
    expect(onStreamEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'llm_token' }));

    await act(async () => {
      stream.push([{ data: { type: 'final_response', content: 'Va listo.' } }, { data: { type: 'done' } }]);
      stream.close();
    });
    await settle();
    expect(status()).toBe('done');
    expect(q('[data-testid="dapti-assistant-message"]')!.textContent).toContain('Va listo.');
    expect(onTurnEnd).toHaveBeenCalledWith('finished', { waiting: false, empty: null, closing: null, gated: false });
    expect(firstEnd).not.toHaveBeenCalled();
    expect(streamPosts()).toHaveLength(1);
    // Seen to its end: nothing is left to pick up.
    expect(liveTurnFor('acme')).toBeNull();
  });

  it('aborts the turn on Stop, also from the chat that picked it up', async () => {
    const stream = heldStream();
    await mountChat();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await act(async () => stream.push([USAGE_FREE]));
    await settle();
    await leave();
    expect(stream.signal().aborted).toBe(false);

    const onTurnEnd = vi.fn();
    const turn = liveTurnFor('acme') as DaptiChatTurn | null;
    await mountChat({ liveTurn: turn, onTurnEnd, initialMessages: turn!.messages });
    await act(async () => (q(`button[aria-label="${es.stop}"]`) as HTMLButtonElement).click());
    await settle();
    expect(stream.signal().aborted).toBe(true);
    expect(onTurnEnd).toHaveBeenCalledWith('stopped', expect.anything());
    expect(q(`button[aria-label="${es.stop}"]`)).toBeNull();
  });

  it('aborts the turn on Stop in the chat that sent it', async () => {
    const stream = heldStream();
    const onTurnEnd = vi.fn();
    await mountChat({ onTurnEnd });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await act(async () => stream.push([USAGE_FREE]));
    await settle();
    await act(async () => (q(`button[aria-label="${es.stop}"]`) as HTMLButtonElement).click());
    await settle();
    expect(stream.signal().aborted).toBe(true);
    expect(onTurnEnd).toHaveBeenCalledWith('stopped', expect.anything());
    expect(liveTurnFor('acme')).toBeNull();
  });
});

describe('DaptiChat, a stored question with no answer that may still be running', () => {
  const timing = { ...DAPTI_RECOVERY_TIMING };
  const QUESTION = 'Crea un form de leads';
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const reply = { role: 'assistant', text: 'Aquí está tu form.', createdAt: Date.now(), tools: [], formIds: [], documents: [], artifacts: [] };
  const status = () => q('[data-testid="dapti-assistant-message"]')?.getAttribute('data-status');
  const reads = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/conversations/conv-5').length;
  const statusReads = () => fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/conversations/conv-5/status').length;

  beforeEach(() => Object.assign(DAPTI_RECOVERY_TIMING, { pollMs: 5, reloadWindowMs: 400 }));
  afterEach(() => Object.assign(DAPTI_RECOVERY_TIMING, timing));

  /** The stored conversation answers the question after `looksBeforeReply` looks; the status route says `streaming`. */
  function serve(askedAt: number, { looksBeforeReply, streaming }: { looksBeforeReply: number; streaming: boolean }) {
    let looks = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/dapti/conversations/conv-5/status') return json({ conversationId: 'conv-5', streaming, status: streaming ? 'completing' : null });
      if (url === '/api/dapti/conversations/conv-5') {
        const answered = ++looks > looksBeforeReply;
        return json({ conversationId: 'conv-5', messages: [{ role: 'user', text: QUESTION, createdAt: askedAt }, ...(answered ? [reply] : [])] });
      }
      return json({ error: 'NOT_FOUND' }, 404);
    });
  }

  async function open(askedAt: number) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    const initial = resumedChatMessages([{ role: 'user', text: QUESTION, createdAt: askedAt }]);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} initialConversationId="conv-5" initialMessages={initial} />);
    });
  }

  async function waitFor(check: () => boolean) {
    for (let i = 0; i < 80 && !check(); i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
  }

  it('waits for a recent one, saying Dapti is still working, and shows the reply once it is stored', async () => {
    const askedAt = Date.now() - 60_000;
    serve(askedAt, { looksBeforeReply: 2, streaming: false });
    await open(askedAt);
    // Never "no saved answer" first: Dapti may still be on it.
    expect(q('[data-testid="dapti-lost"]')).toBeNull();
    expect(q('[data-testid="dapti-still-working"]')!.textContent).toContain(es.recovery.stillWorking);
    await waitFor(() => status() === 'done');
    expect(host!.textContent).toContain('Aquí está tu form.');
    expect(q('[data-testid="dapti-lost"]')).toBeNull();
    expect(reads()).toBeGreaterThanOrEqual(3);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream')).toHaveLength(0);
  });

  it('says no answer was saved for an old one Dapti is not running, without waiting', async () => {
    const askedAt = Date.now() - 20 * 60_000;
    serve(askedAt, { looksBeforeReply: Number.POSITIVE_INFINITY, streaming: false });
    await open(askedAt);
    await waitFor(() => statusReads() > 0);
    await settle();
    expect(status()).toBe('lost');
    expect(q('[data-testid="dapti-lost"]')!.getAttribute('data-lost-by')).toBe('history');
    expect(q('[data-testid="dapti-lost"]')!.textContent).toContain(es.recovery.lostHistory);
    // Asked once whether it runs; the stored conversation is not polled.
    expect(statusReads()).toBe(1);
    expect(reads()).toBe(0);
  });

  it('offers no Ask again on an old one while Dapti is still being asked whether it runs', async () => {
    const askedAt = Date.now() - 20 * 60_000;
    let answer: (running: boolean) => void = () => undefined;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/dapti/conversations/conv-5/status') {
        const running = await new Promise<boolean>((r) => (answer = r));
        return json({ conversationId: 'conv-5', streaming: running, status: running ? 'completing' : null });
      }
      return json({ error: 'NOT_FOUND' }, 404);
    });
    await open(askedAt);
    await waitFor(() => statusReads() > 0);
    // Asking: no "no saved answer", so Ask again cannot send it a second time.
    expect(q('[data-testid="dapti-lost"]')).toBeNull();
    expect(q('[data-testid="dapti-ask-again"]')).toBeNull();
    expect(status()).toBe('recovering');
    await act(async () => answer(false));
    await settle();
    expect(status()).toBe('lost');
    expect(q('[data-testid="dapti-ask-again"]')).not.toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream')).toHaveLength(0);
  });

  it('waits for an old one when Dapti says the turn is still running', async () => {
    const askedAt = Date.now() - 20 * 60_000;
    serve(askedAt, { looksBeforeReply: 1, streaming: true });
    await open(askedAt);
    await waitFor(() => status() === 'still_working' || status() === 'done');
    expect(q('[data-testid="dapti-lost"]')).toBeNull();
    await waitFor(() => status() === 'done');
    expect(host!.textContent).toContain('Aquí está tu form.');
  });

  it('says no answer was saved for a recent one once the wait is over with nothing stored', async () => {
    // Long enough that a slow machine still sees the wait before it is over.
    Object.assign(DAPTI_RECOVERY_TIMING, { reloadWindowMs: 250 });
    const askedAt = Date.now() - 30_000;
    serve(askedAt, { looksBeforeReply: Number.POSITIVE_INFINITY, streaming: false });
    await open(askedAt);
    expect(status()).toBe('still_working');
    await waitFor(() => status() === 'lost');
    expect(q('[data-testid="dapti-lost"]')!.getAttribute('data-lost-by')).toBe('history');
  });
});

describe('DaptiChat composer and progress line', () => {
  it('draws no scrollbar until the text is past the most the composer grows to', async () => {
    await mount();
    const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
    expect(input.className).toContain('overflow-y-hidden');
    expect(input.style.overflowY).toBe('hidden');
    let tall = 56;
    Object.defineProperty(input, 'scrollHeight', { configurable: true, get: () => tall });
    const type = async (text: string) =>
      act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
        setter.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await type('Hola');
    expect(input.style.overflowY).toBe('hidden');
    tall = 400;
    await type('Hola\n'.repeat(20));
    expect(input.style.height).toBe('160px');
    expect(input.style.overflowY).toBe('auto');
    tall = 56;
    await type('');
    expect(input.style.overflowY).toBe('hidden');
  });

  it('keeps the dots a clear gap after Thinking', async () => {
    fetchMock.mockImplementationOnce(async () => new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    await mount();
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    const line = q('[data-testid="dapti-thinking"]')!;
    expect(line.className).toContain('gap-x-2.5');
    expect(line.firstElementChild!.textContent).toBe(es.thinking);
    const dots = q('[data-testid="dapti-dots"]')!;
    expect(dots.className).toContain('gap-1');
    expect(dots.children).toHaveLength(3);
  });
});

describe('DaptiChat, the steps of the onboarding script', () => {
  const msg = (id: string, role: 'user' | 'assistant', text: string) => ({ id, role, text, tools: [], status: 'done' as const });
  const conversation = [
    msg('1', 'user', '¿Cuánto cuesta?'),
    msg('2', 'assistant', 'Nada.'),
    msg('3', 'user', 'Arma mi form'),
    msg('4', 'assistant', 'Listo, tu form está armado.'),
  ];
  const view = (name: string) => <div data-testid={`spec-${name}`} />;
  async function mountWith(props: Partial<Parameters<typeof DaptiChat>[0]>) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} {...props} />);
    });
  }
  const order = () =>
    qa('[data-testid^="spec-"], [data-testid="dapti-user-message"], [data-testid="dapti-assistant-message"]').map((el) => el.getAttribute('data-testid'));

  it('each step answered goes before the message it was answered ahead of, the one on screen last', async () => {
    await mountWith({
      initialConversationId: 'conv-1',
      initialMessages: conversation,
      scriptAt: new Map([
        [0, view('first')],
        [2, view('middle')],
        [9, view('late')],
      ]),
      scriptAfter: view('now'),
    });
    expect(order()).toEqual([
      'spec-first',
      'dapti-user-message',
      'dapti-assistant-message',
      'spec-middle',
      'dapti-user-message',
      'dapti-assistant-message',
      'spec-late',
      'spec-now',
    ]);
  });

  it('is not the empty chat while a step is on screen', async () => {
    await mountWith({ scriptAfter: view('now') });
    expect(order()).toEqual(['spec-now']);
    expect(host!.textContent).not.toContain(es.title);
  });

  it('asks the script how to draw each answer, with the message it answers', async () => {
    await mountWith({
      initialConversationId: 'conv-1',
      initialMessages: conversation,
      scriptedAnswer: { steps: (m, question) => (question === 'Arma mi form' ? <span data-testid="spec-steps">{m.id}</span> : undefined), replaces: () => false },
    });
    expect(qa('[data-testid="spec-steps"]').map((el) => el.textContent)).toEqual(['4']);
  });

  it('a turn sent for a form names it in the request, with the preview closed too', async () => {
    const sendRef: { current: ((text: string, opts?: { formId?: string }) => void) | null } = { current: null };
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(shortTurn(USAGE_FREE, 'Listo.', 'conv-1'))));
    await mountWith({ sendRef, formId: null });
    await act(async () => sendRef.current!('Arma mi form', { formId: 'f1' }));
    await settle();
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toMatchObject({ question: 'Arma mi form', formId: 'f1' });
  });

  it('a turn that hit the free messages limit says so as it ends', async () => {
    const onTurnEnd = vi.fn();
    fetchMock.mockResolvedValueOnce(sseResponse(sseText(gatedTurn(CREDITS_EXHAUSTED_PAYWALL))));
    await mountWith({ onTurnEnd });
    await act(async () => (qa('[data-testid="dapti-suggestions"] button')[0] as HTMLButtonElement).click());
    await settle();
    expect(onTurnEnd).toHaveBeenCalledWith('finished', expect.objectContaining({ gated: true }));
  });
});
