import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * No menu while the chat with Dapti leads a person to their first form, end to
 * end, on a desktop and on a 375 px phone (qa/playwright.dapti.config.ts).
 *
 *  - the home, a form's link and any other page show a slim bar instead of the
 *    menu, with the language and log out always in it;
 *  - "I'll finish later" and the first published form bring the menu back, and
 *    it is still there after a reload and on another device;
 *  - an invited member, and a workspace whose wizard ended anywhere else, have
 *    their menu from the start.
 *
 * QA_ONBOARDING_MENU_SHOTS=<dir> saves screenshots.
 */

const API = `http://localhost:${process.env.QA_DAPTI_API_PORT ?? '4410'}`;
const MOCK = `http://localhost:${process.env.QA_DAPTI_MOCK_PORT ?? '4499'}`;
const SHOTS = process.env.QA_ONBOARDING_MENU_SHOTS;

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 768;
const exit = (page: Page) => page.getByTestId('onboarding-finish-later').filter({ visible: true });
const bar = (page: Page) => page.locator('[data-onboarding-bar]');

function freshEmail(tag: string): string {
  return `qa-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@onboarding.test`;
}

/** The local auth stub signs in (or creates) the member behind this header. */
function asUser(request: APIRequestContext, email: string) {
  const headers = { 'x-quill-email': email, 'content-type': 'application/json' };
  return {
    get: (url: string) => request.get(`${API}${url}`, { headers }),
    post: (url: string, data: unknown) => request.post(`${API}${url}`, { headers, data }),
  };
}

/** A workspace whose wizard just handed over to the chat, by way of the API. */
async function guidedWorkspace(request: APIRequestContext, email: string, body: Record<string, unknown> = {}) {
  const user = asUser(request, email);
  expect((await user.get('/v1/me')).ok()).toBeTruthy();
  const done = await user.post('/v1/account/onboarding/complete', {
    template: 'blank',
    start: 'chat',
    useCase: 'leads',
    ...body,
  });
  expect(done.ok(), await done.text()).toBeTruthy();
  return user;
}

/**
 * Give a workspace the identity-service id a real one has, as qa/dev-dapti.sh
 * does for the first: without it no turn leaves for Dapti.
 */
async function linkToDapti(user: ReturnType<typeof asUser>): Promise<void> {
  const { accountId } = (await (await user.get('/v1/me')).json()) as { accountId: string };
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const Database = createRequire(path.join(repo, 'packages/db/package.json'))('better-sqlite3');
  const db = new Database(path.join(repo, '.data/qa-dapti.db'));
  const done = db.prepare('UPDATE account SET external_id = ? WHERE id = ?').run(randomUUID(), accountId);
  db.close();
  expect(done.changes).toBe(1);
}

async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.fill('input[name="email"]', email);
  await Promise.all([page.waitForURL(/\/(admin|onboarding)/), page.click('button[type="submit"]')]);
}

