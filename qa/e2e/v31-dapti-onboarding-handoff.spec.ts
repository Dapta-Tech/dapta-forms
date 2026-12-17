import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Locator, type Page } from '@playwright/test';

/**
 * From the wizard to Dapti's script, through the wizard's own screens, on a
 * desktop and on a phone (qa/playwright.dapti-preview.config.ts).
 *
 * The other onboarding specs open the script's address themselves. Here the
 * person answers the wizard (or, on their way to a guide, watches it finish by
 * itself) and must land on the address the completion computed, with the
 * script on screen: never on the bare home. Also when the completion is slow,
 * when the button gets a double click, and in English.
 */

const MOCK = process.env.QA_DAPTI_PREVIEW_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_MOCK_PORT ?? '4498'}`;
const API = process.env.QA_DAPTI_PREVIEW_API_URL ?? `http://localhost:${process.env.QA_DAPTI_PREVIEW_API_PORT ?? '4420'}`;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
/** A published guide of the catalog, the one v30 walks. */
const GUIDE = 'hook-de-dolor';

/** Someone new, in a workspace that reaches Dapti (as a real one does), signed in on the wizard. */
async function signUp(page: Page) {
  const email = `qa-handoff-${randomUUID().slice(0, 8)}@example.com`;
  const me = (await fetch(`${API}/v1/me`, { headers: { 'x-quill-email': email } }).then((r) => r.json())) as { accountId: string };
  const Database = createRequire(path.join(repoRoot, 'packages/db/package.json'))('better-sqlite3');
  const db = new Database(path.join(repoRoot, '.data/qa-dapti-preview.db'));
  try {
    db.prepare("UPDATE account SET external_id = ?, timezone = 'UTC' WHERE id = ?").run(randomUUID(), me.accountId);
  } finally {
    db.close();
  }
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(email);
  await Promise.all([page.waitForURL(/\/onboarding/), page.locator('button[type="submit"]').click()]);
  return email;
}

/** Answer whatever each screen asks until the last one, "Create my form". */
async function reachLastScreen(page: Page) {
  const create = page.getByTestId('onboarding-create');
  for (let i = 0; i < 10; i++) {
    await expect(page.locator('.ob__eyebrow').or(create).first()).toBeVisible();
    if (await create.isVisible()) return;
    const progress = (await page.locator('.ob__eyebrow').textContent())!;
    const cta = page.locator('.ob__cta');
    const tel = page.locator('.pf__fields input[type="tel"]');
    if (await tel.isVisible()) {
      await tel.fill('3001234567');
      await cta.click();
    } else if (await page.locator('.pf__fields input[type="range"]').count()) {
      await cta.click();
    } else {
      const trigger = page.locator('.pf__fields [role="combobox"], .pf__fields [aria-haspopup="listbox"]').first();
      if (await trigger.count()) {
        await trigger.click();
        await page.getByRole('option').first().click();
        await cta.click();
      } else {
        await page.locator('.pf__fields button').first().click();
      }
    }
    await expect(page.locator('.ob__eyebrow', { hasText: progress })).toHaveCount(0);
  }
  await expect(create).toBeVisible();
}

/** A completion as slow as a real one on a poor connection. */
async function slowCompletion(page: Page, ms: number) {
  await page.route('**/onboarding*', async (route) => {
    if (route.request().method() === 'POST' && route.request().headers()['next-action']) await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  });
}

/**
 * Every address the page goes to. The script takes its parameters out of the
 * address once it has them, so the one the completion computed is looked for
 * among those, not in the address bar at the end.
 */
function addresses(page: Page): string[] {
  const seen: string[] = [];
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) seen.push(frame.url());
  });
  return seen;
}

/** Landed on `address`, with the script on screen, and still on it a moment later: nothing sends them on to the bare home. */
async function landsOn(page: Page, seen: string[], address: RegExp, script: Locator) {
  await expect.poll(() => seen.filter((url) => address.test(url)), { timeout: 20_000 }).not.toHaveLength(0);
  await expect(script).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1_500);
  await expect(script).toBeVisible();
  await expect(page).toHaveURL(/\/admin(\?|$)/);
}

const GENERAL = /\/admin\?start=chat&use_case=[a-z_]+$/;

