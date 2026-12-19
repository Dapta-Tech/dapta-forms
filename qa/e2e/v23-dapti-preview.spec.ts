import { test, expect, type Page } from '@playwright/test';

/**
 * Around the chat with Dapti on the home, end to end, against the stand-in in
 * qa/dapti-preview-mock.mjs (booted by qa/dev-dapti-preview.sh), on a desktop
 * and on a 375 px phone (qa/playwright.dapti-preview.config.ts):
 *
 *  - each dForms write Dapti makes shows in the live preview, and the next one
 *    updates the same preview document, without reloading it;
 *  - on a phone a turn keeps the tab the person is on: from Chat, a dot on the Preview tab says
 *    the form changed (no sheet opens on its own), and when Dapti asks
 *    something a dot on Chat and a bar on Preview say so;
 *  - the preview draws the draft right after a write, labeled "Unpublished
 *    draft", and the live form once published; a turn about one form opens
 *    it, a list-type question opens nothing, and a form the person closed is
 *    never reopened on its own;
 *  - on a phone the composer is docked to the bottom of the screen from the
 *    first load, while the page scrolls and in the Preview tab, with the
 *    referral strip and the integrations banner on (qa/dev-dapti-preview.sh);
 *  - every control a thumb taps on the home measures at least 44x44;
 *  - on a desktop, a confirm card that ends a turn scrolls fully into view;
 *  - on a phone the preview draws the form at its real size (no address bar,
 *    no bezel, scale 1) with 44 px controls and the short "n/total" position;
 *  - a write that adds a step opens the preview on it, phone and desktop;
 *  - "Open in the builder" opens the editor on the fresh draft;
 *  - the history lists only conversations born in dForms, and opening one
 *    resumes it;
 *  - a notification change opens no preview, and a turn about a folder or a
 *    link page puts the preview aside until the person brings it back;
 *  - on a 1280x800 desktop a reply with a table reads whole, with the
 *    composer on screen, without scrolling the page.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
// The API of this instance: its local sign-in acts as the seeded workspace.
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;

interface Turn {
  tool?: string;
  input?: Record<string, unknown>;
  output?: string;
  answer?: string;
  /** The turn's counter event, as Dapti sends it. */
  usage?: Record<string, unknown>;
  /** Extra keys of the final answer (files, reports). */
  final?: Record<string, unknown>;
}

/** An answer that ends on a question Dapti waits for, as in the publish step of a phone session. */
const PUBLISH_SELECT =
  'Agregué la pregunta de talla como borrador.\n\n```dcb-select\nquestion: ¿Publicamos el cambio?\noptions:\n  - label: Publicar ahora\n  - label: Dejar en borrador\n```';
const CONFIRM_CREATE =
  'Este es el form que voy a crear.\n\n```dcb-confirm\ntitle: Crear QA Uno\ndescription: Un formulario de contacto con nombre, correo y mensaje.\nfields:\n  - label: Plantilla\n    value: Formulario de contacto\n  - label: Preguntas\n    value: "3"\nconfirm: Crear formulario\ncancel: Cancelar\n```';

/** The box is fully on screen (with a pixel of rounding). */
async function inViewport(page: Page, testId: string) {
  const box = (await page.getByTestId(testId).boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box, testId).not.toBeNull();
  expect(box.y, `${testId} top`).toBeGreaterThanOrEqual(-1);
  expect(box.y + box.height, `${testId} bottom`).toBeLessThanOrEqual(viewport.height + 1);
}

async function setTurns(turns: Turn[]) {
  await fetch(`${MOCK}/__turns`, { method: 'POST', body: JSON.stringify(turns) });
}

function config(question: string | string[]) {
  const questions = Array.isArray(question) ? question : [question];
  return { version: 1, steps: questions.map((q, i) => ({ key: `q${i + 1}`, type: 'text', question: q })) };
}

