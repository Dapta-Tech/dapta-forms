import { test, expect, type Page, type Request, type Response } from '@playwright/test';

/**
 * The chat with Dapti on the home, end to end, against the stand-in for Dapti
 * in qa/dapti-mock.mjs (booted with the chat on by qa/dev-dapti.sh). Runs on a
 * desktop and on a 375 px phone (qa/playwright.dapti.config.ts).
 *
 *  - asking for a form shows Dapti's answer and its blocks in dForms' look;
 *  - the server, not the browser, sends the surface key and the [dForms]
 *    context, and neither the key nor any Bearer token shows in any request or
 *    response the browser sees;
 *  - a block of an invented type reads as text;
 *  - with Dapti down (503) the chat sends the person to the builder.
 */

const MOCK = process.env.QA_DAPTI_MOCK_URL ?? `http://localhost:${process.env.QA_DAPTI_MOCK_PORT ?? '4499'}`;
const SURFACE_KEY = 'e2e-surface-key-never-in-the-browser';
const SIGNAL_GREEN = 'rgb(61, 220, 132)';

interface Seen {
  where: string;
  text: string;
}

/** Everything the browser sends and receives, as text, to search for secrets. */
function recordNetwork(page: Page): Seen[] {
  const seen: Seen[] = [];
  page.on('request', (req: Request) => {
    seen.push({ where: `request ${req.url()}`, text: `${JSON.stringify(req.headers())}\n${req.postData() ?? ''}` });
  });
  page.on('response', async (res: Response) => {
    const headers = JSON.stringify(await res.allHeaders().catch(() => ({})));
    const body = await res.text().catch(() => '');
    seen.push({ where: `response ${res.url()}`, text: `${headers}\n${body}` });
  });
  return seen;
}

async function setMode(mode: 'ok' | 'down' | 'hologram') {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode }) });
}

async function openHome(page: Page) {
  await page.goto('/admin');
  // An in-app announcement may open over the dashboard; it is not what this tests.
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) await page.keyboard.press('Escape');
  await expect(page.getByTestId('dapti-chat')).toBeVisible();
}

test.beforeEach(async () => {
  await fetch(`${MOCK}/__reset`, { method: 'POST' });
});

