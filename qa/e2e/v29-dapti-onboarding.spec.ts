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

/** A public website with a brand to read, and an address with nothing behind it. */
const LIVE_SITE = process.env.QA_DAPTI_PREVIEW_SITE ?? 'https://www.wikipedia.org';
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
    body: JSON.stringify({ template: 'blank', useCase, start: 'chat', locale: 'es' }),
  });
  expect(done.ok, `finish the wizard: ${done.status}`).toBe(true);
  // No form at all yet: a demo draft, where the wizard still makes one, is nobody's first form.
  const { demoFormId } = (await done.json()) as { demoFormId?: string | null };
  if (demoFormId) await fetch(`${API}/v1/forms/${demoFormId}`, { method: 'DELETE', headers: { 'x-quill-email': email } });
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
  await fillBusinessFields(page);
  await at(page, 'logo-skip').click();
}
async function fillBusinessFields(page: Page) {
  await at(page, 'business').fill('Autos Ejemplo');
  await at(page, 'sells').fill('carros usados');
  await at(page, 'customers').fill('familias de la ciudad');
  await at(page, 'business-submit').click();
}
async function publish(page: Page) {
  await expect(at(page, 'publish')).toBeVisible({ timeout: 20_000 });
  // The card comes into view by itself, above the composer: nobody has to look for it.
  await expect(at(page, 'publish')).toBeInViewport();
  await at(page, 'publish').click();
  await expect(at(page, 'link')).toContainText('/f/');
}
/** The shell without a menu, and the ways out on screen: the script's own takes the place of the shell's. */
const bar = (page: Page) => page.locator('[data-onboarding-bar]');
const waysOut = (page: Page) => page.locator('[data-testid="onboarding-finish-later"], [data-testid="dapti-script-later"]').filter({ visible: true });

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
  // Each draft stays long enough for the frame to load and be looked at, also on a cold start.
  const headers = await arrive(page, { stageMs: 2500 });
  await noWebsite(page);
  expect(await turns()).toHaveLength(0);
  await at(page, 'brand-confirm').click();

  await expect(at(page, 'question')).toHaveCount(5);
  await expect(at(page, 'approve')).toBeInViewport();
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
    // Built, the preview goes back to where the form starts, never staying on its end.
    await expect(at(page, 'publish')).toBeVisible({ timeout: 20_000 });
    await expect(frame.getByRole('heading', { name: 'Cuéntanos qué buscas' })).toBeVisible({ timeout: 10_000 });
    await expect(frame.getByText('Revisando tus respuestas')).toHaveCount(0);
  }
  await expect(at(page, 'publish')).toBeVisible({ timeout: 20_000 });
  await expect(bar(page)).toBeVisible();
  await expect(waysOut(page)).toHaveCount(1);
  await publish(page);
  // The first form is live: the menu is back.
  await expect(bar(page)).toHaveCount(0);

  const [ask, build] = await turns();
  expect(ask!.context).toContain('use_case=leads onboarding_step=questions no_website=1');
  expect(ask!.context).toContain('business="Autos Ejemplo" sells="carros usados" customers="familias de la ciudad"');
  expect(build!.context).toContain('onboarding_start=leads questions=6 no_website=1');
  expect(build!.question).toContain('6. ¿En qué ciudad estás?');
  const forms = await formsOf(headers);
  expect(forms).toHaveLength(1);
  expect(forms[0]!.slug).not.toMatch(/demo/);
});

test('with a website that can be read: its brand to confirm, and a form that wears it', async ({ page }) => {
  // The read goes out to the web: one that answers, or nothing to test here.
  const read = await fetch(`${API}/v1/branding/website?url=${encodeURIComponent(LIVE_SITE)}`, { headers: { 'x-quill-email': 'demo@example.com' } }).catch(() => null);
  test.skip(!read?.ok, 'the website cannot be read from here');
  const headers = await arrive(page);
  await at(page, 'website').fill(LIVE_SITE);
  await at(page, 'website-submit').click();
  await expect(at(page, 'brand-edit')).toBeVisible({ timeout: 25_000 });
  // Nothing is saved before the person confirms it, and their color is the one that stays.
  const kitOf = async () => ((await fetch(`${API}/v1/branding`, { headers }).then((r) => r.json())) as { config: { primaryColor?: string } | null }).config;
  expect((await kitOf())?.primaryColor ?? null).toBeNull();
  await page.locator('input[type="color"]').first().fill('#0b7285');
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  expect((await kitOf())?.primaryColor).toBe('#0B7285');
  await publish(page);
  const [ask, build] = await turns();
  for (const turn of [ask!, build!]) expect(turn.context).toMatch(/website=https:\/\/\S+ brand=applied/);
  const [form] = await formsOf(headers);
  const full = (await fetch(`${API}/v1/forms/${form!.id}`, { headers }).then((r) => r.json())) as { config: { branding?: { primaryColor?: string } } };
  expect(full.config.branding?.primaryColor).toBe('#0B7285');
});

