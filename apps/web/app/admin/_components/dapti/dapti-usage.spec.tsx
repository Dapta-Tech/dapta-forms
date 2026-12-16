// @vitest-environment happy-dom
/**
 * What the person spends on Dapti, in the chat, with Dapti mocked by the
 * contract's allowance events: the counter (free messages, then credits with
 * its "i"), the limit screen and each of its buttons (yes to credits, "What is
 * Dapta?", Claude and ChatGPT), "come back tomorrow", credits that could not
 * be charged, and the memory note that shows once.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MEMORY_NOTICE_MS } from './dapti-usage';
import { getMessages } from '@quill/shared';
import {
  CREDITS_EXHAUSTED_PAYWALL,
  CREDITS_OPTIN,
  CREDITS_OPTIN_NO_CREDITS,
  USAGE_CREDITS,
  USAGE_FREE,
  USAGE_FREE_BONUS,
  USAGE_PLAN,
  USAGE_STAFF,
  USAGE_TEAM_CREDITS,
  gatedTurn,
  shortTurn,
  sseText,
  type SseFrame,
} from '@/lib/dapti/fixtures';
import type { DaptiAllowance, DaptiUsageSetup } from '@/lib/dapti/usage';
import { DaptiChat } from './dapti-chat';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const es = getMessages('es').admin.home.dapti;
const en = getMessages('en').admin.home.dapti;

const sse = (frames: SseFrame[]) =>
  new Response(sseText(frames), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const LINKS = {
  claude: 'https://claude.example.com/directory/dforms',
  chatgpt: '/admin/developers/connect',
  memory: 'https://app.example.com/account-settings/dapti',
};

function setup(over: Partial<DaptiUsageSetup> = {}): DaptiUsageSetup {
  return { usage: null, links: LINKS, showMemoryNotice: false, locale: 'es', ...over };
}

let root: Root | undefined;
let host: HTMLDivElement | undefined;
const fetchMock = vi.fn();

async function mount(allowance: DaptiAllowance = setup(), m = es) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(<DaptiChat m={m} builderHref="/admin/forms" daptaUrl={null} allowance={allowance} />);
  });
}

async function settle() {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

const q = (sel: string) => host!.querySelector(sel);
const text = (sel: string) => q(sel)?.textContent ?? '';
const click = async (sel: string) => {
  await act(async () => (q(sel) as HTMLElement).click());
  await settle();
};

async function say(message: string) {
  const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(input, message);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('[data-testid="dapti-send"]');
}

/** Bodies of every call to the chat's stream route, in order. */
const streamBodies = () =>
  fetchMock.mock.calls.filter(([url]) => url === '/api/dapti/stream').map(([, init]) => JSON.parse(init.body));
const calledPaths = () => fetchMock.mock.calls.map(([url]) => url as string);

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
  vi.unstubAllGlobals();
});