test('asking for a form shows Dapti\'s answer and blocks in dForms style', async ({ page }) => {
  const seen = recordNetwork(page);
  await openHome(page);

  const chips = page.getByTestId('dapti-suggestions').getByRole('button');
  await expect(chips).toHaveCount(4);
  await chips.first().click();

  // The first answer (locators are lazy: `last()` would follow the next one).
  const answer = page.getByTestId('dapti-assistant-message').first();
  await expect(answer).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(answer.getByTestId('dapti-tool')).toHaveText(/^(Created the form|Creé el formulario)$/);
  await expect(answer.getByTestId('dapti-markdown').first()).toContainText('Listo, creé el form Leads Q1 como borrador.');
  await expect(answer.locator('[data-dcb-type="dcb-card"]')).toContainText('Leads Q1');
  await expect(answer.locator('[data-dcb-type="dcb-card"] a')).toHaveAttribute('href', '/admin/forms');
  const select = answer.locator('[data-dcb-type="dcb-select"]');
  await expect(select.getByRole('button', { name: 'Publicarlo' })).toBeVisible();

  // dForms' look: Hanken Grotesk, white card, the signal green on the send button.
  const font = await answer.evaluate((el) => getComputedStyle(el).fontFamily);
  expect(font.toLowerCase()).toContain('hanken grotesk');
  await page.getByTestId('dapti-input').fill('hola');
  const sendBg = await page.getByTestId('dapti-send').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(sendBg).toBe(SIGNAL_GREEN);
  await page.getByTestId('dapti-input').fill('');

  // Choosing an option sends it in the same conversation.
  await select.getByRole('button', { name: 'Publicarlo' }).click();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(2);
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(select.getByRole('button', { name: 'Publicarlo' })).toHaveAttribute('aria-pressed', 'true');

  // What Dapti received: the server's headers and context, the conversation kept.
  const received = (await (await fetch(`${MOCK}/__requests`)).json()) as {
    workspace: string;
    headers: Record<string, string>;
    body: { question: string; agent: string; conversation_id: string | null; context_injection: string; model_tier: string };
  }[];
  expect(received).toHaveLength(2);
  expect(received[0]!.workspace).toBe('3b2c0000-0000-4000-8000-0000000e2e01');
  expect(received[0]!.headers['x-dforms-surface-key']).toBe(SURFACE_KEY);
  expect(received[0]!.headers['x-client-platform']).toBe('dforms');
  expect(received[0]!.body.agent).toBe('dapti');
  expect(received.map((r) => r.body.model_tier)).toEqual(['lite', 'lite']);
  expect(received[0]!.body.context_injection.split('\n')[0]).toBe('[dForms]');
  expect(received[0]!.body.conversation_id).toBeNull();
  expect(received[1]!.body).toMatchObject({ question: 'Publicarlo', conversation_id: 'conv-e2e-1' });

  // Nothing secret ever reaches the browser.
  await page.waitForTimeout(300);
  // A token is a JWT after "Bearer" (the API guide's text says "Bearer $DFORMS_API_KEY",
  // which is copy, not a credential), or an Authorization header on any request.
  const leaks = seen.filter(
    (s) =>
      s.text.includes(SURFACE_KEY) ||
      /bearer\s+ey[A-Za-z0-9_-]+\./i.test(s.text) ||
      (s.where.startsWith('request ') && /"authorization"/i.test(s.text)),
  );
  expect(leaks.map((l) => l.where)).toEqual([]);
  expect(seen.some((s) => s.where.includes('/api/dapti/stream'))).toBe(true);
  expect(seen.some((s) => s.where.startsWith(`request ${MOCK}`))).toBe(false);

  // No sideways scroll on any width.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('where the home is the chat, the rail names it Dapti with Dapti\'s mark, and every answer carries Dapti\'s avatar', async ({ page }) => {
  await openHome(page);
  // The layout reads the deployment's switch (`daptiChatEnabled`) and hands it
  // to the rail: the home's row (same test id, same route) reads "Dapti".
  const home = page.getByTestId('nav-home').locator('visible=true');
  await expect(home).toHaveText('Dapti');
  await expect(home).toHaveAttribute('href', '/admin');
  await expect(home).toHaveAttribute('aria-current', 'page');
  await expect(home.locator('svg[data-dapti-glyph]')).toBeVisible();
  await expect(home.locator('.pi-home')).toHaveCount(0);

  await page.getByTestId('dapti-suggestions').getByRole('button').first().click();
  const answer = page.getByTestId('dapti-assistant-message').first();
  await expect(answer).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  const avatar = answer.locator('svg[data-dapti-avatar]');
  await expect(avatar).toBeVisible();
  expect(await avatar.evaluate((el) => [el.getBoundingClientRect().width, el.getBoundingClientRect().height])).toEqual([24, 24]);
  await expect(answer.locator('.pi-sparkles')).toHaveCount(0);
});

test('a block of an invented type reads as text', async ({ page }) => {
  await setMode('hologram');
  await openHome(page);
  await page.getByTestId('dapti-input').fill('muéstrame algo');
  await page.getByTestId('dapti-send').click();
  const raw = page.getByTestId('dapti-raw-block');
  await expect(raw).toBeVisible({ timeout: 15_000 });
  await expect(raw).toHaveAttribute('data-dcb-type', 'dcb-hologram');
  await expect(raw).toContainText('title: Un bloque que dForms no conoce');
  await expect(page.getByTestId('dapti-block')).toHaveCount(0);
});

