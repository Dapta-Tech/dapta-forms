import { test, expect, type Page } from '@playwright/test';
import { mount } from './mount';

/**
 * The foot of the desktop rail: the referral entry, Help, the theme toggle and
 * the profile button.
 *
 * In the form builder the rail rests at 64px and widens under the pointer, so
 * whatever sits at the foot must stay where it is while that happens: a button
 * that moves between aiming and clicking hands the click to its neighbour.
 *
 * And the foot may not eat the menu: on a short window the folded rail keeps
 * its rows in sight and the profile button inside the window, and the referral
 * entry and Help wait at the end of the list, one scroll away.
 */

const EDITOR = '/admin/forms/f1/edit';
const rail = 'aside:not([role="dialog"])';

async function open(page: Page, size: { width: number; height: number }, spec: object, groups: string[] = []) {
  await page.setViewportSize(size);
  // A blank page has no origin, so no localStorage: the shell copes, and the
  // groups a person left open are opened here by hand instead.
  await mount(page, `<div data-admin-home='${JSON.stringify({ referral: true, ...spec })}'></div>`);
  for (const group of groups) {
    await page.locator(`${rail} [data-testid="rail-toggle"]`).click();
    await page.locator(`${rail} [data-testid="nav-${group}"]`).click();
    await page.mouse.click(900, 20);
    await page.mouse.move(900, 20);
    await expect.poll(() => width(page)).toBe(64);
  }
}

const width = (page: Page) => page.locator(rail).evaluate((el) => el.getBoundingClientRect().width);

/** The control painted at a point: its test id, or its accessible name. */
const controlAt = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([px, py]) => {
      const el = document.elementFromPoint(px!, py!)?.closest('a, button');
      // The toggle's name is stable for a given theme.
      return el?.getAttribute('data-testid') ?? el?.getAttribute('aria-label') ?? null;
    },
    [x, y],
  );

const FOOT = {
  referral: '[data-testid="nav-referral"]',
  help: '[data-testid="nav-help"]',
  theme: 'button[aria-label^="Theme"]',
  profile: '[data-testid="profile-menu-trigger"]',
} as const;

/** Where a person aims at an icon: its middle, and well off it. */
const AIM = [
  [0, 0],
  [-14, -14],
  [14, -14],
  [-14, 14],
  [14, 14],
] as const;

test.describe('the form builder: what is under the pointer stays there while the rail widens', () => {
  for (const height of [480, 560, 620, 660, 720, 800, 900]) {
    for (const groups of [[], ['more']]) {
      test(`1280x${height}${groups.length ? ', with More left open' : ''}`, async ({ page }) => {
        await open(page, { width: 1280, height }, { path: EDITOR }, groups);
        const aimed: string[] = [];
        for (const [name, selector] of Object.entries(FOOT)) {
          const control = page.locator(`${rail} ${selector}`);
          // Not in sight on a short window: nobody can aim at it there.
          if (!(await control.isVisible())) continue;
          aimed.push(name);
          const box = (await control.boundingBox())!;
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          const under = () => Promise.all(AIM.map(([dx, dy]) => controlAt(page, x + dx, y + dy)));
          const own = await control.evaluate((el) => el.getAttribute('data-testid') ?? el.getAttribute('aria-label'));
          expect(await under(), `${name} at rest`).toEqual(AIM.map(() => own));
          await page.mouse.move(x, y);
          await expect.poll(() => width(page)).toBe(240);
          expect(await under(), `${name} once the rail is wide`).toEqual(AIM.map(() => own));
          const wide = (await control.boundingBox())!;
          expect(wide.y + wide.height / 2, `${name} at the same height`).toBe(y);
          await page.mouse.move(900, 20);
          await expect.poll(() => width(page)).toBe(64);
        }
        // Pinned where the folded rail's whole menu fits above the foot (`data-foot-late`).
        expect(aimed).toEqual(height >= 720 ? ['referral', 'help', 'theme', 'profile'] : ['theme', 'profile']);
      });
    }
  }
});

