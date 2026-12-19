import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * The chat's three data renders, end to end against the stand-in in
 * qa/dapti-preview-mock.mjs (booted by qa/dev-dapti-preview.sh), on a desktop
 * and on a 375 px phone (qa/playwright.dapti-preview.config.ts):
 *
 *  - the publish card after a draft pictures the live form and the draft side
 *    by side, each in its own colours, read from the form the conversation is
 *    about; at 1440 with the preview open and put aside, at 768 and at 375;
 *  - that card pictures the question the draft changes, draws every question
 *    type with the form's own field, and a tap or a key on it opens the form in
 *    the preview without answering the card;
 *  - `dcb-metrics` draws figures and a ranking, and its buttons send their
 *    prompt as the person's next message;
 *  - `dcb-responses` draws rows that open, the first one open, linking to
 *    Submissions with the response in the address;
 *  - nothing in the message list scrolls sideways, in light and in dark.
 *
 * QA_CAPTURES_DIR, when set, keeps a picture of each render per size and theme.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;
const CAPTURES = process.env.QA_CAPTURES_DIR ?? '';

interface Turn {
  tool?: string;
  input?: Record<string, unknown>;
  answer?: string;
}

async function setTurns(turns: Turn[]) {
  await fetch(`${MOCK}/__turns`, { method: 'POST', body: JSON.stringify(turns) });
}

type Branding = Record<string, unknown>;

function config(question: string, branding: Branding) {
  return {
    version: 1,
    branding,
    steps: [
      { key: 'q1', type: 'text', question },
      { key: 'q2', type: 'email', question: '¿Tu correo?' },
    ],
  };
}