async function createForm(name: string, question: string | string[]): Promise<string> {
  const res = await fetch(`${API}/v1/forms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, config: config(question) }),
  });
  expect(res.ok, `create form: ${res.status}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function saveDraft(id: string, question: string | string[]) {
  const res = await fetch(`${API}/v1/forms/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: config(question) }),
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
  // Typed before the page hydrates, the text is in the box but not in the
  // chat's state, and Send stays off: type it again until Send takes it.
  await expect(async () => {
    await page.getByTestId('dapti-input').fill(text);
    await expect(page.getByTestId('dapti-send')).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;

// The web answers before the API it starts beside it is listening, and the
// first test talks to the API directly: wait for it once.
test.beforeAll(async () => {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const up = await fetch(`${API}/health`).then((r) => r.ok, () => false);
    if (up) break;
    if (Date.now() > deadline) throw new Error(`the API at ${API} did not come up`);
    await new Promise((r) => setTimeout(r, 500));
  }
  // The integrations announcement stays on as a banner (qa/dev-dapti-preview.sh);
  // its pop-up, closed once, does not cover the page in every test.
  await fetch(`${API}/v1/me/announcements/integrations-2026-11`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event: 'dismissed' }),
  });
});

test.beforeEach(async () => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
});

test('each write shows in the preview without reloading it, and the builder opens the fresh draft', async ({ page }) => {
  const formId = await createForm('Leads e2e', 'Primera pregunta');
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo, agregué la pregunta.' },
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo, la cambié.' },
  ]);
  await openHome(page);
  await expect(page.getByTestId('dapti-preview')).toHaveCount(0);

  await send(page, 'Agrega una pregunta');
  const preview = page.getByTestId('dapti-preview');
  if (isPhone(page)) {
    // The answer stays in sight: Preview says the form changed, no sheet opens.
    await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'chat');
    await expect(page.getByTestId('dapti-preview-dot')).toBeVisible();
    await page.getByTestId('dapti-tab-preview').click();
  }
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('data-form-id', formId);
  if (isPhone(page)) {
    await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'preview');
    await expect(page.getByTestId('dapti-preview-dot')).toHaveCount(0);
    // The conversation is out of sight; the composer stays docked on Preview.
    await expect(page.getByTestId('dapti-log')).toBeHidden();
    await expect(page.getByTestId('dapti-input')).toBeVisible();
    await inViewport(page, 'dapti-input');
  } else {
    // Beside the chat.
    const chatBox = (await page.getByTestId('dapti-chat').boundingBox())!;
    const previewBox = (await preview.boundingBox())!;
    expect(previewBox.x).toBeGreaterThan(chatBox.x + chatBox.width - 1);
  }
  const frame = page.frameLocator('[data-testid="preview-iframe"]');
  await expect(frame.getByText('Primera pregunta')).toBeVisible();

  // Mark the preview document: a reload would lose the mark.
  const iframe = page.locator('[data-testid="preview-iframe"]');
  await iframe.evaluate((el: HTMLIFrameElement) => {
    (el.contentWindow as unknown as { __e2eMark: number }).__e2eMark = 42;
  });

  // Dapti writes again (here, the test plays its part and saves the draft).
  await saveDraft(formId, 'Pregunta cambiada por Dapti');
  if (isPhone(page)) {
    await page.getByTestId('dapti-tab-chat').click();
    // With the tabs on top, the composer still ends inside the screen.
    const input = (await page.getByTestId('dapti-input').boundingBox())!;
    expect(input.y + input.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  }
  await send(page, 'Cambia la pregunta');
  if (isPhone(page)) {
    await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'chat');
    await page.getByTestId('dapti-tab-preview').click();
  }
  await expect(frame.getByText('Pregunta cambiada por Dapti')).toBeVisible();
  const mark = await iframe.evaluate((el: HTMLIFrameElement) => (el.contentWindow as unknown as { __e2eMark?: number }).__e2eMark);
  expect(mark).toBe(42);

  // "Open in the builder" opens the editor on the draft Dapti just wrote.
  const open = page.getByTestId('dapti-open-builder');
  await expect(open).toHaveAttribute('href', `/admin/forms/${formId}/edit`);
  await open.click();
  await page.waitForURL(`**/admin/forms/${formId}/edit`);
  // The editor holds the draft (on a phone the question list starts folded, so
  // the text is in the page without being on screen).
  await expect(page.getByText('Pregunta cambiada por Dapti').first()).toBeAttached({ timeout: 15_000 });
  await expect(page.getByText('Primera pregunta')).toHaveCount(0);
});

test("the browser's back and forward walk between Chat and Preview, after a turn and a reload too", async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  const id = await createForm('QA Atras', 'Nombre');
  const write = { tool: 'dforms_update_form', input: { form_id: id }, output: JSON.stringify({ id }) };
  // The second answer takes long enough to open Preview while it runs.
  await setTurns([write, { ...write, answer: 'Cambié el título. '.repeat(40) }]);
  await openHome(page);
  await send(page, 'Cambia el título');
  const home = page.getByTestId('dapti-home');
  await page.getByTestId('dapti-input').fill('Otra vez');
  await page.getByTestId('dapti-send').click();
  await page.getByTestId('dapti-tab-preview').click();
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  // The page is read again after the write: its entry is still the preview's.
  await page.waitForTimeout(1_500);
  await expect(home).toHaveAttribute('data-tab', 'preview');
  expect(await page.evaluate(() => Boolean(history.state?.daptiPreview))).toBe(true);

  await page.evaluate(() => history.back());
  await expect(home).toHaveAttribute('data-tab', 'chat');
  await page.evaluate(() => history.forward());
  await expect(home).toHaveAttribute('data-tab', 'preview');

  // Loaded again on Preview, the home leaves that entry: one back leaves the home.
  await page.reload();
  await expect(home).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(history.state?.daptiPreview))).toBe(false);
  await page.evaluate(() => history.back());
  await page.waitForURL((url) => !url.pathname.startsWith('/admin'));
});

test('on a phone the composer is docked at the bottom of the screen, from the first load and while the page scrolls', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  await setTurns([{ answer: 'Hola, ¿qué armamos?' }, { answer: 'Claro.' }, { answer: 'Listo.' }]);
  await openHome(page);
  const viewport = page.viewportSize()!;
  const atBottom = async () => {
    const input = (await page.getByTestId('dapti-input').boundingBox())!;
    expect(input.y + input.height).toBeGreaterThan(viewport.height - 120);
    expect(input.y + input.height).toBeLessThanOrEqual(viewport.height);
  };
  // The referral strip is on, as in a real workspace; the composer is on
  // screen anyway, before any message.
  await expect(page.getByTestId('dapti-dock')).toBeVisible();
  await atBottom();
  // On a phone the home is the chat alone: no start cards or recent list.
  await expect(page.getByTestId('dapti-start')).toHaveCount(0);

  await send(page, 'Hola');
  await send(page, '¿Qué puedes hacer?');
  await send(page, 'Gracias');
  await atBottom();
  // The page scrolls under it: the composer stays.
  await page.evaluate(() => window.scrollTo(0, 0));
  await atBottom();
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await atBottom();
  // The last answer is not under the composer.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByTestId('dapti-home').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const last = (await page.getByTestId('dapti-assistant-message').last().boundingBox())!;
  const dock = (await page.getByTestId('dapti-dock').boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual(dock.y + 1);
  // No horizontal scroll at 375 px.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

// The dock is on below 768 px, and `sm` (640 px) changes the page padding:
// a phone, a phone on its side and a small tablet each keep the end of the
// home above the docked composer.
for (const width of [375, 700]) {
  test(`at ${width} px the end of the home scrolls clear of the docked composer`, async ({ page }) => {
    test.skip(!isPhone(page), 'phone layout');
    await page.setViewportSize({ width, height: 812 });
    await openHome(page);
    const dock = page.getByTestId('dapti-dock');
    await expect(dock).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    // The last thing the home draws (the spacer the dock leaves is not content).
    const end = page.getByTestId('admin-home').locator(':scope > :not([aria-hidden="true"])').last();
    const endBox = (await end.boundingBox())!;
    const dockBox = (await dock.boundingBox())!;
    expect(endBox.y + endBox.height, 'end of the home').toBeLessThanOrEqual(dockBox.y + 1);
  });
}

test('on a phone a turn that asks something ends on Chat, and Preview says Dapti is waiting', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  const formId = await createForm('Evento S8 e2e', ['¿Cuál es tu nombre?']);
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: PUBLISH_SELECT },
    { tool: 'dforms_publish_form', input: { form_id: formId }, answer: 'Publicado.' },
  ]);
  await openHome(page);
  await send(page, 'agrega una pregunta de talla de camiseta');
  const home = page.getByTestId('dapti-home');
  await expect(home).toHaveAttribute('data-tab', 'chat');
  // The question, with its options, is on screen above the composer.
  const select = page.locator('[data-dcb-type="dcb-select"]').last();
  await expect(select).toBeVisible();
  const box = (await select.boundingBox())!;
  const dock = (await page.getByTestId('dapti-dock').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(dock.y + 1);

  // Preview before answering: a dot on Chat and a bar with "Go to chat".
  await page.getByTestId('dapti-tab-preview').click();
  await expect(page.getByTestId('dapti-waiting-dot')).toBeVisible();
  await expect(page.getByTestId('dapti-waiting-bar')).toBeVisible();
  await page.getByTestId('dapti-waiting-go').click();
  await expect(home).toHaveAttribute('data-tab', 'chat');

  // Answered from the card: the dot and the bar go, and the change shows.
  await select.getByRole('button', { name: /Publicar ahora/ }).click();
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(home).toHaveAttribute('data-tab', 'chat');
  await expect(page.getByTestId('dapti-preview-dot')).toBeVisible();
  await expect(page.getByTestId('dapti-waiting-dot')).toHaveCount(0);
  await expect(page.getByTestId('dapti-waiting-bar')).toHaveCount(0);
});

test('on a phone a message sent from Preview goes to the same conversation and shows Dapti working', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  const formId = await createForm('Preview chat e2e', ['¿Cuál es tu nombre?']);
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' },
    { answer: 'Te cuento: el form tiene una pregunta.' },
  ]);
  await openHome(page);
  await send(page, 'Arma el form');
  await page.getByTestId('dapti-tab-preview').click();
  await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'preview');
  await page.getByTestId('dapti-input').fill('¿Cuántas preguntas tiene?');
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'chat');
  await expect(page.getByTestId('dapti-assistant-message').last()).toContainText('el form tiene una pregunta', { timeout: 15_000 });
  const seen = (await (await fetch(`${MOCK}/__requests`)).json()) as { path: string; body?: { conversation_id?: string | null } }[];
  const posts = seen.filter((r) => r.path.endsWith('/chat/stream'));
  expect(posts).toHaveLength(2);
  expect(posts[1]!.body?.conversation_id).toBeTruthy();
  expect(posts[1]!.body?.conversation_id).toBe(posts[0]!.body?.conversation_id ?? posts[1]!.body?.conversation_id);
});

test('on a phone every control of the Dapti home is at least 44x44', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  const formId = await createForm('Toques e2e', ['¿Cuál es tu nombre?']);
  await setTurns([
    {
      tool: 'dforms_update_form',
      input: { form_id: formId },
      answer: 'Listo.',
      usage: { mode: 'credits', free_used: 25, free_limit: 25, balance: 6840 },
    },
  ]);
  await openHome(page);
  // The first paint is the wide layout until the page knows it is a phone;
  // the suggestions move into the chat then. Measure the phone's.
  await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-dapti-phone', 'true');
  const suggestions = page.locator('[data-testid="dapti-suggestions"] button');
  expect(await suggestions.count()).toBeGreaterThan(0);
  for (const chip of await suggestions.all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await send(page, 'Arma el form');
  for (const id of ['dapti-tab-chat', 'dapti-tab-preview', 'dapti-history-toggle', 'dapti-new-chat', 'dapti-usage-info']) {
    const control = (await page.getByTestId(id).boundingBox())!;
    expect(control.height, `${id} height`).toBeGreaterThanOrEqual(44);
    if (id === 'dapti-usage-info') expect(control.width, `${id} width`).toBeGreaterThanOrEqual(44);
  }
});

test('on a desktop the confirm card that ends a turn is fully in view with its buttons', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 760 });
  await setTurns([{ answer: 'Hola.' }, { answer: 'Claro.' }, { answer: CONFIRM_CREATE }]);
  await openHome(page);
  await send(page, 'Hola');
  await send(page, 'Quiero un form');
  await send(page, 'crea un form QA Uno');
  const card = page.locator('[data-dcb-type="dcb-confirm"]').last();
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Crear formulario' })).toBeInViewport({ ratio: 1 });
  await expect(card.getByRole('button', { name: 'Cancelar' })).toBeInViewport({ ratio: 1 });
  const box = (await card.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(760 + 1);
  // The desktop keeps its dock-free layout.
  await expect(page.getByTestId('dapti-dock')).toHaveCount(0);
});

test('on a phone the preview draws the form at its real size, with 44 px controls', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  const formId = await createForm('Talla e2e', ['¿Cuál es tu nombre completo?', '¿Cuál es tu correo?']);
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' }]);
  await openHome(page);
  await send(page, 'Arma el form');
  await page.getByTestId('dapti-tab-preview').click();
  await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'preview');

  const iframe = page.getByTestId('preview-iframe');
  const frame = page.frameLocator('[data-testid="preview-iframe"]');
  await expect(frame.getByText('¿Cuál es tu nombre completo?')).toBeVisible();

  // The form fills the panel at scale 1: no bezel, no address bar, no phone inside the phone.
  const stage = (await iframe.locator('xpath=../..').boundingBox())!;
  const box = (await iframe.boundingBox())!;
  expect(Math.abs(box.width - stage.width)).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThan(280);
  const transform = await iframe.evaluate((el) => getComputedStyle(el).transform);
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(transform);
  await expect(page.getByTestId('preview-copy-link')).toHaveCount(0);
  await expect(page.getByTestId('preview-device-mobile')).toHaveCount(0);
  // The input reads at a respondent's size.
  const fontSize = await frame.locator('input, textarea').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);

  // The position reads in full.
  const position = page.getByTestId('preview-position');
  await expect(position).toHaveText('1/2');
  expect(await position.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByTestId('preview-next').click();
  await expect(position).toHaveText('2/2');
  await expect(frame.getByText('¿Cuál es tu correo?')).toBeVisible();

  // The header is one row: every icon of it is the bar's 44 px tall and 32 px
  // wide (three icons, the pager and More beside the name on a 375 px phone).
  const row = (await page.getByTestId('dapti-preview-bar').boundingBox())!;
  for (const id of ['preview-prev', 'preview-next', 'dapti-preview-copy-link', 'dapti-preview-open', 'dapti-open-builder', 'dapti-preview-more']) {
    const control = (await page.getByTestId(id).boundingBox())!;
    expect(control.width, `${id} width`).toBeGreaterThanOrEqual(32);
    expect(control.height, `${id} height`).toBeGreaterThanOrEqual(44);
    expect(Math.abs(control.y + control.height / 2 - (row.y + row.height / 2)), `${id} on the row`).toBeLessThanOrEqual(1);
  }
  // Restart and the note that nothing is submitted sit in More, as full rows.
  await page.getByTestId('dapti-preview-more').click();
  for (const id of ['preview-restart', 'dapti-preview-close']) {
    const item = (await page.getByTestId(id).boundingBox())!;
    expect(item.height, `${id} height`).toBeGreaterThanOrEqual(44);
    expect(item.width, `${id} width`).toBeGreaterThanOrEqual(150);
  }
  await expect(page.getByTestId('preview-inert')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dapti-preview-menu')).toHaveCount(0);
  await expect(page.getByTestId('dapti-preview-open')).toHaveAttribute('href', /\/f\//);
  // Opened from the keyboard, More puts focus on its first row.
  await page.getByTestId('dapti-preview-more').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('preview-restart')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dapti-preview-more')).toBeFocused();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  // On a 360 px phone Copy link and Open fold into More, so the name keeps room.
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: size.height });
  await expect(page.getByTestId('dapti-preview-copy-link')).toBeHidden();
  await page.getByTestId('dapti-preview-more').click();
  await expect(page.getByTestId('dapti-preview-menu-copy-link')).toBeVisible();
  await page.keyboard.press('Escape');
  const name = (await page.getByTestId('dapti-preview-name').boundingBox())!;
  expect(name.width, 'room for the name at 360 px').toBeGreaterThanOrEqual(80);
  await page.setViewportSize(size);
});

test('a write that adds a step opens the preview on it', async ({ page }) => {
  const formId = await createForm('Evento e2e', ['¿Cuál es tu nombre completo?', '¿Cuál es tu correo?']);
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' },
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Agregué la talla.' },
  ]);
  await openHome(page);
  await send(page, 'Arma el form');
  if (isPhone(page)) await page.getByTestId('dapti-tab-preview').click();
  const position = page.getByTestId('preview-position');
  // A first read starts on the first step, as always.
  await expect(position).toHaveText(isPhone(page) ? '1/2' : /1\D+2$/);
  if (!isPhone(page)) {
    // The desktop keeps its framed preview.
    await expect(page.getByTestId('preview-device-mobile')).toBeVisible();
    await expect(page.getByTestId('preview-copy-link')).toBeVisible();
  }

  await saveDraft(formId, ['¿Cuál es tu nombre completo?', '¿Cuál es tu correo?', '¿Cuál es tu talla de camiseta?']);
  if (isPhone(page)) await page.getByTestId('dapti-tab-chat').click();
  await send(page, 'Agrega una pregunta de talla de camiseta');
  if (isPhone(page)) await page.getByTestId('dapti-tab-preview').click();
  await expect(position).toHaveText(isPhone(page) ? '3/3' : /3\D+3$/);
  await expect(page.frameLocator('[data-testid="preview-iframe"]').getByText('¿Cuál es tu talla de camiseta?')).toBeVisible();
});

test('the history lists only dForms conversations and opening one resumes it', async ({ page }) => {
  const formId = await createForm('Encuesta e2e', 'Pregunta de la encuesta');
  await fetch(`${MOCK}/__conversations`, {
    method: 'POST',
    body: JSON.stringify({
      list: [
        { conversation_id: 'c-dforms', title: 'Form de leads', updated_at: '2026-12-01T15:00:00Z', agent_type: 'dapti', message_count: 2, channel: 'dforms' },
        { conversation_id: 'c-web', title: 'Agente de voz', updated_at: '2026-11-30T15:00:00Z', agent_type: 'dapti', message_count: 12, channel: 'web' },
      ],
      detail: {
        'c-dforms': [
          { id: 'm1', role: 'user', content: 'Crea una encuesta' },
          { id: 'm2', role: 'assistant', content: `Listo.\n\n\`\`\`dcb-card\ntitle: Encuesta e2e\nlink: /admin/forms/${formId}/edit\nlink_label: Abrir\n\`\`\`` },
        ],
        'c-web': [{ id: 'w1', role: 'user', content: 'Llama a mis leads' }],
      },
    }),
  });
  await setTurns([{ answer: 'Seguimos.' }]);
  await openHome(page);

  await page.getByTestId('dapti-history-toggle').click();
  const rows = page.getByTestId('dapti-history-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Form de leads');
  await expect(page.getByTestId('dapti-history')).not.toContainText('Agente de voz');

  await rows.first().click();
  await expect(page.getByTestId('dapti-user-message').first()).toContainText('Crea una encuesta');
  if (isPhone(page)) await page.getByTestId('dapti-tab-preview').click();
  await expect(page.getByTestId('dapti-preview')).toHaveAttribute('data-form-id', formId);
  await expect(page.frameLocator('[data-testid="preview-iframe"]').getByText('Pregunta de la encuesta')).toBeVisible();

  // The next message continues that conversation, and a conversation from
  // Dapta's own app cannot be opened from here even by its id.
  if (isPhone(page)) await page.getByTestId('dapti-tab-chat').click();
  await send(page, 'Sigue');
  const seen = (await (await fetch(`${MOCK}/__requests`)).json()) as {
    method: string;
    path: string;
    query: string;
    body?: { conversation_id?: string | null };
  }[];
  expect(seen.filter((r) => r.path.endsWith('/chat/stream')).at(-1)?.body?.conversation_id).toBe('c-dforms');
  expect(seen.some((r) => r.path.endsWith('/conversations') && r.query === '?surface=dforms')).toBe(true);
  expect(seen.some((r) => r.path.endsWith('/conversations') && r.query !== '?surface=dforms')).toBe(false);
  const web = await page.request.get('/api/dapti/conversations/c-web');
  expect(web.status()).toBe(404);
});