/** The menu's rows a person sees whole, in the folded rail. */
const rowsInSight = (page: Page) =>
  page.locator(`${rail} [data-testid="sidebar-nav"]`).evaluate((nav) => {
    const box = nav.getBoundingClientRect();
    return [...nav.querySelectorAll(':scope > ul > li')].filter((li) => {
      const r = li.getBoundingClientRect();
      return r.top >= box.top && r.bottom <= box.bottom;
    }).length;
  });

test.describe('a short window: the folded rail keeps its menu', () => {
  for (const [w, h, rows] of [
    [844, 340, 1],
    [844, 390, 2],
    [932, 430, 2],
    [853, 453, 3],
    [1024, 500, 3],
    [1280, 560, 4],
    [1280, 720, 6],
  ] as const) {
    test(`${w}x${h}`, async ({ page }) => {
      await open(page, { width: w, height: h }, { path: '/admin', collapsed: true });
      expect(await rowsInSight(page)).toBeGreaterThanOrEqual(rows);
      const profile = (await page.locator(`${rail} ${FOOT.profile}`).boundingBox())!;
      expect(profile.y + profile.height).toBeLessThanOrEqual(h);
      // What gave way is at the end of the list, not gone.
      for (const selector of [FOOT.help, FOOT.referral]) {
        const el = page.locator(`${rail} ${selector}`);
        await el.scrollIntoViewIfNeeded();
        const box = (await el.boundingBox())!;
        expect(await controlAt(page, box.x + box.width / 2, box.y + box.height / 2)).toBe(
          await el.getAttribute('data-testid'),
        );
      }
    });
  }

  // A pinned foot covers the end of the list: it is pinned only where the
  // whole menu fits above it, "More" included, at rest and widened.
  // With Dapti's row and More left open (its rows drawn when the rail widens),
  // the threshold that fits the bare menu does not: the rows drawn decide.
  const shells = [
    { name: '', spec: {}, groups: [] },
    { name: ', Dapti and More open', spec: { dapti: true, productHunt: true }, groups: ['more'] },
  ];
  for (const shell of shells)
  for (const height of [640, 660, 680, 700, 720, 730, 745, 760, 800]) {
    test(`the form builder at 1280x${height}${shell.name}: More is in sight, never under the foot`, async ({ page }) => {
      await open(page, { width: 1280, height }, { path: EDITOR, ...shell.spec }, shell.groups);
      const more = page.locator(`${rail} [data-testid="nav-more"]`);
      const inSight = () =>
        more.evaluate((el) => {
          const nav = el.closest('[data-testid="sidebar-nav"]')!.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.top >= nav.top - 1 && r.bottom <= nav.bottom + 1 && el.contains(top);
        });
      expect(await inSight(), 'folded').toBe(true);
      await page.mouse.move(32, 200);
      await expect.poll(() => width(page)).toBe(240);
      expect(await inSight(), 'widened').toBe(true);
    });
  }

  // The rows drawn decide, not a window height: two more rows (a workspace
  // whose menu is longer, a taller font) leave no room for the foot at a
  // height where the bare menu has it, and a menu with no referral entry
  // keeps it pinned lower than the bare one could.
  for (const height of [720, 745, 760]) {
    test(`the form builder at 1280x${height} with two more rows: More is never under the foot`, async ({ page }) => {
      await open(page, { width: 1280, height }, { path: EDITOR });
      await page.locator(`${rail} [data-testid="sidebar-nav"] > ul`).evaluate((list) => {
        for (const label of ['Extra one', 'Extra two']) {
          const row = list.lastElementChild!.cloneNode(true) as HTMLElement;
          row.querySelectorAll('[data-testid]').forEach((el) => el.removeAttribute('data-testid'));
          row.setAttribute('aria-label', label);
          list.insertBefore(row, list.lastElementChild);
        }
      });
      const more = page.locator(`${rail} [data-testid="nav-more"]`);
      await expect
        .poll(() =>
          more.evaluate((el) => {
            const nav = el.closest('[data-testid="sidebar-nav"]')!.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return r.bottom <= nav.bottom + 1 && el.contains(top);
          }),
        )
        .toBe(true);
    });
  }

  test('the form builder at 1280x680 with no referral entry pins its foot', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 680 });
    await mount(page, `<div data-admin-home='${JSON.stringify({ path: EDITOR })}'></div>`);
    const help = page.locator(`${rail} ${FOOT.help}`);
    await expect(help).toBeVisible();
    expect(await help.evaluate((el) => getComputedStyle(el.closest('[data-testid="sidebar-foot"]')!).position)).toBe('sticky');
  });

  test('the form builder leaves the foot to the wide rail, one hover away', async ({ page }) => {
    await open(page, { width: 1280, height: 560 }, { path: EDITOR });
    const help = page.locator(`${rail} ${FOOT.help}`);
    await expect(help).toBeHidden();
    await page.mouse.move(32, 200);
    await expect.poll(() => width(page)).toBe(240);
    await help.scrollIntoViewIfNeeded();
    await help.click();
    await expect(page.locator('[data-testid="nav-help-flyout"]')).toBeVisible();
  });
});