async function createForm(name: string, branding: Branding): Promise<string> {
  const res = await fetch(`${API}/v1/forms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, config: config('¿Cuál es tu nombre?', branding) }),
  });
  expect(res.ok, `create form: ${res.status}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function saveDraft(id: string, branding: Branding) {
  const res = await fetch(`${API}/v1/forms/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: config('¿Cuál es tu nombre?', branding) }),
  });
  expect(res.ok, `save draft: ${res.status}`).toBe(true);
}

async function openHome(page: Page) {
  await page.goto('/admin');
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
}

async function send(page: Page, text: string) {
  await expect(async () => {
    await page.getByTestId('dapti-input').fill(text);
    await expect(page.getByTestId('dapti-send')).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

/** Nothing in the page or the message list scrolls sideways. */
async function noSideScroll(page: Page) {
  const page_ = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(page_, 'page').toBeLessThanOrEqual(0);
  const log = await page.getByTestId('dapti-log').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(log, 'message list').toBeLessThanOrEqual(0);
}

async function capture(page: Page, name: string, testId: string) {
  if (!CAPTURES) return;
  mkdirSync(CAPTURES, { recursive: true });
  const card = page.getByTestId(testId).last();
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(CAPTURES, `${name}.png`) });
}

/** The card's Publicar button sits whole inside the message list, and nothing on the page covers it. */
async function publishInSight(page: Page, card: Locator) {
  const accept = card.getByTestId('dapti-confirm-accept');
  await expect(accept).toBeVisible();
  // Once the scroll its pictures started has settled.
  await expect(async () => {
    const [button, list] = await Promise.all([
      accept.evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect),
      page.getByTestId('dapti-log').evaluate((el) => el.getBoundingClientRect().toJSON() as DOMRect),
    ]);
    expect(button.top).toBeGreaterThanOrEqual(list.top - 1);
    expect(button.bottom).toBeLessThanOrEqual(list.bottom + 1);
  }).toPass({ timeout: 5_000 });
  const hit = await accept.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.bottom - 2);
    return top === el || el.contains(top);
  });
  expect(hit).toBe(true);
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

const publishCard = (cancel = 'Descartar cambios') =>
  [
    'Listo el borrador: cambié el color y la fuente. Respondientes siguen viendo el form publicado.',
    '',
    '```dcb-confirm',
    `title: "Publicar los cambios en 'Registro al evento'"`,
    'description: "Color principal de #ef4444 a #7c3aed y fuente de Manrope a Playfair. Descartar cambios borra el borrador; no se puede deshacer."',
    'confirm: Publicar',
    `cancel: ${cancel}`,
    '```',
  ].join('\n');

for (const theme of ['light', 'dark'] as const) {
  test(`the publish card pictures the live form beside the draft (${theme})`, async ({ page, context }, info) => {
    await context.addCookies([
      { name: 'quill_theme', value: theme, domain: 'localhost', path: '/' },
      { name: 'quill_locale', value: 'es', domain: 'localhost', path: '/' },
    ]);
    const formId = await createForm(`Registro al evento ${theme} ${info.project.name}`, {
      primaryColor: '#ef4444',
      fontFamily: 'manrope',
      background: '#ffffff',
    });
    await saveDraft(formId, { primaryColor: '#7c3aed', fontFamily: 'playfair', background: '#faf7ff', radius: 'round' });
    await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: publishCard() }]);
    if (!isPhone(page)) await page.setViewportSize({ width: 1440, height: 900 });
    await openHome(page);
    await send(page, 'Cambia el color a morado y la fuente a Playfair');

    const card = page.locator('[data-dcb-type="dcb-confirm"]').last();
    const thumbs = card.getByTestId('dapti-publish-thumb');
    await expect(thumbs).toHaveCount(2);
    await expect(thumbs.locator('figcaption')).toHaveText(['Publicado', 'Borrador']);
    // The four design changes: the color and the font as rows (swatches and
    // names, each face in its own type), the background and the radius counted.
    await expect(card.getByTestId('dapti-publish-color-names')).toHaveText('De rojo a morado');
    await expect(card.getByTestId('dapti-publish-font-from')).toHaveText('Manrope');
    await expect(card.getByTestId('dapti-publish-font-to')).toHaveText('Playfair Display');
    await expect(card.getByTestId('dapti-publish-diff-more')).toHaveText('Y 2 cambios más en el diseño');
    // The rows replace Dapti's hex prose.
    await expect(card.getByText('#ef4444', { exact: false })).toHaveCount(0);
    // Each picture wears its own primary color on its button.
    const fills = await thumbs.evaluateAll((els) =>
      els.map((el) => getComputedStyle(el.querySelector('.pf-pic .pf__btn')!).backgroundColor),
    );
    expect(fills).toEqual(['rgb(239, 68, 68)', 'rgb(124, 58, 237)']);
    // Side by side, never wider than the card.
    const [a, b] = await thumbs.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
    expect(Math.abs(a!.top - b!.top)).toBeLessThan(2);
    expect(b!.left).toBeGreaterThan(a!.right - 1);
    const cardBox = (await card.boundingBox())!;
    expect(b!.right).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
    await expect(card.getByTestId('dapti-confirm-accept')).toHaveText('Publicar');
    await noSideScroll(page);
    await publishInSight(page, card);
    const size = isPhone(page) ? 'phone-375' : 'desktop-1440-preview-open';
    await capture(page, `publish-${size}-${theme}`, 'dapti-publish-preview');

    if (!isPhone(page)) {
      // The preview put aside: the chat takes the width, the pictures stay.
      await page.getByTestId('dapti-preview-close').click();
      await expect(page.getByTestId('dapti-preview')).toHaveCount(0);
      await expect(thumbs).toHaveCount(2);
      await noSideScroll(page);
      await publishInSight(page, card);
      await capture(page, `publish-desktop-1440-preview-closed-${theme}`, 'dapti-publish-preview');
      await page.setViewportSize({ width: 768, height: 1024 });
      await expect(thumbs).toHaveCount(2);
      await noSideScroll(page);
      await publishInSight(page, card);
      await capture(page, `publish-tablet-768-${theme}`, 'dapti-publish-preview');
      // A 320px phone has no room for two whole screens: they stack, and
      // neither cuts its logo or its button.
      await page.setViewportSize({ width: 320, height: 700 });
      await expect(thumbs).toHaveCount(2);
      const [top, bottom] = await thumbs.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
      expect(bottom!.top).toBeGreaterThanOrEqual(top!.bottom - 1);
      const clipped = await thumbs.evaluateAll((els) =>
        els.map((el) => {
          const screen = el.querySelector('.pf-pic .pf__main')!;
          return screen.scrollHeight > screen.clientHeight + 1;
        }),
      );
      expect(clipped).toEqual([false, false]);
      await noSideScroll(page);
    }
  });
}

