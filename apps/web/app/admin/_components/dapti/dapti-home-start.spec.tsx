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
 *    once a message is sent, not while a stored conversation comes back;
 *  - on a tablet or a desktop the chat is the page, not a card: centred while
 *    empty, the whole screen once a conversation is on, with the rail asked
 *    to rest collapsed until the chat is empty again or the home leaves;
 *  - on a phone the page never scrolls: the panel is measured to the visible
 *    viewport (the iOS keyboard).
 */
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLiveTurnsForTests } from '@/lib/dapti/live-turn';
import { getMessages } from '@quill/shared';
import { sseText, USAGE_FREE, type SseFrame } from '@/lib/dapti/fixtures';
import { DaptiHome } from './dapti-home';
import { StartBanners, dismissedKey, type StartAnnouncement } from '../start-banners';
import { RECENT_CONVERSATIONS } from './dapti-recent';
import { railAutoCollapsed, resetRailAutoCollapseForTests } from '@/lib/rail-auto-collapse';
import { formatHomeCards, homeCardsCookie, parseHomeCards } from '@/lib/home-cards';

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
const agent = start.agentCompact;

function banners(accountId: string, announcement: StartAnnouncement | null, className?: string) {
  return <StartBanners accountId={accountId} m={start} announcement={announcement} className={className} />;
}

