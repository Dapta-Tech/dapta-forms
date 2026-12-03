// @vitest-environment happy-dom
/**
 * Dapti's markdown in the chat: every kind of block an answer carries is drawn
 * as its own element, headings stay small, numbers in a table line up on the
 * right, and a table or a code block scrolls inside its own box. Layout itself
 * (the 720 px column, nothing past the screen) is checked in a real browser.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { DaptiMarkdown, numericColumns } from './dapti-markdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function render(text: string) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DaptiMarkdown text={text} />));
  return host;
}

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

const ANSWER = [
  'Encontré **43 forms** en este workspace.',
  '',
  '- **[Demo] Siigo**: 128 respuestas',
  '- Lead quiz: 54 respuestas',
  '',
  '## Lo que te propongo',
  '',
  '1. Borrar los 31 de prueba (`QA-S`).',
  '2. Dejar los 12 con respuestas.',
  '',
  '| Grupo | Forms | Respuestas |',
  '| --- | --- | --- |',
  '| Prueba | 31 | 0 |',
  '| Con respuestas | 12 | 1.214 |',
  '',
  '> No se puede deshacer.',
  '',
  '```',
  'DELETE forms WHERE name LIKE "QA-S%"',
  '```',
  '',
  'Revisa [la guía](https://example.com/guia).',
].join('\n');

describe('DaptiMarkdown', () => {
  it('draws paragraphs, both lists, a heading, a table, a quote and a code block', async () => {
    const view = await render(ANSWER);
    const md = view.querySelector('[data-testid="dapti-markdown"]')!;
    expect(md.querySelectorAll(':scope > p').length).toBe(2);
    expect(md.querySelector('strong')!.textContent).toBe('43 forms');
    expect(md.querySelector('ul')!.className).toContain('list-disc');
    expect(md.querySelectorAll('ul > li').length).toBe(2);
    expect(md.querySelector('ol')!.className).toContain('list-decimal');
    expect(md.querySelectorAll('ol > li').length).toBe(2);
    expect(md.querySelector('ol code')!.textContent).toBe('QA-S');
    expect(md.querySelector('blockquote')!.textContent).toBe('No se puede deshacer.');
    expect(md.querySelector('[data-testid="dapti-code"]')!.textContent).toBe('DELETE forms WHERE name LIKE "QA-S%"');
    expect(md.querySelectorAll('tbody tr').length).toBe(2);
  });

  it('keeps headings small: a markdown h1 is an h3 at 18 px, an h2 an h4 at 17 px', async () => {
    const view = await render('# Título\n\n## Sección\n\n### Parte');
    const h3 = view.querySelector('h3')!;
    const h4 = view.querySelector('h4')!;
    const h5 = view.querySelector('h5')!;
    expect(h3.textContent).toBe('Título');
    expect(h3.className).toContain('text-lg');
    expect(h4.className).toContain('text-[17px]');
    expect(h5.className).toContain('text-base');
    for (const h of [h3, h4, h5]) expect(h.className).not.toMatch(/text-(xl|2xl|3xl)/);
  });

  it('draws links in the signal ink, opening outside links in a new tab', async () => {
    const view = await render(ANSWER);
    const link = view.querySelector('a')!;
    expect(link.getAttribute('href')).toBe('https://example.com/guia');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.className).toContain('text-signal-ink');
  });

  it('aligns number columns to the right, header included, and leaves words on the left', async () => {
    const view = await render(ANSWER);
    const headers = [...view.querySelectorAll('th')];
    expect(headers.map((h) => h.className.includes('text-right'))).toEqual([false, true, true]);
    const cells = [...view.querySelectorAll('tbody tr:last-child td')];
    expect(cells.map((c) => c.className.includes('text-right'))).toEqual([false, true, true]);
    expect(cells[2]!.className).toContain('tabular-nums');
  });

  it('scrolls a wide table and a code block inside their own box', async () => {
    const view = await render(ANSWER);
    expect(view.querySelector('[data-testid="dapti-table"]')!.className).toContain('overflow-x-auto');
    const code = view.querySelector('[data-testid="dapti-code"]')!;
    expect(code.className).toContain('overflow-x-auto');
    expect(code.className).toContain('whitespace-pre');
    expect(code.className).not.toContain('whitespace-pre-wrap');
  });

  it('keeps every cell of a row longer than its header', async () => {
    const view = await render('| A | B |\n| --- | --- |\n| uno | 2 | extra |');
    expect([...view.querySelectorAll('tbody td')].map((c) => c.textContent)).toEqual(['uno', '2', 'extra']);
  });

  it('never interprets raw HTML in an answer', async () => {
    const view = await render('Hola <img src=x onerror=alert(1)> **ya**');
    expect(view.querySelector('img')).toBeNull();
    expect(view.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('numericColumns', () => {
  it('marks a column numeric when every filled cell is a number, amount or percentage', () => {
    expect(
      numericColumns(
        ['Grupo', 'Forms', 'Monto', 'Tasa', 'Notas'],
        [
          ['Prueba', '31', '$ 2,500.50', '12 %', ''],
          ['Real', '**1.214**', '-3', '8%', ''],
        ],
      ),
    ).toEqual([false, true, true, true, false]);
  });

  it('keeps a column with any word in it, or with no values, on the left', () => {
    expect(numericColumns(['Fecha', 'N'], [['2 dic 2026', '4'], ['nunca', '']])).toEqual([false, true]);
    expect(numericColumns(['N'], [])).toEqual([false]);
    expect(numericColumns(['Versión'], [['v2']])).toEqual([false]);
  });
});