test('with the phone keyboard open, the field being written and its button stay in sight on every step', async ({ page }) => {
  test.skip(!isPhone(page), 'a phone thing');
  await arrive(page, { useCase: 'other' });
  const phone = page.viewportSize()!;
  /** The keyboard shortens the page under the field that took the focus, as Android Chrome does. */
  const typesIn = async (field: string, submit: string) => {
    await at(page, field).click();
    await page.setViewportSize({ width: phone.width, height: phone.height - 336 });
    for (const id of [field, submit]) await expect(at(page, id), `${id} with the keyboard open`).toBeInViewport({ ratio: 1 });
    // Nothing is drawn over them either.
    for (const id of [field, submit]) {
      const covered = await at(page, id).evaluate((el) => {
        const box = el.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return !(top && (el.contains(top) || top.contains(el)));
      });
      expect(covered, `${id} is covered`).toBe(false);
    }
    await page.setViewportSize(phone);
  };
  await typesIn('website', 'website-submit');
  await at(page, 'own-questions').click();
  await typesIn('paste', 'paste-submit');
  await at(page, 'paste-back').click();
  await at(page, 'no-website').click();
  for (const field of ['business', 'sells', 'customers']) await typesIn(field, 'business-submit');
  await fillBusinessFields(page);
  await typesIn('logo', 'logo-submit');
  await at(page, 'logo-skip').click();
  await at(page, 'brand-confirm').click();
  await at(page, 'add-question').click({ timeout: 20_000 });
  await typesIn('question-new', 'question-add');
});

test('what is being typed stays with the keyboard opening and closing, a message to Dapti in between, and a reload', async ({ page }) => {
  await arrive(page);
  const size = page.viewportSize()!;
  const keyboard = async (open: boolean) => {
    if (isPhone(page)) await page.setViewportSize({ width: size.width, height: size.height - (open ? 336 : 0) });
  };
  const values = { business: 'Autos Ejemplo', sells: 'carros usados', customers: 'familias de la ciudad' };
  const typed = async () => {
    for (const [field, value] of Object.entries(values)) await expect(at(page, field)).toHaveValue(value);
  };
  await at(page, 'no-website').click();
  // At once, while the page still reads the workspace's brand behind it.
  for (const [field, value] of Object.entries(values)) {
    await at(page, field).click();
    await keyboard(true);
    await at(page, field).fill(value);
    await keyboard(false);
  }
  await page.getByTestId('dapti-input').click();
  await keyboard(true);
  await type(page, '¿Esto cuánto cuesta?');
  await expect(page.getByTestId('dapti-assistant-message')).toHaveAttribute('data-status', 'done');
  await keyboard(false);
  await typed();
  await page.reload();
  await typed();
});

test('someone who publishes a form elsewhere is not led to a first one any more', async ({ page }) => {
  const headers = await arrive(page);
  const config = { version: 1, steps: [{ key: 'q1', type: 'text', question: '¿Cómo te llamas?' }] };
  const form = (await fetch(`${API}/v1/forms`, { method: 'POST', headers, body: JSON.stringify({ name: 'Contacto', config }) }).then((r) => r.json())) as { id: string };
  const live = await fetch(`${API}/v1/forms/${form.id}/publish`, { method: 'POST', headers: { 'x-quill-email': headers['x-quill-email'] } });
  expect(live.ok).toBe(true);
  await page.goto('/admin/forms');
  await page.goto('/admin');
  await expect(page.getByTestId('dapti-greeting')).toBeVisible();
  await expect(at(page, 'website')).toHaveCount(0);
});

test('a build stopped before its form was named is approved again: still one form', async ({ page }) => {
  const headers = await arrive(page, { stageMs: 1500 });
  await noWebsite(page);
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Detener', exact: true }).click();
  // The stop did not reach the save that was on its way.
  await expect.poll(async () => (await formsOf(headers)).length, { timeout: 15_000 }).toBe(1);
  await at(page, 'approve').click();
  await publish(page);
  expect(await formsOf(headers)).toHaveLength(1);
});

test('a tab left behind by another one goes to where the script is, and changes nothing', async ({ page, context }) => {
  const headers = await arrive(page);
  await noWebsite(page);
  await expect(at(page, 'brand-confirm')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/admin');
  await expect(at(other, 'brand-confirm')).toBeVisible();
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  await expect(at(page, 'publish')).toBeVisible({ timeout: 20_000 });
  await at(other, 'brand-confirm').click();
  await expect(at(other, 'publish')).toBeVisible({ timeout: 20_000 });
  await page.reload();
  await expect(at(page, 'publish')).toBeVisible();
  expect(await turns()).toHaveLength(2);
  expect(await formsOf(headers)).toHaveLength(1);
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
  // Dapti never saw that list: what it proposes after a message adds nothing to it.
  await type(page, 'quita la 1');
  await expect(at(page, 'questions-kept')).toBeVisible();
  await expect(page.locator('[data-dcb-type="dcb-select"]')).toHaveCount(0);
  await expect(at(page, 'question')).toHaveCount(2);
  await at(page, 'approve').click();
  await publish(page);
  const sent = (await turns()).filter((t) => /onboarding_start=/.test(t.context));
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

test('"I\'ll finish later" under the form brings the menu back, and it stays after a reload', async ({ page }) => {
  const headers = await arrive(page);
  await noWebsite(page);
  await at(page, 'brand-confirm').click();
  await at(page, 'approve').click({ timeout: 20_000 });
  await expect(at(page, 'later')).toBeVisible({ timeout: 20_000 });
  await expect(bar(page)).toBeVisible();
  await expect(waysOut(page)).toHaveCount(1);
  await at(page, 'later').click();
  await expect(bar(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('dapti-input')).toBeVisible();
  await expect(bar(page)).toHaveCount(0);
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
