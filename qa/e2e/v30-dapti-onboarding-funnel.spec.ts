import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';

/**
 * The onboarding funnel's events (`apps/web/lib/dapti/onboarding-funnel.ts`),
 * end to end, on a desktop and on a phone (qa/playwright.dapti-preview.config.ts):
 * a whole journey on the general path and on the guide path sends each step
 * once, a reload included, and no property carries words, a link or an email.
 *
 * Nothing reaches an analytics vendor: the instance runs with no analytics key,
 * the page gets a stand-in `window.posthog` that hands every capture to the
 * test, and any request to a vendor host is refused.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

interface Captured {
  event: string;
  props: Record<string, unknown>;
}

/** Every product event the page captures, from the first paint on, across reloads. */
async function captureEvents(page: Page): Promise<Captured[]> {
  const events: Captured[] = [];
  await page.route(/posthog\.com/, (route) => route.abort());
  await page.exposeFunction('__qaCapture', (event: string, props: Record<string, unknown>) => void events.push({ event, props: props ?? {} }));
  await page.addInitScript(() => {
    const noop = () => {};
    const w = window as unknown as { posthog: unknown; __qaCapture: (e: string, p: unknown) => void };
    w.posthog = { capture: (e: string, p: unknown) => w.__qaCapture(e, p), identify: noop, alias: noop, register: noop, group: noop, reset: noop };
  });
  return events;
}

const funnel = (events: Captured[]) => events.filter((e) => e.event.startsWith('forms_onb_') && !e.event.startsWith('forms_onb_recursos_'));
const names = (events: Captured[]) => funnel(events).map((e) => e.event.replace(/^forms_/, ''));

/** Each step once, and only closed tokens, booleans and counts: never words, a link or an email. */
function expectOnceAndPrivate(events: Captured[], typed: string[]) {
  const sent = names(events);
  expect(new Set(sent).size, `sent twice: ${sent.join(', ')}`).toBe(sent.length);
  for (const { event, props } of funnel(events)) {
    for (const key of ['device', 'locale', 'path', 'use_case', 'is_staff']) expect(props, `${event} ${key}`).toHaveProperty(key);
    for (const [key, value] of Object.entries(props)) {
      expect(['string', 'number', 'boolean'], `${event}.${key}`).toContain(typeof value);
      if (typeof value !== 'string') continue;
      expect(value, `${event}.${key}`).not.toMatch(/https?:\/\/|www\.|\.[a-z]{2,}(\/|$)|@|\s/i);
      for (const text of typed) expect(value.toLowerCase(), `${event}.${key}`).not.toContain(text.toLowerCase());
    }
  }
}

function database<T>(run: (db: { prepare: (sql: string) => { run: (...a: unknown[]) => unknown; get: (...a: unknown[]) => unknown } }) => T): T {
  const Database = createRequire(path.join(repoRoot, 'packages/db/package.json'))('better-sqlite3');
  const db = new Database(path.join(repoRoot, '.data/qa-dapti-preview.db'));
  try {
    return run(db);
  } finally {
    db.close();
  }
}

const EMAIL_PREFIX = 'qa-funnel-';

/** Someone new, done with the wizard, landing on the home to build with Dapti (on the guide's path with `guide`). */
async function arrive(page: Page, { guide }: { guide?: string } = {}) {
  const email = `${EMAIL_PREFIX}${randomUUID().slice(0, 8)}@gmail.com`;
  const headers = { 'x-quill-email': email, 'content-type': 'application/json' };
  const done = await fetch(`${API}/v1/account/onboarding/complete`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ template: 'blank', useCase: 'leads', start: 'chat', locale: 'es' }),
  });
  expect(done.ok, `finish the wizard: ${done.status}`).toBe(true);
  const { demoFormId } = (await done.json()) as { demoFormId?: string | null };
  if (demoFormId) await fetch(`${API}/v1/forms/${demoFormId}`, { method: 'DELETE', headers: { 'x-quill-email': email } });
  database((db) => {
    const row = db.prepare('SELECT account_id FROM member WHERE email = ?').get(email) as { account_id: string };
    db.prepare("UPDATE account SET external_id = ?, timezone = 'UTC' WHERE id = ?").run(randomUUID(), row.account_id);
  });
  await fetch(`${MOCK}/__onboarding`, { method: 'POST', body: JSON.stringify({ api: API, headers: { 'x-quill-email': email }, faults: [], stageMs: 700 }) });
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(email);
  await Promise.all([page.waitForURL(/\/(admin|onboarding)/), page.locator('button[type="submit"]').click()]);
  await page.goto(guide ? `/admin?start=chat&flow=recursos&guide=${guide}&use_case=leads` : '/admin?start=chat&use_case=leads');
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768;
const at = (page: Page, id: string) => page.getByTestId(`dapti-script-${id}`);
const TYPED = ['Autos Ejemplo', 'carros usados', 'familias de la ciudad', '¿En qué ciudad estás?', 'gmail', EMAIL_PREFIX];

