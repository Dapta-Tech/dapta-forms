import { test, expect, type Page } from '@playwright/test';

/**
 * Around the chat with Dapti on the home, end to end, against the stand-in in
 * qa/dapti-preview-mock.mjs (booted by qa/dev-dapti-preview.sh), on a desktop
 * and on a 375 px phone (qa/playwright.dapti-preview.config.ts):
 *
 *  - each dForms write Dapti makes shows in the live preview, and the next one
 *    updates the same preview document, without reloading it;
 *  - on a phone the view jumps to the Preview tab after a turn that changed
 *    the form, and the composer sits at the bottom of the screen;
 *  - "Open in the builder" opens the editor on the fresh draft;
 *  - the history lists only conversations born in dForms, and opening one
 *    resumes it.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? 'http://localhost:4498';
// The API of this instance: its local sign-in acts as the seeded workspace.
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? 'http://localhost:4420';

interface Turn {
  tool?: string;
  input?: Record<string, unknown>;
  output?: string;
  answer?: string;
}

async function setTurns(turns: Turn[]) {
  await fetch(`${MOCK}/__turns`, { method: 'POST', body: JSON.stringify(turns) });
}

function config(question: string) {
  return { version: 1, steps: [{ key: 'q1', type: 'text', question }] };
}

async function createForm(name: string, question: string): Promise<string> {
  const res = await fetch(`${API}/v1/forms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, config: config(question) }),
  });
  expect(res.ok, `create form: ${res.status}`).toBe(true);
  return ((await res.json()) as { id: string }).id;
}

async function saveDraft(id: string, question: string) {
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
  await page.getByTestId('dapti-input').fill(text);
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
    if (up) return;
    if (Date.now() > deadline) throw new Error(`the API at ${API} did not come up`);
    await new Promise((r) => setTimeout(r, 500));
  }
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
    await expect(page.getByTestId('dapti-chat')).toBeHidden();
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

test('on a phone the composer sits at the bottom of the screen once the chat is going', async ({ page }) => {
  test.skip(!isPhone(page), 'phone layout');
  await setTurns([{ answer: 'Hola, ¿qué armamos?' }]);
  await openHome(page);
  await send(page, 'Hola');
  const input = (await page.getByTestId('dapti-input').boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(input.y + input.height).toBeGreaterThan(viewport.height - 120);
  expect(input.y + input.height).toBeLessThanOrEqual(viewport.height);
  // No horizontal scroll at 375 px.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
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
