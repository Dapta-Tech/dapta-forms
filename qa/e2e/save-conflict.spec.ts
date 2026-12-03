import {
  test,
  expect,
  type APIRequestContext,
  type Browser,
  type Page,
} from "@playwright/test";
import { randomUUID } from "node:crypto";

/**
 * Two editors on one form (GF-26, point 1). Before the optimistic lock this was
 * last-writer-wins with no warning: each autosave sent its whole snapshot, so
 * whichever landed last silently discarded the other's edits.
 *
 *   (a) Only the stamp moved (a write elsewhere with the SAME content, e.g. the
 *       editor's own slug rename or a CRM mapping save) → the next save adopts
 *       the new stamp and lands, no banner.
 *   (b) Real conflict: B saves a change, then A saves → A is refused, sees the
 *       conflict banner, and B's change is what the server keeps.
 *   (c) "Keep mine" from that banner → A's version overwrites, on purpose.
 *   (d) "See saved version" → one click loads B's version in place (no
 *       reload, no "Leave site?" dialog, no flush that can only be refused)
 *       and sets A's edits aside: "Restore my edits" puts them back on top and
 *       saves them, "Discard" keeps B's, and a reload still offers them.
 *   (e) The builder keeps itself current: a clean editor whose form changed
 *       elsewhere shows the new version in place, with a toast and no banner,
 *       when the tab gets focus again or within 30 s while it is visible.
 *   (f) An editor with unsaved edits (stuck: the config is invalid) gets the
 *       conflict banner as soon as it learns of the outside change.
 *   (g) Dapti in another tab of the same browser announces its write on a
 *       same origin channel: the builder checks at once, and the toast (clean
 *       editor) or the banner (unsaved edits) names Dapti.
 *   (h) This tab's own writes (a slug rename) and a write elsewhere with the
 *       same content only move the stamp: no toast, no banner, and the next
 *       edit saves.
 */

// The QA instance's API. Overridable so a second instance on other ports can
// run this file without touching the default one.
const API = process.env.QA_API_URL ?? "http://localhost:4400";
const RUN = randomUUID().slice(0, 8);

async function createForm(
  request: APIRequestContext,
  name: string,
): Promise<string> {
  const res = await request.post(`${API}/v1/forms`, {
    data: {
      name,
      config: {
        version: 1,
        steps: [
          {
            key: "email",
            type: "email",
            question: "Your email?",
            required: true,
          },
        ],
      },
    },
  });
  expect(res.ok(), `POST /v1/forms → ${res.status()}`).toBeTruthy();
  return (await res.json()).id as string;
}

async function serverName(
  request: APIRequestContext,
  id: string,
): Promise<string> {
  const res = await request.get(`${API}/v1/forms/${id}`);
  return (await res.json()).name as string;
}

/** A second, fully independent browser session on the same editor. */
async function openEditor(browser: Browser, id: string): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(page.getByTestId("editor-save-status")).toHaveAttribute(
    "data-status",
    "saved",
  );
  return page;
}

const nameInput = (page: Page) => page.locator("header input").first();
const status = (page: Page) => page.getByTestId("editor-save-status");
const banner = (page: Page) => page.getByTestId("save-conflict-banner");

async function rename(page: Page, name: string) {
  await nameInput(page).fill(name);
}

