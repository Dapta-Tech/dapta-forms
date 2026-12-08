import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Switching workspace from the home with the chat with Dapti, end to end, on
 * a desktop and on a 375 px phone (qa/playwright.dapti.config.ts, booted by
 * qa/dev-dapti.sh with the stand-in for Dapti in qa/dapti-mock.mjs).
 *
 *  - in the middle of a conversation (a turn still streaming), a switch puts
 *    up the full-screen "Switching to {name}" state, then lands on the new
 *    workspace's home with an empty chat, the rail naming it;
 *  - a reload there does not bring back the old workspace's conversation, and
 *    Back does not return to the old workspace's page;
 *  - a switch that does not go through takes the overlay away, says so, and
 *    leaves the person where they were, conversation included;
 *  - a switch made in another tab, then "Reload in" on this one, lands the
 *    same way.
 *
 * QA_SWITCH_SHOTS=<dir> saves the overlay and the landing as screenshots.
 */

const MOCK = process.env.QA_DAPTI_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_MOCK_PORT ?? '4499'}`;
const API = `http://localhost:${process.env.QA_DAPTI_API_PORT ?? '4410'}`;
const SHOTS = process.env.QA_SWITCH_SHOTS;
const OTHER = 'Beta Studio e2e';

async function setMode(mode: string) {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode }) });
}