test('a publish card whose pictures arrive late keeps its buttons in sight above the composer', async ({ page, context }, info) => {
  await context.addCookies([{ name: 'quill_locale', value: 'es', domain: 'localhost', path: '/' }]);
  const formId = await createForm(`Registro tarde ${info.project.name}`, { primaryColor: '#ef4444', background: '#ffffff' });
  await saveDraft(formId, { primaryColor: '#7c3aed', background: '#faf7ff' });
  // The form read by the pictures answers late: the card is drawn first, then grows.
  let reads = 0;
  await page.route(`**/api/dapti/forms/${formId}`, async (route) => {
    reads += 1;
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: publishCard() }]);
  // A short phone: the card with its pictures is taller than the list, so its
  // top and its buttons cannot both be in sight; the buttons are what count.
  await page.setViewportSize(isPhone(page) ? { width: 375, height: 667 } : { width: 1440, height: 900 });
  await openHome(page);
  await send(page, 'Cambia el color a morado');
  const card = page.locator('[data-dcb-type="dcb-confirm"]').last();
  await expect(card.getByTestId('dapti-publish-preview-loading')).toBeVisible();
  await expect(card.getByTestId('dapti-publish-thumb')).toHaveCount(2, { timeout: 10_000 });
  expect(reads).toBeGreaterThan(0);
  // Let any scroll the growth started settle.
  await page.waitForTimeout(600);
  await expect(card.getByTestId('dapti-confirm-accept')).toHaveText('Publicar');
  // Whole inside the list, and nothing on the page covers it (the docked composer on a phone).
  await publishInSight(page, card);
  await noSideScroll(page);
});

test('a form never published pictures only its draft', async ({ page, context }) => {
  await context.addCookies([{ name: 'quill_locale', value: 'es', domain: 'localhost', path: '/' }]);
  const formId = await createForm('Solo borrador e2e', { primaryColor: '#0f766e', background: '#ffffff' });
  await saveDraft(formId, { primaryColor: '#7c3aed', background: '#ffffff' });
  // A form created unpublished has a live version with no questions.
  await page.route(`**/api/dapti/forms/${formId}`, async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({ response: res, json: { ...body, liveConfig: { version: 1, steps: [] } } });
  });
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: publishCard() }]);
  await openHome(page);
  await send(page, 'Ponle el color morado');
  const thumbs = page.locator('[data-dcb-type="dcb-confirm"]').last().getByTestId('dapti-publish-thumb');
  await expect(thumbs).toHaveCount(1);
  await expect(thumbs.locator('figcaption')).toHaveText('Borrador');
  await noSideScroll(page);
});

/** A form of twelve questions whose fifth one is `fifth`, with a cover. */
function twelve(fifth: Record<string, unknown>) {
  return {
    version: 1,
    branding: { primaryColor: '#0b7285', fontFamily: 'poppins', background: '#ffffff', foreground: '#111827' },
    cover: { enabled: true, headline: 'Agenda tu cita', subheadline: 'Te escribimos hoy.', ctaText: 'Empezar' },
    steps: Array.from({ length: 12 }, (_, i) => ({ key: `q${i + 1}`, type: 'text', question: `Pregunta ${i + 1}`, ...(i === 4 ? fifth : {}) })),
  };
}

/** A form live as `live` with `draft` over it, and a turn that ends asking to publish it. */
async function changedForm(name: string, live: unknown, draft: unknown) {
  const headers = { 'content-type': 'application/json' };
  const created = await fetch(`${API}/v1/forms`, { method: 'POST', headers, body: JSON.stringify({ name, config: live }) });
  expect(created.ok, `create form: ${created.status}`).toBe(true);
  const { id } = (await created.json()) as { id: string };
  const saved = await fetch(`${API}/v1/forms/${id}`, { method: 'PUT', headers, body: JSON.stringify({ config: draft }) });
  expect(saved.ok, `save draft: ${saved.status}`).toBe(true);
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: id }, answer: publishCard() }]);
}

