import { test, expect, type Page } from '@playwright/test';

/**
 * The wizard's URL mirror — `/onboarding?step=N` — from the outside.
 *
 * The unit tests pin the pure halves (`stepParam`, `stepIndexFromSearch`); what
 * only a browser can show is the wiring between three history writers that have
 * to agree:
 *
 *  1. The mount stamp is a REPLACE: question one and the bare `/onboarding` are
 *     one history entry, so browser-back from the first question exits the
 *     wizard instead of stepping to itself.
 *  2. Every move is a PUSH, and popstate moves the WIZARD, not just the URL —
 *     the half the Dapta adminpanel is missing, where back walks `?step=` while
 *     the screen stays put.
 *  3. A direct `?step=N` load is normalized by the server page: answers live
 *     only in client state, so the wizard restarts at question one and the URL
 *     must say so rather than lie to analytics.
 *  4. Finishing takes the wizard's entries out of the history, a reload halfway
 *     included, so back from the home never walks into them; and nothing that
 *     counts page views hears that move as one more view of step one.
 *
 * Local runs have no IAM_BASE_URL, so every fresh account resolves to the COLD
 * cohort: six questions starting with the phone screen, then the template
 * picker. Under test: apps/web/app/onboarding/{page,wizard}.tsx.
 */

/** A brand-new dev identity. The API's local stub JIT-creates its account. */
function freshEmail(tag: string): string {
  return `qa-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@onboarding.test`;
}

/** Sign the browser in as `email` through the real local-dev login screen. */
async function signIn(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await page.fill('input[name="email"]', email);
  await Promise.all([page.waitForURL(/\/(admin|onboarding)/), page.click('button[type="submit"]')]);
}

/** The cold cohort's first question: type a usable phone, then Continue. */
async function answerPhone(page: Page): Promise<void> {
  const tel = page.locator('.pf__fields input[type="tel"]');
  await expect(tel).toBeVisible();
  await tel.fill('3001234567');
  await page.locator('.ob__cta').click();
}

test.describe('the step in the URL', () => {
  test('stamps, pushes, and follows the browser buttons', async ({ page }) => {
    await signIn(page, freshEmail('stepurl'));

    // Arrival: the mount effect re-writes the bare `/onboarding` entry.
    await page.waitForURL(/\/onboarding\?step=1$/);
    await expect(page.locator('.ob__eyebrow')).toContainText('1 of 6');

    // Answering pushes the next step.
    await answerPhone(page);
    await page.waitForURL(/\/onboarding\?step=2$/);
    await expect(page.locator('.ob__eyebrow')).toContainText('2 of 6');

    // The in-page back arrow mirrors too. `button.pf__back`, not `.pf__back`:
    // the topbar keeps a placeholder SPAN with the same class for centering.
    await page.locator('button.pf__back').click();
    await page.waitForURL(/\/onboarding\?step=1$/);
    await expect(page.locator('.ob__eyebrow')).toContainText('1 of 6');

    // Browser BACK returns to the pushed `?step=2` entry — and the wizard
    // follows the URL: question two is genuinely on screen, not just named in
    // the address bar. This is the popstate half.
    await page.goBack();
    await page.waitForURL(/\/onboarding\?step=2$/);
    await expect(page.locator('.ob__eyebrow')).toContainText('2 of 6');
  });

  test('normalizes a direct ?step=N load back to the first question', async ({ page }) => {
    await signIn(page, freshEmail('deeplink'));
    await page.waitForURL(/\/onboarding\?step=1$/);

    // A deep link cannot restore answers that never left the client, so the
    // page strips the stale step and the wizard re-stamps step one.
    await page.goto('/onboarding?step=5');
    await page.waitForURL(/\/onboarding\?step=1$/);
    await expect(page.locator('.ob__eyebrow')).toContainText('1 of 6');
  });
});

/** Answer whatever each screen asks until the last one, "Create my form". */
async function reachLastScreen(page: Page): Promise<void> {
  const create = page.getByTestId('onboarding-create');
  for (let i = 0; i < 10; i++) {
    await expect(page.locator('.ob__eyebrow').or(create)).toBeVisible();
    if (await create.isVisible()) return;
    const progress = await page.locator('.ob__eyebrow').textContent();
    const tel = page.locator('.pf__fields input[type="tel"]');
    const cta = page.locator('.ob__cta');
    if (await tel.isVisible()) {
      await answerPhone(page);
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
    await expect(page.locator('.ob__eyebrow', { hasText: progress! })).toHaveCount(0);
  }
}

test.describe("the browser's back once the wizard is over", () => {
  for (const reload of [false, true]) {
    test(reload ? 'leaves the site after a reload halfway' : 'leaves the site', async ({ page }) => {
      await page.goto('about:blank');
      await signIn(page, freshEmail(reload ? 'backreload' : 'back'));
      await page.waitForURL(/\/onboarding\?step=1$/);
      const before = await page.evaluate(() => history.length);
      if (reload) {
        await answerPhone(page);
        await page.waitForURL(/\/onboarding\?step=2$/);
        await page.locator('.pf__fields button').first().waitFor();
        await page.reload();
        // The wizard's own page first: the reloaded one passes by `?step=1` too.
        await expect(page.locator('.ob__eyebrow')).toContainText('1 of 6');
        await page.waitForURL(/\/onboarding\?step=1$/);
      }
      // What a tag that counts page views on `popstate` sees: it listens once
      // the page is interactive, as a tag manager's container does.
      const heard: string[] = [];
      await page.exposeFunction('__heard', (url: string) => void heard.push(url));
      await page.evaluate(() => {
        window.addEventListener('popstate', () => (window as unknown as { __heard(u: string): void }).__heard(location.pathname + location.search));
      });
      await reachLastScreen(page);

      // A completion as slow as a real one: the tags group faster changes.
      await page.route('**/onboarding*', async (route) => {
        if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 2_000));
        await route.continue();
      });
      const visited: string[] = [];
      await page.getByTestId('onboarding-create').click();
      await page.waitForURL(/\/admin/);
      await expect(page.getByTestId('dapti-home').or(page.locator('main')).first()).toBeVisible();
      expect(heard).toEqual([]);

      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) visited.push(frame.url());
      });
      // Only what was there before the wizard is behind the home.
      await page.evaluate(() => history.back());
      await page.waitForTimeout(2_500);
      expect(before).toBeGreaterThan(1);
      expect(visited.filter((url) => url.includes('/onboarding'))).toEqual([]);
    });
  }
});
