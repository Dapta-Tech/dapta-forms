// @vitest-environment happy-dom
/**
 * The home when it is only the chat with Dapti:
 *
 *  - the empty chat greets the person by name, with the suggestions under the
 *    composer on a desktop and above the docked composer on a phone;
 *  - on a phone the home is the chat alone: no cards, no list;
 *  - under it, the home's two banners (agents and announcement), each closes
 *    and stays closed per workspace, and
 *    the last four conversations, a click on one resumes it;
 *  - the cards and the conversations show only while the chat is empty: not
 *    once a message is sent, not while a stored conversation comes back.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { sseText, USAGE_FREE, type SseFrame } from '@/lib/dapti/fixtures';
import { DaptiHome } from './dapti-home';
import { StartBanners, dismissedKey, type StartAnnouncement } from '../start-banners';
import { RECENT_CONVERSATIONS } from './dapti-recent';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));

const messages = getMessages('es').admin;
const start = messages.home.daptiStart;

class FakeResizeObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const ANNOUNCEMENT: StartAnnouncement = {
  id: 'integrations-2026-11',
  copy: {
    title: 'Envía respuestas a HighLevel, Salesforce y Google Sheets',
    body: 'Cada respuesta llega sola a tu CRM.',
    cta: 'Ver integraciones',
  },
  cta: '/admin/integrations',
  logos: ['gohighlevel', 'salesforce', 'google-sheets'],
};
const agent = messages.home.agentBanner;

function banners(accountId: string, announcement: StartAnnouncement | null) {
  return <StartBanners accountId={accountId} m={start} agent={agent} announcement={announcement} />;
}

const ROWS = Array.from({ length: 6 }, (_, i) => ({
  conversationId: `c-${i + 1}`,
  title: `Conversación ${i + 1}`,
  updatedAt: Date.parse('2026-12-01T15:00:00Z') - i * 86_400_000,
}));

let root: Root | undefined;
let host: HTMLDivElement | undefined;
let narrow = false;
let conversations: unknown = { conversations: ROWS };
const fetchMock = vi.fn();
let streams: Response[] = [];

const q = (sel: string) => host!.querySelector(sel);
const qa = (sel: string) => [...host!.querySelectorAll(sel)];

async function settle() {
  for (let i = 0; i < 8; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
}

async function render(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  await settle();
}

function home(accountId = 'acme', announcement: StartAnnouncement | null = ANNOUNCEMENT) {
  return (
    <DaptiHome
      m={messages.home.dapti}
      home={messages.home.daptiHome}
      start={start}
      greeting="Hola, Alex, ¿qué armamos hoy?"
      startCards={banners(accountId, announcement)}
      previewM={messages.editor.preview}
      builderHref="/admin/forms"
      daptaUrl={null}
      accountId={accountId}
      accountCode="acme-code"
      locale="es"
      timeZone="UTC"
      showAttribution
      analytics={{ signupCohort: null, firstForm: false, fromOnboarding: false }}
    />
  );
}

async function ask(text: string) {
  const input = q('[data-testid="dapti-input"]') as HTMLTextAreaElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => (q('[data-testid="dapti-send"]') as HTMLButtonElement).click());
  await settle();
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  narrow = false;
  conversations = { conversations: ROWS };
  streams = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string) => {
    if (url === '/api/dapti/stream') return streams.shift() ?? json({ error: 'x' }, 502);
    if (url === '/api/dapti/conversations') return json(conversations);
    const one = /^\/api\/dapti\/conversations\/(.+)$/.exec(url);
    if (one)
      return json({
        conversationId: one[1],
        messages: [
          { role: 'user', text: 'Hola' },
          { role: 'assistant', text: `Seguimos con ${one[1]}.` },
        ],
      });
    return json({ error: 'NOT_FOUND' }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: narrow,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  window.matchMedia = globalThis.matchMedia;
});

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = undefined;
  vi.unstubAllGlobals();
});

describe('the home that is only the chat', () => {
  it('greets by name, without the subtitle, and puts the suggestions under the composer', async () => {
    await render(home());
    expect(q('[data-testid="dapti-greeting"]')!.textContent).toBe('Hola, Alex, ¿qué armamos hoy?');
    expect(q('[data-testid="dapti-greeting"]')!.tagName).toBe('H2');
    expect(host!.textContent).not.toContain(messages.home.dapti.subtitle);
    const composer = q('[data-testid="dapti-composer"]')!;
    const chips = q('[data-testid="dapti-suggestions"]')!;
    expect(composer.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(qa('[data-testid="dapti-suggestions"]')).toHaveLength(1);
  });

  it('draws the empty start page as one block: the composer has no band of its own until the first message', async () => {
    streams.push(
      new Response(
        sseText([
          USAGE_FREE,
          { data: { type: 'final_response', conversation_id: 'conv-1', content: 'Hola.' } },
          { data: { type: 'done' } },
        ] as SseFrame[]),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    await render(home());
    const form = () => q('[data-testid="dapti-composer"]')!.parentElement!;
    expect(form().className).not.toContain('bg-muted');
    expect(form().className).not.toContain('border-t');
    await ask('Hola');
    expect(form().className).toContain('bg-muted');
  });

  it('on a phone is the chat alone: the suggestions above the docked composer, no cards and no list', async () => {
    narrow = true;
    await render(home());
    const chips = q('[data-testid="dapti-suggestions"]')!;
    expect(q('[data-testid="dapti-log"]')!.contains(chips)).toBe(true);
    expect(q('[data-testid="dapti-dock"]')!.contains(chips)).toBe(false);
    expect(q('[data-testid="dapti-start"]')).toBeNull();
    expect(q('[data-testid="start-banners"]')).toBeNull();
    expect(q('[data-testid="dapti-recent"]')).toBeNull();
    // The chat is the last thing the home draws.
    expect(q('[data-testid="dapti-home"]')!.lastElementChild!.getAttribute('data-testid')).toBe('dapti-panels');
    // It fills the room above the docked composer, the greeting in its middle.
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    expect(panels.style.height).toContain('var(--dapti-dock-h, 0px)');
    expect(panels.style.height).toContain('var(--dapti-kb, 0px)');
    expect(q('[data-testid="dapti-column"]')!.className).toContain('my-auto');
  });

  it('shows the two cards and the last four conversations under the empty chat', async () => {
    await render(home());
    // The home's own banners: logos, copy and button, agents first.
    expect(q('[data-testid="home-announcement-banner"]')!.textContent).toContain(ANNOUNCEMENT.copy.title);
    expect(q('[data-testid="home-announcement-banner-cta"]')!.getAttribute('href')).toBe('/admin/integrations');
    expect(q('[data-testid="home-announcement-marquee"]')).not.toBeNull();
    expect(q('[data-testid="home-agent-banner-cta"]')!.getAttribute('href')).toBe('/admin/developers/connect');
    expect(q('[data-testid="home-agent-marquee"]')).not.toBeNull();
    const [first, second] = qa('[data-testid="start-banners"] section');
    expect(first!.getAttribute('data-testid')).toBe('home-agent-banner');
    expect(second!.getAttribute('data-testid')).toBe('home-announcement-banner');
    const rows = qa('[data-testid="dapti-recent-row"]');
    expect(rows).toHaveLength(RECENT_CONVERSATIONS);
    expect(rows.map((r) => r.getAttribute('data-conversation-id'))).toEqual(['c-1', 'c-2', 'c-3', 'c-4']);
  });

  it('opens a recent conversation, and the cards and the list leave with the empty chat', async () => {
    await render(home());
    await act(async () => (qa('[data-testid="dapti-recent-row"]')[1] as HTMLButtonElement).click());
    await settle();
    expect(fetchMock).toHaveBeenCalledWith('/api/dapti/conversations/c-2', expect.anything());
    expect(host!.textContent).toContain('Seguimos con c-2.');
    expect(q('[data-testid="dapti-start"]')).toBeNull();
    // "New conversation" brings the start page back.
    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="start-banners"]')).not.toBeNull();
  });

  it('hides the cards and the list once a message is sent', async () => {
    streams.push(
      new Response(
        sseText([
          USAGE_FREE,
          { data: { type: 'final_response', conversation_id: 'conv-1', content: 'Hola.' } },
          { data: { type: 'done' } },
        ] as SseFrame[]),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      ),
    );
    await render(home());
    await ask('Hola');
    expect(q('[data-testid="dapti-start"]')).toBeNull();
    expect(q('[data-testid="start-banners"]')).toBeNull();
    expect(q('[data-testid="dapti-recent"]')).toBeNull();
  });

  it('"View all" opens the Conversations panel', async () => {
    await render(home());
    await act(async () => (q('[data-testid="dapti-recent-all"]') as HTMLButtonElement).click());
    await settle();
    expect(q('[data-testid="dapti-history"]')).not.toBeNull();
  });

  it('draws no list when there are no conversations or they cannot load', async () => {
    conversations = { conversations: [] };
    await render(home());
    expect(q('[data-testid="dapti-recent"]')).toBeNull();
    expect(q('[data-testid="start-banners"]')).not.toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    fetchMock.mockImplementation(async () => json({ error: 'x' }, 502));
    await render(home());
    expect(q('[data-testid="dapti-recent"]')).toBeNull();
  });

  it('shows the start page anyway when the stored conversation hangs', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-3');
    const plain = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url === '/api/dapti/conversations/c-3' ? new Promise<Response>(() => {}) : plain(url, init),
    );
    await render(home());
    expect(q('[data-testid="dapti-start"]')).toBeNull();
    await act(async () => new Promise((r) => setTimeout(r, 3100)));
    await settle();
    expect(q('[data-testid="start-banners"]')).not.toBeNull();
  });

  it('never shows the start page while the stored conversation comes back', async () => {
    sessionStorage.setItem('dapti:conv:acme', 'c-3');
    await render(home());
    expect(host!.textContent).toContain('Seguimos con c-3.');
    expect(q('[data-testid="dapti-start"]')).toBeNull();
  });
});

describe('StartBanners', () => {
  it('shows both banners side by side when nothing was stored, and a closed one stays closed in that workspace only', async () => {
    await render(banners('acme', ANNOUNCEMENT));
    expect(q('[data-testid="home-top-row"]')).not.toBeNull();
    const dismiss = q('[data-testid="start-banner-agent-dismiss"]') as HTMLButtonElement;
    expect(dismiss.getAttribute('aria-label')).toBe(`Cerrar: ${agent.title}`);
    await act(async () => dismiss.click());
    expect(q('[data-testid="home-agent-banner"]')).toBeNull();
    // One banner left: it takes the row.
    expect(q('[data-testid="home-top-row"]')).toBeNull();
    expect(q('[data-testid="home-announcement-banner"]')).not.toBeNull();
    expect(localStorage.getItem(dismissedKey('acme', 'connect-agent'))).not.toBeNull();

    // The same key on every page that draws them (home and Forms).
    await act(async () => root!.unmount());
    host!.remove();
    await render(banners('acme', ANNOUNCEMENT));
    expect(q('[data-testid="home-agent-banner"]')).toBeNull();
    expect(q('[data-testid="home-announcement-banner"]')).not.toBeNull();

    await act(async () => root!.unmount());
    host!.remove();
    await render(banners('other', ANNOUNCEMENT));
    expect(q('[data-testid="home-agent-banner"]')).not.toBeNull();
  });

  it('keys the announcement banner by its id: a new announcement shows again', async () => {
    localStorage.setItem(dismissedKey('acme', 'announcement:integrations-2026-11'), '1');
    await render(banners('acme', ANNOUNCEMENT));
    expect(q('[data-testid="home-announcement-banner"]')).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    await render(banners('acme', { ...ANNOUNCEMENT, id: 'next-2027-01' }));
    expect(q('[data-testid="home-announcement-banner"]')).not.toBeNull();
    await act(async () => (q('[data-testid="start-banner-announcement-dismiss"]') as HTMLButtonElement).click());
    expect(localStorage.getItem(dismissedKey('acme', 'announcement:next-2027-01'))).not.toBeNull();
  });

  it('shows only the agents banner when no announcement runs, and nothing once it is closed', async () => {
    await render(banners('acme', null));
    expect(qa('[data-testid="start-banners"] section')).toHaveLength(1);
    expect(q('[data-testid="home-announcement-banner"]')).toBeNull();
    // Alone, the same frame across the row, its logos sliding.
    expect(q('[data-testid="home-agent-banner"]')!.getAttribute('data-layout')).toBe('split');
    expect(q('[data-testid="home-agent-marquee"]')).not.toBeNull();
    await act(async () => (q('[data-testid="start-banner-agent-dismiss"]') as HTMLButtonElement).click());
    expect(q('[data-testid="start-banners"]')).toBeNull();
  });
});