test('with Dapti down the chat sends the person to the builder', async ({ page }) => {
  await setMode('down');
  await openHome(page);
  await page.getByTestId('dapti-suggestions').getByRole('button').first().click();
  const box = page.getByTestId('dapti-unavailable');
  await expect(box).toBeVisible({ timeout: 15_000 });
  await expect(box).toContainText('Dapti is not available right now. Keep going in the builder.');
  await expect(box.getByRole('link', { name: 'Open the builder' })).toHaveAttribute('href', '/admin/forms');
});

/** The stand-in's modes for the cards drawn beside the text (files, reports, the Dapta handoff). */
async function setCardMode(mode: 'csv' | 'artifact' | 'handoff') {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode }) });
}

test('a CSV comes as a file card whose Download saves the file, never as base64', async ({ page }) => {
  await setCardMode('csv');
  await openHome(page);
  await page.getByTestId('dapti-input').fill('Export the responses as CSV');
  await page.getByTestId('dapti-send').click();
  const card = page.getByTestId('dapti-file');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText('leads-q1-responses.csv');
  // The answer around it is in Spanish, so the card's own words are too.
  await expect(card).toContainText('CSV · 2 filas · 2 columnas');
  await expect(page.getByTestId('dapti-chat')).not.toContainText('bmFtZSxzY29yZQ');

  // The button fits a 375 px phone: it is inside the card, at least 44 px tall.
  const button = card.getByRole('button', { name: 'Descargar leads-q1-responses.csv' });
  const [cardBox, buttonBox] = [await card.boundingBox(), await button.boundingBox()];
  expect(buttonBox!.height).toBeGreaterThanOrEqual(44);
  expect(buttonBox!.x + buttonBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);

  const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
  expect(download.suggestedFilename()).toBe('leads-q1-responses.csv');
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  expect(Buffer.concat(chunks).toString('utf8')).toBe('name,score\nA,10\nB,8\n');
});

test('a report saved in Dapta shows as a card that says it opens there', async ({ page }) => {
  await setCardMode('artifact');
  await openHome(page);
  await page.getByTestId('dapti-input').fill('Summarize the responses');
  await page.getByTestId('dapti-send').click();
  const card = page.getByTestId('dapti-artifact');
  await expect(card).toHaveCount(1, { timeout: 15_000 });
  await expect(card).toContainText('Summary of Leads Q1');
  // In the language of the answer ("Preparé un resumen..."), not the platform's.
  await expect(card).toContainText('Este reporte se abre en Dapta.');
});

test('a dcb-dapta-handoff block shows as a card, never as raw text', async ({ page }) => {
  await setCardMode('handoff');
  await openHome(page);
  await page.getByTestId('dapti-input').fill('I want a voice agent that calls my leads');
  await page.getByTestId('dapti-send').click();
  const card = page.locator('[data-dcb-type="dcb-dapta-handoff"]');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText('Llamar a quienes respondan Leads Q1');
  await expect(page.getByTestId('dapti-raw-block')).toHaveCount(0);
  // This boot names no Dapta app (no NEXT_PUBLIC_PLATFORM_URL): no button to a dead end.
  await expect(card.getByRole('button')).toHaveCount(0);
});