function reply() {
  return new Response(
    sseText([
      USAGE_FREE,
      { data: { type: 'final_response', conversation_id: 'conv-1', content: 'Hola.' } },
      { data: { type: 'done' } },
    ] as SseFrame[]),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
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
  resetRailAutoCollapseForTests();
  document.documentElement.className = '';
  sessionStorage.clear();
  resetLiveTurnsForTests();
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
  // The page goes too: a turn the chat left running ends with it.
  resetLiveTurnsForTests();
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

  it('is the page, not a card: no frame and no band around the chat, empty or in a conversation', async () => {
    streams.push(reply());
    await render(home());
    const form = () => q('[data-testid="dapti-composer"]')!.parentElement!;
    const chat = () => q('[data-testid="dapti-chat"]')!;
    expect(form().className).not.toContain('bg-muted');
    expect(form().className).not.toContain('border-t');
    expect(chat().className).not.toContain('bg-card');
    expect(chat().className).toContain('border-0');
    // The send button sits inside the composer's box.
    expect(q('[data-testid="dapti-send"]')!.className).toContain('absolute');
    await ask('Hola');
    expect(form().className).not.toContain('bg-muted');
    expect(chat().className).not.toContain('bg-card');
  });

  it('centres the empty start page on the screen, and fills it once a conversation is on', async () => {
    streams.push(reply());
    await render(home());
    const section = () => q('[data-testid="dapti-home"]') as HTMLElement;
    // The home's box fills the window (admin/page.tsx); the start page fills
    // it with CSS, centred, whatever sits above it.
    expect(section().className).toContain('md:flex-1');
    expect(section().style.minHeight).toBe('');
    expect(section().getAttribute('data-dapti-start-view')).toBe('true');
    expect(q('[data-testid="dapti-panels"]')!.className).toContain('md:mt-auto');
    expect(q('[data-testid="dapti-start"]')!.className).toContain('md:mb-auto');
    expect(section().hasAttribute('data-dapti-full')).toBe(false);
    expect(railAutoCollapsed()).toBe(false);
    await ask('Hola');
    expect(section().hasAttribute('data-dapti-start-view')).toBe(false);
    expect(section().getAttribute('data-dapti-full')).toBe('true');
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    expect(panels.className).toContain('md:flex-1');
  });

  it('asks the rail to rest collapsed during a conversation, and lets it go on a new chat and when the home leaves', async () => {
    streams.push(reply());
    await render(home());
    expect(railAutoCollapsed()).toBe(false);
    await ask('Hola');
    expect(railAutoCollapsed()).toBe(true);
    await act(async () => (q('[data-testid="dapti-new-chat"]') as HTMLButtonElement).click());
    await settle();
    expect(railAutoCollapsed()).toBe(false);
    // A resumed conversation asks again; leaving the home lets it go.
    await act(async () => (qa('[data-testid="dapti-recent-row"]')[0] as HTMLButtonElement).click());
    await settle();
    expect(railAutoCollapsed()).toBe(true);
    await act(async () => root!.unmount());
    root = undefined;
    expect(railAutoCollapsed()).toBe(false);
  });

  it('never asks the rail on a phone', async () => {
    narrow = true;
    streams.push(reply());
    await render(home());
    await ask('Hola');
    expect(railAutoCollapsed()).toBe(false);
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
    // It fills the room above the docked composer, the greeting in its
    // middle: measured against the visible viewport, the page held still.
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    expect(panels.style.height).toMatch(/^\d+px$/);
    expect(document.documentElement.classList.contains('dapti-phone-lock')).toBe(true);
    expect(q('[data-testid="dapti-home"]')!.getAttribute('data-dapti-phone')).toBe('true');
    expect(q('[data-testid="dapti-column"]')!.className).toContain('my-auto');
  });

  it('sizes the phone panel to the visible viewport: the iOS keyboard shortens it and the page is put back at the top', async () => {
    narrow = true;
    const onResize: (() => void)[] = [];
    const vv = {
      height: 700,
      scale: 1,
      offsetTop: 0,
      addEventListener: (type: string, fn: () => void) => {
        if (type === 'resize') onResize.push(fn);
      },
      removeEventListener: () => {},
    };
    vi.stubGlobal('visualViewport', vv);
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
    const scrollTo = vi.fn();
    vi.stubGlobal('scrollTo', scrollTo);
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    await render(home());
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    const before = parseInt(panels.style.height, 10);
    // The keyboard opens (300 px) and Safari scrolls the page to the box.
    vv.height = 400;
    Object.defineProperty(window, 'scrollY', { value: 280, configurable: true });
    await act(async () => onResize.forEach((fn) => fn()));
    await settle();
    expect(parseInt(panels.style.height, 10)).toBe(before - 300);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    // A short screen with the keyboard up: no floor pushes the panel behind
    // the composer, where the locked page could never reach it.
    vv.height = 4;
    await act(async () => onResize.forEach((fn) => fn()));
    await settle();
    expect(panels.style.height).toBe('0px');
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    Object.defineProperty(window, 'visualViewport', { value: undefined, configurable: true });
    // Leaving the home lets the page scroll again.
    await act(async () => root!.unmount());
    root = undefined;
    expect(document.documentElement.classList.contains('dapti-phone-lock')).toBe(false);
  });

  it('measures the phone panel again when the docked composer grows, keeping the page locked', async () => {
    narrow = true;
    const observed = new Map<Element, () => void>();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private cb: () => void) {}
        observe(el: Element) {
          observed.set(el, this.cb);
        }
        disconnect() {}
        unobserve() {}
      },
    );
    const remove = vi.spyOn(document.documentElement.classList, 'remove');
    await render(home());
    await settle();
    const panels = q('[data-testid="dapti-panels"]') as HTMLElement;
    const dock = q('[data-testid="dapti-dock"]') as HTMLElement;
    const before = parseInt(panels.style.height, 10);
    // The composer grows a line: the dock reports 40 px more.
    vi.spyOn(dock, 'getBoundingClientRect').mockReturnValue({ height: 40 } as DOMRect);
    await act(async () => observed.get(dock)!());
    await settle();
    expect(parseInt(panels.style.height, 10)).toBe(before - 40);
    expect(remove).not.toHaveBeenCalledWith('dapti-phone-lock');
    expect(document.documentElement.classList.contains('dapti-phone-lock')).toBe(true);
    remove.mockRestore();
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
    const grid = () => q('[data-testid="start-banners"] > div')!;
    expect(grid().className).toContain('@min-[36rem]:grid-cols-2');
    const dismiss = q('[data-testid="start-banner-agent-dismiss"]') as HTMLButtonElement;
    expect(dismiss.getAttribute('aria-label')).toBe(`Cerrar: ${agent.title}`);
    await act(async () => dismiss.click());
    expect(q('[data-testid="home-agent-banner"]')).toBeNull();
    // One banner left: it takes the row.
    expect(grid().className).not.toContain('grid-cols-2');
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
    // Alone, the same small card across the row, its logos sliding.
    expect(q('[data-testid="home-agent-banner"]')!.getAttribute('data-layout')).toBe('compact');
    expect(q('[data-testid="home-agent-marquee"]')).not.toBeNull();
    await act(async () => (q('[data-testid="start-banner-agent-dismiss"]') as HTMLButtonElement).click());
    expect(q('[data-testid="start-banners"]')).toBeNull();
  });

  it('is small: the new agents copy, logos only, a small button, in the width it is given', async () => {
    await render(banners('acme', ANNOUNCEMENT, 'mx-auto w-full min-w-0 max-w-[720px]'));
    const strip = q('[data-testid="start-banners"]')!;
    expect(strip.className).toContain('max-w-[720px]');
    expect(strip.className).toContain('@container');
    const card = q('[data-testid="home-agent-banner"]')!;
    expect(card.getAttribute('data-layout')).toBe('compact');
    expect(q('[data-testid="home-agent-banner-title"]')!.textContent).toBe('¿Ya tienes un agente? Úsalo con dForms');
    expect(card.textContent).toContain('Conecta Claude, ChatGPT o Cursor y maneja tus formularios desde ahí.');
    expect(q('[data-testid="home-agent-banner-cta"]')!.textContent).toContain('Conectar mi agente');
    expect(q('[data-testid="home-agent-banner-cta"]')!.className).toContain('h-8');
    // The marks only: the names are for screen readers.
    const marquee = q('[data-testid="home-agent-marquee"]')!;
    expect(marquee.querySelector('.sr-only')!.textContent).toContain('ChatGPT');
    expect(marquee.querySelector('li')!.textContent).toBe('');
    expect(marquee.querySelectorAll('svg, img').length).toBeGreaterThan(0);
    // The announcement keeps its own copy.
    expect(q('[data-testid="home-announcement-banner"]')!.textContent).toContain(ANNOUNCEMENT.copy.title);
  });
});