for (const by of ['a tap', 'the keyboard'] as const) {
  test(`a change in question 5 is pictured on question 5, and ${by} opens the form there`, async ({ page, context }, info) => {
    await context.addCookies([{ name: 'quill_locale', value: 'es', domain: 'localhost', path: '/' }]);
    await changedForm(`Doce ${by} ${info.project.name}`, twelve({}), twelve({ type: 'slider', min: 1, max: 100, question: '¿Cuántas personas son?' }));
    const asked: string[] = [];
    page.on('request', (r) => r.url().endsWith('/api/dapti/stream') && asked.push(r.url()));
    await openHome(page);
    await send(page, 'Cambia la pregunta 5');

    const card = page.locator('[data-dcb-type="dcb-confirm"]').last();
    const thumbs = card.getByTestId('dapti-publish-thumb');
    await expect(thumbs.locator('figcaption')).toHaveText(['Publicado · Pregunta 5', 'Borrador · Pregunta 5']);
    await expect(thumbs.locator('.pf__question')).toHaveText(['Pregunta 5', '¿Cuántas personas son?']);
    await expect(card.getByTestId('dapti-publish-content')).toHaveText('Pregunta 5: cambia el tipo de respuesta');
    await expect(card.getByTestId('dapti-publish-count')).toHaveText('12 preguntas');
    await noSideScroll(page);

    const preview = page.getByTestId('dapti-preview');
    if (!isPhone(page)) {
      // Put aside: the card brings it back.
      await page.getByTestId('dapti-preview-close').click();
      await expect(preview).toHaveCount(0);
      // Closing it hands the focus to "Show preview" a frame later.
      await expect(page.getByTestId('dapti-preview-show')).toBeFocused();
    }
    // On the picture itself: the button that reaches over it takes the tap.
    if (by === 'a tap') await thumbs.last().locator('[role="img"]').click({ force: true });
    else {
      await card.getByTestId('dapti-publish-open').focus();
      await page.keyboard.press('Enter');
    }
    await expect(preview).toBeVisible();
    await expect(preview).toBeFocused();
    await expect(preview.getByTestId('preview-position')).toHaveText(/(Paso 5 de 12|5\/12)/);
    if (isPhone(page)) await expect(card).not.toBeInViewport();
    // The form opened and nothing was answered: the card still asks.
    expect(asked).toHaveLength(1);
    await expect(card).toHaveAttribute('data-confirm-state', 'open');
  });
}

const OPTIONS = ['Uno', 'Dos', 'Tres'].map((label, i) => ({ label, value: `v${i}` }));
/** Every question type (a few with a second layout) and what it is told by. */
const TYPES: Record<string, { step: Record<string, unknown>; mark: string }> = {
  text: { step: { type: 'text', placeholder: 'Escribe el nombre' }, mark: 'input[type="text"]' },
  name: { step: { type: 'name' }, mark: '.pf-name-fields' },
  email: { step: { type: 'email', placeholder: 'nombre@example.com' }, mark: 'input[type="email"]' },
  phone: { step: { type: 'phone' }, mark: 'input[type="tel"]' },
  url: { step: { type: 'url', placeholder: 'https://' }, mark: 'input[type="url"]' },
  dropdown: { step: { type: 'dropdown', options: OPTIONS }, mark: '.pf-dropdown' },
  'choice-one': { step: { type: 'multiple_choice', options: OPTIONS }, mark: '.pf-choice-list >> nth=2' },
  'choice-several': { step: { type: 'multiple_choice', selectionMode: 'multiple', options: OPTIONS }, mark: '.pf-choice-list >> nth=2' },
  'choice-cards': {
    step: { type: 'multiple_choice', optionLayout: 'cards', options: OPTIONS.map((o, i) => ({ ...o, icon: ['🚗', '🚙', '🛻'][i] })) },
    mark: '.pf-choice-icon >> nth=2',
  },
  slider: { step: { type: 'slider', min: 1, max: 100, default: 20 }, mark: '.pf-slider input[type="range"]' },
  textarea: { step: { type: 'textarea', placeholder: 'Escribe aquí' }, mark: 'textarea' },
  message: { step: { type: 'message', helper: 'Esto toma dos minutos.' }, mark: '.pf-message__body' },
  reveal: { step: { type: 'reveal', reveal: { enabled: true, headline: 'Preparamos tu resultado' } }, mark: '.pf-reveal__headline' },
  scheduler: { step: { type: 'scheduler', scheduler: { provider: 'calendly', url: 'https://calendly.com/example/cita' } }, mark: '.pf-pic__calendar' },
  file: { step: { type: 'file', allowedTypes: ['pdf'] }, mark: '.pf-upload' },
  checkbox: { step: { type: 'checkbox', question: 'Acepto la política de datos', required: true }, mark: 'input[type="checkbox"]' },
};