for (const locale of ['es-CO', 'en-US']) {
  test.describe(`the general path (${locale})`, () => {
    test.use({ locale });

    test('the last screen lands on the script of their use case', async ({ page }) => {
      await signUp(page);
      await reachLastScreen(page);
      const seen = addresses(page);
      await page.getByTestId('onboarding-create').click();
      await landsOn(page, seen, GENERAL, page.getByTestId('dapti-script-website'));
    });
  });
}

test('a slow completion still lands on the script', async ({ page }) => {
  await signUp(page);
  await reachLastScreen(page);
  await slowCompletion(page, 4_000);
  const seen = addresses(page);
  await page.getByTestId('onboarding-create').click();
  await landsOn(page, seen, GENERAL, page.getByTestId('dapti-script-website'));
});

test('a double click lands on the script once, with no wizard behind it', async ({ page }) => {
  await page.goto('/login');
  await signUp(page);
  await reachLastScreen(page);
  await slowCompletion(page, 1_500);
  const seen = addresses(page);
  await page.getByTestId('onboarding-create').dblclick();
  await landsOn(page, seen, GENERAL, page.getByTestId('dapti-script-website'));
  // Back leaves the home for what was there before the wizard, never a step of it.
  await page.goBack();
  await expect(page).not.toHaveURL(/\/onboarding/);
});

for (const locale of ['es-CO', 'en-US']) {
  test.describe(`the guide path (${locale})`, () => {
    test.use({ locale });

    test("the wizard finishes by itself and lands on the guide's script", async ({ page, context, baseURL }) => {
      // What the landing's guide link leaves parked for after the sign up (lib/return-path.ts).
      await context.addCookies([{ name: 'quill_next', value: `/admin/playbooks/${GUIDE}`, url: baseURL! }]);
      const seen = addresses(page);
      await signUp(page);
      const address = new RegExp(`/admin\\?start=chat&flow=recursos&guide=${GUIDE}(&use_case=[a-z_]+)?$`);
      await landsOn(page, seen, address, page.getByTestId('dapti-recursos-recs-no').or(page.getByTestId('dapti-recursos-accept')).first());
    });
  });
}

test.describe('in Spanish', () => {
  test.use({ locale: 'es-CO' });

  test('on a 393 px phone, "Vista previa" is whole beside the bar buttons once the form is built', async ({ page }) => {
    test.skip((page.viewportSize()?.width ?? 1280) >= 768, 'phone layout');
    await page.setViewportSize({ width: 393, height: 852 });
    const email = await signUp(page);
    // The stand-in of Dapti's dForms skill builds this person's form through the API.
    await fetch(`${MOCK}/__onboarding`, {
      method: 'POST',
      body: JSON.stringify({ api: API, headers: { 'x-quill-email': email }, faults: [], stageMs: 300 }),
    });
    await reachLastScreen(page);
    await page.getByTestId('onboarding-create').click();
    const at = (id: string) => page.getByTestId(`dapti-script-${id}`);
    await at('no-website').click();
    await at('business').fill('Autos Ejemplo');
    await at('sells').fill('carros usados');
    await at('customers').fill('familias de la ciudad');
    await at('business-submit').click();
    await at('logo-skip').click();
    await at('brand-confirm').click();
    await at('approve').click({ timeout: 20_000 });
    const tab = page.getByTestId('dapti-tab-preview');
    await expect(tab).toBeVisible({ timeout: 20_000 });
    // At its widest: the info button a Dapta deployment adds (a stand-in where
    // this one has none) and the chat's waiting dot.
    await page.evaluate(() => {
      const history = document.querySelector('[data-testid="dapti-history-anchor"]');
      if (!document.querySelector('[data-testid="dapti-info"]') && history) {
        const info = document.createElement('span');
        info.style.cssText = 'display:inline-block;width:44px;height:44px;flex:none';
        history.before(info);
      }
      const chat = document.querySelector('[data-testid="dapti-tab-chat"]');
      if (chat && !document.querySelector('[data-testid="dapti-waiting-dot"]')) {
        const dot = document.createElement('span');
        dot.className = 'h-2 w-2 shrink-0 rounded-full bg-signal';
        chat.append(dot);
      }
    });
    for (const id of ['dapti-tab-chat', 'dapti-tab-preview']) {
      const cut = await page.getByTestId(id).locator('.truncate').evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(cut, `${id} whole at 393 px`).toBe(false);
    }
  });
});
