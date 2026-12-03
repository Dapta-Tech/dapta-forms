import { test, expect } from '@playwright/test';
import { mount } from './mount';

/**
 * The cards the Dapti chat draws beside an answer: a file (a CSV export), a
 * report only Dapta opens, and "Do it with Dapti". Their words and clicks are
 * unit-tested in `apps/web/app/admin/_components/dapti/dapti-chat.spec.tsx`;
 * this is the layout half: on a 375 px phone and on a desktop, every card
 * stays inside the column, a long name truncates instead of pushing the
 * button out, and every button keeps a 44 px tap target.
 */

const LONG_NAME = `responses-of-the-quarterly-customer-satisfaction-survey-${'x'.repeat(40)}.csv`;
const doc = (fileName: string, rowCount: number | null, columnCount: number | null) => ({
  fileName,
  fileBase64: 'bmFtZSxzY29yZQpBLDEwCkIsOAo=',
  kind: 'csv',
  title: fileName,
  rowCount,
  columnCount,
});

const SPEC = {
  locale: 'es',
  documents: [doc('leads.csv', 1, 1), doc(LONG_NAME, 1240, 18)],
  artifacts: [{ id: 'a1', title: 'Resumen de las respuestas de Leads Q1 del último trimestre con todas sus métricas' }],
  handoff: {
    title: 'Llamar a quienes respondan Leads Q1 con un agente de voz que agenda demos',
    prompt: 'Crea un agente de voz que llame a quienes respondan mi form Leads Q1 (https://forms.example.com/f/leads-q1) y agende una demo',
  },
};

for (const width of [375, 1280]) {
  test(`every card fits the chat column at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mount(page, `<div style="padding:16px"><div data-dapti-cards='${JSON.stringify(SPEC).replace(/'/g, '&#39;')}'></div></div>`);

    const column = await page.locator('[data-testid="dapti-attachments"]').boundingBox();
    expect(column!.x + column!.width).toBeLessThanOrEqual(width);

    const cards = page.locator('[data-testid="dapti-file"], [data-testid="dapti-artifact"], [data-dcb-type="dcb-dapta-handoff"]');
    await expect(cards).toHaveCount(4);
    for (const card of await cards.all()) {
      const box = (await card.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width - 16 + 1);
      expect(box.width).toBeLessThanOrEqual(720 + 1);
      for (const button of await card.getByRole('button').all()) {
        const b = (await button.boundingBox())!;
        expect(b.height).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1);
      }
    }

    // The long name truncates on its line; the meta line is whole.
    const long = page.locator(`[data-file-name="${LONG_NAME}"]`);
    await expect(long).toContainText('CSV · 1240 filas · 18 columnas');
    await expect(page.locator('[data-file-name="leads.csv"]')).toContainText('CSV · 1 fila · 1 columna');
    await expect(page.locator('[data-dcb-type="dcb-dapta-handoff"]').getByRole('button')).toHaveText('Hazlo con Dapti');
  });
}

for (const width of [375, 1280]) {
  test(`the request to copy fits the handoff card at ${width} px when Dapta cannot be opened`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mount(page, `<div style="padding:16px"><div data-dapti-cards='${JSON.stringify(SPEC).replace(/'/g, '&#39;')}'></div></div>`);

    // The blank page has no handoff route, so the request reads as "cannot open now".
    const card = page.locator('[data-dcb-type="dcb-dapta-handoff"]');
    await card.getByTestId('dapti-handoff-open').click();
    const fallback = card.getByTestId('dapti-handoff-fallback');
    await expect(fallback).toBeVisible();
    await expect(fallback.getByTestId('dapti-handoff-fallback-prompt')).toHaveText(SPEC.handoff.prompt);

    const box = (await card.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(width - 16 + 1);
    const inner = (await fallback.boundingBox())!;
    expect(inner.x + inner.width).toBeLessThanOrEqual(box.x + box.width + 1);
    const copy = (await fallback.getByTestId('dapti-handoff-copy').boundingBox())!;
    expect(copy.height).toBeGreaterThanOrEqual(44);
    expect(copy.x + copy.width).toBeLessThanOrEqual(inner.x + inner.width + 1);
  });
}
