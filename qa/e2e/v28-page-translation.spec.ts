import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { startPageTranslator } from '../../apps/web/lib/test/page-translator';

/**
 * The app under the browser's page translator, on a desktop and on a phone
 * (qa/playwright.dapti-preview.config.ts).
 *
 * The translator takes React's text nodes out of the page and leaves `<font>`
 * elements in their place. React then failed on the next change beside one
 * ("Failed to execute 'removeChild' on 'Node'") and the screen became the error
 * page. Every flow here runs with a stand-in that does the same to the page all
 * along (apps/web/lib/test/page-translator.ts), in every document, the preview
 * frame included. The real translator needs a real Chrome: check it by hand.
 *
 * Each test also reads what the translated page SAYS: surviving is not enough
 * if the save status or a counter stays on its old words.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;

/** The stand-in marks each translated text with this. */
const MARK = '~';

/**
 * Long enough to stream for a good second, so the translator reaches it half
 * written: text that turns into a link, bold or code as it grows is where
 * React takes a text node out of the page.
 */
const LONG_ANSWER = [
  'Done, I made **Translated chat**. Here is what it asks:',
  ...Array.from({ length: 8 }, (_, i) => `- [Question number ${i + 1} of the form](/admin/forms), with **its own** \`key_${i + 1}\` and a short note after it`),
  'Anything else?',
].join('\n\n');

let crashes: string[] = [];

/**
 * Turn the translator on for every document the page opens from here on.
 * `startMs: 0` starts it before React takes the page over.
 */
async function translate(page: Page, startMs = 400) {
  await page.addInitScript(startPageTranslator, { startMs });
}

async function setTurns(turns: unknown[]) {
  await fetch(`${MOCK}/__turns`, { method: 'POST', body: JSON.stringify(turns) });
}

async function createForm(request: APIRequestContext, name: string, steps: unknown[], more: Record<string, unknown> = {}) {
  const res = await request.post(`${API}/v1/forms`, { data: { name, config: { version: 1, steps, ...more } } });
  expect(res.ok(), `create form: ${res.status()}`).toBeTruthy();
  return (await res.json()) as { id: string; slug: string };
}

async function openHome(page: Page) {
  await page.goto('/admin');
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
}

