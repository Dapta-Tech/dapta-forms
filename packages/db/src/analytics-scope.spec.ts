/**
 * The several-forms reads (`formResponseCounts`, `groupedFunnel`,
 * `groupedSummaryCounts`, `formsInScope`) on BOTH dialects: the Postgres
 * parity job re-runs this file against a real Postgres via DATABASE_URL.
 *
 * The grouped funnel must say, form by form, exactly what the one-form
 * primitives say (the same cohort window, the same definitions), so the core
 * case builds a few forms of mixed traffic and compares the two.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { createDb, type Db } from './client';
import { migrate } from './migrate';
import {
  bookingCount,
  completedSubmissions,
  DAY_MS,
  formResponseCounts,
  formsInScope,
  groupedFunnel,
  groupedSummaryCounts,
  liveConfigsOf,
  partialCount,
  querySubmissions,
  startCount,
  submissionFacetCounts,
  uniqueViewCount,
} from './analytics';

let db: Db;
const accounts: string[] = [];
const forms: string[] = [];
const folders: string[] = [];

const D0 = 19_999 * DAY_MS;
const D1 = 20_000 * DAY_MS;
const D2 = 20_001 * DAY_MS;
const WINDOW = { from: D1, to: D2 - 1 };

async function account(): Promise<string> {
  const id = randomUUID();
  accounts.push(id);
  await db.run(sql`INSERT INTO account (id, code, name, created_at) VALUES (${id}, ${'t' + id.slice(0, 6)}, ${'T'}, ${Date.now()})`);
  return id;
}

async function folder(accountId: string): Promise<string> {
  const id = randomUUID();
  folders.push(id);
  const now = Date.now();
  await db.run(
    sql`INSERT INTO form_folder (id, account_id, name, created_at, updated_at) VALUES (${id}, ${accountId}, ${'F' + id.slice(0, 6)}, ${now}, ${now})`,
  );
  return id;
}

async function form(accountId: string, opts: { folderId?: string | null; updatedAt?: number; config?: unknown } = {}): Promise<string> {
  const id = randomUUID();
  forms.push(id);
  const at = opts.updatedAt ?? Date.now();
  await db.run(
    sql`INSERT INTO form (id, account_id, name, slug, config, folder_id, created_at, updated_at)
        VALUES (${id}, ${accountId}, ${'Form ' + id.slice(0, 4)}, ${id.slice(0, 8)},
                ${JSON.stringify(opts.config ?? { version: 1, steps: [] })}, ${opts.folderId ?? null}, ${at}, ${at})`,
  );
  return id;
}

async function ev(formId: string, sessionId: string, type: string, at: number): Promise<void> {
  await db.run(
    sql`INSERT INTO form_event (id, form_id, session_id, type, created_at) VALUES (${randomUUID()}, ${formId}, ${sessionId}, ${type}, ${at})`,
  );
}

async function sub(
  formId: string,
  sessionId: string,
  o: { startedAt: number; completedAt?: number | null; partialAt?: number | null; data?: unknown },
): Promise<void> {
  await db.run(
    sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at, partial_at)
        VALUES (${randomUUID()}, ${formId}, ${sessionId}, ${JSON.stringify(o.data ?? {})}, ${0},
                ${o.startedAt}, ${o.completedAt ?? null}, ${o.partialAt ?? null})`,
  );
}

async function booking(formId: string, sessionId: string, at: number): Promise<void> {
  await db.run(
    sql`INSERT INTO booking_event (id, form_id, session_id, provider, created_at) VALUES (${randomUUID()}, ${formId}, ${sessionId}, ${'calendly'}, ${at})`,
  );
}

/** A form with a session in and out of the window of every kind. */
async function traffic(formId: string, seed: number): Promise<void> {
  for (let i = 0; i < seed; i++) {
    const s = `s${i}`;
    const base = i % 3 === 0 ? D0 : D1;
    await ev(formId, s, 'view', base + 100 + i);
    if (i % 2 === 0) await ev(formId, s, 'start', base + 200 + i);
    if (i % 4 === 0) await ev(formId, s, 'step_complete', base + 300 + i);
    if (i % 2 === 0) await sub(formId, s, { startedAt: base + 250 + i, completedAt: base + 60_000 + i });
    else if (i % 5 === 1) await sub(formId, s, { startedAt: base + 250 + i, partialAt: base + 400 + i });
    if (i % 6 === 0) await booking(formId, s, base + 90_000);
  }
  // A completion whose beacons were all lost: anchored on started_at.
  await sub(formId, `lost${seed}`, { startedAt: D1 + 5, completedAt: D1 + 5 });
}

beforeEach(async () => {
  db = await createDb(process.env.DATABASE_URL ?? 'file::memory:');
  await migrate(db);
});