test('a notification change leaves the layout as it was: no preview opens', async ({ page }) => {
  const formId = await createForm('Avisos e2e', 'Pregunta');
  await setTurns([
    { tool: 'dforms_update_form_notification', input: { form_id: formId, enabled: false }, answer: 'Listo, apagué el correo de nuevas respuestas.' },
  ]);
  await openHome(page);
  await send(page, 'Apaga su correo de nuevas respuestas');
  await expect(page.getByTestId('dapti-preview')).toHaveCount(0);
  await expect(page.getByTestId('dapti-tabs')).toHaveCount(0);
  await expect(page.getByTestId('dapti-home')).not.toHaveAttribute('data-tab', /./);
  // The chat keeps the whole panel: nothing opens beside it.
  const chat = (await page.getByTestId('dapti-chat').boundingBox())!;
  const panels = (await page.getByTestId('dapti-panels').boundingBox())!;
  expect(Math.abs(chat.width - panels.width)).toBeLessThanOrEqual(1);
});

test('a turn about a folder or a link page puts the preview aside, and "Show the form" brings it back', async ({ page }) => {
  const formId = await createForm('Carpetas e2e', 'Pregunta de carpetas');
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' },
    { tool: 'dforms_delete_folder', input: { folder_id: 'fld_e2e' }, answer: 'Borré la carpeta.' },
  ]);
  await openHome(page);
  await send(page, 'Arma el form');
  if (isPhone(page)) await page.getByTestId('dapti-tab-chat').click();
  else await expect(page.getByTestId('dapti-preview')).toHaveAttribute('data-form-id', formId);

  await send(page, 'Borra la carpeta vieja');
  await expect(page.getByTestId('dapti-preview')).toHaveCount(0);
  await expect(page.getByTestId('dapti-tabs')).toHaveCount(0);
  const show = page.getByTestId('dapti-preview-show');
  await expect(show).toBeVisible();
  if (isPhone(page)) expect((await show.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // From `md` up the label shows beside the icon (a phone gets the icon alone).
  else expect((await show.boundingBox())!.width).toBeGreaterThan(80);

  await show.click();
  await expect(page.getByTestId('dapti-preview')).toHaveAttribute('data-form-id', formId);
  await expect(page.frameLocator('[data-testid="preview-iframe"]').getByText('Pregunta de carpetas')).toBeVisible();
  if (isPhone(page)) await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'preview');
});

