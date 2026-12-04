import { test, expect, type Page } from '@playwright/test';

/**
 * Font, color and logo choice cards in the Dapti chat, end to end, against
 * the stand-in in qa/dapti-preview-mock.mjs (booted by qa/dev-dapti-preview.sh,
 * config qa/playwright.dapti-preview.config.ts), on a desktop and on a 375 px
 * phone:
 *
 *  - a font card draws every option in its own face, in a grid (2 columns on
 *    a phone, more on a desktop), marks the font in use, and a tap sends the
 *    option's label;
 *  - a color card draws a swatch and a sample button whose text reads on it;
 *  - on a desktop, pointing at an option draws it on the live preview
 *    ("Preview only, not saved") and leaving puts the form back;
 *  - a logo card draws each logo in an img, a pick and "Use this logo" send
 *    its label;
 *  - nothing scrolls sideways and every option is at least 44x44.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;

const FONTS = ['Inter', 'Poppins', 'DM Sans', 'Figtree', 'Space Grotesk', 'Work Sans', 'Fraunces', 'Playfair'];

const FONT_CARD =
  'The form uses Manrope. Which font would you like?\n\n```dcb-select\nkind: font\nallow_other: false\nquestion: Which font should Choice e2e use?\noptions:\n' +
  '  - label: Manrope\n    font: Manrope\n    current: true\n' +
  FONTS.map((f) => `  - label: ${f}\n    font: ${f === 'Playfair' ? 'Playfair Display' : f}\n`).join('') +
  '```';

const COLOR_CARD =
  'Three options.\n\n```dcb-select\nkind: color\nquestion: Which color should the buttons use?\noptions:\n' +
  '  - label: "Green #3DDC84"\n    color: "#3DDC84"\n    current: true\n' +
  '  - label: "Night #111827"\n    color: "#111827"\n' +
  '  - label: "Mint #B8F5D0"\n    color: "#B8F5D0"\n```';

const svg = (fill: string, text: string) =>
  'data:image/svg+xml,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 40" width="140" height="40"><rect width="140" height="40" rx="6" fill="${fill}"/><text x="12" y="27" font-size="18" fill="#f4efe6">${text}</text></svg>`,
  ).replace(/%20/g, ' ');

const LOGO_CARD =
  'Found 3 logos.\n\n```dcb-select\nkind: logo\nallow_other: false\nquestion: Which logo should the form use?\noptions:\n' +
  `  - label: Header\n    image: "${svg('#2e7d32', 'Tea Shop')}"\n    hint: Most likely\n` +
  `  - label: Icon\n    image: "${svg('#1f3b22', 'TS')}"\n` +
  `  - label: Light version\n    image: "${svg('#f4efe6', 'Tea Shop')}"\n    hint: For dark backgrounds\n` +
  '```';

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

async function createForm(): Promise<string> {
  const res = await fetch(`${API}/v1/forms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Choice e2e',
      config: { version: 1, branding: { fontFamily: 'manrope', primaryColor: '#3DDC84' }, steps: [{ key: 'q1', type: 'text', question: 'Choice sample question' }] },
    }),
  });
  expect(res.ok, `create form: ${res.status}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

/** One turn that reads the form (so the preview opens on it) and answers with the card. */
async function askWithCard(page: Page, answer: string) {
  const id = await createForm();
  await fetch(`${MOCK}/__turns`, { method: 'POST', body: JSON.stringify([{ tool: 'dforms_get_form', input: { form_id: id }, answer }]) });
  // The copy checked here is the English one.
  await page.context().addCookies([{ name: 'quill_locale', value: 'en', domain: 'localhost', path: '/' }]);
  await page.goto('/admin');
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await expect(async () => {
    await page.getByTestId('dapti-input').fill('Change it');
    await expect(page.getByTestId('dapti-send')).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-choice-grid')).toBeVisible();
  return id;
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'horizontal scroll').toBeLessThanOrEqual(0);
}

/** How many columns the options sit in: distinct left edges of the tiles. */
async function columns(page: Page): Promise<number> {
  const xs = await page.getByTestId('dapti-choice-option').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  return new Set(xs).size;
}

async function tilesAtLeast44(page: Page) {
  const sizes = await page.getByTestId('dapti-choice-option').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.width, r.height]));
  for (const [w, h] of sizes) {
    expect(w).toBeGreaterThanOrEqual(44);
    expect(h).toBeGreaterThanOrEqual(44);
  }
}