describe('the counter', () => {
  it('shows the free messages of the day on first paint, with no word about credits', async () => {
    await mount(setup({ usage: { mode: 'free', freeUsed: 12, freeLimit: 25, balance: null } }));
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 12 de 25 hoy');
    expect(q('[data-testid="dapti-usage-donut"]')!.getAttribute('data-fraction')).toBe('0.48');
    expect(q('[data-testid="dapti-usage-info"]')).toBeNull();
    expect(host!.textContent).not.toMatch(/créditos/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('draws the chat without waiting for the allowance, and adds the counter when it comes', async () => {
    let resolve!: (s: DaptiUsageSetup | null) => void;
    const pending = new Promise<DaptiUsageSetup | null>((r) => (resolve = r));
    await mount(pending);
    expect(q('[data-testid="dapti-input"]')).not.toBeNull();
    expect(q('[data-testid="dapti-suggestions"]')).not.toBeNull();
    expect(q('[data-testid="dapti-usage"]')).toBeNull();
    fetchMock.mockResolvedValue(new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }));
    await act(async () => resolve(setup({ usage: { mode: 'free', freeUsed: 4, freeLimit: 25, balance: null }, showMemoryNotice: true })));
    await settle();
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 4 de 25 hoy');
    expect(q('[data-testid="dapti-memory-notice"]')).not.toBeNull();
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual(['/api/dapti/memory-notice']);
  });

  it('keeps a newer counter from a turn over an allowance that lands late, and shrugs off one that fails', async () => {
    let resolve!: (s: DaptiUsageSetup | null) => void;
    const pending = new Promise<DaptiUsageSetup | null>((r) => (resolve = r));
    fetchMock.mockResolvedValueOnce(sse(shortTurn(USAGE_FREE_BONUS)));
    await mount(pending);
    await act(async () => (q('[data-testid="dapti-suggestions"] button') as HTMLButtonElement).click());
    await settle();
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 26 de 27 hoy');
    await act(async () => resolve(setup({ usage: { mode: 'free', freeUsed: 4, freeLimit: 25, balance: null } })));
    await settle();
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 26 de 27 hoy');

    if (root) await act(async () => root!.unmount());
    host?.remove();
    await mount(Promise.reject(new Error('Dapti is down')));
    await settle();
    expect(q('[data-testid="dapti-input"]')).not.toBeNull();
    expect(q('[data-testid="dapti-usage"]')).toBeNull();
  });

  it('follows the usage event of each turn, the bonus limit included', async () => {
    fetchMock.mockResolvedValueOnce(sse(shortTurn(USAGE_FREE_BONUS)));
    await mount(setup({ usage: { mode: 'free', freeUsed: 12, freeLimit: 25, balance: null } }));
    await say('hola');
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 26 de 27 hoy');
  });

  it('on credits, shows the balance in the person\'s number format and what the credits are', async () => {
    await mount(setup({ usage: { mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 6840 } }));
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando créditos de Dapta: quedan 6.840');
    expect(q('[data-testid="dapti-usage"]')!.getAttribute('data-mode')).toBe('credits');
    expect(q('[data-testid="dapti-usage-info-text"]')).toBeNull();
    // The bigger phone hit area keeps the button's name (its size is measured in the phone e2e).
    const info = q('[data-testid="dapti-usage-info"]')!;
    expect(info.getAttribute('aria-label')).toBe(es.usage.creditsInfoLabel);
    expect(info.querySelector('[aria-label]')).toBeNull();
    await click('[data-testid="dapti-usage-info"]');
    expect(text('[data-testid="dapti-usage-info-text"]')).toBe(
      'Estos créditos se comparten con Dapta y también sirven para agentes de IA.',
    );
  });

  it('switches to credits when a turn says so, in English too', async () => {
    fetchMock.mockResolvedValueOnce(sse(shortTurn(USAGE_CREDITS)));
    await mount(setup({ locale: 'en' }), en);
    expect(q('[data-testid="dapti-usage"]')).toBeNull();
    await say('hello');
    expect(text('[data-testid="dapti-usage-text"]')).toBe("You're using Dapta credits: 6,840 left");
  });

  it('asks the server for the balance when Dapti sent none', async () => {
    fetchMock
      .mockResolvedValueOnce(sse(shortTurn({ event: 'usage', data: { mode: 'credits', free_used: 25, free_limit: 25, balance: null } })))
      .mockResolvedValueOnce(json({ usage: { mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 120 } }));
    await mount();
    await say('hola');
    expect(calledPaths()).toEqual(['/api/dapti/stream', '/api/dapti/usage?balance=1']);
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando créditos de Dapta: quedan 120');
  });
});

describe('the counter keeps up with other tabs', () => {
  const FREE_4 = { mode: 'free' as const, freeUsed: 4, freeLimit: 25, balance: null };

  it('reads the counter again when the tab comes back into view, or into focus', async () => {
    usageMock.mockResolvedValue(json({ usage: { mode: 'free', freeUsed: 9, freeLimit: 25, balance: null } }));
    await mount(setup({ usage: FREE_4 }));
    expect(usageMock).not.toHaveBeenCalled();
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    await settle();
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 9 de 25 hoy');
    usageMock.mockResolvedValue(json({ usage: { mode: 'free', freeUsed: 11, freeLimit: 25, balance: null } }));
    await act(async () => window.dispatchEvent(new Event('focus')));
    await settle();
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 11 de 25 hoy');
  });

  it('reads it again after each turn, and keeps the turn\'s count when the read fails', async () => {
    fetchMock.mockResolvedValueOnce(sse(shortTurn(USAGE_FREE))).mockResolvedValueOnce(sse(shortTurn(USAGE_FREE)));
    usageMock.mockResolvedValueOnce(json({ usage: { mode: 'free', freeUsed: 14, freeLimit: 25, balance: null } }));
    await mount(setup({ usage: FREE_4 }));
    await say('hola');
    expect(usageMock).toHaveBeenCalledTimes(1);
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 14 de 25 hoy');
    // The next read fails: the turn's own count stays.
    await say('otra vez');
    expect(usageMock).toHaveBeenCalledTimes(2);
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando tus mensajes gratis: 12 de 25 hoy');
  });

  it('does not read before there is a counter on screen', async () => {
    await mount(setup());
    await act(async () => window.dispatchEvent(new Event('focus')));
    await settle();
    expect(usageMock).not.toHaveBeenCalled();
  });
});

describe('the footer', () => {
  it('on credits: a credits icon instead of an empty ring, in readable text', async () => {
    await mount(setup({ usage: { mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 6840 } }));
    expect(q('[data-testid="dapti-usage-donut"]')).toBeNull();
    expect(q('[data-testid="dapti-usage-credits-icon"]')).not.toBeNull();
    expect(q('[data-testid="dapti-usage"]')!.className).toContain('text-foreground/80');
  });

  it('on free messages, keeps the ring', async () => {
    await mount(setup({ usage: { mode: 'free', freeUsed: 12, freeLimit: 25, balance: null } }));
    expect(q('[data-testid="dapti-usage-donut"]')).not.toBeNull();
    expect(q('[data-testid="dapti-usage-credits-icon"]')).toBeNull();
  });

  it('says "Dapta team: not billed" for staff and the Dapta team, with no ring, no balance and no word about credits', async () => {
    fetchMock.mockResolvedValueOnce(sse(shortTurn(USAGE_TEAM_CREDITS)));
    usageMock.mockResolvedValue(json({ usage: { mode: 'credits', freeUsed: 25, freeLimit: 25, balance: null, billed: false, exempt: 'team' } }));
    await mount(setup());
    await say('hola');
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Equipo Dapta: sin cobro');
    expect(q('[data-testid="dapti-usage"]')!.getAttribute('data-footer')).toBe('not_billed');
    expect(q('[data-testid="dapti-usage-donut"]')).toBeNull();
    expect(q('[data-testid="dapti-usage-info"]')).toBeNull();
    expect(host!.textContent).not.toMatch(/créditos|quedan/i);
    // Never a balance for a person who is not billed.
    expect(calledPaths()).toEqual(['/api/dapti/stream']);

    if (root) await act(async () => root!.unmount());
    host?.remove();
    await mount(setup({ locale: 'en', usage: { mode: 'free', freeUsed: 0, freeLimit: 25, balance: null, billed: false, exempt: 'staff' } }), en);
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Dapta team: not billed');
  });

  it('says "Included in your plan" for a plan Dapti does not bill', async () => {
    fetchMock.mockResolvedValueOnce(sse(shortTurn(USAGE_PLAN)));
    await mount(setup());
    await say('hola');
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Incluido en tu plan');
    expect(q('[data-testid="dapti-usage-donut"]')).toBeNull();
  });

  it('says nothing for a person not billed with no reason it knows, never the Dapta team copy', async () => {
    await mount(setup({ usage: { mode: 'free', freeUsed: 0, freeLimit: 25, balance: null, billed: false } }));
    expect(q('[data-testid="dapti-usage"]')).toBeNull();
    expect(host!.textContent).not.toContain('Equipo Dapta');
  });

  it('keeps the staff copy from the stream event over a counter carried from the page load', async () => {
    fetchMock.mockResolvedValueOnce(sse(shortTurn(USAGE_STAFF)));
    await mount(setup({ usage: { mode: 'credits', freeUsed: 25, freeLimit: 25, balance: 8500 } }));
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando créditos de Dapta: quedan 8.500');
    await say('hola');
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Equipo Dapta: sin cobro');
  });
});

describe('the limit screen', () => {
  it('offers credits with the balance, "What is Dapta?", Claude and ChatGPT, and holds the composer', async () => {
    fetchMock.mockResolvedValueOnce(sse(gatedTurn(CREDITS_OPTIN)));
    await mount();
    await say('crea otro form');
    const screen = q('[data-testid="dapti-limit-screen"]')!;
    expect(screen.getAttribute('data-gate')).toBe('optin');
    expect(text('[data-testid="dapti-limit-title"]')).toBe('Usaste tus 25 mensajes de hoy. Vuelven mañana.');
    expect(text('[data-testid="dapti-use-credits"]')).toBe('Seguir con mis créditos de Dapta · saldo 6.840');
    expect(text('[data-testid="dapti-what-is-dapta"]')).toBe('¿Qué es Dapta?');
    const claude = q('[data-testid="dapti-continue-claude"]') as HTMLAnchorElement;
    expect(claude.getAttribute('href')).toBe(LINKS.claude);
    expect(claude.getAttribute('target')).toBe('_blank');
    expect((q('[data-testid="dapti-continue-chatgpt"]') as HTMLAnchorElement).getAttribute('href')).toBe(LINKS.chatgpt);
    expect((q('[data-testid="dapti-input"]') as HTMLTextAreaElement).disabled).toBe(true);
    // The screen replaces the plain limit line, never both.
    expect(q('[data-testid="dapti-limit"]')).toBeNull();
  });

  it('asks for the yes once, then the message that hit the limit runs on credits', async () => {
    fetchMock
      .mockResolvedValueOnce(sse(gatedTurn(CREDITS_OPTIN)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
      .mockResolvedValueOnce(sse(shortTurn(USAGE_CREDITS, 'Listo, lo creé.')));
    await mount();
    await say('crea otro form');
    await click('[data-testid="dapti-use-credits"]');

    expect(calledPaths()).toEqual(['/api/dapti/stream', '/api/dapti/credits-consent', '/api/dapti/stream']);
    const consent = fetchMock.mock.calls[1]![1];
    expect(consent.method).toBe('POST');
    expect(consent.headers['content-type']).toBe('application/json');
    expect(streamBodies()[1].question).toBe('crea otro form');
    expect(q('[data-testid="dapti-limit-screen"]')).toBeNull();
    expect(host!.querySelectorAll('[data-testid="dapti-user-message"]')).toHaveLength(1);
    expect(text('[data-testid="dapti-usage-text"]')).toBe('Estás usando créditos de Dapta: quedan 6.840');
    expect((q('[data-testid="dapti-input"]') as HTMLTextAreaElement).disabled).toBe(false);
  });

  it('says so when the yes could not be stored, and keeps the screen', async () => {
    fetchMock.mockResolvedValueOnce(sse(gatedTurn(CREDITS_OPTIN))).mockResolvedValueOnce(json({ error: 'x' }, 502));
    await mount();
    await say('crea otro form');
    await click('[data-testid="dapti-use-credits"]');
    expect(q('[data-testid="dapti-consent-failed"]')).not.toBeNull();
    expect(q('[data-testid="dapti-limit-screen"]')).not.toBeNull();
    expect(streamBodies()).toHaveLength(1);
  });

  it('"What is Dapta?" takes the two extra turns, and Dapti explains in both', async () => {
    fetchMock
      .mockResolvedValueOnce(sse(gatedTurn(CREDITS_OPTIN)))
      .mockResolvedValueOnce(json({ extraTurns: 2 }))
      .mockResolvedValueOnce(sse(shortTurn(USAGE_FREE_BONUS, 'Dapta es...')))
      .mockResolvedValueOnce(sse(shortTurn({ event: 'usage', data: { mode: 'free', free_used: 27, free_limit: 27, balance: null } }, 'Mira https://dapta.ai')))
      .mockResolvedValueOnce(sse(shortTurn(USAGE_FREE)));
    await mount();
    await say('crea otro form');
    await click('[data-testid="dapti-what-is-dapta"]');
    expect(calledPaths().slice(0, 3)).toEqual(['/api/dapti/stream', '/api/dapti/what-is-dapta', '/api/dapti/stream']);
    expect(streamBodies()[1]).toMatchObject({ question: '¿Qué es Dapta?', whatIsDapta: 1 });
    await say('¿y cuánto cuesta?');
    expect(streamBodies()[2]).toMatchObject({ whatIsDapta: 2 });
    await say('gracias');
    expect('whatIsDapta' in streamBodies()[3]).toBe(false);
  });

  it('says so when "What is Dapta?" could not reach Dapti, and keeps the button to try again', async () => {
    fetchMock
      .mockResolvedValueOnce(sse(gatedTurn(CREDITS_OPTIN)))
      .mockResolvedValueOnce(json({ error: 'DAPTI_UNAVAILABLE' }, 502));
    await mount();
    await say('crea otro form');
    await click('[data-testid="dapti-what-is-dapta"]');
    expect(q('[data-testid="dapti-what-is-dapta-note"]')!.getAttribute('data-note')).toBe('failed');
    expect(text('[data-testid="dapti-what-is-dapta-note"]')).toBe(es.usage.whatIsDaptaFailed);
    expect(q('[data-testid="dapti-what-is-dapta"]')).not.toBeNull();
    expect(streamBodies()).toHaveLength(1);
  });

  it('hides "What is Dapta?" once it was used today', async () => {
    fetchMock
      .mockResolvedValueOnce(sse(gatedTurn(CREDITS_OPTIN)))
      .mockResolvedValueOnce(json({ extraTurns: 0 }));
    await mount();
    await say('crea otro form');
    await click('[data-testid="dapti-what-is-dapta"]');
    expect(q('[data-testid="dapti-what-is-dapta"]')).toBeNull();
    // Not a silent disappearance: the screen says why.
    expect(q('[data-testid="dapti-what-is-dapta-note"]')!.getAttribute('data-note')).toBe('used');
    expect(text('[data-testid="dapti-what-is-dapta-note"]')).toBe(es.usage.whatIsDaptaUsed);
    expect(streamBodies()).toHaveLength(1);

    // A limit of 27 means the bonus was taken earlier today.
    fetchMock.mockReset();
    if (root) await act(async () => root!.unmount());
    host?.remove();
    fetchMock.mockResolvedValueOnce(sse(gatedTurn({ event: 'credits_optin_required', data: { free_limit: 27, balance: 50 } })));
    await mount();
    await say('otro');
    expect(text('[data-testid="dapti-limit-title"]')).toBe('Usaste tus 27 mensajes de hoy. Vuelven mañana.');
    expect(q('[data-testid="dapti-what-is-dapta"]')).toBeNull();
  });

  it('with no credits: come back tomorrow, Claude and ChatGPT only', async () => {
    fetchMock.mockResolvedValueOnce(sse(gatedTurn(CREDITS_OPTIN_NO_CREDITS)));
    await mount();
    await say('crea otro form');
    expect(q('[data-testid="dapti-limit-screen"]')!.getAttribute('data-gate')).toBe('no_credits');
    expect(text('[data-testid="dapti-limit-title"]')).toBe('Usaste tus 25 mensajes de hoy. Vuelve mañana.');
    expect(q('[data-testid="dapti-use-credits"]')).toBeNull();
    expect(q('[data-testid="dapti-what-is-dapta"]')).toBeNull();
    expect(q('[data-testid="dapti-continue-claude"]')).not.toBeNull();
    expect(q('[data-testid="dapti-continue-chatgpt"]')).not.toBeNull();
  });

  it('reads the balance from the server when the consent event has none', async () => {
    fetchMock
      .mockResolvedValueOnce(sse(gatedTurn({ event: 'credits_optin_required', data: { free_limit: 25, balance: null } })))
      .mockResolvedValueOnce(json({ usage: { mode: 'free', freeUsed: 25, freeLimit: 25, balance: 0 } }));
    await mount();
    await say('crea otro form');
    expect(calledPaths()[1]).toBe('/api/dapti/usage?balance=1');
    expect(q('[data-testid="dapti-limit-screen"]')!.getAttribute('data-gate')).toBe('no_credits');
  });

  it('when credits could not be charged: try again, and the composer stays open', async () => {
    fetchMock
      .mockResolvedValueOnce(sse(gatedTurn(CREDITS_EXHAUSTED_PAYWALL)))
      .mockResolvedValueOnce(sse(shortTurn(USAGE_CREDITS)));
    await mount();
    await say('crea otro form');
    expect(q('[data-testid="dapti-limit-screen"]')!.getAttribute('data-gate')).toBe('paywall_unavailable');
    expect(text('[data-testid="dapti-limit-title"]')).toBe(es.usage.paywallUnavailable);
    expect((q('[data-testid="dapti-input"]') as HTMLTextAreaElement).disabled).toBe(false);
    await click('[data-testid="dapti-limit-retry"]');
    expect(streamBodies()).toHaveLength(2);
    expect(streamBodies()[1].question).toBe('crea otro form');
    expect(q('[data-testid="dapti-limit-screen"]')).toBeNull();
  });
});

describe('the memory note', () => {
  it('shows one line with the link, and is stored as seen once', async () => {
    fetchMock.mockResolvedValue(json({ ok: true }));
    await mount(setup({ showMemoryNotice: true }));
    await settle();
    expect(text('[data-testid="dapti-memory-notice"]')).toContain(
      'Dapti recuerda tu nombre, idioma y el contexto de tu empresa, también en Dapta.',
    );
    const link = q('[data-testid="dapti-memory-notice"] a') as HTMLAnchorElement;
    expect(link.textContent).toBe('Ver lo que recuerda');
    expect(link.getAttribute('href')).toBe(LINKS.memory);
    expect(calledPaths()).toEqual(['/api/dapti/memory-notice']);
    await act(async () => root!.render(<DaptiChat m={es} builderHref="/admin/forms" daptaUrl={null} allowance={setup({ showMemoryNotice: true })} />));
    await settle();
    expect(calledPaths()).toEqual(['/api/dapti/memory-notice']);
  });

  it('leaves by itself after a moment, but not while someone is on its link or a dialog covers it', async () => {
    fetchMock.mockResolvedValue(json({ ok: true }));
    vi.useFakeTimers();
    try {
      await mount(setup({ showMemoryNotice: true }));
      const link = q('[data-testid="dapti-memory-notice"] a') as HTMLAnchorElement;
      await act(async () => link.focus());
      await act(async () => void vi.advanceTimersByTime(MEMORY_NOTICE_MS * 4));
      expect(q('[data-testid="dapti-memory-notice"]')).not.toBeNull();
      await act(async () => link.blur());
      // Under an announcement nobody reads it.
      const dialog = document.createElement('div');
      dialog.setAttribute('aria-modal', 'true');
      document.body.append(dialog);
      await act(async () => void vi.advanceTimersByTime(MEMORY_NOTICE_MS * 3));
      expect(q('[data-testid="dapti-memory-notice"]')).not.toBeNull();
      dialog.remove();
      await act(async () => void vi.advanceTimersByTime(MEMORY_NOTICE_MS - 100));
      expect(q('[data-testid="dapti-memory-notice"]')).not.toBeNull();
      await act(async () => void vi.advanceTimersByTime(1000));
      expect(q('[data-testid="dapti-memory-notice"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(calledPaths()).toEqual(['/api/dapti/memory-notice']);
  });

  describe('its five seconds of reading', () => {
    const note = () => q('[data-testid="dapti-memory-notice"]');
    const pass = (ms: number) => act(async () => void vi.advanceTimersByTime(ms));
    /** Seen until `MEMORY_NOTICE_MS` from now, and gone soon after. */
    const readsInFull = async () => {
      await pass(MEMORY_NOTICE_MS - 1);
      expect(note()).not.toBeNull();
      expect(note()!.className).not.toContain('opacity-0');
      await pass(1500);
      expect(note()).toBeNull();
    };
    const pointer = (type: 'mouseover' | 'mouseout') =>
      act(async () => {
        const pointerType = 'mouse';
        note()!.dispatchEvent(new PointerEvent(type === 'mouseover' ? 'pointerover' : 'pointerout', { bubbles: true, pointerType, relatedTarget: document.body }));
        note()!.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: document.body }));
      });
    /** A finger: down and up, then the mouse events a phone sends after a tap, with no leave until a tap elsewhere. */
    const finger = (type: 'pointerdown' | 'pointerup') =>
      act(async () => {
        note()!.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch' }));
        if (type === 'pointerup') note()!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
      });

    beforeEach(async () => {
      fetchMock.mockResolvedValue(json({ ok: true }));
      vi.useFakeTimers();
      await mount(setup({ showMemoryNotice: true }));
    });
    afterEach(() => {
      vi.useRealTimers();
      document.querySelectorAll('[data-test-cover]').forEach((el) => el.remove());
      delete (document as unknown as { hidden?: boolean }).hidden;
      vi.restoreAllMocks();
    });

    it.each([0.3, 1.9, 2.55])('start when the dialog over it closes, wherever that falls (%s)', async (at) => {
      await pass(120);
      const dialog = document.createElement('div');
      dialog.setAttribute('aria-modal', 'true');
      dialog.setAttribute('data-test-cover', '');
      document.body.append(dialog);
      await pass(MEMORY_NOTICE_MS * at);
      expect(note()).not.toBeNull();
      dialog.remove();
      await readsInFull();
    });

    it('start when the browser tab shows again', async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      await pass(MEMORY_NOTICE_MS * 2.3);
      expect(note()).not.toBeNull();
      delete (document as unknown as { hidden?: boolean }).hidden;
      await readsInFull();
    });

    it('start when the phone menu over it closes (the page under it is inert, with no aria-modal)', async () => {
      host!.setAttribute('inert', '');
      await pass(MEMORY_NOTICE_MS * 1.3);
      expect(note()).not.toBeNull();
      host!.removeAttribute('inert');
      await readsInFull();
    });

    it("start when what is drawn over it goes (the phone's Conversations sheet: a dialog with no aria-modal, and nothing inert)", async () => {
      vi.spyOn(note()!, 'getBoundingClientRect').mockReturnValue(new DOMRect(16, 600, 300, 32));
      const sheet = document.createElement('div');
      let top: Element | null = sheet;
      const at = vi.spyOn(document, 'elementFromPoint').mockImplementation(() => top);
      await pass(MEMORY_NOTICE_MS * 1.3);
      expect(note()).not.toBeNull();
      expect(at).toHaveBeenCalledWith(166, 616);
      // Its own words are not something over it.
      top = note()!.querySelector('span');
      await readsInFull();
    });

    it('wait for the mouse over it', async () => {
      await pointer('mouseover');
      await pass(MEMORY_NOTICE_MS * 2.3);
      expect(note()).not.toBeNull();
      await pointer('mouseout');
      await readsInFull();
    });

    it('wait while a finger holds it, and not after a tap', async () => {
      await finger('pointerdown');
      await pass(MEMORY_NOTICE_MS * 2.3);
      expect(note()).not.toBeNull();
      await finger('pointerup');
      await readsInFull();
    });

    it('a short tap does not keep it on screen', async () => {
      await finger('pointerdown');
      await finger('pointerup');
      await pass(MEMORY_NOTICE_MS + 1500);
      expect(note()).toBeNull();
    });

    it('a mouse that leaves does not take it from under the focus on its link', async () => {
      const link = note()!.querySelector('a')!;
      await act(async () => link.focus());
      await pointer('mouseover');
      await pointer('mouseout');
      await pass(MEMORY_NOTICE_MS * 2.3);
      expect(note()).not.toBeNull();
      expect(document.activeElement).toBe(link);
      await act(async () => link.blur());
      await readsInFull();
    });
  });

  it('does not show for someone who already saw it', async () => {
    await mount(setup({ showMemoryNotice: false }));
    expect(q('[data-testid="dapti-memory-notice"]')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
