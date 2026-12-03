import { test, expect, type Page } from '@playwright/test';

/**
 * Around the chat with Dapti on the home, end to end, against the stand-in in
 * qa/dapti-preview-mock.mjs (booted by qa/dev-dapti-preview.sh), on a desktop
 * and on a 375 px phone (qa/playwright.dapti-preview.config.ts):
 *
 *  - each dForms write Dapti makes shows in the live preview, and the next one
 *    updates the same preview document, without reloading it;
 *  - on a phone the view jumps to the Preview tab after a turn that changed
 *    the form and asks nothing, and stays on Chat when Dapti asks something
 *    (a dot on Chat and a bar on Preview say so);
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
  await expect(preview).toBeVisible();
  await expect(preview).toHaveAttribute('data-form-id', formId);
  if (isPhone(page)) {
    // The turn changed the form: the phone shows it.
    await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'preview');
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
  await expect(frame.getByText('Pregunta cambiada por Dapti')).toBeVisible();
  const mark = await iframe.evaluate((el: HTMLIFrameElement) => (el.contentWindow as unknown as { __e2eMark?: number }).__e2eMark);
  expect(mark).toBe(42);
  if (isPhone(page)) await expect(page.getByTestId('dapti-home')).toHaveAttribute('data-tab', 'preview');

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
  await expect(home).toHaveAttribute('data-tab', 'preview');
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

  // Every control a thumb taps is at least 44x44.
  for (const id of ['preview-prev', 'preview-next', 'preview-restart', 'preview-inert', 'dapti-preview-copy-link', 'dapti-preview-open']) {
    const control = (await page.getByTestId(id).boundingBox())!;
    expect(control.width, `${id} width`).toBeGreaterThanOrEqual(44);
    expect(control.height, `${id} height`).toBeGreaterThanOrEqual(44);
  }
  expect((await page.getByTestId('dapti-open-builder').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByTestId('dapti-preview-open')).toHaveAttribute('href', /\/f\//);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a write that adds a step opens the preview on it', async ({ page }) => {
  const formId = await createForm('Evento e2e', ['¿Cuál es tu nombre completo?', '¿Cuál es tu correo?']);
  await setTurns([
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Listo.' },
    { tool: 'dforms_update_form', input: { form_id: formId }, answer: 'Agregué la talla.' },
  ]);
  await openHome(page);
  await send(page, 'Arma el form');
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
