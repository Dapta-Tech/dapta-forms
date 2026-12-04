import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * One look for every Dapti card, end to end, against the stand-in in
 * qa/dapti-preview-mock.mjs (booted by qa/dev-dapti-preview.sh, config
 * qa/playwright.dapti-preview.config.ts), on a desktop and on a 375 px phone:
 *
 *  - the tiles of one choice card (font, color, logo, and a font card written
 *    as Dapti writes it, "Figtree (moderna y limpia)") are all the same
 *    height, however long a name is; a long name stays on one line;
 *  - every button in every card is the standard one: 44 px tall and a pill;
 *  - the words this app adds to a Spanish card are Spanish on an English
 *    platform, and no card carries a sample "Continue";
 *  - a dForms face named in bold in Dapti's prose is drawn in that face.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;
const WEB = `http://localhost:${process.env.QA_DAPTI_PREVIEW_WEB_PORT ?? '3420'}`;

interface Turn {
  tool?: string;
  input?: Record<string, unknown>;
  answer?: string;
  final?: Record<string, unknown>;
}

const COLOR =
  'Te propongo tres colores.\n\n```dcb-select\nkind: color\nallow_other: false\nquestion: "¿Cuál quieres probar como color primario?"\noptions:\n' +
  '  - label: "Oliva suave #6F7251"\n    color: "#6F7251"\n' +
  '  - label: "Terracota #A65E43"\n    color: "#A65E43"\n' +
  '  - label: "Ciruela apagada con un nombre muy largo #745C70"\n    color: "#745C70"\n```';

const FONT =
  'Estas van bien.\n\n```dcb-select\nkind: font\nallow_other: false\nquestion: "¿Qué fuente quieres para el form?"\noptions:\n' +
  '  - label: Manrope\n    font: Manrope\n    current: true\n' +
  '  - label: Inter\n    font: Inter\n    hint: Neutra y muy legible en pantallas pequeñas, para formularios largos\n' +
  '  - label: Playfair Display\n    font: Playfair Display\n```';

const FONT_LABELS =
  'Tres opciones.\n\n```dcb-select\nallow_other: false\nquestion: "¿Qué fuente prefieres?"\noptions:\n' +
  '  - label: "Figtree (moderna y limpia)"\n  - label: "Fraunces: con serifas, editorial"\n  - label: "1. DM Sans, cercana"\n```';

const svg = (fill: string) =>
  'data:image/svg+xml,' +
  encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 40" width="140" height="40"><rect width="140" height="40" rx="6" fill="${fill}"/></svg>`).replace(/%20/g, ' ');

const LOGO =
  'Encontré 3 logos.\n\n```dcb-select\nkind: logo\nallow_other: false\nquestion: "¿Qué logo usamos en el form?"\noptions:\n' +
  `  - label: Encabezado\n    image: "${svg('#2e7d32')}"\n    hint: El más probable\n    current: true\n` +
  `  - label: Icono\n    image: "${svg('#1f3b22')}"\n` +
  `  - label: Versión clara para fondos oscuros del sitio\n    image: "${svg('#f4efe6')}"\n` +
  '```';

const CONFIRM =
  'Así queda.\n\n```dcb-confirm\ntitle: "Crear el form Registro al evento"\nfields:\n  - label: Preguntas\n    value: "5"\nconfirm: Crear\ncancel: Cancelar\n```';
const BULK =
  'Esto borra 12 respuestas.\n\n```dcb-confirm\ntitle: "Borrar 12 respuestas de Registro al evento"\ndescription: "No se puede deshacer."\nconfirm: Borrar\ncancel: Cancelar\ntone: danger\n```';
const UPGRADE = 'Llegaste al límite.\n\n```dcb-upgrade\nlang: es\n```';
const CARD = 'Listo.\n\n```dcb-card\ntitle: Registro al evento\nlink: /admin/forms\nlink_label: Abrir en el builder\n```';
const SELECT =
  'Para seguir:\n\n```dcb-select\nquestion: "¿Para qué es el form?"\nallow_other: true\noptions:\n  - label: Captar leads\n  - label: Encuesta de satisfacción\n```';
