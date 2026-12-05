import { test, expect } from '@playwright/test';
import { mount } from './mount';

/**
 * The font card on a phone: each tile shows the form's first question set in
 * that face. At 390 px it used to cut the question to "¿Cuál es tu no..."
 * (QA-14-2, issue #258). The sample now wraps to two lines inside the same
 * box, so a short question reads whole from 320 to 430 px, while every name
 * stays on one line and every tile keeps one height (the rule
 * `qa/e2e/v26-dapti-card-polish.spec.ts` holds on a desktop).
 */

const FONT_CARD =
  'Estas son algunas opciones.\n\n```dcb-select\nkind: font\nallow_other: false\nquestion: "¿Qué fuente quieres para el form?"\noptions:\n' +
  ['Figtree', 'Poppins', 'Inter', 'DM Sans', 'Space Grotesk', 'Manrope', 'Work Sans', 'Fraunces', 'Playfair Display']
    .map((f) => `  - label: ${f}\n    font: ${f}\n`)
    .join('') +
  '```';

async function mountCard(page: import('@playwright/test').Page, width: number, question: string) {
  await page.setViewportSize({ width, height: 900 });
  const spec = JSON.stringify({ locale: 'es', text: FONT_CARD, question }).replace(/'/g, '&#39;');
  await mount(page, `<div style="padding:16px"><div data-dapti-choice='${spec}'></div></div>`);
  await expect(page.getByTestId('dapti-choice-option')).toHaveCount(9);
}

for (const width of [320, 375, 390, 430]) {
  test(`the font sample reads whole at ${width} px, names on one line, tiles of one height`, async ({ page }) => {
    await mountCard(page, width, '¿Cuál es tu nombre?');

    const samples = await page.getByTestId('dapti-choice-sample-text').evaluateAll((els) =>
      els.map((e) => {
        const box = e.parentElement!.getBoundingClientRect();
        const r = e.getBoundingClientRect();
        return {
          text: e.textContent,
          clipped: e.scrollHeight > e.clientHeight + 1,
          wide: e.scrollWidth > e.clientWidth + 1,
          inside: r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5,
        };
      }),
    );
    for (const s of samples) {
      expect(s.text).toBe('¿Cuál es tu nombre?');
      expect(s.clipped, 'the question is cut').toBe(false);
      expect(s.wide, 'the question spills sideways').toBe(false);
      expect(s.inside, 'the question leaves its box').toBe(true);
    }

    const heights = await page.getByTestId('dapti-choice-option').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(new Set(heights).size, `tile heights ${heights.join(', ')}`).toBe(1);
    const lines = await page
      .getByTestId('dapti-choice-label')
      .evaluateAll((els) => els.map((e) => ({ height: e.getBoundingClientRect().height, line: parseFloat(getComputedStyle(e).lineHeight) })));
    for (const { height, line } of lines) expect(height, `name ${height}px on a ${line}px line`).toBeLessThanOrEqual(line + 1);

    // Nothing wider than the screen.
    const grid = (await page.getByTestId('dapti-choice-grid').boundingBox())!;
    expect(grid.x + grid.width).toBeLessThanOrEqual(width);
  });
}

test('a question too long for two lines ends with an ellipsis inside its box, never past it', async ({ page }) => {
  await mountCard(page, 375, '¿Cuál es el nombre completo de la empresa en la que trabajas actualmente como responsable de compras?');
  const first = page.getByTestId('dapti-choice-sample-text').first();
  const fits = await first.evaluate((e) => {
    const box = e.parentElement!.getBoundingClientRect();
    const r = e.getBoundingClientRect();
    return r.bottom <= box.bottom + 0.5 && r.right <= box.right + 0.5 && getComputedStyle(e).webkitLineClamp === '2';
  });
  expect(fits).toBe(true);
});