afterEach(async () => {
  for (const id of forms) {
    await db.run(sql`DELETE FROM form_event WHERE form_id = ${id}`);
    await db.run(sql`DELETE FROM booking_event WHERE form_id = ${id}`);
    await db.run(sql`DELETE FROM submission WHERE form_id = ${id}`);
    await db.run(sql`DELETE FROM form WHERE id = ${id}`);
  }
  for (const id of folders) await db.run(sql`DELETE FROM form_folder WHERE id = ${id}`);
  for (const id of accounts) await db.run(sql`DELETE FROM account WHERE id = ${id}`);
  forms.length = 0;
  folders.length = 0;
  accounts.length = 0;
});

describe('groupedFunnel', () => {
  it('says, form by form, what the one-form primitives say, with and without a window', async () => {
    const acc = await account();
    const ids = [await form(acc), await form(acc), await form(acc)];
    await traffic(ids[0]!, 12);
    await traffic(ids[1]!, 5);
    // ids[2] has no traffic at all.
    for (const range of [undefined, WINDOW]) {
      const grouped = await groupedFunnel(db, { accountId: acc }, range);
      for (const id of ids) {
        const g = grouped.get(id) ?? { views: 0, starts: 0, partialSubmits: 0, bookings: 0, submissions: 0, durationsMs: [] };
        const completed = await completedSubmissions(db, id, range);
        expect(g.views, `views ${id}`).toBe(await uniqueViewCount(db, id, range));
        expect(g.starts, `starts ${id}`).toBe(await startCount(db, id, range));
        expect(g.partialSubmits, `partials ${id}`).toBe(await partialCount(db, id, range));
        expect(g.bookings, `bookings ${id}`).toBe(await bookingCount(db, id, range));
        expect(g.submissions, `submissions ${id}`).toBe(completed.length);
        expect([...g.durationsMs].sort((a, b) => a - b)).toEqual(
          completed
            .map((c) => c.durationMs)
            .filter((d): d is number => d != null)
            .sort((a, b) => a - b),
        );
      }
      expect(grouped.has(ids[2]!)).toBe(false);
    }
  });

  it('never reads another account, a form outside the folder, or ids it was not given', async () => {
    const acc = await account();
    const other = await account();
    const dir = await folder(acc);
    const inside = await form(acc, { folderId: dir });
    const outside = await form(acc);
    const foreign = await form(other);
    for (const id of [inside, outside, foreign]) await traffic(id, 4);

    expect([...(await groupedFunnel(db, { accountId: acc })).keys()].sort()).toEqual([inside, outside].sort());
    expect([...(await groupedFunnel(db, { accountId: acc, folderId: dir })).keys()]).toEqual([inside]);
    // Another account's id names nothing, exactly like an id that never existed.
    expect([...(await groupedFunnel(db, { accountId: acc, formIds: [outside, foreign, 'nope'] })).keys()]).toEqual([outside]);
    expect((await groupedFunnel(db, { accountId: acc, formIds: [] })).size).toBe(0);
  });
});

describe('formsInScope', () => {
  it('lists the scope newest first and leaves foreign ids out', async () => {
    const acc = await account();
    const other = await account();
    const dir = await folder(acc);
    const old = await form(acc, { updatedAt: 1_000, folderId: dir });
    const recent = await form(acc, { updatedAt: 2_000 });
    const foreign = await form(other);
    expect((await formsInScope(db, { accountId: acc })).map((f) => f.id)).toEqual([recent, old]);
    expect((await formsInScope(db, { accountId: acc, folderId: dir })).map((f) => f.id)).toEqual([old]);
    expect((await formsInScope(db, { accountId: acc, formIds: [foreign, old] })).map((f) => f.id)).toEqual([old]);
    // An empty folder is an empty scope.
    expect(await formsInScope(db, { accountId: acc, folderId: await folder(acc) })).toEqual([]);
  });
});

describe('formResponseCounts', () => {
  it('counts what the Responses table counts, overall and in a started_at window, in one query', async () => {
    const acc = await account();
    const a = await form(acc);
    const b = await form(acc);
    const quiet = await form(acc);
    await sub(a, 's1', { startedAt: D0 + 1, completedAt: D0 + 9 });
    await sub(a, 's2', { startedAt: D1 + 1, completedAt: D1 + 9 });
    await sub(a, 's3', { startedAt: D1 + 2, partialAt: D1 + 50 });
    await sub(b, 's1', { startedAt: D1 + 3, partialAt: D2 + 70 });

    const all = await formResponseCounts(db, acc);
    expect(all.get(a)).toEqual({ total: 3, completed: 2, partial: 1, lastAt: D1 + 50, inRange: null });
    expect(all.get(b)).toEqual({ total: 1, completed: 0, partial: 1, lastAt: D2 + 70, inRange: null });
    expect(all.has(quiet)).toBe(false);

    const windowed = await formResponseCounts(db, acc, WINDOW);
    expect(windowed.get(a)?.inRange).toEqual({ total: 2, completed: 1, partial: 1 });
    expect(windowed.get(b)?.inRange).toEqual({ total: 1, completed: 0, partial: 1 });
    // The table's own total for the same window agrees.
    expect((await querySubmissions(db, a, WINDOW)).total).toBe(2);
  });

  it('never counts another account', async () => {
    const acc = await account();
    const other = await account();
    const foreign = await form(other);
    await sub(foreign, 's1', { startedAt: D1, completedAt: D1 + 1 });
    expect((await formResponseCounts(db, acc)).size).toBe(0);
  });
});