const METRICS = [
  'Esta semana:',
  '',
  '```dcb-metrics',
  'figures:',
  '  - value: "312"',
  '    label: "Respuestas"',
  'actions:',
  '  - label: "Ver los 10"',
  '    prompt: "Muéstrame los 10"',
  '  - label: "Descargar CSV"',
  '    prompt: "Descarga el CSV"',
  '```',
].join('\n');
const FONTS_PROSE =
  'Puedes elegir **Figtree**, **Poppins**, **Inter**, **DM Sans**, **Space Grotesk**, **Manrope**, **Work Sans**, **Fraunces** o **Playfair**.';

async function setTurns(turns: Turn[]) {
  await fetch(`${MOCK}/__turns`, { method: 'POST', body: JSON.stringify(turns) });
}

async function createForm(): Promise<string> {
  const res = await fetch(`${API}/v1/forms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: 'Pulido e2e',
      config: { version: 1, branding: { fontFamily: 'manrope', primaryColor: '#3DDC84' }, steps: [{ key: 'q1', type: 'text', question: '¿Cuál es tu nombre?' }] },
    }),
  });
  expect(res.ok, `create form: ${res.status}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

/** The platform in English: the Spanish cards still read in Spanish. */
async function openHome(page: Page) {
  await page.context().addCookies([{ name: 'quill_locale', value: 'en', domain: 'localhost', path: '/' }]);
  await page.goto('/admin');
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
}

async function send(page: Page, text = 'Cámbialo') {
  await expect(async () => {
    await page.getByTestId('dapti-input').fill(text);
    await expect(page.getByTestId('dapti-send')).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
}

/** Every tile of the card the same height, and every name on one line. */
async function tilesEven(card: Locator) {
  const tiles = card.getByTestId('dapti-choice-option');
  const heights = await tiles.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(heights.length).toBeGreaterThan(1);
  expect(new Set(heights).size, `tile heights ${heights.join(', ')}`).toBe(1);
  const lines = await card.getByTestId('dapti-choice-label').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(new Set(lines).size, `name heights ${lines.join(', ')}`).toBe(1);
}

/**
 * Every button of the cards in sight, and every link drawn as one (a pill):
 * 44 px tall and fully rounded. The tiles of a choice card and the rows of a
 * plain select are the card's options, not buttons, and the copy icon of a
 * link inside running text keeps the text's size.
 */
async function standardButtons(page: Page) {
  const found = await page.evaluate(() => {
    const scopes = [...document.querySelectorAll('[data-testid="dapti-block"], [data-testid="dapti-file"], [data-testid="dapti-lost"], [data-testid="dapti-link-card"]')];
    const out: { text: string; height: number; radius: number }[] = [];
    for (const scope of scopes) {
      for (const el of scope.querySelectorAll<HTMLElement>('button, a')) {
        if (el.matches('[data-testid="dapti-choice-option"], [data-testid="dapti-select-option"]') || el.closest('[data-testid="dapti-link-inline"]')) continue;
        const s = getComputedStyle(el);
        const radius = parseFloat(s.borderTopLeftRadius) || 0;
        // A plain text link (no pill) is text, not a button.
        if (el.tagName === 'A' && radius === 0) continue;
        const r = el.getBoundingClientRect();
        out.push({ text: (el.textContent || el.getAttribute('aria-label') || '').trim(), height: Math.round(r.height), radius });
      }
    }
    return out;
  });
  expect(found.length).toBeGreaterThan(0);
  for (const b of found) {
    expect(b.height, `height of "${b.text}"`).toBe(44);
    expect(b.radius, `radius of "${b.text}"`).toBeGreaterThanOrEqual(22);
  }
  return found;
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

for (const [name, answer] of [
  ['color', COLOR],
  ['font', FONT],
  ['font written in the labels', FONT_LABELS],
  ['logo', LOGO],
] as const) {
  test(`the ${name} card: tiles of one height, names on one line, standard buttons`, async ({ page }) => {
    const id = await createForm();
    await setTurns([{ tool: 'dforms_get_form', input: { form_id: id }, answer }]);
    await openHome(page);
    await send(page);
    const card = page.locator('[data-dcb-type="dcb-select"]').last();
    await expect(card.getByTestId('dapti-choice-grid')).toBeVisible();
    await tilesEven(card);
    await expect(card).not.toContainText('Continue');
    if (name === 'color') {
      await expect(card.getByTestId('dapti-choice-label')).toHaveText(['Oliva suave', 'Terracota', 'Ciruela apagada con un nombre muy largo']);
      await expect(card.getByTestId('dapti-choice-secondary')).toHaveText(['#6F7251', '#A65E43', '#745C70']);
      // The long name is cut, never wrapped, and whole on hover.
      const cut = await card.getByTestId('dapti-choice-label').nth(2).evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(cut).toBe(true);
      await expect(card.getByTestId('dapti-choice-label').nth(2)).toHaveAttribute('title', 'Ciruela apagada con un nombre muy largo');
    }
    if (name === 'font') await expect(card.getByTestId('dapti-choice-current')).toHaveText('Actual');
    if (name === 'font written in the labels') {
      await expect(card.getByTestId('dapti-choice-grid')).toHaveAttribute('data-choice-kind', 'font');
      await expect(card.getByTestId('dapti-choice-label')).toHaveText(['Figtree', 'Fraunces', 'DM Sans']);
      await expect(card.getByTestId('dapti-choice-secondary')).toHaveText(['moderna y limpia', 'con serifas, editorial', 'cercana']);
      const families = await card.getByTestId('dapti-choice-label').evaluateAll((els) => els.map((e) => getComputedStyle(e).fontFamily));
      expect(new Set(families).size).toBe(3);
    }
    if (name === 'logo') {
      await expect(card.getByTestId('dapti-choice-use')).toHaveText('Usar este logo');
      await expect(card.getByTestId('dapti-choice-other')).toHaveText('Otro logo');
      await standardButtons(page);
    }
  });
}

test('every button of every card is the standard one', async ({ page }) => {
  const csv = Buffer.from('nombre\nLaura\n').toString('base64');
  await setTurns([
    { answer: CONFIRM },
    { answer: BULK },
    { answer: UPGRADE },
    { answer: CARD },
    { answer: SELECT },
    { answer: METRICS },
    { answer: 'Aquí está.', final: { research_docs: [{ file_name: 'respuestas.csv', file_base64: csv, row_count: 1, column_count: 1 }] } },
    { answer: `Tu form está publicado:\n\n[lead-qualifier](${WEB}/acme/f/lead-qualifier)` },
  ]);
  await openHome(page);
  const seen: string[] = [];
  for (const ask of ['Crea el form', 'Borra las respuestas', 'Sigue', 'Ábrelo', 'Otro', 'Métricas', 'Descárgalo', 'El link']) {
    await send(page, ask);
    const found = await standardButtons(page);
    seen.push(...found.map((b) => b.text));
  }
  // The Spanish cards speak Spanish, the bulk delete puts Cancel first.
  const bulk = page.locator('[data-dcb-type="dcb-confirm"]').nth(1);
  await expect(bulk.getByRole('button')).toHaveText(['Cancelar', 'Borrar']);
  expect(seen).toEqual(expect.arrayContaining(['Crear', 'Borrar', 'Ver los 10', 'Abrir en el builder']));
  // The file card and the link card were measured too.
  await expect(page.getByTestId('dapti-file')).toHaveCount(1);
  await expect(page.getByTestId('dapti-link-card')).toHaveCount(1);
});

test('a dForms face named in bold is drawn in that face', async ({ page }) => {
  await setTurns([{ answer: FONTS_PROSE }]);
  await openHome(page);
  await send(page, '¿Qué otros fonts tienes?');
  const bold = page.getByTestId('dapti-assistant-message').last().locator('strong');
  await expect(bold).toHaveCount(9);
  const families = await bold.evaluateAll((els) => els.map((e) => getComputedStyle(e).fontFamily));
  expect(new Set(families).size).toBe(9);
  const body = await page.getByTestId('dapti-assistant-message').last().locator('p').first().evaluate((e) => getComputedStyle(e).fontFamily);
  expect(families).not.toContain(body);
  await expect.poll(() => page.evaluate(() => [...document.fonts].some((f) => /fraunces/i.test(f.family) && f.status === 'loaded'))).toBe(true);
});