/** The steps the page draws by itself, up to the first turn: Dapti proposes the questions. */
async function askForQuestions(page: Page) {
  const at = (id: string) => page.getByTestId(`dapti-script-${id}`);
  await at('no-website').click();
  for (const id of ['business', 'sells', 'customers']) await at(id).fill('Example');
  for (const id of ['business-submit', 'logo-skip', 'brand-confirm']) await at(id).click();
}

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}-${isPhone(page) ? 'mobile' : 'desktop'}.png`) });
}

async function expectMenu(page: Page) {
  if (isPhone(page)) await expect(page.getByRole('button', { name: /Open navigation|Abrir navegación/ })).toBeVisible();
  else await expect(page.getByRole('navigation', { name: 'Primary' }).filter({ visible: true })).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
}

async function expectNoMenu(page: Page) {
  await expect(bar(page)).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Open navigation|Abrir navegación/ })).toHaveCount(0);
  await expect(page.getByTestId('onboarding-account')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0);
}

/** The chat's home, drawn and measured: nothing of it under the bar or behind the composer. */
async function expectHomeFits(page: Page) {
  await expect(page.getByTestId('dapti-input').filter({ visible: true })).toBeVisible();
  if (!isPhone(page)) return;
  await expect(async () => {
    const box = await page.evaluate(() => {
      const of = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
      return {
        bar: of('[data-testid="mobile-top-bar"]').bottom,
        chat: of('[data-testid="dapti-chat"]'),
        input: of('[data-testid="dapti-input"]').top,
      };
    });
    expect(box.chat.top).toBeGreaterThanOrEqual(box.bar);
    expect(box.chat.bottom).toBeLessThanOrEqual(box.input);
    // It takes the room the bar leaves, with no hole above the composer.
    expect(box.input - box.chat.bottom).toBeLessThan(48);
  }).toPass({ timeout: 5000 });
}

/** The same person on another device: a browser that shares nothing with this one. */
async function onAnotherDevice(browser: Browser, page: Page, email: string, check: (other: Page) => Promise<void>) {
  const context = await browser.newContext({ viewport: page.viewportSize(), baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  await signIn(other, email);
  await check(other);
  await context.close();
}

test('"I\'ll finish later" brings the menu back, for good and on every device', async ({ page, request, browser }) => {
  const email = freshEmail('later');
  await guidedWorkspace(request, email);
  await signIn(page, email);
  await page.goto('/admin');
  await expectNoMenu(page);
  await expectHomeFits(page);
  await shot(page, 'home-guided');

  // A reload or another device does not bring the menu back before time.
  await page.reload();
  await expectNoMenu(page);
  await onAnotherDevice(browser, page, email, async (other) => {
    await other.goto('/admin');
    await expectNoMenu(other);
    await expect(exit(other)).toBeVisible();
  });

  await exit(page).click();
  await expectMenu(page);
  await expectHomeFits(page);
  await shot(page, 'home-after-leaving');
  await page.reload();
  await expectMenu(page);
  await onAnotherDevice(browser, page, email, async (other) => {
    await other.goto('/admin');
    await expectMenu(other);
  });
});

test('the first published form brings the menu back, and deleting it does not take it away', async ({ page, request }) => {
  const email = freshEmail('publish');
  const user = await guidedWorkspace(request, email);
  await signIn(page, email);
  await page.goto('/admin');
  await expectNoMenu(page);

  const created = await user.post('/v1/forms', {
    name: 'First form',
    config: { version: 1, steps: [{ key: 'name', type: 'text', question: 'What is your name?' }] },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id } = (await created.json()) as { id: string };
  const published = await user.post(`/v1/forms/${id}/publish`, {});
  expect(published.ok(), await published.text()).toBeTruthy();

  await page.reload();
  await expectMenu(page);
  const gone = await request.delete(`${API}/v1/forms/${id}`, { headers: { 'x-quill-email': email } });
  expect(gone.ok(), await gone.text()).toBeTruthy();
  await page.reload();
  await expectMenu(page);
});

test('a direct link to a form leaves a way out, and the language and log out', async ({ page, request }) => {
  const email = freshEmail('direct');
  const user = await guidedWorkspace(request, email);
  // The wizard makes no form: this is the draft the chat would have built.
  const created = await user.post('/v1/forms', { name: 'Draft', config: { version: 1, steps: [] } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id } = (await created.json()) as { id: string };
  await signIn(page, email);
  for (const url of [`/admin/forms/${id}/edit`, '/admin/forms', '/admin/developers/connect', '/admin/playbooks']) {
    await page.goto(url);
    await expectNoMenu(page);
    await expect(page.getByTestId('onboarding-back')).toBeVisible();
    await expect(exit(page)).toBeVisible();
    await shot(page, `direct${url.replace(id, 'id').replaceAll('/', '-')}`);
  }

  await page.getByTestId('onboarding-account').click();
  await shot(page, 'account-menu');
  await page.getByTestId('onboarding-locale-es').click();
  await expect(exit(page)).toHaveText('Lo termino después');
  await page.getByTestId('onboarding-back').click();
  await expect(page).toHaveURL(/\/admin$/);
  await expectNoMenu(page);
  await page.getByTestId('onboarding-account').click();
  await page.getByTestId('onboarding-sign-out').click();
  await expect(page).not.toHaveURL(/\/admin/);
});

test('in the middle of the script, with no form yet, the way out waits on the home and is there on any other page', async ({
  page,
  request,
}) => {
  const email = freshEmail('script');
  // The wizard ends with no form, whatever the person chose.
  const user = await guidedWorkspace(request, email);
  expect(await (await user.get('/v1/forms')).json()).toHaveLength(0);
  await signIn(page, email);
  await page.goto('/admin?start=chat&use_case=leads');
  await expect(page.locator('[data-dapti-script-running]').first()).toBeAttached();
  await expectNoMenu(page);
  await expect(exit(page)).toHaveCount(0);
  await expectHomeFits(page);
  await shot(page, 'script-no-form');
  await page.reload();
  await expect(page.locator('[data-dapti-script-running]').first()).toBeAttached();
  await expect(exit(page)).toHaveCount(0);

  await page.goto('/admin/playbooks');
  await expectNoMenu(page);
  await expect(exit(page)).toBeVisible();
  await exit(page).click();
  await expectMenu(page);
  await page.goto('/admin');
  await expectMenu(page);
});

test.afterEach(async ({ request }) => {
  await request.post(`${MOCK}/__reset`);
});

for (const mode of ['down', 'ghost', 'nousage']) {
  test(`when Dapti fails on the first turn (${mode}) and there is no form, the way out is there at once and after a reload`, async ({
    page,
    request,
  }) => {
    await request.post(`${MOCK}/__reset`);
    await request.post(`${MOCK}/__mode`, { data: { mode } });
    const email = freshEmail(mode);
    const user = await guidedWorkspace(request, email, { flow: 'hub' });
    await linkToDapti(user);
    await signIn(page, email);
    await page.goto('/admin?start=chat&use_case=leads');
    await expect(page.locator('[data-dapti-script-running]').first()).toBeAttached();
    await expect(exit(page)).toHaveCount(0);
    await askForQuestions(page);
    await expect(exit(page)).toBeVisible();
    expect(await (await request.get(`${MOCK}/__requests`)).json()).toHaveLength(1);
    expect(await (await user.get('/v1/forms')).json()).toHaveLength(0);
    await expectNoMenu(page);
    await shot(page, `failed-${mode}`);

    await page.reload();
    // The step and its buttons are there: ask again, or write the questions.
    await expect(page.getByTestId('dapti-script-questions-retry')).toBeVisible();
    await expect(exit(page)).toBeVisible();
    await shot(page, `failed-${mode}-reload`);
    await exit(page).click();
    await expectMenu(page);
    await page.reload();
    await expectMenu(page);
  });
}

test('while Dapti is really writing, the way out still waits, a reload included', async ({ page, request }) => {
  await request.post(`${MOCK}/__reset`);
  await request.post(`${MOCK}/__mode`, { data: { mode: 'slow' } });
  const email = freshEmail('slow');
  await linkToDapti(await guidedWorkspace(request, email, { flow: 'hub' }));
  await signIn(page, email);
  await page.goto('/admin?start=chat&use_case=leads');
  await askForQuestions(page);
  const answer = page.getByTestId('dapti-assistant-message').last();
  await expect(answer).toHaveAttribute('data-status', 'streaming');
  await expect(answer).toContainText('Listo');
  await expect(exit(page)).toHaveCount(0);
  await page.reload();
  await expect(answer).toHaveAttribute('data-status', 'still_working');
  await expect(exit(page)).toHaveCount(0);
});

test('an invited member has the menu from the start', async ({ page, request }) => {
  const owner = await guidedWorkspace(request, freshEmail('owner'));
  const email = freshEmail('colleague');
  const invited = await owner.post('/v1/members', { email, role: 'member' });
  expect(invited.status()).toBe(201);
  await signIn(page, email);
  await page.goto('/admin');
  await expectMenu(page);
});

test('a wizard that did not end in the chat keeps the menu', async ({ page, request }) => {
  const email = freshEmail('template');
  await guidedWorkspace(request, email, { start: undefined });
  await signIn(page, email);
  await page.goto('/admin');
  await expectMenu(page);
});