/** No website, the business, the brand, one question added, approved: the form is built. */
async function toTheForm(page: Page) {
  await expect(at(page, 'website')).toBeVisible();
  await at(page, 'no-website').click();
  await at(page, 'business').fill('Autos Ejemplo');
  await at(page, 'sells').fill('carros usados');
  await at(page, 'customers').fill('familias de la ciudad');
  await at(page, 'business-submit').click();
  await at(page, 'logo-skip').click();
  await at(page, 'brand-confirm').click();
  await at(page, 'add-question').click({ timeout: 20_000 });
  await at(page, 'question-new').fill('¿En qué ciudad estás?');
  await at(page, 'question-new').press('Enter');
  await at(page, 'approve').click();
  await expect(at(page, 'publish')).toBeVisible({ timeout: 30_000 });
}

/** A phone looks at its form on the Preview tab; a desktop has it beside the chat already. */
async function lookAtTheForm(page: Page) {
  if (!isPhone(page)) return;
  await page.getByTestId('dapti-tab-preview').click();
  await expect(page.getByTestId('preview-iframe')).toBeVisible();
  await page.getByTestId('dapti-tab-chat').click();
}

test.beforeAll(async () => {
  await expect.poll(() => fetch(`${API}/health`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.beforeEach(async ({ context, baseURL }) => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
  await context.addCookies([{ name: 'quill_locale', value: 'es', url: baseURL! }]);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL! });
});

test('the general path, from the website to a connection, each step once, reloads included', async ({ page }) => {
  const events = await captureEvents(page);
  await arrive(page);
  await toTheForm(page);
  await page.reload();
  await expect(at(page, 'publish')).toBeVisible();
  // A phone has not seen it until it opens the preview.
  if (isPhone(page)) expect(names(events)).not.toContain('onb_form_seen');
  await lookAtTheForm(page);
  await expect.poll(() => names(events)).toContain('onb_form_seen');

  await at(page, 'publish').click();
  await expect(at(page, 'link')).toContainText('/f/');
  await at(page, 'copy').click();
  await page.getByTestId('dapti-after-skip').click();
  // The badge step shows only where the referral program can remove it.
  const copy = page.getByTestId('referral-copy');
  if (await copy.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await copy.click();
    await expect.poll(() => names(events)).toContain('onb_invite_copied');
    await page.getByTestId('dapti-after-skip').click();
  }
  await page.getByTestId('dapti-after-connect-crm').click();
  await page.waitForURL(/\/edit\?tab=connect/);
  await page.goto('/admin');
  await page.reload();
  await page.waitForLoadState('networkidle');

  const sent = names(events);
  const expected = [
    'onb_website_asked',
    'onb_website_answered',
    'onb_business_answered',
    'onb_brand_confirmed',
    'onb_question_added',
    'onb_questions_approved',
    'onb_form_ready',
    'onb_form_seen',
    'onb_published',
    'onb_place_chosen',
    'onb_connection_opened',
  ];
  for (const event of expected) expect(sent, event).toContain(event);
  expectOnceAndPrivate(events, TYPED);
  const device = isPhone(page) ? 'mobile' : 'desktop';
  for (const { props } of funnel(events)) expect(props).toMatchObject({ device, locale: 'es', path: 'general', use_case: 'leads', is_staff: false });
  const of = (name: string) => funnel(events).find((e) => e.event === `forms_${name}`)!.props;
  expect(of('onb_website_answered')).toMatchObject({ answer: 'none' });
  expect(of('onb_published')).toMatchObject({ by: 'script' });
  expect(of('onb_place_chosen')).toMatchObject({ place: 'link' });
  expect(of('onb_connection_opened')).toMatchObject({ kind: 'crm' });
  test.info().annotations.push({ type: 'funnel', description: sent.join(' > ') });
});

test('"Lo termino después" once, a reload included', async ({ page }) => {
  const events = await captureEvents(page);
  await arrive(page);
  await toTheForm(page);
  await at(page, 'later').click();
  await expect.poll(() => names(events)).toContain('onb_later');
  await page.goto('/admin');
  await page.reload();
  await page.waitForLoadState('networkidle');
  expectOnceAndPrivate(events, TYPED);
  expect(funnel(events).find((e) => e.event === 'forms_onb_later')!.props).toMatchObject({ step: 'next' });
});

test('the guide path: the website is asked once the offer is taken, and the steps carry the guide path', async ({ page }) => {
  const events = await captureEvents(page);
  await arrive(page, { guide: 'hook-de-dolor' });
  const no = page.getByTestId('dapti-recursos-recs-no');
  await expect(no.or(page.getByTestId('dapti-recursos-accept'))).toBeVisible({ timeout: 15_000 });
  if (await no.isVisible()) await no.click();
  expect(names(events)).toEqual([]);
  await page.getByTestId('dapti-recursos-accept').click();
  await toTheForm(page);
  await page.reload();
  await lookAtTheForm(page);
  await at(page, 'publish').click();
  await expect(at(page, 'link')).toContainText('/f/');
  await page.reload();
  await page.waitForLoadState('networkidle');
  for (const event of ['onb_website_asked', 'onb_website_answered', 'onb_form_ready', 'onb_form_seen', 'onb_published']) expect(names(events), event).toContain(event);
  expectOnceAndPrivate(events, TYPED);
  for (const { props } of funnel(events)) expect(props).toMatchObject({ path: 'guide', use_case: 'leads' });
  test.info().annotations.push({ type: 'funnel', description: names(events).join(' > ') });
});