test('on a desktop the empty home shares one column, and a conversation fills the screen with the rail resting collapsed', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 768, 'desktop layout');
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page);
  const rail = page.getByTestId('rail-toggle').locator('xpath=ancestor::aside');
  const railWidth = async () => (await rail.boundingBox())!.width;
  expect(await railWidth()).toBe(240);

  // The composer, the banners and the recent conversations: one width.
  const composer = (await page.getByTestId('dapti-composer').boundingBox())!;
  for (const id of ['start-banners', 'dapti-recent']) {
    const el = page.getByTestId(id);
    if ((await el.count()) === 0) continue;
    const box = (await el.boundingBox())!;
    expect(Math.abs(box.width - composer.width), id).toBeLessThanOrEqual(1);
  }
  expect(composer.width).toBeLessThanOrEqual(720);
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow()).toBeLessThanOrEqual(0);

  await page.getByTestId('dapti-input').fill('Hola');
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message').first()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect.poll(railWidth).toBe(64);
  await expect.poll(() => page.evaluate(() => ({ h: document.documentElement.scrollHeight, y: window.scrollY }))).toEqual({ h: 900, y: 0 });
  expect(await overflow()).toBeLessThanOrEqual(0);
  // The saved preference is untouched: the cookie still says open.
  const cookie = (await page.context().cookies()).find((c) => c.name === 'forms.nav.collapsed');
  expect(cookie?.value ?? '0').not.toBe('1');

  // A new conversation (the empty home) gives the rail back.
  await page.getByTestId('dapti-new-chat').click();
  await expect.poll(railWidth).toBe(240);

  // Opening the rail during a conversation is kept for the visit.
  await page.getByTestId('dapti-input').fill('Otra vez');
  await page.getByTestId('dapti-send').click();
  await expect.poll(railWidth).toBe(64);
  await page.getByTestId('rail-toggle').click();
  await expect.poll(railWidth).toBe(240);
  await page.getByTestId('dapti-input').fill('Y ahora');
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(2, { timeout: 15_000 });
  expect(await railWidth()).toBe(240);
});

