import { test, expect, type APIRequestContext, type CDPSession, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';

/**
 * A finger that lands on a slider to scroll the page does not answer it.
 * Chromium moves the handle and fires `input` as soon as the finger lands, and
 * cancels the pointer only once the page scrolls, so this needs real touches:
 * they go through CDP, which makes it Chromium only.
 *
 * Point it at other ports with QA_API_URL and QA_WEB_URL.
 */

const API = process.env.QA_API_URL ?? 'http://localhost:4400';
if (process.env.QA_WEB_URL) test.use({ baseURL: process.env.QA_WEB_URL });
test.use({ viewport: { width: 390, height: 700 }, hasTouch: true });
test.skip(({ browserName }) => browserName !== 'chromium', 'real touches need CDP');

const RATING = { key: 'rating', type: 'slider', question: 'Rating?', min: 0, max: 10 };
const LAYOUTS = {
  // The slider comes third: the page has room above it to scroll back to.
  'one page': {
    layout: 'vertical',
    steps: ['a', 'b', RATING, 'c', 'd', 'e', 'f'].map((s) =>
      typeof s === 'string' ? { key: s, type: 'textarea', question: `Question ${s}` } : s,
    ),
  },
  // A long helper makes the one question taller than the phone.
  slides: { steps: [{ ...RATING, helper: 'A line of help to read first. '.repeat(30) }, { key: 'a', type: 'text', question: 'Question a' }] },
};

async function openForm(page: Page, request: APIRequestContext, config: Record<string, unknown>) {
  const me = (await (await request.get(`${API}/v1/me`)).json()) as { accountCode: string };
  const res = await request.post(`${API}/v1/forms`, {
    data: { name: `QA slider scroll ${randomUUID().slice(0, 8)}`, config: { version: 1, ...config } },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { slug } = (await res.json()) as { slug: string };
  await page.goto(`/${me.accountCode}/f/${slug}`);
  const slider = page.locator('input[type="range"]');
  await expect(slider).toBeVisible();
  await slider.evaluate((el) => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    for (const type of ['input', 'pointerup', 'pointercancel']) el.addEventListener(type, () => seen.push(type));
  });
  return { slider, cdp: await page.context().newCDPSession(page) };
}

/** One finger, from a fraction of the track, moved by (dx, dy) and lifted: did the page scroll? */
async function swipe(page: Page, cdp: CDPSession, from: number, dx: number, dy: number) {
  const slider = page.locator('input[type="range"]');
  await slider.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const before = await scroll(page);
  const box = (await slider.boundingBox())!;
  const x = box.x + box.width * from;
  const y = box.y + box.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let i = 1; i <= 12 && (dx || dy); i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x + (dx * i) / 12, y: y + (dy * i) / 12 }],
    });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(200);
  return (await scroll(page)) !== before;
}
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
const scroll = (page: Page) =>
  page.evaluate(() => window.scrollY + [...document.querySelectorAll('*')].reduce((n, el) => n + el.scrollTop, 0));

for (const [layout, config] of Object.entries(LAYOUTS)) {
  test(`${layout}: a scroll that starts on a slider answers nothing, a tap and a drag do`, async ({ page, request }) => {
    const { slider, cdp } = await openForm(page, request, config);
    const number = page.locator('.pf-slider__pill-num');
    await expect(slider).toHaveValue('0');

    // Straight down, and down with some sideways in it.
    for (const dx of [0, 60]) {
      expect(await swipe(page, cdp, 0.6, dx, 150)).toBe(true);
      // The browser did report a value on the way.
      expect(await seen(page)).toEqual(expect.arrayContaining(['input', 'pointercancel']));
      await expect(number).toHaveCount(0);
      await expect(slider).toHaveValue('0');
    }

    await swipe(page, cdp, 0.3, 0, 0);
    await expect(number).toHaveText('3');
    await swipe(page, cdp, 0.31, 150, 0);
    const dragged = await number.textContent();
    expect(Number(dragged)).toBeGreaterThan(5);

    // Answered, a scroll that starts on another number keeps the one chosen.
    expect(await swipe(page, cdp, 0.1, 0, 150)).toBe(true);
    await expect(number).toHaveText(dragged!);
    await expect(slider).toHaveValue(dragged!);
  });
}

test('a form sent after scrolling over an untouched slider carries no value for it', async ({ page, request }) => {
  const { cdp } = await openForm(page, request, LAYOUTS['one page']);
  expect(await swipe(page, cdp, 0.6, 0, 150)).toBe(true);
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST') sent.push(r.postData() ?? '');
  });
  await page.locator('textarea').first().fill('sent after the scroll');
  await page.locator('button.pf__btn:not(.pf__back)').last().click();
  await expect.poll(() => sent.some((b) => b.includes('sent after the scroll'))).toBe(true);
  for (const body of sent) expect(body).not.toMatch(/rating\\*":\s*\d/);
});