/** The second workspace to switch to (the local provider's person owns it). */
async function ensureOtherWorkspace(request: APIRequestContext): Promise<void> {
  const list = (await (await request.get(`${API}/v1/workspaces`)).json()) as { accountName: string }[];
  if (list.some((w) => w.accountName === OTHER)) return;
  const res = await request.post(`${API}/v1/workspaces`, { data: { name: OTHER } });
  expect(res.ok(), 'POST /v1/workspaces should create the second workspace').toBeTruthy();
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1000) < 768;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}-${isPhone(page) ? 'mobile' : 'desktop'}.png`) });
}

async function openHome(page: Page) {
  await page.goto('/admin');
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
}

/** Types and sends a message (retried until the hydrated composer holds it). */
async function send(page: Page, text: string) {
  await expect(async () => {
    await page.getByTestId('dapti-input').fill(text);
    await expect(page.getByTestId('dapti-send')).toBeEnabled({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await page.getByTestId('dapti-send').click();
}

async function currentName(page: Page): Promise<string> {
  if (isPhone(page)) return ((await page.getByTestId('mobile-workspace-chip').textContent()) ?? '').trim();
  return ((await page.getByTestId('workspace-current').first().textContent()) ?? '').trim();
}

async function pickWorkspace(page: Page, name: string) {
  if (isPhone(page)) await page.getByTestId('mobile-workspace-chip').click();
  await page.getByTestId('workspace-switcher-trigger').filter({ visible: true }).first().click();
  await page.getByTestId('workspace-option').filter({ hasText: name }).click();
}

/** Holds the switch's server action for a while, so the overlay can be looked at. */
async function slowServerActions(page: Page, ms: number) {
  await page.route('**/admin**', async (route) => {
    const req = route.request();
    if (req.method() === 'POST' && req.headers()['next-action']) await new Promise((r) => setTimeout(r, ms));
    await route.continue();
  });
}

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  await ensureOtherWorkspace(request);
  await request.dispose();
});

test.beforeEach(async () => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
});

test('a switch in the middle of a conversation shows the overlay, then lands on an empty home in the new workspace', async ({ page }) => {
  await setMode('slow');
  await openHome(page);
  const from = await currentName(page);
  expect(from).not.toBe(OTHER);

  await send(page, 'crea un form de leads');
  // The turn is streaming (the stand-in spaces its tokens far apart).
  await expect(page.getByTestId('dapti-assistant-message').first()).toHaveAttribute('data-status', /streaming|still_working/);

  await slowServerActions(page, 1200);
  await pickWorkspace(page, OTHER);

  const overlay = page.getByTestId('workspace-switch-overlay');
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId('workspace-switch-label')).toHaveText(new RegExp(`^(Switching to|Cambiando a) ${OTHER}$`));
  // Covers the whole viewport, nothing behind it takes a click.
  const box = await overlay.boundingBox();
  const vp = page.viewportSize()!;
  expect(box).toMatchObject({ x: 0, y: 0, width: vp.width, height: vp.height });
  await expect(page.getByTestId('workspace-switch-scope')).toHaveAttribute('inert', '');
  // The page behind is blurred, and the label sits in the middle of the screen.
  const look = await overlay.evaluate((el) => {
    const backdrop = getComputedStyle(el.querySelector('.ws-switch-backdrop')!);
    const label = el.querySelector('.ws-switch-label')!.getBoundingClientRect();
    return { blur: backdrop.backdropFilter || backdrop.getPropertyValue('-webkit-backdrop-filter'), fixed: backdrop.position, top: label.top };
  });
  expect(look.blur).toContain('blur');
  expect(look.fixed).toBe('fixed');
  expect(Math.abs(look.top - vp.height / 2)).toBeLessThan(40);
  // Past the 160 ms fade-in, so the picture shows the overlay as it settles.
  await page.waitForTimeout(250);
  await shot(page, 'switch-overlay');

  // The new page: the overlay goes once its home has rendered.
  await page.waitForURL('**/admin');
  await expect(overlay).toBeHidden({ timeout: 15_000 });
  expect(await currentName(page)).toBe(OTHER);
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(0);
  await expect(page.getByTestId('dapti-user-message')).toHaveCount(0);
  await expect(page.getByTestId('dapti-input')).toHaveValue('');
  await expect(page.locator('html')).not.toHaveClass(/ws-switching/);
  await shot(page, 'switch-landing');

  // A few seconds on, the old turn has not come back into this home.
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(0);

  // A reload stays in the new workspace with an empty chat.
  await page.reload();
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
  expect(await currentName(page)).toBe(OTHER);
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(0);
  await expect(page.getByTestId('workspace-switch-overlay')).toHaveCount(0);
  const kept = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('dapti:conv:') || k.startsWith('dapti:inflight:')));
  expect(kept).toEqual([]);
});

test('Back after a switch does not return to the old workspace\'s page', async ({ page }) => {
  await openHome(page);
  await page.goto('/admin/forms');
  await pickWorkspace(page, OTHER);
  await page.waitForURL('**/admin');
  await expect(page.getByTestId('workspace-switch-overlay')).toBeHidden({ timeout: 15_000 });
  // The switch replaced the forms page of the old workspace in the history.
  await page.goBack();
  await expect(page).not.toHaveURL(/\/admin\/forms$/);
});

test('a switch that does not go through takes the overlay away and leaves the conversation as it was', async ({ page }) => {
  await openHome(page);
  const from = await currentName(page);
  await send(page, 'hola');
  await expect(page.getByTestId('dapti-assistant-message').first()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });

  // The call never reaches the server.
  await page.route('**/admin**', (route) =>
    route.request().method() === 'POST' && route.request().headers()['next-action'] ? route.abort() : route.continue(),
  );
  await pickWorkspace(page, OTHER);

  await expect(page.getByRole('alert').filter({ hasText: /Could not switch workspaces|No se pudo cambiar de workspace/ })).toBeVisible();
  await expect(page.getByTestId('workspace-switch-overlay')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveClass(/ws-switching/);
  expect(await currentName(page)).toBe(from);
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(1);
  // Usable again: the composer takes text (on a phone, once the drawer the
  // switch was picked from is closed; it stays open so a retry is one tap).
  if (isPhone(page)) {
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('mobile-workspace-chip')).toHaveAttribute('aria-expanded', 'false');
  }
  await page.getByTestId('dapti-input').fill('sigo aqui');
  await expect(page.getByTestId('dapti-input')).toHaveValue('sigo aqui');
});

test('after a switch in another tab, "Reload in" lands on an empty home in that workspace', async ({ page, context }) => {
  await openHome(page);
  const from = await currentName(page);
  await send(page, 'hola');
  await expect(page.getByTestId('dapti-assistant-message').first()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });

  // Another tab moves dForms to the other workspace.
  const other = await context.newPage();
  await openHome(other);
  await pickWorkspace(other, OTHER);
  await other.waitForURL('**/admin');
  await expect(other.getByTestId('workspace-switch-overlay')).toBeHidden({ timeout: 15_000 });
  await other.close();

  // Back on this tab: the next message is refused and the card offers the way out.
  await page.bringToFront();
  await page.getByTestId('dapti-input').fill('otra cosa');
  await page.getByTestId('dapti-send').click({ trial: false }).catch(() => undefined);
  const card = page.getByTestId('dapti-workspace-changed');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await page.getByTestId('dapti-workspace-reload').click();

  await page.waitForURL('**/admin');
  await expect(page.getByTestId('workspace-switch-overlay')).toBeHidden({ timeout: 15_000 });
  expect(await currentName(page)).toBe(OTHER);
  expect(OTHER).not.toBe(from);
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(0);
});
