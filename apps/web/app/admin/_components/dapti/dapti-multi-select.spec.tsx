// @vitest-environment happy-dom
/**
 * A `dcb-select` with `multiple: true` (contract shared with Dapti): the
 * person ticks several options and confirms with one button, which sends
 * their labels joined by ", ". A "none" option clears the others. Without
 * the flag the card is the one-tap list it always was.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { parseDcbYaml, toDaptiBlock } from '@/lib/dapti/dcb';
import { DaptiBlockView } from './dapti-blocks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const es = getMessages('es').admin.home.dapti;
const en = getMessages('en').admin.home.dapti;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

const EXTRAS = [
  'question: ¿Qué extras le pongo?',
  'multiple: true',
  'allow_other: false',
  'options:',
  '  - label: Portada',
  '  - label: Logo',
  '    description: El de tu web',
  '  - label: Fondo con foto',
  '  - label: Ninguno',
].join('\n');

async function render(yaml: string, opts: { answer?: string | null; disabled?: boolean } = {}) {
  const block = toDaptiBlock('dcb-select', parseDcbYaml(yaml));
  if (!block) throw new Error('no block');
  const onSend = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(<DaptiBlockView block={block} m={es} onSend={onSend} answer={opts.answer ?? null} disabled={opts.disabled ?? false} daptaUrl={null} />),
  );
  return { host, onSend };
}

/** An option's label, without the line under it. */
const labelOf = (b: HTMLElement) => b.querySelector('.min-w-0 > span')?.textContent;
const boxes = () => [...host!.querySelectorAll<HTMLButtonElement>('[data-testid="dapti-select-option"]')];
const box = (label: string) => boxes().find((b) => labelOf(b) === label)!;
const confirm = () => host!.querySelector<HTMLButtonElement>('[data-testid="dapti-multi-confirm"]')!;
const checked = () => boxes().filter((b) => b.getAttribute('aria-checked') === 'true').map(labelOf);
const click = (el: HTMLElement) => act(async () => el.click());

describe('dcb-select with multiple: true', () => {
  it('draws checkboxes a keyboard and a screen reader know, and a confirm that waits for a pick', async () => {
    await render(EXTRAS);
    expect(boxes()).toHaveLength(4);
    for (const b of boxes()) {
      expect(b.getAttribute('role')).toBe('checkbox');
      expect(b.getAttribute('aria-checked')).toBe('false');
      // A real button: in the Tab order, Space and Enter toggle it.
      expect(b.tagName).toBe('BUTTON');
      expect(b.disabled).toBe(false);
      expect(b.className).toContain('min-h-11');
    }
    expect(host!.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('¿Qué extras le pongo?');
    expect(host!.querySelector('[data-testid="dapti-multi-hint"]')?.textContent).toBe(es.choice.multiHint);
    expect(confirm().disabled).toBe(true);
    expect(confirm().textContent).toBe(es.choice.multiConfirm);
    // A thumb's width on a phone, its own width from `sm` up.
    expect(confirm().className).toContain('w-full');
    expect(confirm().className).toContain('sm:w-auto');
  });

  it('sends the ticked labels in the card order, joined by ", "', async () => {
    const { onSend } = await render(EXTRAS);
    await click(box('Fondo con foto'));
    await click(box('Portada'));
    expect(checked()).toEqual(['Portada', 'Fondo con foto']);
    expect(confirm().textContent).toBe('Confirmar (2)');
    await click(confirm());
    expect(onSend).toHaveBeenCalledWith('Portada, Fondo con foto');
    // A tick taken back is not sent.
    onSend.mockClear();
    await click(box('Portada'));
    await click(confirm());
    expect(onSend).toHaveBeenCalledWith('Fondo con foto');
  });

  it('clears the others when "Ninguno" is ticked, and clears it when another is', async () => {
    const { onSend } = await render(EXTRAS);
    await click(box('Portada'));
    await click(box('Logo'));
    await click(box('Ninguno'));
    expect(checked()).toEqual(['Ninguno']);
    await click(confirm());
    expect(onSend).toHaveBeenCalledWith('Ninguno');
    await click(box('Logo'));
    expect(checked()).toEqual(['Logo']);
  });

  it('puts a typed answer after the ticked ones, and Enter in it confirms', async () => {
    const { onSend } = await render(EXTRAS.replace('allow_other: false', 'allow_other: true'));
    await click(box('Logo'));
    const input = host!.querySelector<HTMLInputElement>('[data-testid="dapti-multi-other"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Un video');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(confirm().textContent).toBe('Confirmar (2)');
    await act(async () => input.form!.requestSubmit());
    expect(onSend).toHaveBeenCalledWith('Logo, Un video');
  });

  it('shows an answered card with the options its message named, and nothing to click', async () => {
    await render(EXTRAS, { answer: 'Portada, Logo', disabled: true });
    expect(checked()).toEqual(['Portada', 'Logo']);
    expect(boxes().every((b) => b.disabled)).toBe(true);
    expect(host!.querySelector('[data-testid="dapti-multi-confirm"]')).toBeNull();
    expect(host!.querySelector('[data-testid="dapti-multi-hint"]')).toBeNull();
  });

  it('speaks the card language', async () => {
    const block = toDaptiBlock('dcb-select', parseDcbYaml(EXTRAS))!;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<DaptiBlockView block={block} m={en} onSend={vi.fn()} answer={null} disabled={false} daptaUrl={null} answerLocale="en" />));
    expect(confirm().textContent).toBe(en.choice.multiConfirm);
  });

  it('keeps a card without the flag as the one-tap list', async () => {
    const { onSend } = await render(EXTRAS.replace('multiple: true\n', ''));
    expect(host!.querySelector('[data-testid="dapti-multi-confirm"]')).toBeNull();
    expect(boxes()[0]!.getAttribute('role')).toBeNull();
    await click(box('Logo'));
    expect(onSend).toHaveBeenCalledWith('Logo');
  });

  it('draws a font card that takes several as the checklist: the tiles pick one', async () => {
    await render(['question: Fuentes', 'kind: font', 'multiple: true', 'options:', '  - label: Inter', '  - label: Poppins'].join('\n'));
    expect(host!.querySelector('[data-testid="dapti-choice-grid"]')).toBeNull();
    expect(boxes()).toHaveLength(2);
  });
});
