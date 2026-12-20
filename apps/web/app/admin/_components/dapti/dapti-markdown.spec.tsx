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
import { DaptiMarkdown, numericColumns, scrollFade } from './dapti-markdown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

async function render(text: string, growing = false) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<DaptiMarkdown text={text} growing={growing} />));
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

  it('keeps headings small and under the page: h1 and h2 are h3s at 18 and 17 px, h3 an h4', async () => {
    const view = await render('# Título\n\n## Sección\n\n### Parte');
    const [h1, h2] = [...view.querySelectorAll('h3')];
    const h3 = view.querySelector('h4')!;
    expect(h1!.textContent).toBe('Título');
    expect(h1!.className).toContain('text-lg');
    expect(h2!.className).toContain('text-[17px]');
    expect(h3.className).toContain('text-base');
    expect(view.querySelector('h1, h2, h5, h6')).toBeNull();
    for (const h of [h1!, h2!, h3]) expect(h.className).not.toMatch(/text-(xl|2xl|3xl)/);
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

  it('scrolls a wide table inside its own box and wraps a code block', async () => {
    const view = await render(ANSWER);
    const table = view.querySelector('[data-testid="dapti-table"]')!;
    expect(table.className).toContain('overflow-x-auto');
    const code = view.querySelector('[data-testid="dapti-code"]')!;
    // The table scrolls from the keyboard too; the code block never scrolls,
    // so it is no stop for Tab.
    expect(table.getAttribute('tabindex')).toBe('0');
    expect(code.hasAttribute('tabindex')).toBe(false);
    expect(code.className).not.toContain('overflow-x-auto');
    // The fade masks the scroller, so its focus ring lives on the wrapper.
    expect(table.parentElement!.className).toContain('has-[:focus-visible]:outline-2');
    // The global ring never reaches the masked scroller itself.
    expect((table as HTMLElement).style.outlineStyle).toBe('none');
    // A long line wraps inside the column, keeping its indentation, instead
    // of running out of the box where nothing says it was cut.
    expect(code.className).toContain('whitespace-pre-wrap');
    expect(code.className).toContain('[overflow-wrap:anywhere]');
  });

  it('keeps a header and a short cell on one line, and caps a long one', async () => {
    const view = await render(
      '| Grupo | Forms | Última respuesta |\n| --- | --- | --- |\n| Prueba (QA-S) | 31 | nunca |',
    );
    // The table is as wide as its content and scrolls when that is wider
    // than the column, instead of squeezing every column to break mid word.
    expect(view.querySelector('table')!.className).toContain('min-w-full');
    for (const cell of view.querySelectorAll('th, td')) {
      const box = cell.querySelector('[data-testid="dapti-cell"]')!;
      expect(box.className).toContain('w-max');
      expect(box.className).toMatch(/max-w-\[/);
    }
  });

  it('keeps every cell of a row longer than its header', async () => {
    const view = await render('| A | B |\n| --- | --- |\n| uno | 2 | extra |');
    expect([...view.querySelectorAll('tbody td')].map((c) => c.textContent)).toEqual(['uno', '2', 'extra']);
  });

  it('keeps a line break Dapti wrote inside a paragraph', async () => {
    const view = await render('Nombre: Ana\nCorreo: ana@example.com\n\nOtro párrafo');
    const [first, second] = [...view.querySelectorAll('p')];
    expect(first!.textContent).toBe('Nombre: Ana\nCorreo: ana@example.com');
    expect(first!.className).toContain('whitespace-pre-line');
    expect(second!.textContent).toBe('Otro párrafo');
  });

  it('keeps the line breaks of a list item and a quote too', async () => {
    const view = await render('- uno\n  dos\n\n> cita\n> larga');
    const paragraphs = [...view.querySelectorAll('li p, blockquote p')];
    expect(paragraphs.map((p) => p.textContent)).toEqual(['uno\ndos', 'cita\nlarga']);
    for (const p of paragraphs) expect(p.className).toContain('whitespace-pre-line');
  });

  it('never interprets raw HTML in an answer', async () => {
    const view = await render('Hola <img src=x onerror=alert(1)> **ya**');
    expect(view.querySelector('img')).toBeNull();
    expect(view.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('scrollFade', () => {
  it('fades the side a table still has to scroll to, and nothing when it fits', () => {
    expect(scrollFade(0, 343, 343)).toBe('none');
    expect(scrollFade(0, 343, 420)).toBe('end');
    expect(scrollFade(40, 343, 420)).toBe('both');
    expect(scrollFade(77, 343, 420)).toBe('start');
    // iOS rounds a scroll that reached the end to a fraction short of it.
    expect(scrollFade(76.5, 343, 420)).toBe('start');
  });

  it('draws a table that fits with no fade', async () => {
    const view = await render(ANSWER);
    expect(view.querySelector('[data-testid="dapti-table"]')!.getAttribute('data-fade')).toBe('none');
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

  it('reads a currency after the number, a minus sign and a dash for no value, and never a date', () => {
    expect(
      numericColumns(
        ['Euros', 'Dólares', 'Delta', 'Fecha', 'Año'],
        [
          ['2.500 €', '1.214 USD', '\u22123', '12.03.2026', '2026'],
          ['-', 'N/A', '$-3', '2026-03-12', '2025'],
        ],
      ),
    ).toEqual([true, true, true, false, true]);
  });
});

describe('a dForms face named in bold', () => {
  const PROSE =
    'Puedes elegir **Figtree**, **Poppins**, **Inter**, **DM Sans**, **Space Grotesk**, **Manrope**, **Work Sans**, **Fraunces** o **Playfair**.';

  it('draws each face in itself, bold as before', async () => {
    const el = await render(PROSE);
    const bold = [...el.querySelectorAll('strong')];
    expect(bold.map((b) => b.textContent)).toEqual(['Figtree', 'Poppins', 'Inter', 'DM Sans', 'Space Grotesk', 'Manrope', 'Work Sans', 'Fraunces', 'Playfair']);
    const vars = ['figtree', 'poppins', 'inter', 'dm-sans', 'space-grotesk', 'manrope', 'work-sans', 'fraunces', 'playfair'];
    bold.forEach((b, i) => {
      expect(b.style.fontFamily).toContain(`--font-${vars[i]}`);
      expect(b.className).toContain('font-semibold');
    });
  });

  it('knows a face by its full name too', async () => {
    const el = await render('O **Playfair Display**, con serifas.');
    expect(el.querySelector('strong')!.style.fontFamily).toContain('--font-playfair');
  });

  it('leaves any other bold text in the chat font', async () => {
    const el = await render('Edité **Formulario de contacto**, **Inter y Poppins** y **Interior**.');
    expect([...el.querySelectorAll('strong')].map((b) => b.style.fontFamily)).toEqual(['', '', '']);
  });
});

describe('DaptiMarkdown: the words as they stream', () => {
  it('two pieces of a turn stored back to back are two paragraphs', async () => {
    const el = await render('I will add it to the draft.I added a Dapta logo.');
    expect([...el.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['I will add it to the draft.', 'I added a Dapta logo.']);
  });

  it('while it grows, an open bold shows in bold, never its asterisks', async () => {
    const el = await render('Your form: **Instant', true);
    expect(el.textContent).toBe('Your form: Instant');
    expect(el.querySelector('strong')?.textContent).toBe('Instant');
  });

  it('a mark or a link with nothing after it yet shows nothing bare', async () => {
    expect((await render('Your form: **', true)).textContent).toBe('Your form:');
    await act(async () => root?.unmount());
    host?.remove();
    expect((await render('Open [the form](https://app.dfo', true)).textContent).toBe('Open the form');
  });

  it('a finished answer is drawn as written', async () => {
    expect((await render('Price: 2 **', false)).textContent).toBe('Price: 2 **');
  });
});

describe('playbook markers in an answer', () => {
  it('draws nothing for a media or a Dapta card marker, and keeps the text around it', async () => {
    const el = await render('Antes.\n\n<!-- dapta: whatsapp | Prueba -->\n\n<!-- img: guia/panel | Panel -->\n\nDespués.');
    expect(el.textContent).toBe('Antes.Después.');
  });
});