test("(a) a write elsewhere with the same content only moves the stamp: the next save lands silently", async ({
  page,
  request,
}) => {
  const id = await createForm(request, `conflict-a-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // Same content, new stamp (what a slug rename or a mapping save does).
  await new Promise((r) => setTimeout(r, 5));
  const bump = await request.put(`${API}/v1/forms/${id}`, {
    data: { name: `conflict-a-${RUN}` },
  });
  expect(bump.ok()).toBeTruthy();

  await rename(page, `conflict-a-${RUN} edited`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(banner(page)).toHaveCount(0);
  await expect
    .poll(() => serverName(request, id))
    .toBe(`conflict-a-${RUN} edited`);
});

test("(b) a real conflict refuses the late save, shows the banner, and keeps the other edit", async ({
  page,
  browser,
  request,
}) => {
  const id = await createForm(request, `conflict-b-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const other = await openEditor(browser, id);

  await rename(other, "From B");
  await expect(status(other)).toHaveAttribute("data-status", "saved");
  await expect.poll(() => serverName(request, id)).toBe("From B");

  await rename(page, "From A");
  await expect(status(page)).toHaveAttribute("data-status", "conflict");
  await expect(banner(page)).toBeVisible();
  // Nothing of A's reached the server; B's edit is what the row holds.
  expect(await serverName(request, id)).toBe("From B");
  await other.context().close();
});

test('(c) "Keep mine" takes the newer stamp and overwrites on purpose', async ({
  page,
  browser,
  request,
}) => {
  const id = await createForm(request, `conflict-c-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const other = await openEditor(browser, id);
  await rename(other, "From B");
  await expect(status(other)).toHaveAttribute("data-status", "saved");
  await other.context().close();

  await rename(page, "From A");
  await expect(banner(page)).toBeVisible();
  await banner(page).getByRole("button").nth(1).click(); // Keep mine
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => serverName(request, id)).toBe("From A");
});

const recoveryBanner = (page: Page) => page.getByTestId("draft-recovery-banner");

/**
 * A and B on one form; B's rename lands, then A's is refused. Returns A's
 * page with the conflict banner up, and a log of what A's page does next.
 */
async function conflictOnA(
  page: Page,
  browser: Browser,
  request: APIRequestContext,
  label: string,
) {
  const id = await createForm(request, `conflict-${label}-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const other = await openEditor(browser, id);
  await rename(other, "From B");
  await expect(status(other)).toHaveAttribute("data-status", "saved");
  await other.context().close();

  await rename(page, "From A");
  await expect(banner(page)).toBeVisible();
  await expect(status(page)).toHaveAttribute("data-status", "conflict");

  const seen = { navigations: 0, dialogs: 0, flushes: 0 };
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) seen.navigations += 1;
  });
  page.on("dialog", (dialog) => {
    seen.dialogs += 1;
    void dialog.dismiss();
  });
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes(`/admin/forms/${id}/flush`)) seen.flushes += 1;
  });
  return { id, seen };
}