async function send(page: Page, text: string, turn: number) {
  await expect(async () => {
    await page.getByTestId('dapti-input').fill(text);
    await expect(page.getByTestId('dapti-send')).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(turn, { timeout: 15_000 });
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
}

test.beforeAll(async () => {
  await expect.poll(() => fetch(`${API}/health`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
  // No pop-up over the chat.
  for (const id of ['integrations-2026-11', 'dapti-2026-12']) {
    await fetch(`${API}/v1/me/announcements/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ event: 'dismissed' }),
    });
  }
});

test.beforeEach(async ({ page }) => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
  crashes = [];
  // #418: the translator was faster than React, which then draws that part of
  // the page again by itself. Nothing is lost, so it is not a crash.
  const note = (text: string) => {
    if (!/React error #418/.test(text)) crashes.push(text);
  };
  page.on('pageerror', (e) => note(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && /Node'|Minified React error/.test(msg.text())) note(msg.text());
  });
});

test.afterEach(() => {
  expect(crashes, 'errors on the page').toEqual([]);
});

test.describe('signing up from a Spanish browser', () => {
  test.use({ locale: 'es-CO' });

  test('the wizard declares the language it speaks, and survives the translator up to the builder', async ({ page }) => {
    await translate(page);
    await page.goto('/login');
    await page.fill('input[name="email"]', `qa-tr-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
    await Promise.all([page.waitForURL(/\/onboarding/), page.click('button[type="submit"]')]);

    // Nobody here has a saved language: the wizard follows the browser, and so must the document.
    await expect(page.locator('.ob__eyebrow')).toContainText(' de ');
    await expect.soft(page.locator('html')).toHaveAttribute('lang', 'es');

    for (let i = 0; i < 10 && !(await page.getByTestId('onboarding-create').isVisible()); i++) {
      const question = await page.locator('.pf__question').innerText();
      const combobox = page.locator('.pf__fields [role="combobox"]');
      const phone = page.locator('.pf__fields input[type="tel"]');
      if (await combobox.count() && !(await phone.count())) {
        await combobox.click();
        await page.locator('.pf-dropdown__list button').first().click();
        await page.locator('.ob__cta').click();
      } else if (await phone.count()) {
        await phone.fill('3001234567');
        await page.locator('.ob__cta').click();
      } else if (await page.locator('.ob__cta').count()) await page.locator('.ob__cta').click();
      else await page.locator('.pf__fields button').first().click();
      await expect(page.locator('.pf__question')).not.toHaveText(question);
    }
    await page.getByTestId('onboarding-create').click();
    await page.waitForURL(/\/admin\/forms\/[^/]+\/edit/, { timeout: 20_000 });
    await expect(page.getByTestId('publish-button')).toBeVisible();
    await expect.soft(page.locator('html')).toHaveAttribute('lang', 'es');

    // A change of language with no reload moves both, the words and the declaration.
    await page.goto('/admin/account/preferences');
    await page.locator('#language-select').click();
    await page.getByRole('option', { name: 'English' }).click();
    await expect(page.getByTestId('preferences-language').getByRole('heading').first()).toContainText('Preferences', { timeout: 15_000 });
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

for (const startMs of [400, 0]) test(`a chat with Dapti that creates and edits a form survives the translator (from ${startMs} ms)`, async ({ page, request }) => {
  const form = await createForm(request, 'Translated chat', [{ key: 'q1', type: 'text', question: 'First question' }]);
  await setTurns([
    { tool: 'dforms_create_form', input: { name: 'Translated chat' }, output: JSON.stringify({ id: form.id }), answer: LONG_ANSWER },
    { tool: 'dforms_update_form', input: { form_id: form.id }, answer: 'I added it.\n\n```dcb-select\nquestion: Publish it?\noptions:\n  - label: Publish now\n  - label: Keep as draft\n```' },
    { tool: 'dforms_update_form', input: { form_id: form.id }, answer: 'All set.', usage: { mode: 'free', free_used: 3, free_limit: 25, balance: null } },
  ]);
  await translate(page, startMs);
  await openHome(page);
  await send(page, 'Make me a form', 1);
  await send(page, 'Add a question', 2);
  await page.getByRole('button', { name: /Publish now/ }).click();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(3);
  const last = page.getByTestId('dapti-assistant-message').last();
  await expect(last).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  // The words are the finished answer's, translated, and drawn once.
  await expect(last).toContainText(`All set.${MARK}`);
  expect((await last.innerText()).split('All set.').length).toBe(2);
  // The counter moved with the turn, on the translated page too.
  await expect(page.getByTestId('dapti-footer')).toContainText(`3 of 25 today${MARK}`);
});

test('creating, editing and publishing a form in the builder survives the translator', async ({ page, request }) => {
  await translate(page);
  await page.goto('/admin/forms');
  await page.getByRole('button', { name: /Create form/ }).first().click();
  const dialog = page.getByRole('dialog');
  const name = `Translated builder ${Date.now()}`;
  await dialog.getByRole('textbox').first().fill(name);
  await dialog.getByRole('button', { name: /Create form/ }).click();
  await page.waitForURL(/\/admin\/forms\/[^/]+\/edit/, { timeout: 20_000 });
  const id = /forms\/([^/]+)\/edit/.exec(page.url())![1]!;

  const row = async () => (await (await request.get(`${API}/v1/forms/${id}`)).json()) as { config: { steps: unknown[] }; draftConfig: { steps: unknown[] } | null };
  const pill = page.getByTestId('publish-control');
  const status = page.getByTestId('editor-save-status');
  const wide = (page.viewportSize()?.width ?? 0) >= 1280;

  await page.getByTestId('empty-template-lead').click();
  await expect(pill).toHaveAttribute('data-state', 'pending', { timeout: 15_000 });
  await expect(status).toHaveAttribute('data-status', 'saved', { timeout: 15_000 });
  await page.getByTestId('publish-button').click();
  await expect(pill).toHaveAttribute('data-state', 'idle', { timeout: 15_000 });
  const published = (await row()).config.steps.length;
  expect(published).toBeGreaterThan(0);

  // Edit: rename, then walk every section, where most of the conditional text is.
  await page.locator('[data-testid="editor-header"] input').fill(`${name} edited`);
  await expect(pill).toHaveAttribute('data-state', 'pending', { timeout: 15_000 });
  // The status says what is true now, not the words it had when the translator first came by.
  if (wide) {
    await expect(status).toHaveAttribute('data-status', 'saved', { timeout: 15_000 });
    await expect.soft(status).toHaveText(`Saved${MARK}`);
  }
  for (const tab of ['logic', 'connect', 'design', 'build']) {
    await page.getByTestId(`editor-tab-${tab}`).click();
    await expect(page.getByTestId(`editor-tab-${tab}`)).toHaveAttribute('aria-current', 'true');
    await page.waitForTimeout(400);
  }

  // The preview is a document of its own, translated too.
  await page.getByTestId('toolbar-preview').click();
  await expect(page.frameLocator('[data-testid="preview-iframe"]').last().getByTestId('live-preview')).toHaveAttribute('data-preview-state', 'ready');
  if (wide) {
    await page.getByTestId('preview-next').filter({ visible: true }).first().click();
    await expect(page.getByTestId('preview-position').filter({ visible: true }).first()).toContainText('2');
  }
  // By the backdrop: on a phone the frame's toolbar is wider than the screen.
  await page.mouse.click(4, 4);
  await expect(page.getByTestId('preview-iframe').filter({ visible: true })).toHaveCount(0);

  await page.getByTestId('publish-button').click();
  await expect(pill).toHaveAttribute('data-state', 'idle', { timeout: 15_000 });
  await expect(page.getByTestId('editor-unpublished')).toHaveCount(0);
  expect((await row()).draftConfig).toBeNull();
});

for (const layout of ['slides', 'vertical'] as const) {
  test(`a respondent answers a translated ${layout} form to the end`, async ({ page, request }) => {
    const form = await createForm(
      request,
      `Translated ${layout}`,
      [
        { key: 'who', type: 'text', question: 'Who are you?', required: true },
        { key: 'email', type: 'email', question: 'Your email?', required: true },
        { key: 'plan', type: 'multiple_choice', question: 'Which plan?', required: true, options: [{ label: 'Small', value: 'small' }, { label: 'Large', value: 'large' }] },
      ],
      { layout, language: 'es', ending: { headline: 'Thanks for answering' } },
    );
    expect((await request.post(`${API}/v1/forms/${form.id}/publish`, { data: {} })).ok()).toBeTruthy();
    const me = (await (await request.get(`${API}/v1/me`)).json()) as { accountCode: string };
    await translate(page);
    await page.goto(`/${me.accountCode}/f/${form.slug}`);
    await expect.soft(page.locator('html')).toHaveAttribute('lang', 'es');

    const next = page.locator('.pf__btn').last();
    if (layout === 'slides') {
      // A refused answer first: the error line comes and goes beside translated text.
      await next.click();
      await page.locator('.pf input').first().fill('Ada');
      await next.click();
      await page.locator('.pf input[type="email"]').fill('ada@example.com');
      await next.click();
      await page.getByRole('button', { name: /Large/ }).or(page.getByRole('radio', { name: /Large/ })).first().click();
    } else {
      await next.click();
      await page.locator('.pf input').first().fill('Ada');
      await page.locator('.pf input[type="email"]').fill('ada@example.com');
      await page.getByRole('button', { name: /Large/ }).or(page.getByRole('radio', { name: /Large/ })).first().click();
      await next.click();
    }
    await expect(page.getByText('Thanks for answering')).toBeVisible({ timeout: 15_000 });
  });
}

test.describe('when a screen breaks anyway', () => {
  // The crash is on purpose: these tests check what comes after it.
  test.afterEach(() => {
    crashes = [];
  });

  /** Make React's next change to the page fail, the way an unguarded one does. */
  async function breakNextChange(page: Page) {
    await page.evaluate(() => {
      const { insertBefore, appendChild, removeChild } = Node.prototype;
      const breaking = (method: (...args: never[]) => unknown) =>
        function (this: Node, ...args: never[]) {
          if (!(this instanceof Element) || !this.closest('main')) return method.apply(this, args);
          Object.assign(Node.prototype, { insertBefore, appendChild, removeChild });
          throw new DOMException('The node to be removed is not a child of this node.', 'NotFoundError');
        };
      Object.assign(Node.prototype, { insertBefore: breaking(insertBefore), appendChild: breaking(appendChild), removeChild: breaking(removeChild) });
    });
  }

  test('the builder comes back with the edit that was not saved yet', async ({ page, request }) => {
    const form = await createForm(request, 'Crash builder', [{ key: 'q1', type: 'text', question: 'First question' }]);
    await page.goto(`/admin/forms/${form.id}/edit`);
    const name = page.locator('[data-testid="editor-header"] input');
    await expect(page.getByTestId('publish-button')).toBeVisible();
    await page.waitForTimeout(500);
    await name.fill('Crash builder edited');
    await breakNextChange(page);
    await page.getByTestId('editor-tab-design').click();
    await expect(page.getByTestId('crash-screen')).toBeVisible();
    await page.getByRole('button', { name: 'Reload the page' }).click();
    await expect(name).toHaveValue('Crash builder edited', { timeout: 15_000 });
    await expect(page.getByTestId('save-conflict-banner')).toHaveCount(0);
  });

  test('the chat comes back with the conversation', async ({ page }) => {
    await setTurns([{ answer: 'Hello from Dapti.' }]);
    await fetch(`${MOCK}/__conversations`, {
      method: 'POST',
      body: JSON.stringify({
        // Listed as a dForms conversation, or the route refuses to open it.
        list: [{ conversation_id: 'conv-preview-1', title: 'Hi there', updated_at: '2026-12-01T15:00:00Z', agent_type: 'dapti', message_count: 2, channel: 'dforms' }],
        detail: { 'conv-preview-1': [{ id: 'm1', role: 'user', content: 'Hi there' }, { id: 'm2', role: 'assistant', content: 'Hello from Dapti.' }] },
      }),
    });
    await openHome(page);
    await send(page, 'Hi there', 1);
    await page.getByTestId('dapti-input').fill('');
    await breakNextChange(page);
    await page.getByTestId('dapti-input').fill('x'.repeat(5_000));
    await expect(page.getByTestId('crash-screen')).toBeVisible();
    await page.getByRole('button', { name: 'Reload the page' }).click();
    await expect(page.getByTestId('dapti-assistant-message')).toContainText('Hello from Dapti.', { timeout: 15_000 });
  });
});