for (const [type, { step, mark }] of Object.entries(TYPES)) {
  test(`the card draws a question of type ${type} as the form does`, async ({ page, context }, info) => {
    await context.addCookies([{ name: 'quill_locale', value: 'es', domain: 'localhost', path: '/' }]);
    await changedForm(`Tipo ${type} ${info.project.name}`, twelve({ question: 'Antes' }), twelve({ question: `La de ${type}`, ...step }));
    await openHome(page);
    await send(page, 'Cambia la pregunta 5');
    const draft = page.locator('[data-dcb-type="dcb-confirm"]').last().locator('[data-testid="dapti-publish-thumb"][data-state="draft"]');
    await expect(draft.locator(mark)).toBeVisible();
    // Whole: nothing of it is cut by the picture's edge.
    const cut = await draft.locator('.pf__main').evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(cut).toBeLessThanOrEqual(1);
    await capture(page, `type-${type}-${isPhone(page) ? 'phone' : 'desktop'}`, 'dapti-publish-preview');
  });
}

const METRICS = [
  'Esta semana en tus forms:',
  '',
  '```dcb-metrics',
  'figures:',
  '  - value: "312"',
  '    label: "Respuestas"',
  '    delta: "+18%"',
  '  - value: "58%"',
  '    label: "Completan"',
  '    delta: "+12 vs. ayer"',
  '  - value: "44"',
  '    label: "Forms activos"',
  'bars:',
  '  - label: "Registro al evento"',
  '    value: "96"',
  '  - label: "Encuesta de satisfacción de clientes del segundo semestre con un nombre largo"',
  '    value: "71"',
  '  - label: "Cotización web"',
  '    value: "54"',
  '  - label: "Contacto general"',
  '    value: "38"',
  '  - label: "Lista de espera"',
  '    value: "21"',
  'note: "Top 5 de 85 forms. 41 sin respuestas esta semana."',
  'actions:',
  '  - label: "Ver los 10"',
  '    prompt: "Muéstrame los 10 forms con más respuestas esta semana"',
  '  - label: "Descargar CSV"',
  '    prompt: "Descarga en CSV el ranking de mis forms de esta semana"',
  '```',
].join('\n');

for (const theme of ['light', 'dark'] as const) {
  test(`figures and the ranking, and a button that sends its prompt (${theme})`, async ({ page, context }) => {
    await context.addCookies([
      { name: 'quill_theme', value: theme, domain: 'localhost', path: '/' },
      { name: 'quill_locale', value: 'es', domain: 'localhost', path: '/' },
    ]);
    await setTurns([{ answer: METRICS }, { answer: 'Estos son los 10.' }]);
    if (!isPhone(page)) await page.setViewportSize({ width: 1440, height: 900 });
    await openHome(page);
    await send(page, '¿Cómo les fue a mis forms esta semana?');
    const card = page.locator('[data-dcb-type="dcb-metrics"]');
    await expect(card.getByTestId('dapti-metrics-figures').locator('dd')).toHaveText(['312', '58%', '44']);
    await expect(card.getByTestId('dapti-metrics-bars').locator('li')).toHaveCount(5);
    // A delta never breaks after its sign ("+" on one line, "18%" on the next).
    const deltaLines = await card.getByText('+18%').evaluate((el) => el.getClientRects().length);
    expect(deltaLines).toBe(1);
    // A long delta wraps inside its figure, never past it.
    const spills = await card
      .getByTestId('dapti-metrics-figures')
      .locator(':scope > div')
      .evaluateAll((els) => els.map((el) => el.scrollWidth > el.clientWidth + 1));
    expect(spills).toEqual([false, false, false]);
    const widths = await card.locator('.bg-signal').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
    expect(widths[0]).toBeGreaterThan(widths[4]!);
    await noSideScroll(page);
    await capture(page, `metrics-${isPhone(page) ? 'phone-375' : 'desktop-1440'}-${theme}`, 'dapti-metrics');
    if (!isPhone(page)) {
      await page.setViewportSize({ width: 768, height: 1024 });
      await noSideScroll(page);
      await capture(page, `metrics-tablet-768-${theme}`, 'dapti-metrics');
    }
    // The button only asks: what it sends is the person's next message.
    await card.getByRole('button', { name: 'Ver los 10' }).click();
    await expect(page.getByTestId('dapti-user-message').last()).toContainText('Muéstrame los 10 forms con más respuestas esta semana');
    const requests = (await (await fetch(`${MOCK}/__requests`)).json()) as { path: string; body?: { question?: string } }[];
    const asked = requests.filter((r) => r.path.endsWith('/chat/stream')).map((r) => r.body?.question);
    expect(asked.at(-1)).toBe('Muéstrame los 10 forms con más respuestas esta semana');
  });
}