test('a public form link in a sentence stays on the line, alone on its line it is a card, and nothing scrolls sideways', async ({ page, baseURL }) => {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'links', origin: baseURL }) });
  await openHome(page);
  // Typed before the page is interactive, the text is lost and Send stays off: type until it counts.
  await expect(async () => {
    await page.getByTestId('dapti-input').fill('Show me my first form');
    await expect(page.getByTestId('dapti-send')).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByTestId('dapti-send').click();
  const answer = page.getByTestId('dapti-assistant-message').first();
  await expect(answer).toHaveAttribute('data-status', 'done', { timeout: 15_000 });

  // In the sentence: a link of the text, no taller than one line of it, and
  // the paragraph keeps whole lines (nothing in it pushes a line taller).
  const sentence = answer.getByTestId('dapti-markdown').locator('p').first();
  const inline = sentence.getByTestId('dapti-link-inline');
  await expect(inline).toHaveCount(1);
  await expect(inline.getByRole('link')).toHaveAttribute('href', `${baseURL}/ab12cd/f/qa-rr-s8-sim-evento`);
  await expect(inline.getByRole('link')).toHaveAttribute('target', '_blank');
  await expect(inline.getByRole('button', { name: 'Copy link' })).toBeVisible();
  const lines = await sentence.evaluate((p) => {
    const lineHeight = parseFloat(getComputedStyle(p).lineHeight);
    const box = p.querySelector('[data-testid="dapti-link-inline"]')!;
    const parts = [box, ...box.querySelectorAll('a, button, i')];
    const tallest = Math.max(...parts.flatMap((el) => [...el.getClientRects()].map((r) => r.height)));
    const height = p.getBoundingClientRect().height;
    return { lineHeight, tallest, height, lines: height / lineHeight };
  });
  expect(lines.tallest).toBeLessThanOrEqual(lines.lineHeight);
  expect(Math.abs(lines.lines - Math.round(lines.lines))).toBeLessThan(0.05);
  // The period after it stays on its line, glued to it.
  await expect(inline).toContainText('.');

  // Wherever it wraps (the long slug on a phone), the copy icon never starts a
  // line alone: it sits on the line of the external-link icon.
  const glued = await answer.getByTestId('dapti-link-inline').evaluateAll((els) =>
    els.map((el) => {
      const icon = el.querySelector('a i')!.getBoundingClientRect();
      const copy = el.querySelector('button')!.getBoundingClientRect();
      return Math.abs(icon.top + icon.height / 2 - (copy.top + copy.height / 2));
    }),
  );
  for (const gap of glued) expect(gap).toBeLessThan(8);

  // In a list item, a table cell and the confirm card: the same link of the text.
  await expect(answer.locator('li [data-testid="dapti-link-inline"]')).toHaveCount(2);
  await expect(answer.locator('td [data-testid="dapti-link-inline"]')).toHaveCount(2);
  await expect(answer.locator('[data-dcb-type="dcb-confirm"] [data-testid="dapti-link-inline"]')).toHaveCount(1);

  // Alone on its line: one card, the width of the answer.
  const card = answer.getByTestId('dapti-link-card');
  await expect(card).toHaveCount(1);
  await expect(card.getByTestId('dapti-link-card-label')).toHaveText('qa-rr-s8-sim-evento');
  const [cardBox, columnBox] = [await card.boundingBox(), await answer.getByTestId('dapti-markdown').first().boundingBox()];
  expect(Math.abs(cardBox!.width - columnBox!.width)).toBeLessThanOrEqual(1);
  for (const name of ['Open', 'Copy']) {
    const button = card.getByRole(name === 'Open' ? 'link' : 'button', { name: new RegExp(`^${name}`) });
    const box = (await button.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 1);
    if ((page.viewportSize()?.width ?? 0) < 768) expect(box.height).toBeGreaterThanOrEqual(44);
  }

  // On a touch screen the copy icon takes a 44 px tap without taking room in the line.
  const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  if (coarse) {
    const copy = inline.getByRole('button', { name: 'Copy link' });
    const hit = await copy.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      return [-20, 20].map((dy) => el.contains(document.elementFromPoint(x, y + dy)));
    });
    expect(hit).toEqual([true, true]);
    // The target reaches back over the link's own external-link icon: a tap
    // there still opens the form.
    const icon = await inline.getByRole('link').evaluate((a) => {
      const r = a.querySelector('i')!.getBoundingClientRect();
      return a.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
    });
    expect(icon).toBe(true);
  }

  // Every public link, inline or a card, stays inside its column: none is cut
  // at the edge (a clip would hide that from the scroll widths below).
  const outside = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="dapti-link-inline"], [data-testid="dapti-link-card"]')].flatMap((el) => {
      const column = (el.parentElement!.closest('td, dd, p, li, [data-testid="dapti-markdown"]') ?? document.body).getBoundingClientRect();
      return [...el.getClientRects()].filter((r) => r.right > column.right + 0.5 || r.left < column.left - 0.5).map(() => el.textContent);
    }),
  );
  expect(outside).toEqual([]);

  // The message list and the page never scroll sideways.
  const overflow = await page.evaluate(() => {
    const log = document.querySelector('[data-testid="dapti-log"]')!;
    return {
      log: log.scrollWidth - log.clientWidth,
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(overflow.log).toBeLessThanOrEqual(0);
  expect(overflow.page).toBeLessThanOrEqual(0);
});

/** Where the QA screenshots of a run go, when asked for (`QA_SHOTS_DIR`). */
async function shot(page: Page, name: string, project: string) {
  const dir = process.env.QA_SHOTS_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}-${project}-despues.png` });
}

async function ask(page: Page, text: string) {
  await page.getByTestId('dapti-input').fill(text);
  await page.getByTestId('dapti-send').click();
  await expect(page.getByTestId('dapti-assistant-message').last()).not.toHaveAttribute('data-status', 'streaming', { timeout: 15_000 });
}

test('a workspace Dapta does not know says Dapti is not available here, with no Try again (issue #260)', async ({ page }, info) => {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'ghost' }) });
  await openHome(page);
  const responses: string[] = [];
  page.on('response', async (res) => {
    if (res.url().includes('/api/dapti/stream')) responses.push(`${res.status()} ${await res.text().catch(() => '')}`);
  });
  await ask(page, '¿qué forms tengo?');
  const box = page.getByTestId('dapti-unavailable');
  await expect(box).toBeVisible();
  // In the language the person wrote in, on an English platform.
  await expect(box).toContainText('Dapti no está disponible en este workspace');
  await expect(page.getByTestId('dapti-error')).toHaveCount(0);
  await expect(box.getByRole('button')).toHaveCount(0);
  await expect(box.getByRole('link')).toHaveAttribute('href', /\/admin\/forms/);
  // The raw code never reaches the browser.
  expect(responses.join('\n')).not.toContain('workspace_not_found');
  expect(responses.join('\n')).toContain('DAPTI_NOT_IN_WORKSPACE');
  await shot(page, '260-workspace-ghost', info.project.name);
});

test('Cancel on an English card says Cancel and Cancelled, and sends the protocol word (issue #261)', async ({ page }, info) => {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'delete-en' }) });
  await openHome(page);
  await ask(page, 'Delete the form QA-REL contacto');
  const card = page.locator('[data-dcb-type="dcb-confirm"]');
  await card.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(2);
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-user-text').last()).toHaveText('Cancel');
  await expect(card).toHaveAttribute('data-confirm-state', 'cancelled');
  await expect(card.getByTestId('dapti-confirm-outcome')).toHaveText('Cancelled');
  const received = (await (await fetch(`${MOCK}/__requests`)).json()) as { body: { question: string } }[];
  expect(received.at(-1)!.body.question).toBe('Cancelo');
  await shot(page, '261-cancel-en', info.project.name);
});

test('Descartar on a publish card sends the discard words and says Cambios descartados once the draft is gone (issue #261)', async ({ page }, info) => {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'publish-es' }) });
  await openHome(page);
  await ask(page, 'Cambia el título de QA-REL contacto');
  const card = page.locator('[data-dcb-type="dcb-confirm"]');
  // Dapti's "Descartar cambios" reads "Descartar" on the publish card (#441); the click is still a discard.
  await card.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(2);
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(page.getByTestId('dapti-user-text').last()).toHaveText('Descarto los cambios');
  await expect(card).toHaveAttribute('data-confirm-state', 'discarded');
  await expect(card.getByTestId('dapti-confirm-outcome')).toHaveText('Cambios descartados');
  await expect(page.getByTestId('dapti-assistant-message').last().getByTestId('dapti-tool')).toHaveText('Deshice los cambios');
  const received = (await (await fetch(`${MOCK}/__requests`)).json()) as { body: { question: string } }[];
  // An order no model reads as "do nothing", never the bare Cancelo.
  expect(received.at(-1)!.body.question).toBe('Descarta los cambios del borrador');
  await shot(page, '261-discard-es', info.project.name);
});

test('Descartar never says Cambios descartados when the turn discarded nothing (issue #261, haiku)', async ({ page }, info) => {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'publish-es-keep' }) });
  await openHome(page);
  await ask(page, 'Cambia el título de QA-REL contacto');
  const card = page.locator('[data-dcb-type="dcb-confirm"]');
  await card.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(page.getByTestId('dapti-assistant-message')).toHaveCount(2);
  await expect(page.getByTestId('dapti-assistant-message').last()).toHaveAttribute('data-status', 'done', { timeout: 15_000 });
  await expect(card).toHaveAttribute('data-confirm-state', 'answered');
  await expect(card.getByTestId('dapti-confirm-outcome')).toHaveText('Respondido abajo');
  await expect(page.getByTestId('dapti-assistant-message').last()).toContainText('siguen en borrador');
  await shot(page, '261-discard-es-kept', info.project.name);
});

test('the steps follow a Spanish question on an English platform when the answer is mostly names (issue #261)', async ({ page }, info) => {
  await fetch(`${MOCK}/__mode`, { method: 'POST', body: JSON.stringify({ mode: 'names' }) });
  await openHome(page);
  await ask(page, '¿Qué integraciones tengo conectadas?');
  await expect(page.getByTestId('dapti-assistant-message').last().getByTestId('dapti-tool')).toHaveText('Revisé tus integraciones');
  await shot(page, '261-steps-es', info.project.name);
});