describe('groupedSummaryCounts', () => {
  const choiceConfig = (key: string) => ({
    version: 1,
    steps: [{ key, type: 'multiple_choice', question: 'Pick', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }],
  });

  it('counts each form’s own choice keys as the facets do, never merging forms that share a key', async () => {
    const acc = await account();
    const one = await form(acc, { config: choiceConfig('plan') });
    const two = await form(acc, { config: choiceConfig('plan') });
    await sub(one, 's1', { startedAt: D1, completedAt: D1 + 1, data: { plan: 'a' } });
    await sub(one, 's2', { startedAt: D1, completedAt: D1 + 1, data: { plan: ['a', 'b', ' a '] } });
    await sub(one, 's3', { startedAt: D1, partialAt: D1 + 1, data: { plan: '  ' } });
    await sub(two, 's1', { startedAt: D1, completedAt: D1 + 1, data: { plan: 'b' } });

    const keys = new Map([
      [one, ['plan']],
      [two, ['plan']],
    ]);
    const counts = await groupedSummaryCounts(db, { accountId: acc }, {}, keys);
    expect(counts.get(one)).toEqual(await submissionFacetCounts(db, one, ['plan']));
    expect(counts.get(two)).toEqual(await submissionFacetCounts(db, two, ['plan']));
    expect(counts.get(one)?.choices.plan).toEqual({ answered: 2, values: { a: 2, b: 1 } });
    expect(counts.get(two)?.choices.plan).toEqual({ answered: 1, values: { b: 1 } });

    // Status and window apply, like the Summary's filter.
    const completed = await groupedSummaryCounts(db, { accountId: acc }, { status: 'completed', from: D1, to: D2 - 1 }, keys);
    expect(completed.get(one)).toMatchObject({ total: 2, completed: 2, partial: 0 });
    const outside = await groupedSummaryCounts(db, { accountId: acc }, { from: D2 }, keys);
    expect(outside.size).toBe(0);
  });

  it('reads choices only for the forms named, and totals for the whole scope', async () => {
    const acc = await account();
    const one = await form(acc, { config: choiceConfig('plan') });
    const two = await form(acc, { config: choiceConfig('plan') });
    await sub(one, 's1', { startedAt: D1, completedAt: D1 + 1, data: { plan: 'a' } });
    await sub(two, 's1', { startedAt: D1, completedAt: D1 + 1, data: { plan: 'b' } });
    const counts = await groupedSummaryCounts(db, { accountId: acc }, {}, new Map([[one, ['plan']]]));
    expect(counts.get(one)?.choices.plan?.values).toEqual({ a: 1 });
    expect(counts.get(two)).toEqual({ total: 1, completed: 1, partial: 0, choices: {} });
  });

  it('treats question keys and picks named like object members as plain data', async () => {
    const acc = await account();
    const one = await form(acc, { config: choiceConfig('toString') });
    const two = await form(acc, { config: choiceConfig('__proto__') });
    // A response of another form that carries the first form's key, and picks named like members.
    await sub(one, 's1', { startedAt: D1, completedAt: D1 + 1, data: { toString: 'constructor' } });
    await sub(two, 's1', { startedAt: D1, completedAt: D1 + 1, data: JSON.parse('{"__proto__":"a","toString":"b"}') });
    const counts = await groupedSummaryCounts(
      db,
      { accountId: acc },
      {},
      new Map([
        [one, ['toString']],
        [two, ['__proto__']],
      ]),
    );
    expect(counts.get(one)?.choices['toString']).toEqual({ answered: 1, values: { constructor: 1 } });
    expect(Object.hasOwn(counts.get(two)!.choices, '__proto__')).toBe(true);
    expect(counts.get(two)!.choices['__proto__']!.answered).toBe(1);
    expect(Object.hasOwn(counts.get(two)!.choices, 'toString')).toBe(false);
    // Nothing leaked into every object of the process.
    expect(({} as Record<string, unknown>).answered).toBeUndefined();
  });

  it('reads the live configs of the account only', async () => {
    const acc = await account();
    const other = await account();
    const mine = await form(acc, { config: choiceConfig('x') });
    const foreign = await form(other, { config: choiceConfig('y') });
    const configs = await liveConfigsOf(db, acc, [mine, foreign]);
    expect([...configs.keys()]).toEqual([mine]);
    expect((configs.get(mine) as { steps: Array<{ key: string }> }).steps[0]!.key).toBe('x');
  });
});
