import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';

/**
 * The scripted onboarding with Dapti, end to end, on a desktop and on a phone
 * (qa/playwright.dapti-preview.config.ts), against the stand-in of its dForms
 * skill (qa/dapti-onboarding-engine.mjs), which really saves the form in four
 * drafts through the API:
 *
 *  - without a website, with one that cannot be read, with questions of their
 *    own and with what they wrote under "Something else", the person goes from
 *    the first question to a published form;
 *  - a message typed on the way, a reload, a cut build and a build left
 *    halfway never lose what was answered nor leave them without a button;
 *  - only the questions and the build reach Dapti.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** An address with nothing behind it: the read of its brand fails. */
const DEAD_SITE = `qa-${randomUUID().slice(0, 12)}.com`;

function database<T>(run: (db: { prepare: (sql: string) => { run: (...a: unknown[]) => unknown; get: (...a: unknown[]) => unknown } }) => T): T {
  const Database = createRequire(path.join(repoRoot, 'packages/db/package.json'))('better-sqlite3');
  const db = new Database(path.join(repoRoot, '.data/qa-dapti-preview.db'));
  try {
    return run(db);
  } finally {
    db.close();
  }
}

interface Arrival {
  useCase?: string;
  email?: string;
  faults?: string[];
  stageMs?: number;
}

/** Someone new, done with the wizard, landing on the home to build with Dapti. Returns the headers the API knows them by. */
async function arrive(page: Page, { useCase = 'leads', email = `qa-${randomUUID().slice(0, 8)}@gmail.com`, faults = [], stageMs = 700 }: Arrival = {}) {
  const headers = { 'x-quill-email': email, 'content-type': 'application/json' };
  const done = await fetch(`${API}/v1/account/onboarding/complete`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ template: 'blank', useCase, start: 'chat', demo: false, locale: 'es' }),
  });
  expect(done.ok, `finish the wizard: ${done.status}`).toBe(true);
  database((db) => {
    const row = db.prepare('SELECT account_id FROM member WHERE email = ?').get(email) as { account_id: string };
    db.prepare("UPDATE account SET external_id = ?, timezone = 'UTC' WHERE id = ?").run(randomUUID(), row.account_id);
  });
  await fetch(`${MOCK}/__onboarding`, { method: 'POST', body: JSON.stringify({ api: API, headers: { 'x-quill-email': email }, faults, stageMs }) });
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(email);
  await Promise.all([page.waitForURL(/\/(admin|onboarding)/), page.locator('button[type="submit"]').click()]);
  await page.goto(`/admin?start=chat&use_case=${useCase}`);
  await expect(page.getByTestId('dapti-script-website')).toBeVisible();
  return headers;
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const at = (page: Page, id: string) => page.getByTestId(`dapti-script-${id}`);

/** The turns Dapti got, as `[question, its Onboarding line]`. */
async function turns(): Promise<{ question: string; context: string }[]> {
  const all = (await fetch(`${MOCK}/__requests`).then((r) => r.json())) as { path: string; body?: { question: string; context_injection: string } }[];
  return all.filter((r) => r.path.endsWith('/chat/stream')).map((r) => ({ question: r.body!.question, context: r.body!.context_injection }));
}

async function noWebsite(page: Page) {
  await at(page, 'no-website').click();
  await fillBusiness(page);
}
async function fillBusiness(page: Page) {
  await at(page, 'business').fill('Autos Ejemplo');
  await at(page, 'sells').fill('carros usados');
  await at(page, 'customers').fill('familias de la ciudad');
  await at(page, 'business-submit').click();
  await at(page, 'logo-skip').click();
}
async function publish(page: Page) {
  await expect(at(page, 'publish')).toBeVisible({ timeout: 20_000 });
  await at(page, 'publish').click();
  await expect(at(page, 'link')).toContainText('/f/');
}
async function type(page: Page, text: string) {
  await page.getByTestId('dapti-input').fill(text);
  await page.getByTestId('dapti-send').click();
}
async function formsOf(headers: Record<string, string>) {
  return (await fetch(`${API}/v1/forms`, { headers }).then((r) => r.json())) as { id: string; slug: string }[];
}