test.describe('from a laptop up: the foot is in sight without scrolling', () => {
  for (const collapsed of [false, true]) {
    test(`${collapsed ? 'folded' : 'open, with More open'}`, async ({ page }) => {
      await open(page, { width: 1280, height: 800 }, { path: '/admin', collapsed });
      if (!collapsed) {
        await page.locator(`${rail} [data-testid="nav-more"]`).click();
      }
      const tops: number[] = [];
      for (const [name, selector] of Object.entries(FOOT)) {
        const box = (await page.locator(`${rail} ${selector}`).boundingBox())!;
        expect(await controlAt(page, box.x + 20, box.y + box.height / 2), name).toBe(
          await page
            .locator(`${rail} ${selector}`)
            .evaluate((el) => el.getAttribute('data-testid') ?? el.getAttribute('aria-label')),
        );
        tops.push(box.y);
      }
      // One foot, not two: the rows follow each other at the rail's own 4px step.
      const steps = collapsed ? [48, 48, 48] : [48, 0, 48];
      expect(tops.slice(1).map((y, i) => y - tops[i]!)).toEqual(steps);
    });
  }

  test('a link reached with Tab stops above the foot, never under it', async ({ page }) => {
    await open(page, { width: 1280, height: 640 }, { path: '/admin' });
    await page.locator(`${rail} [data-testid="nav-more"]`).click();
    const last = page.locator(`${rail} [data-testid="nav-more-list"] a`).last();
    await page.locator(`${rail} [data-testid="nav-more"]`).focus();
    while (!(await last.evaluate((el) => el === document.activeElement))) await page.keyboard.press('Tab');
    const box = (await last.boundingBox())!;
    const own = await last.getAttribute('data-testid');
    expect(await controlAt(page, box.x + 20, box.y + 2)).toBe(own);
    expect(await controlAt(page, box.x + 20, box.y + box.height - 2)).toBe(own);
  });
});

test.describe('the foot measure keeps where the list was scrolled', () => {
  for (const collapsed of [false, true]) {
    test(`a resize at 1280x600, ${collapsed ? 'folded' : 'open'}, leaves the list where it was`, async ({ page }) => {
      await open(page, { width: 1280, height: 600 }, { path: '/admin/forms', collapsed });
      const nav = page.locator(`${rail} [data-testid="sidebar-nav"]`);
      await expect(page.locator(rail)).toHaveAttribute('data-foot', 'scroll');
      const end = await nav.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop;
      });
      expect(end).toBeGreaterThan(0);
      await page.setViewportSize({ width: 1280, height: 601 });
      await expect(page.locator(rail)).toHaveAttribute('data-foot', 'scroll');
      await page.waitForTimeout(100);
      expect(Math.abs((await nav.evaluate((el) => el.scrollTop)) - end)).toBeLessThanOrEqual(1);
    });
  }
});
