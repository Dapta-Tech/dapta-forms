// @vitest-environment happy-dom
/**
 * The choice cards that show what each option sets: a font in its face with
 * the one in use marked, a color as a swatch with its hex on a line of its
 * own (no sample button), a logo as an image to pick before "Use this logo".
 * Every tile the same shape, its name on one line. A hover or
 * focus draws a font on the live preview for now, and the form goes back when
 * it ends. The grid at 375 px and in a real browser is checked in
 * qa/e2e/v25-dapti-choice-preview.spec.ts.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import type { FormConfig } from '@quill/engine';
import { parseDcbYaml, toDaptiBlock } from '@/lib/dapti/dcb';
import { DaptiBlockView } from './dapti-blocks';
import { DaptiChoiceProvider, type ChoicePreviewOverride } from './dapti-choice';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const en = getMessages('en').admin.home.dapti;
const es = getMessages('es').admin.home.dapti;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

interface Opts {
  answer?: string | null;
  disabled?: boolean;
  form?: FormConfig | null;
  preview?: ((o: ChoicePreviewOverride | null) => void) | null;
  m?: typeof en;
}

async function render(yaml: string, opts: Opts = {}) {
  const block = toDaptiBlock('dcb-select', parseDcbYaml(yaml));
  if (!block) throw new Error('no block');
  const onSend = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const view = (
    <DaptiBlockView
      block={block}
      m={opts.m ?? en}
      onSend={onSend}
      answer={opts.answer ?? null}
      disabled={opts.disabled ?? false}
      daptaUrl={null}
    />
  );
  await act(async () =>
    root!.render(
      opts.form !== undefined || opts.preview !== undefined ? (
        <DaptiChoiceProvider form={opts.form ?? null} preview={opts.preview ?? null}>
          {view}
        </DaptiChoiceProvider>
      ) : (
        view
      ),
    ),
  );
  return { host, onSend };
}

const options = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-testid="dapti-choice-option"]')];

const SCREENSHOT = [
  'allow_other: false',
  'question: Which font should QA-RR S8 Sim Evento use?',
  'options:',
  ...['Inter', 'Poppins', 'DM Sans', 'Figtree', 'Space Grotesk', 'Work Sans', 'Fraunces', 'Playfair'].map((f) => `  - label: ${f}`),
].join('\n');

const FONT_CARD = [
  'kind: font',
  'question: Which font?',
  'options:',
  '  - label: Manrope',
  '    font: Manrope',
  '    current: true',
  '  - label: Inter',
  '    font: Inter',
  '  - label: Playfair',
  '    font: Playfair Display',
].join('\n');

const COLOR_CARD = [
  'kind: color',
  'question: Which color should the buttons use?',
  'options:',
  '  - label: "Green #3DDC84"',
  '    color: "#3DDC84"',
  '  - label: "Night #111827"',
  '    color: "#111827"',
  '  - label: Mint',
  '    color: "#B8F5D0"',
].join('\n');

const LOGO_CARD = [
  'kind: logo',
  'allow_other: false',
  'question: Which logo?',
  'options:',
  '  - label: Header',
  '    image: "https://teashop.example/logo.png"',
  '    hint: Most likely',
  '  - label: Icon',
  '    image: "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"',
  '  - label: Old site',
  '    image: "http://teashop.example/old.png"',
].join('\n');

describe('font cards', () => {
  it('draws the screenshot card in a grid, each font in its own face, with a sample line', async () => {
    const { host, onSend } = await render(SCREENSHOT);
    const grid = host.querySelector<HTMLElement>('[data-testid="dapti-choice-grid"]')!;
    expect(grid.dataset.choiceKind).toBe('font');
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('@2xl:grid-cols-4');
    const tiles = options(host);
    expect(tiles).toHaveLength(8);
    const label = (i: number) => tiles[i]!.querySelector<HTMLElement>('[data-testid="dapti-choice-label"]')!;
    expect(label(0).style.fontFamily).toContain('--font-inter');
    expect(label(7).style.fontFamily).toContain('--font-playfair');
    expect(tiles[2]!.textContent).toContain(en.choice.fontSample);
    // No hex, no swatch, nothing in use marked: the card says none.
    expect(host.querySelector('[data-testid="dapti-choice-current"]')).toBeNull();
    await act(async () => tiles[7]!.click());
    expect(onSend).toHaveBeenCalledWith('Playfair');
  });

  it('marks the font in use, in the person language', async () => {
    const { host } = await render(FONT_CARD, { m: es });
    const tiles = options(host);
    expect(tiles[0]!.hasAttribute('data-current')).toBe(true);
    expect(tiles[0]!.textContent).toContain('Actual');
    expect(tiles[1]!.hasAttribute('data-current')).toBe(false);
  });

  it('reads the font in use from the form on screen when Dapti did not mark one, and its first question as the sample', async () => {
    const form = { version: 1, branding: { fontFamily: 'inter' }, steps: [{ key: 'q1', type: 'text', question: 'What is your name?' }] } as unknown as FormConfig;
    const { host } = await render(SCREENSHOT, { form });
    const tiles = options(host);
    expect(tiles[0]!.hasAttribute('data-current')).toBe(true);
    expect(tiles[0]!.textContent).toContain('What is your name?');
  });

  it('lets the sample wrap to two lines on a narrow card instead of cutting it, and keeps the name on one line', async () => {
    const form = { version: 1, steps: [{ key: 'q1', type: 'text', question: '¿Cuál es tu nombre?' }] } as unknown as FormConfig;
    const { host } = await render(SCREENSHOT, { form });
    const sample = host.querySelector<HTMLElement>('[data-testid="dapti-choice-sample-text"]')!;
    const classes = sample.className.split(' ');
    // Two lines at most (the box keeps its 56 px, so the tiles still line up),
    // a long word breaks inside it, and never the one line cut of before.
    expect(classes).toEqual(expect.arrayContaining(['line-clamp-2', '[overflow-wrap:anywhere]', 'text-sm', 'leading-5']));
    expect(classes).not.toContain('truncate');
    expect(sample.closest('[data-testid="dapti-choice-sample"]')!.className.split(' ')).toContain('h-14');
    expect(host.querySelector('[data-testid="dapti-choice-label"]')!.className.split(' ')).toContain('truncate');
  });

  it('shows the answer once answered and drops the guessed mark', async () => {
    const form = { version: 1, branding: { fontFamily: 'inter' }, steps: [] } as unknown as FormConfig;
    const { host } = await render(SCREENSHOT, { form, answer: 'Poppins', disabled: true });
    const tiles = options(host);
    expect(tiles[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(tiles[0]!.className.split(' ')).toContain('opacity-50');
    expect(tiles[0]!.className.split(' ')).not.toContain('opacity-60');
    expect(host.querySelector('[data-testid="dapti-choice-current"]')).toBeNull();
  });

  it('draws a hovered or focused font on the live preview, and puts the form back after', async () => {
    const preview = vi.fn();
    const { host } = await render(FONT_CARD, { preview, form: null });
    const tiles = options(host);
    await act(async () => tiles[2]!.focus());
    expect(preview).toHaveBeenLastCalledWith({ fontFamily: 'playfair' });
    await act(async () => tiles[2]!.blur());
    expect(preview).toHaveBeenLastCalledWith(null);
    await act(async () => tiles[1]!.focus());
    expect(preview).toHaveBeenLastCalledWith({ fontFamily: 'inter' });
    await act(async () => tiles[1]!.click());
    expect(preview).toHaveBeenLastCalledWith(null);
  });

  it("tells the preview the card's language, so its not-saved line speaks it", async () => {
    const preview = vi.fn();
    const { host } = await render(FONT_CARD.replace('question: Which font?', 'question: "¿Qué fuente prefieres para el form?"'), { preview, form: null });
    await act(async () => options(host)[1]!.focus());
    expect(preview).toHaveBeenLastCalledWith({ fontFamily: 'inter', locale: 'es' });
  });

  it('keeps a focused font drawn when the pointer leaves the card', async () => {
    const preview = vi.fn();
    const { host } = await render(FONT_CARD, { preview, form: null });
    await act(async () => options(host)[1]!.focus());
    preview.mockClear();
    const grid = host.querySelector('[data-testid="dapti-choice-grid"]')!.parentElement!;
    await act(async () => grid.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false })));
    expect(preview).not.toHaveBeenCalled();
  });

  it('moves between fonts with the keyboard without drawing the form back in between', async () => {
    const preview = vi.fn();
    const { host } = await render(FONT_CARD, { preview, form: null });
    const tiles = options(host);
    await act(async () => tiles[0]!.focus());
    preview.mockClear();
    await act(async () => tiles[1]!.focus());
    expect(preview.mock.calls).toEqual([[{ fontFamily: 'inter' }]]);
  });

  it('dims the options while the chat is busy, before any answer', async () => {
    const { host } = await render(FONT_CARD, { disabled: true });
    const tiles = options(host);
    expect(tiles.every((t) => (t as HTMLButtonElement).disabled)).toBe(true);
    expect(tiles[0]!.className.split(' ')).toContain('opacity-60');
    expect(tiles[0]!.className.split(' ')).not.toContain('opacity-50');
  });

  it('keeps the free text when the card allows it', async () => {
    const { host } = await render(FONT_CARD);
    expect(host.querySelector(`input[placeholder="${en.otherPlaceholder}"]`)).not.toBeNull();
  });
});

describe('color cards', () => {
  it('draws each color as a swatch, its name on one line and its hex under it, with no sample button', async () => {
    const { host, onSend } = await render(COLOR_CARD);
    const tiles = options(host);
    expect(tiles.map((t) => t.dataset.color)).toEqual(['#3DDC84', '#111827', '#B8F5D0']);
    const text = (i: number, id: string) => tiles[i]!.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.textContent;
    // The hex leaves the name ("Green #3DDC84" is "Green") and takes the line under it, in every tile.
    expect([0, 1, 2].map((i) => text(i, 'dapti-choice-label'))).toEqual(['Green', 'Night', 'Mint']);
    expect([0, 1, 2].map((i) => text(i, 'dapti-choice-secondary'))).toEqual(['#3DDC84', '#111827', '#B8F5D0']);
    const swatch = tiles[1]!.querySelector<HTMLElement>('[data-testid="dapti-choice-swatch"]')!;
    expect(sameColor(swatch.style.background, '#111827')).toBe(true);
    expect(swatch.getAttribute('aria-hidden')).toBe('true');
    // The tile is the only action: no button inside it, no word that reads as one.
    expect(host.querySelector('[data-testid="dapti-choice-button"]')).toBeNull();
    expect(tiles.every((t) => !t.querySelector('button'))).toBe(true);
    expect(host.textContent).not.toContain('Continue');
    await act(async () => tiles[1]!.click());
    expect(onSend).toHaveBeenCalledWith('Night #111827');
  });

  it('keeps a long name on one line, cut with an ellipsis and whole on hover, and the rows the same height', async () => {
    const { host } = await render(
      'kind: color\nquestion: "¿Cuál quieres probar como color primario?"\noptions:\n  - label: "Oliva suave #6F7251"\n  - label: "Terracota #A65E43"\n  - label: "Ciruela apagada #745C70"',
    );
    const grid = host.querySelector<HTMLElement>('[data-testid="dapti-choice-grid"]')!;
    expect(grid.className.split(' ')).toContain('auto-rows-fr');
    const name = options(host)[2]!.querySelector<HTMLElement>('[data-testid="dapti-choice-label"]')!;
    expect(name.textContent).toBe('Ciruela apagada');
    expect(name.title).toBe('Ciruela apagada');
    expect(name.className.split(' ')).toContain('truncate');
    expect(options(host).every((t) => t.className.split(' ').includes('h-full'))).toBe(true);
  });

  it('marks the color in use from the form on screen', async () => {
    const form = { version: 1, branding: { primaryColor: '#111827' }, steps: [] } as unknown as FormConfig;
    const { host } = await render(COLOR_CARD, { form });
    expect(options(host)[1]!.hasAttribute('data-current')).toBe(true);
  });

  it('never guesses the color in use on a card Dapti did not name (it may be a background)', async () => {
    const form = { version: 1, branding: { primaryColor: '#FFFFFF' }, steps: [] } as unknown as FormConfig;
    const { host } = await render('question: Background?\noptions:\n  - label: "#FFFFFF"\n  - label: "#000000"', { form });
    expect(host.querySelector('[data-current]')).toBeNull();
  });

  it('draws a named color card on the preview buttons, never a guessed one', async () => {
    const preview = vi.fn();
    const named = await render(COLOR_CARD, { preview });
    await act(async () => options(named.host)[0]!.focus());
    expect(preview).toHaveBeenLastCalledWith({ primaryColor: '#3DDC84', locale: 'en' });
    await act(async () => root?.unmount());
    root = undefined;
    host?.remove();
    preview.mockClear();
    const guessed = await render('question: Background?\noptions:\n  - label: "#FFFFFF"\n  - label: "#000000"', { preview });
    await act(async () => options(guessed.host)[0]!.focus());
    expect(preview).not.toHaveBeenCalled();
    expect(options(guessed.host)[0]!.dataset.color).toBe('#FFFFFF');
  });
});

describe('logo cards', () => {
  it('draws each logo in an img on a checkerboard, picks one, and sends it with "Use this logo"', async () => {
    const { host, onSend } = await render(LOGO_CARD);
    const grid = host.querySelector<HTMLElement>('[data-testid="dapti-choice-grid"]')!;
    expect(grid.getAttribute('role')).toBe('radiogroup');
    expect(grid.className).toContain('@lg:grid-cols-3');
    const imgs = [...host.querySelectorAll('img')];
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual([
      'https://teashop.example/logo.png',
      'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E',
    ]);
    expect(imgs.every((i) => i.getAttribute('referrerpolicy') === 'no-referrer')).toBe(true);
    // Never markup from the site: no svg element anywhere in the card.
    expect(host.querySelector('svg')).toBeNull();
    // The http image is not loaded: its tile names the site.
    expect(options(host)[2]!.textContent).toContain('Image from teashop.example');
    expect(options(host)[0]!.textContent).toContain('Most likely');
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios[0]!.checked).toBe(true);
    await act(async () => radios[1]!.click());
    expect(radios[1]!.checked).toBe(true);
    expect(host.querySelector(`input[placeholder="${en.otherPlaceholder}"]`)).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dapti-choice-use"]')!.click());
    expect(onSend).toHaveBeenCalledWith('Icon');
  });

  it('asks for another logo in the person language', async () => {
    const { host, onSend } = await render(LOGO_CARD, { m: es });
    const other = host.querySelector<HTMLButtonElement>('[data-testid="dapti-choice-other"]')!;
    expect(other.textContent).toBe('Otro logo');
    await act(async () => other.click());
    expect(onSend).toHaveBeenCalledWith('Quiero usar otro logo');
  });

  it('shows the site when an image does not load', async () => {
    const { host } = await render(LOGO_CARD);
    const img = host.querySelector('img')!;
    await act(async () => img.dispatchEvent(new Event('error')));
    expect(options(host)[0]!.textContent).toContain('Image from teashop.example');
  });

  it('marks the logo in use and draws the checkerboard the same in light and dark', async () => {
    const yaml = LOGO_CARD.replace("    hint: Most likely", "    hint: Most likely\n    current: true");
    const { host } = await render(yaml);
    expect(options(host)[0]!.querySelector('[data-testid="dapti-choice-current"]')?.textContent).toBe(en.choice.current);
    const thumb = host.querySelector<HTMLElement>('[data-testid="dapti-choice-thumb"]')!;
    expect(thumb.className).toContain('#d4d4d8');
    expect(thumb.className).not.toContain('var(--muted)');
  });

  it('draws a light logo on a dark checkerboard, the others on the light one', async () => {
    const yaml = ['kind: logo', 'question: Q', 'options:', '  - label: White', '    image: "https://a.example/logo-white.png"', '  - label: Plain', '    image: "https://a.example/logo.png"'].join('\n');
    const { host } = await render(yaml);
    const [white, plain] = options(host).map((o) => o.querySelector<HTMLElement>('[data-testid="dapti-choice-thumb"]')!);
    expect(white!.getAttribute('data-tone')).toBe('light');
    expect(white!.className).toContain('#27272a');
    expect(plain!.getAttribute('data-tone')).toBe('dark');
    expect(plain!.className).toContain('#d4d4d8');
  });

  it('a logo without an image shows an icon in its thumb, its name once', async () => {
    const { host } = await render(['kind: logo', 'question: Q', 'options:', '  - label: Header', '    image: "https://a.example/x.png"', '  - label: Nothing here'].join('\n'));
    const tile = options(host)[1]!;
    expect(tile.querySelector('[data-testid="dapti-choice-thumb-fallback"]')?.textContent).toBe('');
    expect(tile.textContent).toBe('Nothing here');
  });

  it('dims the logos while the chat is busy, before any answer', async () => {
    const { host } = await render(LOGO_CARD, { disabled: true });
    expect(options(host).every((t) => t.className.split(' ').includes('opacity-60') || t.hasAttribute('data-selected'))).toBe(true);
    expect(options(host)[1]!.className.split(' ')).toContain('opacity-60');
  });

  it('once answered: the chosen logo ringed, the others dimmed, no buttons', async () => {
    const { host } = await render(LOGO_CARD, { answer: 'Icon', disabled: true });
    expect(options(host)[1]!.hasAttribute('data-selected')).toBe(true);
    expect(options(host)[0]!.className).toContain('opacity-50');
    expect(host.querySelector('[data-testid="dapti-choice-use"]')).toBeNull();
  });
});

describe('font labels as Dapti writes them', () => {
  it('finds the face at the start of each label, draws its name in it and the rest under it', async () => {
    const { host, onSend } = await render(
      'allow_other: false\nquestion: "¿Qué fuente prefieres?"\noptions:\n  - label: "Figtree (moderna y limpia)"\n  - label: "Fraunces: con serifas, editorial"\n  - label: "1. DM Sans, cercana"\n  - label: "Playfair Display"',
    );
    const grid = host.querySelector<HTMLElement>('[data-testid="dapti-choice-grid"]')!;
    expect(grid.dataset.choiceKind).toBe('font');
    const tiles = options(host);
    expect(tiles.map((t) => t.dataset.font)).toEqual(['figtree', 'fraunces', 'dm-sans', 'playfair']);
    const label = (i: number) => tiles[i]!.querySelector<HTMLElement>('[data-testid="dapti-choice-label"]')!;
    expect([0, 1, 2, 3].map((i) => label(i).textContent)).toEqual(['Figtree', 'Fraunces', 'DM Sans', 'Playfair Display']);
    expect(label(2).style.fontFamily).toContain('--font-dm-sans');
    const detail = (i: number) => tiles[i]!.querySelector('[data-testid="dapti-choice-secondary"]')?.textContent ?? null;
    expect([0, 1, 2, 3].map(detail)).toEqual(['moderna y limpia', 'con serifas, editorial', 'cercana', null]);
    // The click still sends the label as Dapti wrote it.
    await act(async () => tiles[0]!.click());
    expect(onSend).toHaveBeenCalledWith('Figtree (moderna y limpia)');
  });
});

describe('the language of the card', () => {
  it('follows the conversation when the card is written in another language than the platform', async () => {
    const font = await render(FONT_CARD.replace('question: Which font?', 'question: "¿Qué fuente quieres para el form?"'), { m: en });
    expect(options(font.host)[0]!.querySelector('[data-testid="dapti-choice-current"]')?.textContent).toBe(es.choice.current);
    await act(async () => root?.unmount());
    root = undefined;
    host?.remove();
    const logo = await render(LOGO_CARD.replace('question: Which logo?', 'question: "¿Qué logo usamos en el form?"'), { m: en });
    expect(logo.host.querySelector('[data-testid="dapti-choice-use"]')?.textContent).toBe(es.choice.logoUse);
    const other = logo.host.querySelector<HTMLButtonElement>('[data-testid="dapti-choice-other"]')!;
    expect(other.textContent).toBe(es.choice.logoOther);
    await act(async () => other.click());
    expect(logo.onSend).toHaveBeenCalledWith(es.choice.logoOtherMessage);
  });

  it('keeps the platform language when the card is only names', async () => {
    const { host } = await render(SCREENSHOT.replace('question: Which font should QA-RR S8 Sim Evento use?', 'question: Fuentes'), { m: es });
    expect(host.textContent).not.toContain('Current');
    const marked = await render(FONT_CARD.replace('question: Which font?', 'question: Inter'), { m: es });
    expect(options(marked.host)[0]!.textContent).toContain(es.choice.current);
  });
});

describe('every other select', () => {
  it('stays the plain list it always was', async () => {
    const { host } = await render('question: ¿Publicamos?\noptions:\n  - label: Publicar ahora\n  - label: Dejar en borrador');
    expect(host.querySelector('[data-testid="dapti-choice-grid"]')).toBeNull();
    expect(host.querySelectorAll('button[aria-pressed]')).toHaveLength(2);
  });
});

/** The same color, written as a hex or as rgb() (the DOM may give either). */
function sameColor(css: string, hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  return css.toLowerCase() === hex.toLowerCase() || css === `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

describe('format, background and cover cards (a small moving picture per option)', () => {
  const LAYOUT_CARD = ['kind: layout', 'question: Which format?', 'options:', '  - label: Slides', '    layout: slides', '  - label: One page', '    layout: vertical'].join('\n');
  const BACKGROUND_CARD = [
    'kind: background',
    'question: Which background?',
    'options:',
    '  - label: Color liso',
    '  - label: Foto con capa',
    '  - label: Degradado',
  ].join('\n');
  const COVER_CARD = ['kind: cover', 'question: Cover?', 'options:', '  - label: Con portada', '    cover: with', '  - label: Sin portada', '    cover: without'].join('\n');

  const pictures = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-testid="dapti-choice-motion"]')];
  const form = { version: 1, steps: [], branding: { primaryColor: '#E11D48' } } as unknown as FormConfig;

  function stubMotion(reduce: boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: reduce && query.includes('reduce'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  }

  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['layout', LAYOUT_CARD, ['slides', 'vertical']],
    ['background', BACKGROUND_CARD, ['solid', 'photo', 'gradient']],
    ['cover', COVER_CARD, ['with', 'without']],
  ])('draws a %s card as moving pictures, one per option', async (kind, yaml, variants) => {
    stubMotion(false);
    const { host, onSend } = await render(yaml, { form });
    const grid = host.querySelector<HTMLElement>('[data-testid="dapti-choice-motion-grid"]')!;
    expect(grid.dataset.motion).toBe('loop');
    expect(pictures(host).map((p) => p.dataset.kind)).toEqual(variants.map(() => kind));
    expect(pictures(host).map((p) => p.dataset.variant)).toEqual(variants);
    // The pictures are drawn in the form's own colors, with CSS only: no video, no image.
    expect(host.innerHTML.toLowerCase()).toContain('#e11d48');
    expect(host.querySelector('video, img')).toBeNull();
    await act(async () => options(host)[1]!.click());
    expect(onSend).toHaveBeenCalledWith(yaml.includes('One page') ? 'One page' : yaml.includes('Foto') ? 'Foto con capa' : 'Sin portada');
  });

  it('holds one still frame with reduced motion', async () => {
    stubMotion(true);
    const { host } = await render(LAYOUT_CARD, { form });
    expect(host.querySelector<HTMLElement>('[data-testid="dapti-choice-motion-grid"]')!.dataset.motion).toBe('still');
    expect(pictures(host)).toHaveLength(2);
  });

  it('is accepted from any message of Dapti, with or without a form on screen', async () => {
    stubMotion(false);
    const { host } = await render(COVER_CARD);
    expect(pictures(host).map((p) => p.dataset.variant)).toEqual(['with', 'without']);
  });

  it('a card whose options say no variant stays the plain list', async () => {
    const { host } = await render(['kind: layout', 'question: ?', 'options:', '  - label: A', '  - label: B'].join('\n'));
    expect(host.querySelector('[data-testid="dapti-choice-motion-grid"]')).toBeNull();
  });
});