test.beforeAll(async () => {
  await expect.poll(() => fetch(`${API}/health`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.beforeEach(async ({ context, baseURL }) => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
  await context.addCookies([{ name: 'quill_locale', value: 'es', url: baseURL! }]);
});

test('without a website: the business, the brand, the questions approved, the form built in four drafts and published', async ({ page }) => {
  const headers = await arrive(page);
  await noWebsite(page);
  expect(await turns()).toHaveLength(0);
  await at(page, 'brand-confirm').click();

  await expect(at(page, 'question')).toHaveCount(5);
  // One card: the one Dapti ended on gives way to it.
  await expect(page.locator('[data-dcb-type="dcb-select"]')).toHaveCount(0);
  await at(page, 'add-question').click();
  await at(page, 'question-new').fill('¿En qué ciudad estás?');
  await at(page, 'question-new').press('Enter');
  await expect(at(page, 'question')).toHaveCount(6);
  expect(await turns()).toHaveLength(1);

  await at(page, 'approve').click();
  if (!isPhone(page)) {
    const frame = page.frameLocator('[data-testid="preview-iframe"]');
    await expect(frame.getByRole('heading', { name: 'Cuéntanos qué buscas' })).toBeVisible();
    await expect(frame.getByText('Hecho para ti')).toBeVisible();
    await expect(frame.getByText('¿Qué estás buscando?')).toBeVisible();
    await expect(frame.getByText('Revisando tus respuestas')).toBeVisible({ timeout: 10_000 });
  }
  await publish(page);

  const [ask, build] = await turns();
  expect(ask!.context).toContain('use_case=leads onboarding_step=questions no_website=1');
  expect(ask!.context).toContain('business="Autos Ejemplo" sells="carros usados" customers="familias de la ciudad"');
  expect(build!.context).toContain('onboarding_start=leads questions=6 no_website=1');
  expect(build!.question).toContain('6. ¿En qué ciudad estás?');
  const forms = await formsOf(headers);
  expect(forms).toHaveLength(1);
  expect(forms[0]!.slug).not.toMatch(/demo/);
});

test('with questions of their own: no turn to propose them, and the form asks exactly those', async ({ page }) => {
  await arrive(page, { useCase: 'other' });
  await at(page, 'own-questions').click();
  await at(page, 'paste').fill('1. ¿Qué carro buscas?\n- Sedán\n- SUV\n\n2) ¿Cómo te llamas?');
  await at(page, 'paste-submit').click();
  await at(page, 'business-skip').click();
  await at(page, 'logo-skip').click();
  await at(page, 'brand-confirm').click();
  await expect(at(page, 'question')).toHaveCount(2);
  await at(page, 'approve').click();
  await publish(page);
  const sent = await turns();
  expect(sent).toHaveLength(1);
  expect(sent[0]!.question).toBe('Arma mi form con estas preguntas:\n1. ¿Qué carro buscas? (Sedán, SUV)\n2. ¿Cómo te llamas?');
});

test('a website that cannot be read asks for the business, and a message typed on the way keeps every answer', async ({ page }) => {
  await arrive(page);
  // Not an address: it stays on the step.
  await at(page, 'website').fill('No tengo');
  await at(page, 'website-submit').click();
  await expect(at(page, 'website-invalid')).toBeVisible();
  await at(page, 'website').fill(DEAD_SITE);
  await at(page, 'website-submit').click();
  await expect(at(page, 'business')).toBeVisible({ timeout: 25_000 });

  await at(page, 'business').fill('Autos Ejemplo');
  await type(page, '¿Esto cuánto cuesta?');
  await expect(page.getByTestId('dapti-assistant-message')).toHaveAttribute('data-status', 'done');
  // The same step waits under the answer, with what was typed in it.
  await expect(at(page, 'business')).toHaveValue('Autos Ejemplo');
  await page.reload();
  await expect(at(page, 'business')).toHaveValue('Autos Ejemplo');
  await fillBusiness(page);
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  await publish(page);
  const contexts = (await turns()).map((t) => t.context);
  expect(contexts).toHaveLength(3);
  // Dapti hears neither a website that does not open nor that there is none.
  for (const context of contexts) expect(context).not.toMatch(/website=/);
});

test('a build cut on the way goes on by itself: one form, one build', async ({ page }) => {
  test.setTimeout(150_000);
  const headers = await arrive(page, { faults: ['ok', 'cut'], stageMs: 1500 });
  await noWebsite(page);
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  await expect(at(page, 'publish')).toBeVisible({ timeout: 120_000 });
  expect(await turns()).toHaveLength(2);
  expect(await formsOf(headers)).toHaveLength(1);
});

test('a build left halfway is finished on the same form', async ({ page }) => {
  const headers = await arrive(page, { faults: ['ok', 'half'] });
  await noWebsite(page);
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  await expect(at(page, 'finish')).toBeVisible({ timeout: 20_000 });
  // Nothing to publish yet: the draft has no question.
  await expect(at(page, 'publish')).toHaveCount(0);
  await expect(at(page, 'later')).toBeVisible();
  await at(page, 'finish').click();
  await publish(page);
  expect(await formsOf(headers)).toHaveLength(1);
});

test('publishing from the card of Dapti ends the same way', async ({ page }) => {
  await arrive(page);
  await noWebsite(page);
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  await expect(at(page, 'publish')).toBeVisible({ timeout: 20_000 });
  await type(page, 'Cambia el botón');
  const card = page.locator('[data-dcb-type="dcb-confirm"]');
  await expect(card).toBeVisible();
  // Never two ways to publish at once.
  await expect(at(page, 'publish')).toHaveCount(0);
  await card.getByRole('button', { name: 'Publicar', exact: true }).click();
  await expect(at(page, 'link')).toContainText('/f/', { timeout: 15_000 });
});