test.beforeAll(async () => {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const up = await fetch(`${API}/health`).then((r) => r.ok, () => false);
    if (up) break;
    if (Date.now() > deadline) throw new Error(`the API at ${API} did not come up`);
    await new Promise((r) => setTimeout(r, 500));
  }
  await fetch(`${API}/v1/me/announcements/integrations-2026-11`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event: 'dismissed' }),
  });
});

test.beforeEach(async () => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
});

test('a font card draws each font in its face, in a grid, marks the one in use, and a tap sends it', async ({ page }) => {
  await askWithCard(page, FONT_CARD);
  const tiles = page.getByTestId('dapti-choice-option');
  await expect(tiles).toHaveCount(9);
  await expect(tiles.first()).toHaveAttribute('data-current', '');
  await expect(tiles.first().getByTestId('dapti-choice-current')).toHaveText('Current');
  // Each label is set in its own face, and the faces really load.
  const families = await page.getByTestId('dapti-choice-label').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontFamily));
  expect(new Set(families).size).toBe(9);
  await expect.poll(() => page.evaluate(() => document.fonts.check('16px "Playfair Display"') || [...document.fonts].some((f) => /playfair/i.test(f.family) && f.status === 'loaded'))).toBe(true);
  expect(await columns(page)).toBe(isPhone(page) ? 2 : 3);
  await tilesAtLeast44(page);
  await noSideScroll(page);
  await tiles.filter({ hasText: 'Fraunces' }).click();
  await expect(page.getByTestId('dapti-user-message').last()).toContainText('Fraunces');
});

test('a color card draws a swatch and a sample button that reads on it', async ({ page }) => {
  await askWithCard(page, COLOR_CARD);
  const tiles = page.getByTestId('dapti-choice-option');
  await expect(tiles).toHaveCount(3);
  const ratio = await page.getByTestId('dapti-choice-button').evaluateAll((els) =>
    els.map((e) => {
      const rgb = (c: string) => (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
      const lum = ([r, g, b]: number[]) =>
        [r!, g!, b!].map((v) => {
          const s = v / 255;
          return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
        }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i]!, 0);
      const s = getComputedStyle(e);
      const [a, b] = [lum(rgb(s.backgroundColor)), lum(rgb(s.color))];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }),
  );
  for (const r of ratio) expect(r).toBeGreaterThanOrEqual(4.5);
  await expect(page.getByTestId('dapti-choice-swatch').first()).toHaveCSS('background-color', 'rgb(61, 220, 132)');
  expect(await columns(page)).toBe(isPhone(page) ? 2 : 3);
  await tilesAtLeast44(page);
  await noSideScroll(page);
});

test('on a desktop, pointing at an option draws it on the preview for now', async ({ page }) => {
  test.skip(isPhone(page), 'a phone shows the chat and the preview in tabs: nothing to point at');
  await askWithCard(page, FONT_CARD);
  const frame = page.frameLocator('[data-testid="preview-iframe"]');
  const question = frame.getByText('Choice sample question');
  await expect(question).toBeVisible();
  const before = await question.evaluate((e) => getComputedStyle(e).fontFamily);
  await page.getByTestId('dapti-choice-option').filter({ hasText: 'Playfair' }).hover();
  await expect(page.getByTestId('dapti-preview-choice')).toHaveText('Preview only, not saved');
  await expect.poll(() => question.evaluate((e) => getComputedStyle(e).fontFamily)).toMatch(/playfair/i);
  // Leaving the card puts the form back, and nothing was saved.
  await page.getByTestId('dapti-input').hover();
  await expect(page.getByTestId('dapti-preview-choice')).toHaveCount(0);
  await expect.poll(() => question.evaluate((e) => getComputedStyle(e).fontFamily)).toBe(before);
});

test('a logo card draws each logo, and a pick with "Use this logo" sends it', async ({ page }) => {
  await askWithCard(page, LOGO_CARD);
  const tiles = page.getByTestId('dapti-choice-option');
  await expect(tiles).toHaveCount(3);
  const loaded = await page.locator('[data-testid="dapti-choice-grid"] img').evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).naturalWidth > 0));
  expect(loaded).toEqual([true, true, true]);
  expect(await columns(page)).toBe(isPhone(page) ? 2 : 3);
  await tilesAtLeast44(page);
  await noSideScroll(page);
  await expect(tiles.first()).toHaveAttribute('data-selected', '');
  await tiles.filter({ hasText: 'Icon' }).click();
  await expect(tiles.filter({ hasText: 'Icon' })).toHaveAttribute('data-selected', '');
  await page.getByTestId('dapti-choice-use').click();
  await expect(page.getByTestId('dapti-user-message').last()).toContainText('Icon');
});
