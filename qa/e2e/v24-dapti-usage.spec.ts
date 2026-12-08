import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '@playwright/test';

/**
 * What a person spends on Dapti, end to end, against the stand-in for Dapti in
 * qa/dapti-mock.mjs (booted with the chat on by qa/dev-dapti.sh). Desktop and
 * a 375 px phone (qa/playwright.dapti.config.ts).
 *
 *  - the home never waits for Dapti: the chat draws first, the counter after;
 *  - the counter on first paint (free messages), and on credits with its "i";
 *  - the limit screen: yes to credits once, then the message runs;
 *  - "What is Dapta?": two extra turns, the server adds the instruction;
 *  - no credits: come back tomorrow; billing down: try again;
 *  - a turn that does not start with usage (wrong surface key) never shows;
 *  - the memory note shows once per person;
 *  - none of it lays out wider than the phone.
 */

const MOCK = process.env.QA_DAPTI_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_MOCK_PORT ?? '4499'}`;
const SURFACE_KEY = 'e2e-surface-key-never-in-the-browser';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

type Mode = 'ok' | 'credits' | 'optin' | 'nocredits' | 'paywall' | 'nousage';

async function setMode(mode: Mode) {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode }) });
}

async function streamBodies(): Promise<{ question: string; context_injection: string }[]> {
  const received = (await (await fetch(`${MOCK}/__requests`)).json()) as { body: { question: string; context_injection: string } }[];
  return received.map((r) => r.body);
}

async function restCalls(): Promise<{ method: string; path: string; headers: Record<string, string> }[]> {
  return (await (await fetch(`${MOCK}/__rest`)).json()) as { method: string; path: string; headers: Record<string, string> }[];
}

/** Forget that anyone saw the memory note, straight in the instance's database. */
function forgetMemoryNotice() {
  const Database = createRequire(path.join(repoRoot, 'packages/db/package.json'))('better-sqlite3');
  const db = new Database(path.resolve(repoRoot, process.env.QA_DAPTI_DB ?? '.data/qa-dapti.db'));
  try {
    db.prepare("DELETE FROM announcement_state WHERE announcement_id = 'notice:dapti-memory'").run();
  } finally {
    db.close();
  }
}

async function openHome(page: Page) {
  await page.goto('/admin');
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
}

async function ask(page: Page, text: string) {
  await page.getByTestId('dapti-input').fill(text);
  await page.getByTestId('dapti-send').click();
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
}

test.beforeEach(async () => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
});

test('the home does not wait for a slow Dapti: the chat draws first, the counter after', async ({ page }) => {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'ok', usageDelayMs: 4000 }) });
  await page.goto('/admin', { waitUntil: 'commit' });
  // Well before Dapti answers the usage read, the chat is there and usable...
  await expect(page.getByTestId('dapti-input')).toBeVisible({ timeout: 3000 });
  await expect(page.getByTestId('dapti-usage')).toHaveCount(0);
  // ...and the counter joins it once Dapti does.
  await expect(page.getByTestId('dapti-usage-text')).toHaveText(/3 (of|de) 25/, { timeout: 15_000 });
});

test('the counter shows the free messages on first paint, then credits with what they are', async ({ page }) => {
  await openHome(page);
  await expect(page.getByTestId('dapti-usage-text')).toHaveText(/3 (of|de) 25/);
  await expect(page.getByTestId('dapti-usage')).toHaveAttribute('data-mode', 'free');
  await expect(page.getByTestId('dapti-usage-info')).toHaveCount(0);

  // The server read the allowance with the surface key; the browser never saw it.
  const usageCall = (await restCalls()).find((c) => c.path.endsWith('/usage?surface=dforms'));
  expect(usageCall?.headers['x-dforms-surface-key']).toBe(SURFACE_KEY);

  await setMode('credits');
  await ask(page, 'hola');
  await expect(page.getByTestId('dapti-usage')).toHaveAttribute('data-mode', 'credits', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-usage-text')).toHaveText(/6[.,]840/);
  await page.getByTestId('dapti-usage-info').click();
  await expect(page.getByTestId('dapti-usage-info-text')).toBeVisible();
  await noSideScroll(page);
});

test('at the limit, credits are offered once and the message then runs', async ({ page }) => {
  await setMode('optin');
  await openHome(page);
  await ask(page, 'crea otro form');
  const screen = page.getByTestId('dapti-limit-screen');
  await expect(screen).toHaveAttribute('data-gate', 'optin', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-use-credits')).toContainText(/6[.,]840/);
  await expect(page.getByTestId('dapti-what-is-dapta')).toBeVisible();
  await expect(page.getByTestId('dapti-continue-claude')).toBeVisible();
  await expect(page.getByTestId('dapti-continue-chatgpt')).toBeVisible();
  await expect(page.getByTestId('dapti-input')).toBeDisabled();
  await noSideScroll(page);

  await page.getByTestId('dapti-use-credits').click();
  await expect(screen).toHaveCount(0);
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-usage')).toHaveAttribute('data-mode', 'credits');
  expect((await restCalls()).filter((c) => c.path.endsWith('/credits-consent'))).toHaveLength(1);
  const bodies = await streamBodies();
  expect(bodies.map((b) => b.question)).toEqual(['crea otro form', 'crea otro form']);

  // Consent is stored: the next message runs on credits with no screen.
  await ask(page, 'otro más');
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-limit-screen')).toHaveCount(0);
});

test('"What is Dapta?" spends the two extra turns on Dapta', async ({ page }) => {
  await setMode('optin');
  await openHome(page);
  await ask(page, 'crea otro form');
  await page.getByTestId('dapti-what-is-dapta').click();
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-usage-text')).toHaveText(/26 (of|de) 27/);
  const bodies = await streamBodies();
  expect(bodies).toHaveLength(2);
  expect(bodies[1]!.context_injection.split('\n')[0]).toBe('[dForms]');
  expect(bodies[1]!.context_injection).toContain('Turn 1 of 2');
});

test('with no credits: come back tomorrow, Claude and ChatGPT only', async ({ page }) => {
  await setMode('nocredits');
  await openHome(page);
  await ask(page, 'crea otro form');
  await expect(page.getByTestId('dapti-limit-screen')).toHaveAttribute('data-gate', 'no_credits', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-use-credits')).toHaveCount(0);
  await expect(page.getByTestId('dapti-what-is-dapta')).toHaveCount(0);
  await expect(page.getByTestId('dapti-continue-claude')).toBeVisible();
  await expect(page.getByTestId('dapti-continue-chatgpt')).toBeVisible();
  await noSideScroll(page);
});

test('with billing down, the person can try again', async ({ page }) => {
  await setMode('paywall');
  await openHome(page);
  await ask(page, 'crea otro form');
  await expect(page.getByTestId('dapti-limit-screen')).toHaveAttribute('data-gate', 'paywall_unavailable', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-input')).toBeEnabled();
  await setMode('credits');
  await page.getByTestId('dapti-limit-retry').click();
  await expect(page.getByTestId('dapti-limit-screen')).toHaveCount(0);
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
});

test('a turn that does not start with usage is stopped and Dapti shows as unavailable', async ({ page }) => {
  await setMode('nousage');
  await openHome(page);
  await ask(page, 'crea otro form');
  const box = page.getByTestId('dapti-unavailable');
  await expect(box).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'unavailable');
  // None of the answer reached the page.
  await expect(page.getByTestId('dapti-block')).toHaveCount(0);
  await expect(page.getByText('Leads Q1')).toHaveCount(0);
  expect(await streamBodies()).toHaveLength(1);
});

test('the memory note shows once per person', async ({ page }) => {
  forgetMemoryNotice();
  await openHome(page);
  await expect(page.getByTestId('dapti-memory-notice')).toBeVisible();
  // Stored as seen once on screen: the next visit does not show it.
  await expect.poll(async () => {
    await page.reload();
    await expect(page.getByTestId('dapti-chat')).toBeVisible();
    return page.getByTestId('dapti-memory-notice').count();
  }).toBe(0);
});