describe('the home on its first paint (no jump on load)', () => {
  const cookieFor = (accountId: string) =>
    parseHomeCards(
      document.cookie
        .split('; ')
        .find((c) => c.startsWith(`${homeCardsCookie(accountId)}=`))
        ?.split('=')[1],
    );

  afterEach(() => {
    for (const c of document.cookie.split('; ')) {
      const name = c.split('=')[0];
      if (name) document.cookie = `${name}=; Path=/; Max-Age=0`;
    }
  });

  it('draws the cards in the HTML the server sends, under the empty chat and before any effect runs', () => {
    const html = renderToStaticMarkup(home());
    expect(html).toContain('data-testid="dapti-start"');
    expect(html).toContain('data-testid="home-agent-banner"');
    expect(html).toContain('data-testid="home-announcement-banner"');
    // Never on a phone, which the server cannot measure: CSS keeps them out.
    const host = document.createElement('div');
    host.innerHTML = html;
    expect(host.querySelector('[data-testid="dapti-start"]')!.className).toContain('max-md:hidden');
  });

  it('leaves out on the first paint a card the server read as closed', () => {
    const html = renderToStaticMarkup(
      <StartBanners accountId="acme" m={start} announcement={ANNOUNCEMENT} closed={['connect-agent']} />,
    );
    expect(html).not.toContain('home-agent-banner');
    expect(html).toContain('home-announcement-banner');
  });

  it('keeps a close in the cookie the server reads, per workspace', async () => {
    await render(banners('acme', ANNOUNCEMENT));
    await act(async () => (q('[data-testid="start-banner-agent-dismiss"]') as HTMLButtonElement).click());
    expect(cookieFor('acme')).toEqual(['connect-agent']);
    await act(async () => (q('[data-testid="start-banner-announcement-dismiss"]') as HTMLButtonElement).click());
    expect(cookieFor('acme')).toEqual(['connect-agent', 'announcement:integrations-2026-11']);
    expect(cookieFor('other')).toEqual([]);
  });

  it('copies a close stored only in the browser (before the cookie) into the cookie, once', async () => {
    localStorage.setItem(dismissedKey('acme', 'connect-agent'), '1');
    await render(banners('acme', ANNOUNCEMENT));
    expect(q('[data-testid="home-agent-banner"]')).toBeNull();
    expect(cookieFor('acme')).toEqual(['connect-agent']);
  });
});

describe('home cards cookie', () => {
  it('reads back what it wrote, drops repeats, keeps the latest twelve and survives a bad value', () => {
    const keys = Array.from({ length: 14 }, (_, i) => `announcement:a-${i}`);
    expect(parseHomeCards(encodeURIComponent('connect-agent~connect-agent'))).toEqual(['connect-agent', 'connect-agent']);
    expect(parseHomeCards(undefined)).toEqual([]);
    expect(parseHomeCards('%E0%A4%A')).toEqual([]);
    const written = parseHomeCards(formatHomeCards(['x', 'x', ...keys]));
    expect(written).toHaveLength(12);
    expect(written.at(-1)).toBe('announcement:a-13');
    expect(homeCardsCookie('acc 1/é')).toBe('dforms_home_cards_acc_1__');
  });
});