test('(d) "See saved version" shows the other version in place with one click', async ({
  page,
  browser,
  request,
}) => {
  const { id, seen } = await conflictOnA(page, browser, request, "d");

  await banner(page).getByRole("button").nth(0).click(); // See saved version
  await expect(nameInput(page)).toHaveValue("From B");
  await expect(banner(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(recoveryBanner(page)).toBeVisible();
  await expect(recoveryBanner(page)).toHaveAttribute("data-kind", "conflict");
  expect(seen).toEqual({ navigations: 0, dialogs: 0, flushes: 0 });
  expect(await serverName(request, id)).toBe("From B");

  // "Restore my edits": A's edit comes back on top and is saved on purpose.
  await recoveryBanner(page).getByRole("button").nth(0).click();
  await expect(nameInput(page)).toHaveValue("From A");
  await expect(recoveryBanner(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect.poll(() => serverName(request, id)).toBe("From A");
  await expect(banner(page)).toHaveCount(0);
});

test('(d) "Discard" after "See saved version" keeps the other version', async ({
  page,
  browser,
  request,
}) => {
  const { id, seen } = await conflictOnA(page, browser, request, "d-discard");

  await banner(page).getByRole("button").nth(0).click(); // See saved version
  await expect(recoveryBanner(page)).toBeVisible();
  await recoveryBanner(page).getByRole("button").nth(1).click(); // Discard
  await expect(recoveryBanner(page)).toHaveCount(0);
  await expect(nameInput(page)).toHaveValue("From B");
  expect(seen).toEqual({ navigations: 0, dialogs: 0, flushes: 0 });

  // Nothing pending: a reload leaves without asking and offers nothing back.
  await page.reload();
  await expect(nameInput(page)).toHaveValue("From B");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(recoveryBanner(page)).toHaveCount(0);
  expect(seen.dialogs).toBe(0);
  expect(await serverName(request, id)).toBe("From B");
});

test('(d) edits set aside by "See saved version" survive a reload', async ({
  page,
  browser,
  request,
}) => {
  const { id, seen } = await conflictOnA(page, browser, request, "d-reload");

  await banner(page).getByRole("button").nth(0).click(); // See saved version
  await expect(recoveryBanner(page)).toBeVisible();
  await page.reload();
  // The screen matched the server, so the reload asked nothing.
  expect(seen.dialogs).toBe(0);
  await expect(nameInput(page)).toHaveValue("From B");
  await expect(recoveryBanner(page)).toBeVisible();
  await recoveryBanner(page).getByRole("button").nth(0).click(); // Restore
  await expect(nameInput(page)).toHaveValue("From A");
  await expect.poll(() => serverName(request, id)).toBe("From A");
});

/**
 * The editor's status is in the server HTML, so "saved" shows before React
 * has wired anything. Wait until the status element belongs to a hydrated
 * tree, or a focus event sent now reaches no listener.
 */
async function hydrated(page: Page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="editor-save-status"]');
    return !!el && Object.keys(el).some((k) => k.startsWith("__reactFiber"));
  });
}

/** Tell the page the person came back to it (what switching tabs does). */
async function comeBack(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

const freshToast = (page: Page) =>
  page.getByRole("status").filter({ hasText: /changed somewhere else|cambi\u00f3 en otro lugar/ });

test("(e) a clean editor shows a change made elsewhere when it gets focus", async ({
  page,
  request,
}) => {
  const id = await createForm(request, `fresh-e-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await hydrated(page);
  const flushes: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes(`/admin/forms/${id}/flush`)) flushes.push(req.url());
  });

  const write = await request.put(`${API}/v1/forms/${id}`, { data: { name: "From Dapti" } });
  expect(write.ok()).toBeTruthy();

  await comeBack(page);
  await expect(nameInput(page)).toHaveValue("From Dapti");
  await expect(freshToast(page)).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");

  // The adopted version is the one this editor now saves on top of.
  await rename(page, "From Dapti, edited here");
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => serverName(request, id)).toBe("From Dapti, edited here");
  expect(flushes).toEqual([]);
});

test("(e) a clean editor shows a change made elsewhere within 30 seconds", async ({
  page,
  request,
}) => {
  await page.clock.install();
  const id = await createForm(request, `fresh-e30-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await hydrated(page);

  const write = await request.put(`${API}/v1/forms/${id}`, { data: { name: "From Dapti" } });
  expect(write.ok()).toBeTruthy();

  await page.clock.runFor(29_000);
  await expect(nameInput(page)).toHaveValue(`fresh-e30-${RUN}`);
  await page.clock.runFor(1_500);
  await expect(nameInput(page)).toHaveValue("From Dapti");
  await expect(banner(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
});

test("(f) an editor with unsaved edits gets the conflict banner as soon as it learns of the change", async ({
  page,
  request,
}) => {
  const res = await request.post(`${API}/v1/forms`, {
    data: {
      name: `fresh-f-${RUN}`,
      config: {
        version: 1,
        steps: [{ key: "agree", type: "checkbox", question: "I agree", required: false }],
      },
    },
  });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).id as string;
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await hydrated(page);

  // Past the 500 character cap: the autosave refuses to send it and waits.
  const text = page.locator("textarea.canvas-title").first();
  await text.fill("x".repeat(501));
  await expect(status(page)).toHaveAttribute("data-status", "error");
  const mine = await text.inputValue();
  expect(mine.length).toBeGreaterThan(500);

  const write = await request.put(`${API}/v1/forms/${id}`, { data: { name: "From Dapti" } });
  expect(write.ok()).toBeTruthy();

  await comeBack(page);
  await expect(banner(page)).toBeVisible();
  // Nothing on screen was replaced: this tab's edit is still there.
  await expect(text).toHaveValue(mine);
  await expect(nameInput(page)).toHaveValue(`fresh-f-${RUN}`);
  await expect(freshToast(page)).toHaveCount(0);
  expect(await serverName(request, id)).toBe("From Dapti");
});

test("(h) own slug rename and a same content write elsewhere: no toast, no banner", async ({
  page,
  request,
}) => {
  const id = await createForm(request, `fresh-h-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await hydrated(page);

  // This tab renames the public link (moves the row's stamp).
  const slug = `fresh-h-${RUN}-new`;
  await page.getByTestId("editor-rename-link").click();
  await page.getByTestId("form-slug-input").fill(slug);
  await page.getByTestId("form-slug-save").click();
  await expect(page.getByTestId("editor-open-form")).toHaveAttribute("href", new RegExp(`${slug}$`));
  await page.keyboard.press("Escape");

  // A write elsewhere with the same content (what a mapping save does to the row).
  const bump = await request.put(`${API}/v1/forms/${id}`, { data: { name: `fresh-h-${RUN}` } });
  expect(bump.ok()).toBeTruthy();

  await comeBack(page);
  // Give the read time to land, then check nothing showed.
  await page.waitForTimeout(1_000);
  await expect(freshToast(page)).toHaveCount(0);
  await expect(banner(page)).toHaveCount(0);
  await expect(nameInput(page)).toHaveValue(`fresh-h-${RUN}`);

  // The stamp was taken quietly: the next edit saves with no conflict.
  await rename(page, `fresh-h-${RUN} edited`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => serverName(request, id)).toBe(`fresh-h-${RUN} edited`);
});

/**
 * What the Dapti home does after a dForms write: one message on the same
 * origin channel, from another tab of the same browser.
 */
async function daptiAnnounces(page: Page, formId: string) {
  const chat = await page.context().newPage();
  // Any page of the app's origin will do; the channel is per origin.
  await chat.goto("/admin/forms");
  await chat.evaluate((id) => {
    const channel = new BroadcastChannel("dforms:form-writes");
    channel.postMessage({ v: 1, formId: id, via: "dapti", at: Date.now() });
    channel.close();
  }, formId);
  await chat.close();
}

const daptiToast = (page: Page) =>
  page.getByRole("status").filter({ hasText: /Dapti changed this form|Dapti cambi\u00f3 este formulario/ });

test("(g) a clean editor names Dapti when the chat in another tab announced the write", async ({
  page,
  request,
}) => {
  const id = await createForm(request, `fresh-g-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await hydrated(page);

  const write = await request.put(`${API}/v1/forms/${id}`, { data: { name: "Dapti title" } });
  expect(write.ok()).toBeTruthy();
  await daptiAnnounces(page, id);

  // No focus event: the signal alone makes the builder check.
  await expect(nameInput(page)).toHaveValue("Dapti title");
  await expect(daptiToast(page)).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
});

test("(g) an editor with unsaved edits names Dapti in the conflict banner", async ({
  page,
  request,
}) => {
  const res = await request.post(`${API}/v1/forms`, {
    data: {
      name: `fresh-g2-${RUN}`,
      config: {
        version: 1,
        steps: [{ key: "agree", type: "checkbox", question: "I agree", required: false }],
      },
    },
  });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).id as string;
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  await hydrated(page);

  // Past the 500 character cap: the autosave refuses to send it and waits.
  const text = page.locator("textarea.canvas-title").first();
  await text.fill("x".repeat(501));
  await expect(status(page)).toHaveAttribute("data-status", "error");

  const write = await request.put(`${API}/v1/forms/${id}`, { data: { name: "Dapti title" } });
  expect(write.ok()).toBeTruthy();
  await daptiAnnounces(page, id);

  await expect(banner(page)).toBeVisible();
  await expect(banner(page)).toContainText(/Dapti changed this form while you were editing|Dapti cambi\u00f3 este formulario mientras lo editabas/);
  await expect(banner(page).getByRole("button", { name: /See Dapti's version|Ver la versi\u00f3n de Dapti/ })).toBeVisible();
  await expect(daptiToast(page)).toHaveCount(0);
});

test("(g) a change found with no signal keeps the generic copy, which lists Dapti", async ({
  page,
  browser,
  request,
}) => {
  const id = await createForm(request, `fresh-g3-${RUN}`);
  await page.goto(`/admin/forms/${id}/edit`);
  await expect(status(page)).toHaveAttribute("data-status", "saved");
  const other = await openEditor(browser, id);

  await rename(other, "From B");
  await expect(status(other)).toHaveAttribute("data-status", "saved");
  await rename(page, "From A");
  await expect(status(page)).toHaveAttribute("data-status", "conflict");
  await expect(banner(page)).toContainText(/changed somewhere else|cambi\u00f3 en otro lugar/);
  await expect(banner(page)).toContainText(/Dapti/);
  await expect(banner(page)).not.toContainText(/Dapti changed|Dapti cambi\u00f3/);
  await other.context().close();
});
