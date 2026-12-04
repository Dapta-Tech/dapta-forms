// @vitest-environment happy-dom
/**
 * The choice cards that show what each option sets: a font in its face with
 * the one in use marked, a color as a swatch and a sample button whose text
 * reads on it, a logo as an image to pick before "Use this logo". A hover or
 * focus draws a font on the live preview for now, and the form goes back when
 * it ends. The grid at 375 px and in a real browser is checked in
 * qa/e2e/v25-dapti-choice-preview.spec.ts.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages, readableOn } from '@quill/shared';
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
  it('draws a swatch and a sample button whose text reads on the color', async () => {
    const { host, onSend } = await render(COLOR_CARD);
    const tiles = options(host);
    expect(tiles.map((t) => t.dataset.color)).toEqual(['#3DDC84', '#111827', '#B8F5D0']);
    const button = (i: number) => tiles[i]!.querySelector<HTMLElement>('[data-testid="dapti-choice-button"]')!;
    expect(button(0).textContent).toBe(en.choice.colorButton);
    expect(sameColor(button(1).style.color, readableOn('#111827'))).toBe(true);
    expect(sameColor(button(0).style.color, readableOn('#3DDC84'))).toBe(true);
    expect(button(0).style.color).not.toBe(button(1).style.color);
    // A label without its hex shows the hex under it.
    expect(tiles[2]!.textContent).toContain('#B8F5D0');
    expect(tiles[0]!.querySelector('[data-testid="dapti-choice-swatch"]')).not.toBeNull();
    await act(async () => tiles[1]!.click());
    expect(onSend).toHaveBeenCalledWith('Night #111827');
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
    expect(preview).toHaveBeenLastCalledWith({ primaryColor: '#3DDC84' });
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
