/**
 * A form born UNPUBLISHED (`createForm` with `draftConfig`): the config goes
 * into the draft, the live config is the empty shell the caller passes, and
 * the usual draft flow takes it from there.
 *
 * Runs on a scratch SQLite file, or on Postgres when DATABASE_URL is set.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createDb, type Db } from "./client";
import { migrate } from "./migrate";
import {
  createForm,
  discardDraft,
  getFormById,
  getPublishedForm,
  listForms,
  publishForm,
  unpublishedShell,
} from "./forms";

let db: Db;
let accountId: string;
let accountCode: string;
let sqliteDir: string | undefined;

const config = {
  version: 1,
  language: "es",
  layout: "vertical",
  branding: { primaryColor: "#3DDC84" },
  cover: { enabled: true, headline: "Hola" },
  destinations: [{ id: "wh", type: "webhook", enabled: true, settings: { url: "https://hooks.example.com/x" } }],
  steps: [
    { key: "a", type: "text", question: "A?" },
    { key: "b", type: "text", question: "B?" },
  ],
};

beforeEach(async () => {
  const databaseUrl =
    process.env.DATABASE_URL ??
    `file:${join(await mkdtemp(join(tmpdir(), "quill-form-unpublished-")), "forms.db")}`;
  if (!process.env.DATABASE_URL) sqliteDir = join(databaseUrl.slice("file:".length), "..");
  db = await createDb(databaseUrl);
  await migrate(db);
  accountId = randomUUID();
  accountCode = `a${accountId.slice(0, 8)}`;
  await db.run(
    sql`INSERT INTO account (id, code, name, created_at)
        VALUES (${accountId}, ${accountCode}, ${"Primary"}, ${Date.now()})`,
  );
});

afterEach(async () => {
  await db.run(sql`DELETE FROM form WHERE account_id = ${accountId}`);
  await db.run(sql`DELETE FROM account WHERE id = ${accountId}`);
  await db.close();
  if (sqliteDir) await rm(sqliteDir, { recursive: true, force: true });
  sqliteDir = undefined;
});

async function createUnpublished() {
  const created = await createForm(db, accountId, {
    name: "Unpublished",
    config: unpublishedShell(config),
    draftConfig: config,
  });
  if (!created.ok) throw new Error(created.reason);
  return created.value;
}

describe("unpublishedShell", () => {
  it("keeps language, layout, branding and destinations around no steps, and nothing else", () => {
    expect(unpublishedShell(config)).toEqual({
      version: 1,
      steps: [],
      language: "es",
      layout: "vertical",
      branding: config.branding,
      destinations: config.destinations,
    });
    expect(unpublishedShell(undefined)).toEqual({ version: 1, steps: [] });
    expect(unpublishedShell([1, 2])).toEqual({ version: 1, steps: [] });
  });
});

describe("createForm with draftConfig", () => {
  it("stores the draft without destinations and the shell as the live config", async () => {
    const row = await createUnpublished();
    const { destinations: _destinations, ...withoutDestinations } = config;
    expect(row.draftConfig).toEqual(withoutDestinations);
    expect(row.config).toEqual(unpublishedShell(config));
    expect(row.publishedAt).toBeNull();

    const pub = await getPublishedForm(db, accountCode, row.slug);
    expect(pub!.config).toEqual(unpublishedShell(config));
    expect(JSON.stringify(pub)).not.toContain("A?");
  });

  it("is listed with its draft and no live step", async () => {
    const row = await createUnpublished();
    const live = await createForm(db, accountId, { name: "Live", config });
    if (!live.ok) throw new Error(live.reason);
    const list = await listForms(db, accountId);
    expect(list.find((f) => f.id === row.id)).toMatchObject({ hasDraft: true, liveStepCount: 0 });
    expect(list.find((f) => f.id === live.value.id)).toMatchObject({ hasDraft: false, liveStepCount: 2 });
  });

  it("publishes like any draft, keeping the live destinations", async () => {
    const row = await createUnpublished();
    const out = await publishForm(db, accountId, row.id, row.updatedAt);
    if (!out.ok) throw new Error(out.reason);
    expect(out.published).toBe(true);
    expect(out.value.config).toEqual(config);
    expect(out.value.draftConfig).toBeNull();
    // What a revert would bring back is the never-published shell.
    expect(out.value.previousPublishedAt).toBe(row.createdAt);
  });

  it("discarded, leaves the empty shell", async () => {
    const row = await createUnpublished();
    const out = await discardDraft(db, accountId, row.id);
    if (!out.ok) throw new Error(out.reason);
    expect(out.discarded).toBe(true);
    expect(out.value.config).toEqual(unpublishedShell(config));
    expect(out.value.draftConfig).toBeNull();
  });

  it("is invisible to another account", async () => {
    const row = await createUnpublished();
    const stranger = randomUUID();
    expect(await getFormById(db, stranger, row.id)).toBeNull();
    expect(await publishForm(db, stranger, row.id)).toMatchObject({ ok: false, reason: "NOT_FOUND" });
    expect((await listForms(db, stranger)).length).toBe(0);
  });

  it("without draftConfig, stays live at once", async () => {
    const live = await createForm(db, accountId, { name: "Live", config });
    if (!live.ok) throw new Error(live.reason);
    expect(live.value.draftConfig).toBeNull();
    expect(live.value.config).toEqual(config);
  });
});
