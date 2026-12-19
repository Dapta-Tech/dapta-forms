import { test, expect, type Page } from '@playwright/test';
import { mount } from './mount';

/**
 * The rail scrolls without drawing a scrollbar.
 *
 * On a short window the rail's menu overflows. A classic scrollbar then drew
 * a gray track down its right edge and took its width out of the column: 11px
 * of a 64px collapsed rail, so every icon slid left the moment the window got
 * short. The menu hides the bar and keeps the scrolling, so nothing becomes
 * unreachable.
 *
 * Only the menu scrolls (`sidebar-nav`): the header and the footer stay put
 * (admin-shell.tsx, `navScrollClass`), so that list is what is measured.
 *
 * Playwright's Chromium hides scrollbars by default; that flag is dropped here
 * so the classic bar exists, which is what a "show scroll bars: always" Mac or
 * a Windows/Linux desktop draws.
 */
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

/** The rail on screen: the desktop aside, or the open drawer. */
const RAIL = 'aside:visible';
/** Its menu, the one part of it that scrolls. */
const LIST = `${RAIL} [data-testid="sidebar-nav"]`;

async function railBox(page: Page) {
  const width = await page.locator(RAIL).first().evaluate((el) => el.offsetWidth);
  const list = await page.locator(LIST).first().evaluate((el) => ({
    // A classic bar would come out of the list's own width.
    width: el.offsetWidth,
    inner: el.clientWidth,
    overflows: el.scrollHeight > el.clientHeight,
    scrollTop: el.scrollTop,
  }));
  return { width, list };
}

const CASES = [
  { name: 'desktop rail, collapsed', viewport: { width: 1440, height: 600 }, collapsed: true, width: 64 },
  { name: 'desktop rail, expanded', viewport: { width: 1440, height: 600 }, collapsed: false, width: 240 },
  { name: 'mobile drawer', viewport: { width: 390, height: 560 }, collapsed: false, width: 320 },
] as const;

for (const theme of ['light', 'dark'] as const) {
  for (const c of CASES) {
    test.describe(`${c.name} on a short window (${theme})`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize(c.viewport);
        await mount(page, `<div data-admin-home='${JSON.stringify({ locale: 'en', collapsed: c.collapsed })}'></div>`, theme);
        if (c.viewport.width < 768) await page.getByRole('button', { name: /open navigation/i }).click();
      });

      test('overflows, draws no scrollbar, and keeps its full width for its content', async ({ page }) => {
        const box = await railBox(page);
        expect(box.list.overflows, 'the menu has to overflow for this to mean anything').toBe(true);
        expect(box.width).toBe(c.width);
        expect(box.list.inner).toBe(box.list.width);
      });

      test('still scrolls by wheel and brings a Tab target into view', async ({ page }) => {
        const list = page.locator(LIST).first();
        await list.hover();
        await page.mouse.wheel(0, 400);
        await expect.poll(async () => (await railBox(page)).list.scrollTop).toBeGreaterThan(0);
        await list.evaluate((el) => (el.scrollTop = 0));
        // The last control of the menu sits below the fold. Tab until it has
        // focus: the menu must have scrolled it into view.
        const last = list.locator('a:visible, button:visible').last();
        for (let i = 0; i < 40; i += 1) {
          if (await last.evaluate((el) => el === document.activeElement)) break;
          await page.keyboard.press(test.info().project.name === 'webkit' ? 'Alt+Tab' : 'Tab');
        }
        await expect(last).toBeFocused();
        const inView = await last.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const box = el.closest('[data-testid="sidebar-nav"]')!.getBoundingClientRect();
          return r.top >= box.top - 1 && r.bottom <= box.bottom + 1;
        });
        expect(inView).toBe(true);
      });
    });
  }
}