function responses(formId: string) {
  return [
    'Las 3 últimas respuestas de **Registro al evento** (hora del workspace, UTC):',
    '',
    '```dcb-responses',
    `form_id: "${formId}"`,
    'total: "48"',
    'rows:',
    '  - response_id: "resp_e2e_1"',
    '    name: "Laura Gómez"',
    '    time: "Hoy, 9:42 a. m."',
    '    score: "82"',
    '    q1: "Empresa"',
    '    a1: "Café del Parque"',
    '    q2: "¿Cuántas personas asistirán?"',
    '    a2: "3"',
    '    q3: "Comentarios"',
    '    a3: "Queremos mesa cerca del escenario si es posible, somos un grupo que llega temprano."',
    '  - response_id: "resp_e2e_2"',
    '    name: "Andrés Ruiz"',
    '    time: "Ayer, 6:15 p. m."',
    '    score: "64"',
    '    q1: "Empresa"',
    '    a1: "Ruiz Consultores"',
    '    q2: "¿Cuántas personas asistirán?"',
    '    a2: "1"',
    '  - response_id: "resp_e2e_3"',
    '    name: "Mariana Díaz"',
    '    time: "Ayer, 11:03 a. m."',
    '    score: "91"',
    '    q1: "Empresa"',
    '    a1: "Estudio Díaz"',
    '```',
  ].join('\n');
}

for (const theme of ['light', 'dark'] as const) {
  test(`responses as rows that open, linked to Submissions (${theme})`, async ({ page, context }) => {
    await context.addCookies([
      { name: 'quill_theme', value: theme, domain: 'localhost', path: '/' },
      { name: 'quill_locale', value: 'es', domain: 'localhost', path: '/' },
    ]);
    const formId = await createForm(`Respuestas e2e ${theme}`, { primaryColor: '#3DDC84', background: '#ffffff' });
    await setTurns([{ answer: responses(formId) }]);
    if (!isPhone(page)) await page.setViewportSize({ width: 1440, height: 900 });
    await openHome(page);
    await send(page, 'Muéstrame las últimas respuestas');
    const card = page.locator('[data-dcb-type="dcb-responses"]');
    const rows = card.getByTestId('dapti-response-row');
    await expect(rows).toHaveCount(3);
    expect(await rows.evaluateAll((els) => els.map((el) => (el as HTMLDetailsElement).open))).toEqual([true, false, false]);
    await expect(rows.first().getByText('¿Cuántas personas asistirán?')).toBeVisible();
    await expect(rows.first().getByTestId('dapti-response-open')).toHaveAttribute('href', `/admin/forms/${formId}/submissions?response=resp_e2e_1`);
    // A row opens with a tap on it, at least 44 px tall.
    const summary = rows.nth(1).locator('summary');
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await summary.click();
    await expect(rows.nth(1)).toHaveJSProperty('open', true);
    await expect(card.getByTestId('dapti-responses-count')).toHaveText('3 de 48 respuestas');
    await expect(card.getByTestId('dapti-responses-all')).toHaveAttribute('href', `/admin/forms/${formId}/submissions`);
    await noSideScroll(page);
    await capture(page, `responses-${isPhone(page) ? 'phone-375' : 'desktop-1440'}-${theme}`, 'dapti-responses');
    if (!isPhone(page)) {
      await page.setViewportSize({ width: 768, height: 1024 });
      await noSideScroll(page);
      await capture(page, `responses-tablet-768-${theme}`, 'dapti-responses');
    }
    await card.getByTestId('dapti-responses-all').click();
    await expect(page).toHaveURL(new RegExp(`/admin/forms/${formId}/submissions$`));
  });
}
