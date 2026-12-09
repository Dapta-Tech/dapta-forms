/**
 * The persona context reads on BOTH dialects: the Postgres parity job re-runs
 * this file against a real Postgres via DATABASE_URL. They are the one read
 * that crosses tenants on purpose, so each fence gets its own case: the form
 * list, the account code, the 90-day window and the email.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createDb, type Db } from './client';
import { migrate } from './migrate';
import {
  accountResponseIdHint,
  latestPersonaResponseByEmail,
  memberEmail,
  personaResponseById,
  sameEmail,
  type PersonaScope,
} from './persona-context';

let db: Db;
const accounts: string[] = [];
const forms: string[] = [];

const NOW = 20_000 * 86_400_000;
const DAY = 86_400_000;

async function account(code = `t${randomUUID().slice(0, 7)}`, attribution: unknown = null): Promise<{ id: string; code: string }> {
  const id = randomUUID();
  accounts.push(id);
  await db.run(
    sql`INSERT INTO account (id, code, name, attribution, created_at)
        VALUES (${id}, ${code}, ${'T'}, ${attribution === null ? null : JSON.stringify(attribution)}, ${NOW})`,
  );
  return { id, code };
}

async function form(accountId: string, config: unknown = { version: 1, steps: [] }): Promise<string> {
  const id = randomUUID();
  forms.push(id);
  await db.run(
    sql`INSERT INTO form (id, account_id, name, slug, config, created_at, updated_at)
        VALUES (${id}, ${accountId}, ${'Guia'}, ${id.slice(0, 8)}, ${JSON.stringify(config)}, ${NOW}, ${NOW})`,
  );
  return id;
}

async function response(formId: string, data: Record<string, unknown>, completedAt: number | null = NOW - DAY): Promise<string> {
  const id = randomUUID();
  await db.run(
    sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at, partial_at)
        VALUES (${id}, ${formId}, ${randomUUID()}, ${JSON.stringify(data)}, ${0}, ${(completedAt ?? NOW) - 60_000},
                ${completedAt}, ${completedAt === null ? NOW : null})`,
  );
  return id;
}

beforeEach(async () => {
  db = await createDb(process.env.DATABASE_URL ?? 'file::memory:');
  await migrate(db);
});

afterEach(async () => {
  for (const id of forms) {
    await db.run(sql`DELETE FROM submission WHERE form_id = ${id}`);
    await db.run(sql`DELETE FROM form WHERE id = ${id}`);
  }
  for (const id of accounts) {
    await db.run(sql`DELETE FROM member WHERE account_id = ${id}`);
    await db.run(sql`DELETE FROM account WHERE id = ${id}`);
  }
  forms.length = 0;
  accounts.length = 0;
  await db.close();
});

const scopeOf = (formIds: string[], accountCode: string | null = null): PersonaScope => ({
  formIds,
  accountCode,
  since: NOW - 90 * DAY,
});

describe('personaResponseById', () => {
  it('finds a completed response of a listed form, with its data and its form config', async () => {
    const owner = await account();
    const config = { version: 1, steps: [], ending: { redirectUrl: 'https://dforms.ai/recursos/x/' } };
    const f = await form(owner.id, config);
    const id = await response(f, { email: 'Ana@Shop.co', ad_spend: 'under_500' });
    const row = await personaResponseById(db, scopeOf([f], owner.code), id);
    expect(row).toMatchObject({ id, formId: f, data: { email: 'Ana@Shop.co', ad_spend: 'under_500' }, completedAt: NOW - DAY });
    expect(row?.formConfig).toEqual(config);
  });

  it('never reads a response of a form outside the list, of another account, unfinished or too old', async () => {
    const owner = await account();
    const listed = await form(owner.id);
    const other = await form(owner.id);
    const outside = await response(other, { email: 'a@b.co' });
    const partial = await response(listed, { email: 'a@b.co' }, null);
    const old = await response(listed, { email: 'a@b.co' }, NOW - 91 * DAY);
    const fine = await response(listed, { email: 'a@b.co' });
    expect(await personaResponseById(db, scopeOf([listed]), outside)).toBeNull();
    expect(await personaResponseById(db, scopeOf([listed]), partial)).toBeNull();
    expect(await personaResponseById(db, scopeOf([listed]), old)).toBeNull();
    expect(await personaResponseById(db, scopeOf([listed], 'someone-else'), fine)).toBeNull();
    expect(await personaResponseById(db, scopeOf([]), fine)).toBeNull();
    expect((await personaResponseById(db, scopeOf([listed]), fine))?.id).toBe(fine);
  });
});

describe('latestPersonaResponseByEmail', () => {
  it('finds the newest response with that email, in any case', async () => {
    const owner = await account();
    const a = await form(owner.id);
    const b = await form(owner.id);
    await response(a, { email: 'ana@shop.co', website: 'old.co' }, NOW - 10 * DAY);
    const newest = await response(b, { email: 'ANA@shop.co', website: 'new.co' }, NOW - 2 * DAY);
    await response(a, { email: 'luis@shop.co' }, NOW - DAY);
    const row = await latestPersonaResponseByEmail(db, scopeOf([a, b], owner.code), '  Ana@Shop.CO ');
    expect(row?.id).toBe(newest);
    expect(row?.data.website).toBe('new.co');
  });

  it('ignores responses older than the window, of forms outside the list and of another account', async () => {
    const owner = await account();
    const elsewhere = await account();
    const listed = await form(owner.id);
    const unlisted = await form(owner.id);
    const foreign = await form(elsewhere.id);
    await response(listed, { email: 'ana@shop.co' }, NOW - 91 * DAY);
    await response(unlisted, { email: 'ana@shop.co' });
    await response(foreign, { email: 'ana@shop.co' });
    expect(await latestPersonaResponseByEmail(db, scopeOf([listed, unlisted].slice(0, 1)), 'ana@shop.co')).toBeNull();
    // The foreign form is listed by mistake: the account code still fences it out.
    expect(await latestPersonaResponseByEmail(db, scopeOf([listed, foreign], owner.code), 'ana@shop.co')).toBeNull();
    expect(await latestPersonaResponseByEmail(db, scopeOf([listed, foreign]), 'ana@shop.co')).not.toBeNull();
  });

  it('reads nothing for an empty list or a blank email', async () => {
    const owner = await account();
    const f = await form(owner.id);
    await response(f, { email: '' });
    expect(await latestPersonaResponseByEmail(db, scopeOf([]), 'ana@shop.co')).toBeNull();
    expect(await latestPersonaResponseByEmail(db, scopeOf([f]), '   ')).toBeNull();
  });
});

describe('the small reads', () => {
  it('accountResponseIdHint reads the attribution blob, and nothing else', async () => {
    const id = randomUUID();
    expect(await accountResponseIdHint(db, (await account(undefined, { utmSource: 'x', responseId: id })).id)).toBe(id);
    expect(await accountResponseIdHint(db, (await account(undefined, { utmSource: 'x' })).id)).toBeNull();
    expect(await accountResponseIdHint(db, (await account()).id)).toBeNull();
  });

  it('memberEmail reads the member of that account only', async () => {
    const owner = await account();
    const other = await account();
    const member = randomUUID();
    await db.run(
      sql`INSERT INTO member (id, account_id, external_id, display_name, email, role, status, created_at)
          VALUES (${member}, ${owner.id}, ${null}, ${'Ana'}, ${' ana@shop.co '}, ${'owner'}, ${'active'}, ${NOW})`,
    );
    expect(await memberEmail(db, owner.id, member)).toBe('ana@shop.co');
    expect(await memberEmail(db, other.id, member)).toBeNull();
  });

  it('sameEmail ignores case and spaces, and never matches blanks', () => {
    expect(sameEmail(' Ana@Shop.co', 'ana@shop.co ')).toBe(true);
    expect(sameEmail('ana@shop.co', 'luis@shop.co')).toBe(false);
    expect(sameEmail('', '')).toBe(false);
    expect(sameEmail(undefined, 'ana@shop.co')).toBe(false);
  });
});