// The chat's buttons, up to three. On a phone they sit in the dashboard's top
// bar beside the title, as icons with their names kept for screen readers, so
// they fit at 375 px in either language, labels never wrap out of their
// pills, and there is no second row above the chat.
const ACTION_NAMES = {
  en: ['Show the form', 'Conversations', 'New conversation'],
  es: ['Ver el form', 'Conversaciones', 'Nueva conversación'],
} as const;
for (const locale of ['en', 'es'] as const) {
  test(`at 375 px the top bar holds the chat's buttons with "Show the form" in it (${locale})`, async ({ page, context }) => {
    test.skip(!isPhone(page), 'phone layout');
    await context.addCookies([{ name: 'quill_locale', value: locale, domain: 'localhost', path: '/' }]);
    const formId = await createForm(`Fila ${locale} e2e`, 'Pregunta de la fila');
    await setTurns([
      { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' },
      { tool: 'dforms_delete_folder', input: { folder_id: 'fld_e2e' }, answer: 'Borré la carpeta.' },
    ]);
    await openHome(page);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await send(page, 'Arma el form');
    await page.getByTestId('dapti-tab-chat').click();
    await send(page, 'Borra la carpeta vieja');
    await expect(page.getByTestId('dapti-preview-show')).toBeVisible();

    const row = page.getByTestId('dapti-actions');
    // In the top bar, and only there.
    await expect(page.locator('header #admin-top-bar-actions [data-testid="dapti-actions"]')).toHaveCount(1);
    await expect(row).toHaveCount(1);
    const buttons = row.getByRole('button');
    await expect(buttons).toHaveCount(3);
    for (const [i, name] of ACTION_NAMES[locale].entries()) await expect(buttons.nth(i)).toHaveAccessibleName(name);

    const width = page.viewportSize()!.width;
    for (const button of await buttons.all()) {
      const box = (await button.boundingBox())!;
      const name = (await button.getAttribute('data-testid')) ?? 'button';
      expect(box.x, `${name} left`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} right`).toBeLessThanOrEqual(width);
      expect(box.width, `${name} width`).toBeGreaterThanOrEqual(44);
      expect(box.height, `${name} height`).toBeGreaterThanOrEqual(44);
      const fit = await button.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth }));
      expect(fit.sh, `${name} content height`).toBeLessThanOrEqual(fit.ch);
      expect(fit.sw, `${name} content width`).toBeLessThanOrEqual(fit.cw);
    }
    // One line of 44 px buttons, inside the 61 px top bar.
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(45);
    expect((await page.locator('header').first().boundingBox())!.height).toBeLessThanOrEqual(62);
  });
}

test('on a desktop a conversation fills the window and the page never scrolls', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1280, height: 800 });
  await setTurns([{ answer: 'Hola, ¿qué revisamos?' }, { answer: 'Sigo aquí.' }]);
  await openHome(page);
  await send(page, 'Hola');
  // The chat is the page: its panel reaches the bottom of the window and
  // the document is exactly one screen tall (once the rail has folded).
  await expect.poll(async () => (await page.getByTestId('rail-toggle').locator('xpath=ancestor::aside').boundingBox())!.width).toBe(64);
  const panels = (await page.getByTestId('dapti-panels').boundingBox())!;
  expect(panels.y + panels.height).toBeGreaterThan(760);
  expect(panels.y + panels.height).toBeLessThanOrEqual(800);
  const doc = () => page.evaluate(() => ({ h: document.documentElement.scrollHeight, y: window.scrollY }));
  await expect.poll(doc).toEqual({ h: 800, y: 0 });
  await expect(page.getByTestId('dapti-input')).toBeInViewport({ ratio: 1 });
  await send(page, 'Y ahora');
  await expect.poll(doc).toEqual({ h: 800, y: 0 });
});

test('on a 1280x800 desktop a reply with a 5 row table reads whole without scrolling the page', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1280, height: 800 });
  const rows = ['Ana', 'Beto', 'Carla', 'Dani', 'Eva'].map((name, i) => `| ${name} | ${name.toLowerCase()}@example.com | ${i + 6} |`);
  const table = ['Estas son las 5 respuestas más recientes:', '', '| Nombre | Correo | Puntaje |', '| --- | --- | --- |', ...rows].join('\n');
  await setTurns([{ answer: 'Hola, ¿qué revisamos?' }, { answer: table }]);
  await openHome(page);
  // The start banners sit under the empty chat, as in a real workspace.
  await expect(page.getByTestId('home-announcement-banner')).toBeAttached();
  await send(page, 'Hola');
  await send(page, 'Muéstrame las últimas 5 respuestas');
  const reply = page.getByTestId('dapti-assistant-message').last();
  await expect(reply.locator('table')).toBeVisible();
  await expect(reply.locator('tr')).toHaveCount(6);
  // The whole table and the composer are on screen as the turn ends.
  await expect(reply.locator('table')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('dapti-input')).toBeInViewport({ ratio: 1 });
  // The chat is the window's height, not a short box inside a scrolling page.
  const log = (await page.getByTestId('dapti-log').boundingBox())!;
  expect(log.height).toBeGreaterThan(400);
  const panel = (await page.getByTestId('dapti-panels').boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(0);
  expect(panel.y + panel.height).toBeLessThanOrEqual(800 + 1);
});

for (const width of [768, 900]) {
test(`on a ${width} px tablet a conversation with the preview splits the screen beside the folded rail`, async ({ page }) => {
  test.skip(isPhone(page), 'tablet layout');
  await page.setViewportSize({ width, height: 1000 });
  const formId = await createForm(`Tableta ${width} e2e`, 'Pregunta de tableta');
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' }]);
  await openHome(page);
  await send(page, 'Arma el form');
  await expect(page.getByTestId('dapti-preview')).toHaveAttribute('data-form-id', formId);
  const rail = page.getByTestId('rail-toggle').locator('xpath=ancestor::aside');
  await expect.poll(async () => (await rail.boundingBox())!.width).toBe(64);
  const chat = (await page.getByTestId('dapti-chat').boundingBox())!;
  const preview = (await page.getByTestId('dapti-preview').boundingBox())!;
  expect(chat.width).toBeGreaterThan(300);
  expect(preview.width).toBeGreaterThan(300);
  expect(preview.x).toBeGreaterThanOrEqual(chat.x + chat.width);
  expect(preview.x + preview.width).toBeLessThanOrEqual(width);
  await expect
    .poll(() => page.evaluate(() => ({ h: document.documentElement.scrollHeight, x: document.documentElement.scrollWidth })))
    .toEqual({ h: 1000, x: width });
});
}

// The full-screen home, held to the document: from `md` up the page never
// scrolls in a conversation (only the messages do, under a bar pinned at the
// top), the rail rests folded in every way into a conversation and comes back
// on the way out, the first paint of a home with a conversation is that
// conversation, and "New conversation" moves nothing.

const railWidth = (page: Page) =>
  page.getByTestId('rail-toggle').locator('xpath=ancestor::aside').evaluate((el) => Math.round(el.getBoundingClientRect().width));
const docState = (page: Page) =>
  page.evaluate(() => ({
    scrollY: Math.round(window.scrollY),
    tall: document.scrollingElement!.scrollHeight - window.innerHeight,
  }));

async function conversationWithPreview(page: Page, extraTurns = 0) {
  const formId = await createForm('Pantalla completa e2e', ['Una', 'Dos', 'Tres', 'Cuatro', 'Cinco']);
  const long = Array.from({ length: 14 }, (_, i) => `- Punto ${i + 1} de la respuesta, con texto suficiente para ocupar una línea entera.`).join('\n');
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: `Listo, armé el form.\n\n${long}` },
    ...Array.from({ length: extraTurns }, () => ({ answer: long })),
  ]);
  await openHome(page);
  await send(page, 'Arma el form');
  for (let i = 0; i < extraTurns; i++) await send(page, `Y luego ${i + 1}`);
  await expect(page.getByTestId('dapti-preview')).toHaveAttribute('data-form-id', formId);
}

for (const size of [
  { width: 1440, height: 900 },
  { width: 1280, height: 600 },
]) {
  test(`at ${size.width}x${size.height} the page never scrolls in a conversation with the preview, only the messages do`, async ({ page }) => {
    test.skip(isPhone(page), 'desktop layout');
    await page.setViewportSize(size);
    await conversationWithPreview(page, 2);
    await expect.poll(() => railWidth(page)).toBe(64);
    const bar = page.getByTestId('dapti-actions');
    await expect(bar).toHaveAttribute('data-bar', 'true');
    const barTop = (await bar.boundingBox())!.y;
    // Wheel over the messages, the preview and the bar, then try the keyboard.
    for (const target of ['dapti-log', 'dapti-preview', 'dapti-actions']) {
      const box = (await page.getByTestId(target).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 20));
      await page.mouse.wheel(0, 4000);
    }
    await page.keyboard.press('End');
    await page.evaluate(() => window.scrollTo(0, 99999));
    await expect.poll(() => docState(page)).toEqual({ scrollY: 0, tall: 0 });
    expect((await bar.boundingBox())!.y).toBe(barTop);
    // The top of the page is still there: the referral strip and the rail.
    await expect(page.getByTestId('referral-banner')).toBeInViewport();
    await expect(page.getByTestId('rail-toggle')).toBeInViewport();
    // The messages scrolled in their own region, down to the composer.
    const log = await page.getByTestId('dapti-log').evaluate((el) => ({ top: el.scrollTop, max: el.scrollHeight - el.clientHeight }));
    expect(log.max).toBeGreaterThan(0);
    await expect(page.getByTestId('dapti-input')).toBeInViewport({ ratio: 1 });
  });
}

test('in a conversation the chat bar is pinned with a line under it, on its own surface', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  await setTurns([{ answer: 'Hola.' }]);
  await openHome(page);
  await send(page, 'Hola');
  const look = await page.getByTestId('dapti-actions').evaluate((el) => {
    const s = getComputedStyle(el);
    const page = getComputedStyle(document.querySelector('main')!);
    return { border: s.borderBottomWidth, bg: s.backgroundColor, pageBg: page.backgroundColor };
  });
  expect(look.border).toBe('1px');
  expect(look.bg).not.toBe(look.pageBg);
  await expect(page.getByTestId('dapti-new-chat')).toBeVisible();
  await expect(page.getByTestId('dapti-history-toggle')).toBeVisible();
});

test('the rail rests folded in every way into a conversation and comes back on the way out', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  await fetch(`${MOCK}/__conversations`, {
    method: 'POST',
    body: JSON.stringify({
      list: [
        { conversation_id: 'c-old', title: 'Encuesta vieja', updated_at: '2026-12-01T15:00:00Z', agent_type: 'dapti', message_count: 2, channel: 'dforms' },
        { conversation_id: 'c-two', title: 'Quiz de leads', updated_at: '2026-11-30T15:00:00Z', agent_type: 'dapti', message_count: 2, channel: 'dforms' },
      ],
      detail: {
        'c-old': [{ id: 'm1', role: 'user', content: 'Arma una encuesta' }, { id: 'm2', role: 'assistant', content: 'Listo.' }],
        'c-two': [{ id: 't1', role: 'user', content: 'Arma un quiz' }, { id: 't2', role: 'assistant', content: 'Hecho.' }],
      },
    }),
  });
  await setTurns([{ answer: 'Hola.' }]);
  await openHome(page);
  expect(await railWidth(page)).toBe(240);

  // 1. The first message.
  await send(page, 'Hola');
  await expect.poll(() => railWidth(page)).toBe(64);
  // New conversation gives the preference back.
  await page.getByTestId('dapti-new-chat').click();
  await expect.poll(() => railWidth(page)).toBe(240);

  // 2. A conversation opened from Conversations.
  await page.getByTestId('dapti-history-toggle').click();
  await page.getByTestId('dapti-history-row').filter({ hasText: 'Encuesta vieja' }).click();
  await expect(page.getByTestId('dapti-user-message').first()).toContainText('Arma una encuesta');
  await expect.poll(() => railWidth(page)).toBe(64);

  // 3. Leaving the home gives the preference back; 4. coming back folds it again.
  await page.getByTestId('nav-forms').locator('visible=true').click();
  await page.waitForURL('**/admin/forms');
  await expect.poll(() => railWidth(page)).toBe(240);
  await page.getByTestId('nav-home').locator('visible=true').click();
  await page.waitForURL(/\/admin$/);
  await expect.poll(() => railWidth(page)).toBe(64);

  // 5. Landing on the home with the conversation open (a reload).
  await page.reload();
  await expect(page.getByTestId('dapti-user-message').first()).toContainText('Arma una encuesta');
  await expect.poll(() => railWidth(page)).toBe(64);

  // Opening the rail holds for this conversation only; the next one folds it again.
  await page.getByTestId('rail-toggle').click();
  await expect.poll(() => railWidth(page)).toBe(240);
  await page.getByTestId('dapti-history-toggle').click();
  await page.getByTestId('dapti-history-row').filter({ hasText: 'Quiz de leads' }).click();
  await expect(page.getByTestId('dapti-user-message').first()).toContainText('Arma un quiz');
  await expect.poll(() => railWidth(page)).toBe(64);
  // The saved preference was never written.
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === 'forms.nav.collapsed')?.value ?? '0').not.toBe('1');
});

/** Watches every frame from now on (this document) for the empty start page being painted. */
async function watchStartPage(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __startSeen: number; __watch: boolean };
    w.__startSeen = 0;
    if (w.__watch) return;
    w.__watch = true;
    const tick = () => {
      const greeting = document.querySelector<HTMLElement>('[data-testid="dapti-greeting"]');
      if (greeting && greeting.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions)) w.__startSeen += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

test('coming back to the home paints the conversation first, never the empty start page', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  await setTurns([{ answer: 'Hola, ¿qué armamos?' }]);
  await openHome(page);
  await send(page, 'Hola');
  await page.getByTestId('nav-forms').locator('visible=true').click();
  await page.waitForURL('**/admin/forms');
  await watchStartPage(page);
  await page.getByTestId('nav-home').locator('visible=true').click();
  await expect(page.getByTestId('dapti-user-message').first()).toContainText('Hola');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __startSeen: number }).__startSeen)).toBe(0);
});

test('a hard reload of another page and back to the home never paints the empty start page', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  await setTurns([{ answer: 'Hola, ¿qué armamos?' }]);
  // The conversation is held a moment, as a real Dapti may take.
  await fetch(`${MOCK}/__conversations`, { method: 'POST', body: JSON.stringify({ list: [], detail: {}, detailDelayMs: 800 }) });
  await openHome(page);
  await send(page, 'Hola');
  const id = await page.evaluate(() => Object.entries(sessionStorage).find(([k]) => k.startsWith('dapti:conv:'))?.[1]);
  expect(id).toBeTruthy();
  await fetch(`${MOCK}/__conversations`, {
    method: 'POST',
    body: JSON.stringify({
      // Listed as a dForms conversation, or the route refuses to open it.
      list: [{ conversation_id: id, title: 'Hola', updated_at: '2026-12-01T15:00:00Z', agent_type: 'dapti', message_count: 2, channel: 'dforms' }],
      detail: { [id!]: [{ id: 'm1', role: 'user', content: 'Hola' }, { id: 'm2', role: 'assistant', content: 'Hola, ¿qué armamos?' }] },
      detailDelayMs: 800,
    }),
  });
  // From the start of every document: count frames that paint the start page.
  await page.addInitScript(() => {
    const w = window as unknown as { __startSeen: number; __rail: number[] };
    w.__startSeen = 0;
    w.__rail = [];
    const tick = () => {
      const greeting = document.querySelector<HTMLElement>('[data-testid="dapti-greeting"]');
      if (greeting && greeting.checkVisibility({ visibilityProperty: true } as CheckVisibilityOptions)) w.__startSeen += 1;
      const aside = document.querySelector('[data-testid="rail-toggle"]')?.closest('aside');
      if (aside && location.pathname === '/admin') {
        const width = Math.round(aside.getBoundingClientRect().width);
        if (w.__rail.at(-1) !== width) w.__rail.push(width);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto('/admin/forms');
  await page.reload();
  await page.getByTestId('nav-home').locator('visible=true').click();
  await expect(page.getByTestId('dapti-user-message').first()).toContainText('Hola', { timeout: 10_000 });
  expect(await page.evaluate(() => (window as unknown as { __startSeen: number }).__startSeen)).toBe(0);
  // And a hard reload of the home itself.
  await page.reload();
  await expect(page.getByTestId('dapti-user-message').first()).toContainText('Hola', { timeout: 10_000 });
  expect(await page.evaluate(() => (window as unknown as { __startSeen: number }).__startSeen)).toBe(0);
  // The rail folds as the page hydrates, not after the conversation is read
  // (the server's markup, painted before any script, is the saved preference).
  const rail = await page.evaluate(() => (window as unknown as { __rail: number[] }).__rail);
  expect(rail.at(-1)).toBe(64);
});

test('"New conversation" moves nothing on the page', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  await setTurns([{ answer: 'Hola.' }]);
  await openHome(page);
  await send(page, 'Hola');
  await page.evaluate(() => {
    const w = window as unknown as { __moves: number[] };
    w.__moves = [];
    const strip = document.querySelector<HTMLElement>('[data-testid="referral-banner"]')!;
    const top0 = strip.getBoundingClientRect().top;
    const tick = () => {
      w.__moves.push(Math.abs(strip.getBoundingClientRect().top - top0) + Math.abs(window.scrollY));
      if (w.__moves.length < 60) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.getByTestId('dapti-new-chat').click();
  await expect(page.getByTestId('dapti-greeting')).toBeVisible();
  await page.waitForTimeout(800);
  const moves = await page.evaluate(() => (window as unknown as { __moves: number[] }).__moves);
  expect(Math.max(...moves)).toBe(0);
  expect((await docState(page)).scrollY).toBe(0);
});

test('the composer draws no scrollbar empty or on one line', async ({ page }) => {
  await openHome(page);
  const input = page.getByTestId('dapti-input');
  const fit = () => input.evaluate((el) => ({ over: el.scrollHeight - el.clientHeight, overflow: getComputedStyle(el).overflowY }));
  await expect.poll(fit).toEqual({ over: 0, overflow: 'hidden' });
  await input.fill('Una sola línea');
  await expect.poll(fit).toEqual({ over: 0, overflow: 'hidden' });
  await input.fill(Array.from({ length: 12 }, (_, i) => `Línea ${i + 1}`).join('\n'));
  await expect.poll(async () => (await fit()).overflow).toBe('auto');
});

test('a stored question with no answer says so when the conversation opens', async ({ page }) => {
  await fetch(`${MOCK}/__conversations`, {
    method: 'POST',
    body: JSON.stringify({
      list: [{ conversation_id: 'c-lost', title: 'Encuesta de satisfacción', updated_at: '2026-12-01T15:00:00Z', agent_type: 'dapti', message_count: 1, channel: 'dforms' }],
      detail: { 'c-lost': [{ id: 'm1', role: 'user', content: 'Build a customer satisfaction survey' }] },
    }),
  });
  await openHome(page);
  await page.getByTestId('dapti-history-toggle').click();
  await page.getByTestId('dapti-history-row').first().click();
  await expect(page.getByTestId('dapti-lost')).toHaveAttribute('data-lost-by', 'history');
  await page.getByTestId('dapti-ask-again').click();
  await expect(page.getByTestId('dapti-input')).toHaveValue('Build a customer satisfaction survey');
});

test('the preview draws the unpublished draft after a write, and the live form once published', async ({ page }) => {
  const formId = await createForm('Borrador e2e', 'Pregunta publicada');
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo, quedó en borrador.' },
    { tool: 'dforms_publish_form', input: { form_id: formId }, answer: 'Publicado.' },
  ]);
  await openHome(page);
  // Dapti saves a draft (the test plays its part): the preview must draw it,
  // never the published form under it.
  await saveDraft(formId, 'Pregunta del borrador');
  await send(page, 'Cambia la pregunta');
  if (isPhone(page)) await page.getByTestId('dapti-tab-preview').click();
  const status = page.getByTestId('dapti-preview-status');
  await expect(status).toHaveText(/^(Borrador sin publicar|Unpublished draft)$/);
  const frame = page.frameLocator('[data-testid="preview-iframe"]');
  await expect(frame.getByText('Pregunta del borrador')).toBeVisible();
  await expect(frame.getByText('Pregunta publicada')).toHaveCount(0);

  const res = await fetch(`${API}/v1/forms/${formId}/publish`, { method: 'POST' });
  expect(res.ok, `publish: ${res.status}`).toBe(true);
  if (isPhone(page)) await page.getByTestId('dapti-tab-chat').click();
  await send(page, 'Publícalo');
  if (isPhone(page)) await page.getByTestId('dapti-tab-preview').click();
  await expect(status).toHaveText(/^(Publicado|Published)$/);
  await expect(frame.getByText('Pregunta del borrador')).toBeVisible();
});

test('a turn about one form opens it, a list-type question opens nothing, and a closed form stays closed', async ({ page }) => {
  const formId = await createForm('Tema e2e', 'Pregunta del tema');
  await setTurns([
    { tool: 'dforms_list_forms', input: {}, answer: 'Tienes varios forms.' },
    { tool: 'dforms_get_form', input: { form_id: formId }, answer: 'Tiene una pregunta.' },
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' },
  ]);
  await openHome(page);
  await send(page, '¿Cuántos forms tengo?');
  await expect(page.getByTestId('dapti-preview')).toHaveCount(0);
  await expect(page.getByTestId('dapti-tabs')).toHaveCount(0);

  await send(page, '¿Qué preguntas tiene Tema e2e?');
  if (isPhone(page)) {
    // No sheet on a phone: the tabs appear, Chat stays, Preview has a dot.
    await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'chat');
    await expect(page.getByTestId('dapti-preview-dot')).toBeVisible();
    await page.getByTestId('dapti-tab-preview').click();
  }
  await expect(page.getByTestId('dapti-preview')).toHaveAttribute('data-form-id', formId);
  await expect(page.frameLocator('[data-testid="preview-iframe"]').getByText('Pregunta del tema')).toBeVisible();

  // Closed by the person: a write to the same form does not bring it back.
  // (On a phone Close sits in the preview bar's More menu.)
  if (isPhone(page)) await page.getByTestId('dapti-preview-more').click();
  await page.getByTestId('dapti-preview-close').click();
  await expect(page.getByTestId('dapti-preview')).toHaveCount(0);
  await send(page, 'Agrega otra pregunta');
  await expect(page.getByTestId('dapti-preview')).toHaveCount(0);
  await expect(page.getByTestId('dapti-preview-show')).toBeVisible();
});

/** Everything wide a reply can carry: none of it may widen the message list. */
const LONG_URL = 'https://example.com/en?srsltid=AY6E9635MJonr1eJ-SNvZ1dxwyZi0oeE8A2HH1QxICxXeww7b8E3jtkr';
const WIDE_ANSWER = [
  `Revisé ${LONG_URL}${LONG_URL} y \`${LONG_URL}${LONG_URL}\`, y [este enlace largo](${LONG_URL}).`,
  '',
  `| ${Array.from({ length: 10 }, (_, i) => `Columna ${i + 1}`).join(' | ')} |`,
  `| ${Array.from({ length: 10 }, () => '---').join(' | ')} |`,
  `| ${Array.from({ length: 10 }, (_, i) => (i === 0 ? LONG_URL : `valor largo de la celda ${i + 1}`)).join(' | ')} |`,
  '',
  '```',
  `const enlace = "${LONG_URL}${LONG_URL}${LONG_URL}";`,
  '```',
  '',
  '```dcb-card',
  `title: ${LONG_URL}`,
  `subtitle: ${LONG_URL}`,
  `description: Tu form público ${LONG_URL}${LONG_URL}`,
  'link: /admin/forms',
  '```',
  '',
  '```dcb-select',
  `question: ¿Cuál? ${LONG_URL}`,
  'options:',
  `  - label: ${LONG_URL}`,
  `    description: ${LONG_URL}`,
  '  - label: Otra',
  '```',
  '',
  '```dcb-template-select',
  'question: Elige una plantilla',
  'options:',
  `  - label: ${LONG_URL}`,
  `    description: ${LONG_URL}`,
  '```',
  '',
  '```dcb-phone-input',
  `label: ¿Tu número? ${LONG_URL}`,
  '```',
  '',
  '```dcb-context-panel',
  `label: ${LONG_URL}`,
  'route: /admin/forms',
  '```',
  '',
  '```dcb-upgrade',
  'lang: es',
  '```',
  '',
  '```dcb-web-call',
  `agent_name: ${LONG_URL}`,
  '```',
  '',
  '```dcb-dapta-handoff',
  `title: ${LONG_URL}`,
  `prompt: Llama a quienes respondan ${LONG_URL}`,
  '```',
  '',
  '```dcb-confirm',
  `title: Cambiar a morado ${LONG_URL}`,
  `description: Tu form público ${LONG_URL}${LONG_URL} cambiará a morado.`,
  'fields:',
  '  - label: Enlace',
  `    value: ${LONG_URL}${LONG_URL}`,
  'confirm: Cambiar a morado',
  'cancel: Cancelar',
  '```',
].join('\n');
const WIDE_FINAL = {
  research_docs: [
    {
      file_base64: 'bmFtZSxzY29yZQpBLDEwCkIsOAo=',
      file_name: `respuestas-${'x'.repeat(120)}.csv`,
      title: `Respuestas ${LONG_URL}`,
      row_count: 2,
      column_count: 10,
    },
  ],
  artifact_data: [{ artifact_ref: 'a', status: 'created', artifact_id: 'art-1', lineage_id: 'l-1', version: 1, title: `Resumen ${LONG_URL}${LONG_URL}` }],
};

/**
 * The list scrolls up and down only. Every element of the conversation ends
 * inside the list's box, except what sits in a table's own scroller (it
 * scrolls there, behind its fade). Fails on a single pixel, as the 1 px that
 * once gave the whole list a side-to-side scrollbar.
 */
async function noSideScroll(page: Page) {
  const report = await page.getByTestId('dapti-log').evaluate((log) => {
    const box = log.getBoundingClientRect();
    const wide: string[] = [];
    for (const el of log.querySelectorAll<HTMLElement>('*')) {
      if (el.closest('[data-testid="dapti-table"]') && el.getAttribute('data-testid') !== 'dapti-table') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      // Past the right edge is what scrolls (left to right text); past the
      // left only a visible box counts (a screen reader label sits at -1 px).
      if (r.right > box.right + 0.5 || (r.left < box.left - 0.5 && r.width > 1)) {
        wide.push(`${el.tagName.toLowerCase()}[${el.getAttribute('data-testid') ?? el.className.toString().slice(0, 40)}] ${Math.round(r.left)}..${Math.round(r.right)}`);
      }
    }
    return { scrollWidth: log.scrollWidth, clientWidth: log.clientWidth, wide: wide.slice(0, 5) };
  });
  expect(report.wide, 'elements wider than the message list').toEqual([]);
  expect(report.scrollWidth, 'message list scrollWidth').toBeLessThanOrEqual(report.clientWidth);
  // Nor the page.
  const page_ = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(page_.sw).toBeLessThanOrEqual(page_.cw);
}

test('nothing in a conversation scrolls side to side: long addresses, a 10 column table, a long code line and every card', async ({ page }) => {
  const formId = await createForm('Ancho e2e', 'Pregunta');
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: WIDE_ANSWER, final: WIDE_FINAL }]);
  await openHome(page);
  await send(page, `Mira esto ${LONG_URL}`);
  // Desktop: the preview opened beside the chat, so the column fills it (the
  // narrow case where the list once overflowed). Phone: the column fills the screen.
  if (!isPhone(page)) await expect(page.getByTestId('dapti-preview')).toBeVisible();
  else await page.getByTestId('dapti-tab-chat').click();
  for (const type of ['dcb-card', 'dcb-select', 'dcb-template-select', 'dcb-confirm', 'dcb-phone-input', 'dcb-context-panel', 'dcb-upgrade', 'dcb-web-call', 'dcb-dapta-handoff']) {
    await expect(page.locator(`[data-dcb-type="${type}"]`), type).toBeVisible();
  }
  await expect(page.getByTestId('dapti-file')).toBeVisible();
  await expect(page.getByTestId('dapti-artifact')).toBeVisible();
  await expect(page.getByTestId('dapti-table')).toBeVisible();
  await noSideScroll(page);
  // The wide table scrolls in its own box, its words whole (not squeezed
  // into columns where "Columna" breaks mid word).
  const table = await page.getByTestId('dapti-table').evaluate((el) => {
    const th = el.querySelector('th')!;
    const range = document.createRange();
    range.selectNodeContents(th);
    return { scrolls: el.scrollWidth > el.clientWidth, lines: Math.round(range.getBoundingClientRect().height / parseFloat(getComputedStyle(th).lineHeight)) };
  });
  expect(table.scrolls).toBe(true);
  expect(table.lines).toBe(1);

  // The confirm card, answered: its buttons give way to one quiet line.
  await page.getByTestId('dapti-confirm-accept').click();
  const card = page.locator('[data-dcb-type="dcb-confirm"]');
  await expect(card).toHaveAttribute('data-confirm-state', 'confirmed');
  await expect(card.getByRole('button')).toHaveCount(0);
  await expect(card.getByTestId('dapti-confirm-outcome')).toHaveText(/^(Hecho|Done): Cambiar a morado$/);
  // The clicked button is gone: keyboard focus is on the line, not lost on the
  // page, and not taken by another card of the same message that now reads as
  // answered too (the phone and upgrade cards draw the same line).
  await expect(card.getByTestId('dapti-confirm-outcome')).toBeFocused();
  // The click answered the confirm card only: the phone and upgrade cards of
  // the same message stay unanswered (no "Confirmo: ..." as a phone number,
  // no "Going on in Lite" nobody chose), and can no longer be clicked.
  const phone = page.locator('[data-dcb-type="dcb-phone-input"]');
  const upgrade = page.locator('[data-dcb-type="dcb-upgrade"]');
  await expect(phone).not.toContainText('Confirmo');
  await expect(phone.getByTestId('dapti-confirm-outcome')).toHaveCount(0);
  await expect(phone.locator('input')).toBeDisabled();
  await expect(upgrade.getByTestId('dapti-confirm-outcome')).toHaveCount(0);
  await expect(upgrade).not.toContainText(/Sigues en Lite|Going on in Lite/);
  // Its addresses are links that end in an ellipsis inside the card.
  const cardBox = (await card.boundingBox())!;
  for (const link of await card.getByTestId('dapti-card-link').all()) {
    const box = (await link.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
  }
  await noSideScroll(page);
});

for (const theme of ['light', 'dark'] as const) test(`the composer draws one focus indicator, whole on every side, inside every box that clips it (${theme})`, async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'quill_theme', value: theme, url: baseURL! }]);
  const formId = await createForm('Foco e2e', 'Pregunta');
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' }]);
  await openHome(page);
  await send(page, 'Agrega una pregunta');
  if (!isPhone(page)) await expect(page.getByTestId('dapti-preview')).toBeVisible();
  else await page.getByTestId('dapti-tab-chat').click();
  // The theme really applied: the dark run measures the dark `--focus`.
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  const input = page.getByTestId('dapti-input');
  // From the keyboard: Shift+Tab from the send button lands in the box.
  await input.fill('Quiero un formulario de contacto');
  await page.getByTestId('dapti-send').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(input).toBeFocused();
  const state = await input.evaluate((el) => {
    const s = getComputedStyle(el);
    const probe = document.createElement('span');
    probe.style.color = 'var(--focus)';
    document.body.appendChild(probe);
    const focus = getComputedStyle(probe).color;
    probe.remove();
    // The indicator's extent: the box, plus any outline drawn around it.
    const r = el.getBoundingClientRect();
    const out = s.outlineStyle === 'none' ? 0 : parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset);
    const ring = { l: r.left - out, t: r.top - out, r: r.right + out, b: r.bottom + out };
    const cut: string[] = [];
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const ps = getComputedStyle(p);
      if (ps.position === 'fixed') break; // nothing above a fixed box clips it
      if (ps.overflowX === 'visible' && ps.overflowY === 'visible') continue;
      const pr = p.getBoundingClientRect();
      const l = pr.left + p.clientLeft;
      const t = pr.top + p.clientTop;
      if (ring.l < l - 0.5 || ring.t < t - 0.5 || ring.r > l + p.clientWidth + 0.5 || ring.b > t + p.clientHeight + 0.5) {
        cut.push(p.getAttribute('data-testid') ?? p.tagName);
      }
    }
    return { outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineOffset}`, color: s.outlineColor, focus, cut };
  });
  // One 2 px outline in the focus colour, pulled in over the border: no
  // second ring outside it, and nothing outside the box to cut.
  expect(state.outline).toBe('solid 2px -2px');
  expect(state.color).toBe(state.focus);
  expect(state.cut, 'boxes that clip the focus indicator').toEqual([]);
});

/** A form with its own colors and face, so a publish card has a design to compare. */
function brandedConfig(branding: Record<string, unknown>, questions = ['¿Cuál es tu nombre?', '¿Tu correo?']) {
  return { version: 1, branding, steps: questions.map((q, i) => ({ key: `q${i + 1}`, type: 'text', question: q })) };
}

/** A published form whose draft changes `draft` (branding) and, when given, the questions. */
async function publishedWithDraft(name: string, live: Record<string, unknown>, draft: Record<string, unknown>, questions?: string[]) {
  const res = await fetch(`${API}/v1/forms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, config: brandedConfig(live) }),
  });
  expect(res.ok, `create form: ${res.status}`).toBe(true);
  const id = ((await res.json()) as { id: string }).id;
  expect((await fetch(`${API}/v1/forms/${id}/publish`, { method: 'POST' })).ok, 'publish').toBe(true);
  const put = await fetch(`${API}/v1/forms/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: brandedConfig(draft, questions) }),
  });
  expect(put.ok, `save draft: ${put.status}`).toBe(true);
  return id;
}

const publishCard = (title: string, description: string) =>
  `Dejé los cambios en el borrador.\n\n\`\`\`dcb-confirm\ntitle: "${title}"\ndescription: "${description}"\nconfirm: Publicar\ncancel: Descartar cambios\n\`\`\``;

test('on a phone the Chat and Preview tabs sit in the top bar and the referral strip steps aside only on the home', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  const formId = await createForm('Barra superior e2e', 'Pregunta de la barra');
  await setTurns([{ tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' }]);
  await openHome(page);
  const bar = page.getByTestId('mobile-top-bar');
  // The home with the chat: no referral strip on a phone, the wordmark in the bar.
  await expect(page.getByTestId('referral-banner')).toBeHidden();
  await expect(bar.getByTestId('dapti-tabs')).toHaveCount(0);
  const brand = bar.getByTestId('mobile-top-bar-brand').locator(':scope > *').filter({ visible: true });
  await expect(brand.first()).toBeVisible();

  await send(page, 'Arma el form');
  // A preview to look at: the tabs go up into the bar, between the menu and
  // the chat's buttons, on the same row, and the wordmark gives them its place.
  const tabs = bar.getByTestId('dapti-tabs');
  await expect(tabs).toBeVisible();
  await expect(page.getByTestId('dapti-tabs')).toHaveCount(1);
  await expect(brand).toHaveCount(0);
  await expect(page.getByTestId('dapti-preview-dot')).toBeVisible();
  // "Vista previa" and its dot fit beside Chat at every common phone width
  // (two equal halves cut it from 360 to 393 px).
  const size = page.viewportSize()!;
  for (const width of [320, 360, 375, 390, 393]) {
    await page.setViewportSize({ width, height: size.height });
    const cut = await page.getByTestId('dapti-tab-preview').locator('.truncate').evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(cut, `"${await page.getByTestId('dapti-tab-preview').innerText()}" whole at ${width} px`).toBe(false);
  }
  await page.setViewportSize(size);
  const barBox = (await bar.boundingBox())!;
  const menu = (await bar.getByRole('button', { name: /navegación|navigation/i }).first().boundingBox())!;
  const tabsBox = (await tabs.boundingBox())!;
  const history = (await page.getByTestId('dapti-new-chat').boundingBox())!;
  expect(barBox.height, 'one row').toBeLessThanOrEqual(62);
  expect(tabsBox.x, 'after the menu').toBeGreaterThanOrEqual(menu.x + menu.width - 1);
  expect(tabsBox.x + tabsBox.width, 'before the chat buttons').toBeLessThanOrEqual(history.x + 1);
  for (const id of ['dapti-tab-chat', 'dapti-tab-preview']) {
    const tab = (await page.getByTestId(id).boundingBox())!;
    expect(Math.abs(tab.y + tab.height / 2 - (barBox.y + barBox.height / 2)), `${id} on the bar row`).toBeLessThanOrEqual(2);
  }
  await page.getByTestId('dapti-tab-preview').click();
  await expect(page.getByTestId('dapti-preview')).toBeVisible();
  await expect(page.getByTestId('dapti-tab-preview')).toHaveAttribute('aria-selected', 'true');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  // The drawer still opens from the menu.
  await bar.getByRole('button', { name: /navegación|navigation/i }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // Hidden, never dismissed: on another page the strip is back, and so is the wordmark.
  await page.goto('/admin/forms');
  await expect(page.getByTestId('referral-banner')).toBeVisible();
  await expect(page.getByTestId('mobile-top-bar').getByTestId('dapti-tabs')).toHaveCount(0);
  await expect(page.getByTestId('mobile-top-bar').getByTestId('mobile-top-bar-brand').locator(':scope > *').filter({ visible: true }).first()).toBeVisible();
});

test('on a desktop the home keeps its referral strip and its tabs stay out of the phone bar', async ({ page }) => {
  test.skip(isPhone(page), 'desktop layout');
  await openHome(page);
  await expect(page.getByTestId('referral-banner')).toBeVisible();
  await expect(page.getByTestId('mobile-top-bar')).toBeHidden();
});

test('the publish card shows the color as swatches and names and the font in its own face, and Discard in one word', async ({ page }) => {
  const formId = await publishedWithDraft(
    'Registro con diseño e2e',
    { primaryColor: '#ef4444', fontFamily: 'manrope' },
    { primaryColor: '#7c3aed', fontFamily: 'playfair' },
  );
  await setTurns([
    {
      tool: 'dforms_update_form',
      input: { form_id: formId },
      answer: publishCard("Publicar los cambios en 'Registro'", 'Color de #ef4444 a #7c3aed y fuente de Manrope a Playfair.'),
    },
  ]);
  await openHome(page);
  await send(page, 'Cambia el color y la fuente');
  if (isPhone(page)) await page.getByTestId('dapti-tab-chat').click().catch(() => {});
  const diff = page.getByTestId('dapti-publish-diff');
  await expect(diff).toBeVisible();
  await expect(page.getByTestId('dapti-publish-swatch')).toHaveCount(2);
  await expect(page.getByTestId('dapti-publish-color-names')).toHaveText('De rojo a morado');
  await expect(page.getByTestId('dapti-publish-font-from')).toHaveText('Manrope');
  await expect(page.getByTestId('dapti-publish-font-to')).toHaveText('Playfair Display');
  const face = await page.getByTestId('dapti-publish-font-to').evaluate((el) => getComputedStyle(el).fontFamily);
  expect(face.toLowerCase()).toContain('playfair');
  // The rows say it; Dapti's hex prose is not repeated.
  await expect(page.getByText('Color de #ef4444 a #7c3aed', { exact: false })).toHaveCount(0);
  await expect(page.getByTestId('dapti-publish-preview')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Descartar', exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a publish card that changes the color and a question keeps Dapti\'s description under the rows', async ({ page }) => {
  const formId = await publishedWithDraft(
    'Color y pregunta e2e',
    { primaryColor: '#ef4444' },
    { primaryColor: '#7c3aed' },
    ['¿Cuál es tu nombre?', '¿Tu correo?', '¿Tu empresa?'],
  );
  await setTurns([
    {
      tool: 'dforms_update_form',
      input: { form_id: formId },
      answer: publishCard("Publicar los cambios en 'Color y pregunta'", 'Cambié el color y agregué la pregunta de empresa.'),
    },
  ]);
  await openHome(page);
  await send(page, 'Cambia el color y agrega la empresa');
  if (isPhone(page)) await page.getByTestId('dapti-tab-chat').click().catch(() => {});
  await expect(page.getByTestId('dapti-publish-diff-color')).toBeVisible();
  await expect(page.getByText('Cambié el color y agregué la pregunta de empresa.')).toBeVisible();
});

test('a publish card with no design change keeps Dapti\'s description', async ({ page }) => {
  const same = { primaryColor: '#2563eb', fontFamily: 'inter' };
  const formId = await publishedWithDraft('Solo preguntas e2e', same, same, ['¿Cuál es tu nombre?', '¿Tu correo?', '¿Tu empresa?']);
  await setTurns([
    {
      tool: 'dforms_update_form',
      input: { form_id: formId },
      answer: publishCard("Publicar los cambios en 'Solo preguntas'", 'Agregué la pregunta de empresa.'),
    },
  ]);
  await openHome(page);
  await send(page, 'Agrega la empresa');
  if (isPhone(page)) await page.getByTestId('dapti-tab-chat').click().catch(() => {});
  await expect(page.getByTestId('dapti-publish-preview')).toBeVisible();
  await expect(page.getByText('Agregué la pregunta de empresa.')).toBeVisible();
  await expect(page.getByTestId('dapti-publish-diff')).toHaveCount(0);
});
