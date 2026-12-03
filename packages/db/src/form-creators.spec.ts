/**
 * `listFormCreators`: who created each form of an account, from
 * `form.created_by` joined to a member of the SAME account. A form whose
 * creator dForms does not know (no `created_by`, or no such member in this
 * account) is left out of the map.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { createDb, sql, type Db } from "./client";
import { migrate } from "./migrate";
import { createForm, listFormCreators } from "./forms";

let db: Db;
let accountId: string;
let otherAccountId: string;

const account = async (id: string) =>
  db.run(
    sql`INSERT INTO account (id, code, name, created_at)
        VALUES (${id}, ${"c" + id.slice(0, 7)}, ${"Test"}, ${Date.now()})`,
  );

const member = async (account: string, opts: { name?: string | null; grant?: "staff"; status?: string } = {}) => {
  const id = randomUUID();
  await db.run(
    sql`INSERT INTO member (id, account_id, handle, display_name, email, role, status, access_grant, created_at)
        VALUES (${id}, ${account}, ${"h" + id.slice(0, 7)}, ${opts.name === undefined ? "Ana" : opts.name},
          ${id.slice(0, 8) + "@example.com"}, ${"admin"}, ${opts.status ?? "active"}, ${opts.grant ?? null}, ${Date.now()})`,
  );
  return id;
};

const form = async (name: string, createdBy: string | null) => {
  const made = await createForm(db, accountId, { name }, createdBy);
  if (!made.ok) throw new Error("setup");
  return made.value.id;
};

beforeEach(async () => {
  db = await createDb(process.env.DATABASE_URL ?? "file::memory:");
  await migrate(db);
  accountId = randomUUID();
  otherAccountId = randomUUID();
  await account(accountId);
  await account(otherAccountId);
});

afterEach(async () => {
  await db.close();
});

describe("listFormCreators", () => {
  it("names the member of the same account who created each form, staff grants marked, whatever the member's status", async () => {
    const ana = await member(accountId);
    const grant = await member(accountId, { name: null, grant: "staff" });
    const gone = await member(accountId, { status: "disabled" });
    const byAna = await form("By Ana", ana);
    const byGrant = await form("By staff", grant);
    const byGone = await form("By someone disabled", gone);

    const creators = await listFormCreators(db, accountId);
    expect(creators.get(byAna)).toEqual({ memberId: ana, name: "Ana", email: ana.slice(0, 8) + "@example.com", staff: false });
    expect(creators.get(byGrant)).toEqual({ memberId: grant, name: null, email: grant.slice(0, 8) + "@example.com", staff: true });
    expect(creators.get(byGone)?.memberId).toBe(gone);
  });

  it("leaves out a form with no creator, one whose member row is gone, and one whose creator is in another account", async () => {
    const elsewhere = await member(otherAccountId);
    const none = await form("Seeded", null);
    const missing = await form("Missing", randomUUID());
    const foreign = await form("Foreign", elsewhere);

    const creators = await listFormCreators(db, accountId);
    for (const id of [none, missing, foreign]) expect(creators.has(id)).toBe(false);
    // Never another account's forms.
    expect(await listFormCreators(db, otherAccountId)).toEqual(new Map());
  });
});
