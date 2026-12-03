/**
 * Analytics aggregation math, end to end on in-memory SQLite. Seeds a known set
 * of funnel events + submissions and asserts the funnel summary + per-step
 * drop-off table exactly (ground truth computed by hand in the comments). Also
 * covers the date-range filter, submissions pagination/filter, and the
 * account-scoped idempotent delete — the whole read surface's math.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  createDb,
  migrate,
  seed,
  recordFormEvent,
  createForm,
  jsonParam,
  querySubmissions,
  deleteSubmissionForAccount,
  sql,
  type Db,
} from '@quill/db';
import { AnalyticsService } from './analytics.service';
import { AnalyticsController } from './analytics.controller';
import type { AuthService } from './auth.service';
import { csvField } from './csv';
import { parseIntParam } from './query-params';

let db: Db;
let svc: AnalyticsService;
let accountId: string;
let formId: string;

/** Insert a submission row with explicit timestamps (bypasses upsert semantics). */
async function insertSubmission(input: {
  session: string;
  data: Record<string, unknown>;
  score: number;
  startedAt: number;
  completedAt?: number | null;
  partialAt?: number | null;
}) {
  await db.run(
    sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at, partial_at)
        VALUES (${crypto.randomUUID()}, ${formId}, ${input.session}, ${jsonParam(input.data)},
          ${input.score}, ${input.startedAt}, ${input.completedAt ?? null}, ${input.partialAt ?? null})`,
  );
}

async function emit(type: string, count: number, stepIndex?: number, at?: number) {
  for (let i = 0; i < count; i++) {
    await recordFormEvent(db, {
      formId,
      sessionId: `${type}-${stepIndex ?? 'x'}-${i}`,
      type,
      stepIndex: stepIndex ?? null,
      now: at,
    });
  }
}

const NOW = 1_800_000_000_000; // fixed instant so range math is deterministic
const DAY = 86_400_000;

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  await seed(db);
  svc = new AnalyticsService(db);
  const acc = await db.get<{ id: string }>(sql`SELECT id FROM account WHERE code = 'acme' LIMIT 1`);
  accountId = acc!.id;
  const form = await db.get<{ id: string }>(sql`SELECT id FROM form WHERE slug = 'lead-qualifier' LIMIT 1`);
  formId = form!.id;

  // Funnel events (all at NOW): 10 views, 8 starts, step_views 8/6/4/3.
  await emit('view', 10, undefined, NOW);
  await emit('start', 8, undefined, NOW);
  await emit('step_view', 8, 0, NOW);
  await emit('step_view', 6, 1, NOW);
  await emit('step_view', 4, 2, NOW);
  await emit('step_view', 3, 3, NOW);

  // 3 completed submissions with durations 30s / 60s / 90s → avg 60s.
  await insertSubmission({ session: 'c1', data: { role: 'founder', email: 'a@x.io' }, score: 10, startedAt: NOW, completedAt: NOW + 30_000 });
  await insertSubmission({ session: 'c2', data: { role: 'lead', email: 'b@x.io' }, score: 6, startedAt: NOW, completedAt: NOW + 60_000 });
  await insertSubmission({ session: 'c3', data: { role: 'founder', email: 'c@x.io' }, score: 10, startedAt: NOW, completedAt: NOW + 90_000 });
  // 2 partial-only submissions.
  await insertSubmission({ session: 'p1', data: { role: 'individual' }, score: 2, startedAt: NOW, partialAt: NOW + 5_000 });
  await insertSubmission({ session: 'p2', data: { role: 'lead' }, score: 6, startedAt: NOW, partialAt: NOW + 5_000 });
});

afterEach(async () => {
  await db.close();
});

describe('funnel aggregation', () => {
  it('computes the funnel summary exactly', async () => {
    const a = (await svc.funnel(accountId, formId, {}))!;
    expect(a.views).toBe(10);
    expect(a.starts).toBe(8);
    expect(a.submissions).toBe(3); // completed
    expect(a.partialSubmits).toBe(2);
    expect(a.completionRate).toBe(37.5); // 3/8 = 37.5%
    expect(a.timeToComplete).toBe(60); // median(30,60,90) s
  });

  it('computes the per-step drop-off table (cover + one row per step)', async () => {
    const a = (await svc.funnel(accountId, formId, {}))!;
    // 4 configured steps + 1 cover row.
    expect(a.dropoff).toHaveLength(5);

    const [cover, s0, s1, s2, s3] = a.dropoff;
    // Cover: views 10 → step0 8 ⇒ drop 2 (20%).
    expect(cover).toMatchObject({ isCover: true, views: 10, dropoff: 2, dropoffPercent: 20 });
    // role: 8 → 6 ⇒ drop 2 (25%).
    expect(s0).toMatchObject({ key: 'role', views: 8, dropoff: 2, dropoffPercent: 25 });
    // team_size: 6 → 4 ⇒ drop 2 (33.3%).
    expect(s1).toMatchObject({ key: 'team_size', views: 6, dropoff: 2, dropoffPercent: 33.3 });
    // company: 4 → 3 ⇒ drop 1 (25%).
    expect(s2).toMatchObject({ key: 'company', views: 4, dropoff: 1, dropoffPercent: 25 });
    // email: 3 → submissions 3 ⇒ drop 0 (0%).
    expect(s3).toMatchObject({ key: 'email', views: 3, dropoff: 0, dropoffPercent: 0 });
  });

  it('applies the date-range filter (out-of-range rows excluded)', async () => {
    // Everything was seeded at NOW; a window strictly before NOW sees nothing.
    const empty = (await svc.funnel(accountId, formId, { from: NOW - 100_000, to: NOW - 1 }))!;
    expect(empty.views).toBe(0);
    expect(empty.starts).toBe(0);
    expect(empty.submissions).toBe(0);
    expect(empty.partialSubmits).toBe(0);

    // A window covering NOW sees the full set again.
    const full = (await svc.funnel(accountId, formId, { from: NOW - 1, to: NOW + 200_000 }))!;
    expect(full.views).toBe(10);
    expect(full.submissions).toBe(3);
  });

  it('returns null for a form the account does not own', async () => {
    expect(await svc.funnel('someone-else', formId, {})).toBeNull();
  });
});

describe('P0 metric-definition fixes', () => {
  /** Emit a single form_event for a specific session. */
  const ev = (sessionId: string, type: string, stepIndex: number | null, at: number) =>
    recordFormEvent(db, { formId, sessionId, type, stepIndex, now: at });

  it('Starts count sessions that STARTED ANSWERING (start OR step_complete)', async () => {
    // A cover-less form never emits the cover-CTA `start` event — but its
    // respondents DO answer questions. These 3 sessions each completed Q1 with
    // NO `start` event and MUST count. A 4th session merely SAW Q1 (step_view
    // idx 0, the previous definition) and must NOT count — on a cover-less
    // form the first question renders on mount, so counting sight made
    // Starts ≈ Views.
    for (const s of ['nocover-1', 'nocover-2', 'nocover-3']) await ev(s, 'step_complete', 0, NOW);
    await ev('looker', 'step_view', 0, NOW);

    const a = (await svc.funnel(accountId, formId, {}))!;
    expect(a.starts).toBe(11); // 8 baseline `start` + 3 answered (NOT the looker)
    expect(a.completionRate).toBe(27.3); // 3 completed / 11 starts — non-zero, the P0 fix
    // Prove the added sessions truly have no `start` event backing them.
    const startEvents = await db.get<{ n: number | string }>(
      sql`SELECT COUNT(*) AS n FROM form_event WHERE type = 'start' AND session_id = 'nocover-1'`,
    );
    expect(Number(startEvents!.n)).toBe(0);
  });

  it('Views are unique per session — a refresh in the same tab does not inflate', async () => {
    // Same session mounts 3× (refresh): 3 `view` rows, 1 unique session.
    for (let i = 0; i < 3; i++) await ev('refresher', 'view', null, NOW);
    const a = (await svc.funnel(accountId, formId, {}))!;
    expect(a.views).toBe(11); // 10 baseline uniques + 1 (NOT +3)
  });

  it('Time to complete is measured from form OPEN (first view), not the first persisted write', async () => {
    // The "0s" bug shape: the only persisted write is the complete submit, so
    // started_at == completed_at. But the session opened the form 40s earlier.
    // The window has to cover that view — a session's cohort anchor (V5-D1) is
    // its EARLIEST event, so a range excluding the view would exclude the
    // session entirely, not just its duration.
    const T = NOW + 500_000;
    await ev('tc1', 'view', null, T - 40_000);
    await insertSubmission({ session: 'tc1', data: {}, score: 0, startedAt: T, completedAt: T });

    const a = (await svc.funnel(accountId, formId, { from: T - 41_000, to: T + 1 }))!; // isolate tc1
    expect(a.submissions).toBe(1);
    expect(a.timeToComplete).toBe(40); // 40s from the view — NOT 0
  });

  it('Time to complete falls back to started_at when the open `view` event was lost', async () => {
    const T = NOW + 700_000;
    // No `view` event for this session → its cohort anchor AND its open time
    // both fall back to started_at, so the window must cover it too.
    await insertSubmission({ session: 'tc2', data: {}, score: 0, startedAt: T - 25_000, completedAt: T });
    const a = (await svc.funnel(accountId, formId, { from: T - 26_000, to: T + 1 }))!;
    expect(a.timeToComplete).toBe(25);
  });

  it('Time to complete is the MEDIAN, not the mean (outlier-robust)', async () => {
    // Durations 10s / 20s / 300s → median 20s, mean 110s. No view → open=started_at.
    const U = NOW + 1_000_000;
    await insertSubmission({ session: 'md-1', data: {}, score: 0, startedAt: U, completedAt: U + 10_000 });
    await insertSubmission({ session: 'md-2', data: {}, score: 0, startedAt: U, completedAt: U + 20_000 });
    await insertSubmission({ session: 'md-3', data: {}, score: 0, startedAt: U, completedAt: U + 300_000 });
    const a = (await svc.funnel(accountId, formId, { from: U - 1, to: U + 400_000 }))!;
    expect(a.submissions).toBe(3);
    expect(a.timeToComplete).toBe(20); // median — NOT 110 (mean)
  });

  it('clamps completion rate to 100% when a completed session never recorded a start', async () => {
    // V5-D1 makes starts/submissions describe the SAME cohort (by anchor), so
    // a completion can no longer land in a window without its session's start
    // — UNLESS that session's step_view idx0 beacon was simply lost (real,
    // fire-and-forget events do get dropped). Two sessions both show up in the
    // window (each has a 'view'), but only one ever recorded reaching Q1.
    const T = NOW + 3_000_000;
    await ev('clamp-a', 'view', null, T);
    await ev('clamp-a', 'step_complete', 0, T); // clamp-a's start beacon landed
    await ev('clamp-b', 'view', null, T); // clamp-b's start beacon was lost
    await insertSubmission({ session: 'clamp-a', data: {}, score: 0, startedAt: T - 5_000, completedAt: T });
    await insertSubmission({ session: 'clamp-b', data: {}, score: 0, startedAt: T - 5_000, completedAt: T });

    const a = (await svc.funnel(accountId, formId, { from: T - 1, to: T + 1 }))!;
    expect(a.starts).toBe(1); // only clamp-a has a start signal (step_complete)
    expect(a.submissions).toBe(2); // both are in-cohort (both have a 'view') and both completed
    expect(a.completionRate).toBe(100); // raw ratio would be 200%
    expect(a.trends.every((p) => p.completionRate == null || p.completionRate <= 100)).toBe(true);
  });

  it('reports NO time to complete (null) rather than a fabricated 0s', async () => {
    // The submit was the first persisted write AND the open beacon was lost, so
    // started_at === completed_at. There is no measurable duration — reporting
    // 0s would resurrect the exact bug this metric was rewritten to remove.
    const T = NOW + 4_000_000;
    await insertSubmission({ session: 'noopen', data: {}, score: 0, startedAt: T, completedAt: T });
    const a = (await svc.funnel(accountId, formId, { from: T - 1, to: T + 1 }))!;
    expect(a.submissions).toBe(1);
    expect(a.timeToComplete).toBeNull();
  });

  it('still plots a gap-filled window when the range has no activity at all', async () => {
    const DAY = 86_400_000;
    const quietDay = Math.floor(NOW / DAY) - 20; // a stretch with nothing in it
    const a = (await svc.funnel(accountId, formId, {
      from: quietDay * DAY,
      to: (quietDay + 2) * DAY,
    }))!;
    // "Nothing happened here" is a real answer — it should draw flat, not vanish.
    expect(a.trends).toHaveLength(3);
    expect(a.trends.every((p) => p.views === 0 && p.starts === 0 && p.submissions === 0)).toBe(true);
  });

  it('builds a per-day Trends series carrying every metric for the bucket', async () => {
    const DAY = 86_400_000;
    const seedDay = Math.floor(NOW / DAY); // everything in beforeEach lands here
    const a = (await svc.funnel(accountId, formId, {}))!;

    expect(a.trends).toHaveLength(1); // no range → bounded by observed activity
    expect(a.trends[0]).toEqual({
      t: seedDay * DAY, // start of the UTC day bucket
      views: 10,
      starts: 8,
      submissions: 3,
      completionRate: 37.5,
      timeToComplete: 60, // median(30,60,90)
    });
  });

  it('gap-fills the Trends window so a dead day is a real zero, not a missing point', async () => {
    const DAY = 86_400_000;
    const seedDay = Math.floor(NOW / DAY);
    // A 3-day window ending on the seeded day: the two earlier days had no
    // activity at all and must still appear, zeroed.
    const a = (await svc.funnel(accountId, formId, {
      from: (seedDay - 2) * DAY,
      to: NOW + 90_000,
    }))!;

    expect(a.trends).toHaveLength(3);
    expect(a.trends.map((p) => p.t)).toEqual([
      (seedDay - 2) * DAY,
      (seedDay - 1) * DAY,
      seedDay * DAY,
    ]);
    // A dead day has no starts, so its rate has no denominator — null, not 0%.
    expect(a.trends[0]).toMatchObject({ views: 0, starts: 0, submissions: 0, completionRate: null });
    expect(a.trends[1]).toMatchObject({ views: 0, starts: 0, submissions: 0 });
    expect(a.trends[2]).toMatchObject({ views: 10, starts: 8, submissions: 3 });
  });

  it('splits Trends across day boundaries by completion day', async () => {
    const DAY = 86_400_000;
    const seedDay = Math.floor(NOW / DAY);
    // A completion two days after the seeded activity → its own bucket.
    const later = (seedDay + 2) * DAY + 3_600_000; // mid-day, 2 days on
    await ev('nextday', 'view', null, later - 20_000);
    await insertSubmission({ session: 'nextday', data: {}, score: 0, startedAt: later, completedAt: later });

    const a = (await svc.funnel(accountId, formId, {}))!;
    expect(a.trends).toHaveLength(3); // seedDay, +1 (gap-filled), +2
    const last = a.trends[2]!;
    expect(last.t).toBe((seedDay + 2) * DAY);
    expect(last.submissions).toBe(1);
    expect(last.timeToComplete).toBe(20); // 20s from its own view event
    expect(a.trends[1]).toMatchObject({ submissions: 0, views: 0 }); // the dead middle day
  });

  it('windows submissions by the session COHORT ANCHOR, not by completed_at (V5-D1)', async () => {
    // The revised decision: a session belongs to the window it FIRST showed up
    // in, not the window its submission happens to complete in. Before this,
    // each metric windowed by its own timestamp — which let a session start
    // before a range and complete inside it, contributing a submission with no
    // matching start and pushing completionRate past 100%.
    const W = NOW + 2_000_000;
    await ev('w1', 'view', null, W - 100_000);
    await insertSubmission({ session: 'w1', data: {}, score: 0, startedAt: W - 100_000, completedAt: W });

    // The window containing the COMPLETION but not the session's first view:
    // the submission must NOT count here anymore.
    const completionWindow = (await svc.funnel(accountId, formId, { from: W - 1, to: W + 1 }))!;
    expect(completionWindow.submissions).toBe(0);

    // The window containing the session's ANCHOR (its first view) does count
    // it, even though completion happened 100s later, outside this window.
    const anchorWindow = (await svc.funnel(accountId, formId, { from: W - 100_001, to: W - 99_999 }))!;
    expect(anchorWindow.submissions).toBe(1);
  });

  it('a session spanning UTC midnight lands in ONE trend day, in every metric (V5-D1)', async () => {
    // Before the cohort-anchor fix, each metric bucketed by its OWN event's day
    // — a session whose view fell just before midnight and whose start/submit
    // fell just after could split across two trend points (views on day N,
    // starts/submissions on day N+1), and the mismatch is exactly what let
    // completion rate exceed 100% on the stock "Today" preset. Bucketing every
    // metric by the session's cohort anchor (its earliest event) puts all of
    // it in the SAME day.
    const midnight = Math.floor((NOW + 20 * DAY) / DAY) * DAY;
    await ev('midnight1', 'view', null, midnight - 5_000); // 5s before midnight
    await ev('midnight1', 'step_complete', 0, midnight + 5_000); // 5s after midnight
    await insertSubmission({
      session: 'midnight1',
      data: {},
      score: 0,
      startedAt: midnight + 5_000,
      completedAt: midnight + 10_000,
    });

    const a = (await svc.funnel(accountId, formId, { from: midnight - DAY, to: midnight + DAY }))!;
    const active = a.trends.filter((p) => p.views > 0 || p.starts > 0 || p.submissions > 0);
    expect(active).toHaveLength(1); // one day, not split across two
    expect(active[0]).toMatchObject({
      t: midnight - DAY, // the anchor's (pre-midnight) day, not the start/submit's day
      views: 1,
      starts: 1,
      submissions: 1,
    });
  });
});

describe('V5-D3 — drop-off attributes a view to the step KEY, not its runtime position', () => {
  /** A second form, independent of the shared beforeEach fixture: role ->
   *  [company_size only if role='a'] -> email. A respondent who answers 'b'
   *  never sees company_size, so 'email' renders at RUNTIME position 1 instead
   *  of its AUTHORED position 2. */
  async function makeConditionalForm(): Promise<string> {
    const created = await createForm(db, accountId, {
      name: `cond-${crypto.randomUUID().slice(0, 8)}`,
      config: {
        version: 1,
        steps: [
          {
            key: 'role',
            type: 'dropdown',
            question: 'Role?',
            options: [
              { label: 'A', value: 'a', points: 0 },
              { label: 'B', value: 'b', points: 0 },
            ],
          },
          {
            key: 'company_size',
            type: 'text',
            question: 'Company size?',
            showWhen: { field: 'role', values: ['a'] },
          },
          { key: 'email', type: 'email', question: 'Email?' },
        ],
      },
    });
    if (!created.ok) throw new Error('form creation failed');
    return created.value.id;
  }

  it('a step viewed at a shifted runtime index is attributed to its OWN key, not the config step at that position', async () => {
    const condFormId = await makeConditionalForm();
    // Respondent whose role='b' never sees company_size: their runtime step
    // order is [role(0), email(1)] — 'email' sits at position 1, though it is
    // authored at position 2. The renderer tags the event with the step's key.
    await recordFormEvent(db, {
      formId: condFormId,
      sessionId: 'skip-company-size',
      type: 'step_view',
      stepIndex: 0,
      stepKey: 'role',
      now: NOW,
    });
    await recordFormEvent(db, {
      formId: condFormId,
      sessionId: 'skip-company-size',
      type: 'step_view',
      stepIndex: 1,
      stepKey: 'email',
      now: NOW,
    });

    const a = (await svc.funnel(accountId, condFormId, {}))!;
    const companySizeRow = a.dropoff.find((r) => r.key === 'company_size');
    const emailRow = a.dropoff.find((r) => r.key === 'email');
    // The old positional mapping would have credited 'company_size' (config
    // position 1) with this view, and left 'email' (position 2) at 0.
    expect(companySizeRow?.views).toBe(0);
    expect(emailRow?.views).toBe(1);
  });

  it('falls back to the old positional mapping for legacy rows with no step_key', async () => {
    const condFormId = await makeConditionalForm();
    // A row recorded before this column existed — step_key is NULL. It cannot
    // be attributed correctly (that is the documented limitation, not this
    // fix's job), but it must not crash and must still land SOMEWHERE.
    await recordFormEvent(db, {
      formId: condFormId,
      sessionId: 'legacy-row',
      type: 'step_view',
      stepIndex: 0,
      stepKey: null,
      now: NOW,
    });
    const a = (await svc.funnel(accountId, condFormId, {}))!;
    const roleRow = a.dropoff.find((r) => r.key === 'role'); // config position 0
    expect(roleRow?.views).toBe(1);
  });
});

describe('screens (#200): a grouped session reads through the same formulas', () => {
  /**
   * name, email and company share one slides screen; notes has its own. The
   * renderer records a screen per question (E1): a view for each visible
   * member when the screen shows, a completion for each when it is submitted.
   * Nothing in the API, the types or the SQL knows about screens.
   */
  async function makeGroupedForm(): Promise<string> {
    const created = await createForm(db, accountId, {
      name: `screens-${crypto.randomUUID().slice(0, 8)}`,
      config: {
        version: 1,
        steps: [
          { key: 'name', type: 'text', question: 'Name?', screenGroup: 'you' },
          { key: 'email', type: 'email', question: 'Email?', screenGroup: 'you' },
          { key: 'company', type: 'text', question: 'Company?', screenGroup: 'you' },
          { key: 'notes', type: 'textarea', question: 'Anything else?' },
        ],
      },
    });
    if (!created.ok) throw new Error('form creation failed');
    return created.value.id;
  }

  async function event(form: string, session: string, type: string, stepIndex: number | null = null, stepKey: string | null = null) {
    await recordFormEvent(db, { formId: form, sessionId: session, type, stepIndex, stepKey, now: NOW });
  }

  it('members share their views, the drop-off lands on the last one, and Starts means the screen was submitted', async () => {
    const form = await makeGroupedForm();
    const screen = ['name', 'email', 'company'];
    // Four sessions open the form and see the first screen.
    for (const s of ['s1', 's2', 's3', 's4']) {
      await event(form, s, 'view');
      for (const [i, key] of screen.entries()) await event(form, s, 'step_view', i, key);
    }
    // Three submit it (no cover: the submit is the start), and see notes.
    for (const s of ['s1', 's2', 's3']) {
      await event(form, s, 'start');
      for (const [i, key] of screen.entries()) await event(form, s, 'step_complete', i, key);
      await event(form, s, 'step_view', 3, 'notes');
    }
    // Two finish.
    for (const s of ['s1', 's2']) {
      await db.run(
        sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at)
            VALUES (${crypto.randomUUID()}, ${form}, ${s}, ${jsonParam({ name: 'x' })}, ${0}, ${NOW}, ${NOW + 10_000})`,
      );
    }

    const a = (await svc.funnel(accountId, form, {}))!;
    expect(a.views).toBe(4);
    // s4 saw the screen and left without submitting it: not a start.
    expect(a.starts).toBe(3);
    expect(a.submissions).toBe(2);
    expect(a.dropoffMode).toBe('viewed');
    const rows = Object.fromEntries(a.dropoff.filter((r) => !r.isCover).map((r) => [r.key, r]));
    // The members of one screen share their views...
    expect([rows.name!.views, rows.email!.views, rows.company!.views]).toEqual([4, 4, 4]);
    expect([rows.name!.dropoff, rows.email!.dropoff]).toEqual([0, 0]);
    // ...and the people who left the screen show on its last member's row.
    expect(rows.company).toMatchObject({ views: 4, dropoff: 1, dropoffPercent: 25 });
    expect(rows.notes).toMatchObject({ views: 3, dropoff: 1 });
  });

  it('the CSV has one column per question, exactly as the same form without screens', async () => {
    const grouped = await makeGroupedForm();
    const form = (await db.get<{ config: string }>(sql`SELECT config FROM form WHERE id = ${grouped}`))!;
    const steps = (JSON.parse(form.config) as { steps: Record<string, unknown>[] }).steps;
    const flatCreated = await createForm(db, accountId, {
      name: `flat-${crypto.randomUUID().slice(0, 8)}`,
      config: { version: 1, steps: steps.map(({ screenGroup: _drop, ...s }) => s) } as never,
    });
    if (!flatCreated.ok) throw new Error('form creation failed');
    const flat = flatCreated.value.id;
    const answers = { name: 'Ana', email: 'ana@example.com', company: 'Acme', notes: 'hi' };
    for (const f of [grouped, flat]) {
      await db.run(
        sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at)
            VALUES (${'row-' + f}, ${f}, ${'csv'}, ${jsonParam(answers)}, ${0}, ${NOW}, ${NOW + 1})`,
      );
    }
    const auth = {
      resolveHost: async () => ({ accountId, memberId: 'test-member', role: 'owner' as const }),
    } as unknown as AuthService;
    const ctrl = new AnalyticsController(db, auth, svc);
    const exportOf = async (f: string) => {
      const chunks: string[] = [];
      const res = { setHeader: () => {}, write: (c: string) => void chunks.push(c), end: () => {} };
      await ctrl.exportCsv({ headers: {} }, res, f, {});
      // Ignore the row id, the one cell that differs by construction, wherever
      // it sits (other columns may follow it, like the page it was answered on).
      return chunks.join('').trimEnd().split('\r\n').map((l) => l.replace(/,row-[^,]*/, ''));
    };
    const csv = await exportOf(grouped);
    expect(csv[0]).toMatch(/^\uFEFFName\?,Email\?,Company\?,Anything else\?,/);
    expect(csv).toEqual(await exportOf(flat));
  });
});

describe('submissions query', () => {
  it('paginates newest-first with a total', async () => {
    const page = await querySubmissions(db, formId, { limit: 2, offset: 0 });
    expect(page.total).toBe(5); // 3 completed + 2 partial
    expect(page.items).toHaveLength(2);
    expect(page.limit).toBe(2);
  });

  it('filters by status', async () => {
    const completed = await querySubmissions(db, formId, { status: 'completed' });
    expect(completed.total).toBe(3);
    expect(completed.items.every((s) => s.completedAt != null)).toBe(true);

    const partial = await querySubmissions(db, formId, { status: 'partial' });
    expect(partial.total).toBe(2);
    expect(partial.items.every((s) => s.completedAt == null && s.partialAt != null)).toBe(true);
  });
});

describe('delete submission (account-scoped, idempotent)', () => {
  it('classifies deleted / absent / forbidden and never touches a cross-account row', async () => {
    const one = (await querySubmissions(db, formId, { status: 'completed', limit: 1 })).items[0]!;
    // Owned → deleted.
    expect(await deleteSubmissionForAccount(db, accountId, one.id)).toBe('deleted');
    // Same-account repeat on an already-gone row → absent (idempotent 204).
    expect(await deleteSubmissionForAccount(db, accountId, one.id)).toBe('absent');
    // A cross-account id → forbidden (HTTP 404), and the row is left intact.
    const other = (await querySubmissions(db, formId, { status: 'completed', limit: 1 })).items[0]!;
    expect(await deleteSubmissionForAccount(db, 'wrong-account', other.id)).toBe('forbidden');
    expect((await querySubmissions(db, formId, { status: 'completed' })).total).toBe(2);
    // A never-existed id → absent (not a leak-y 404).
    expect(await deleteSubmissionForAccount(db, accountId, 'no-such-id')).toBe('absent');
  });
});

describe('delete submission (controller HTTP semantics)', () => {
  function ctrlFor(actAccount: string) {
    const auth = {
      resolveHost: async () => ({ accountId: actAccount, memberId: 'm', role: 'owner' as const }),
    } as unknown as AuthService;
    return new AnalyticsController(db, auth, svc);
  }

  it('204s an owned delete + idempotent repeat, but 404s a cross-account id', async () => {
    const one = (await querySubmissions(db, formId, { status: 'completed', limit: 1 })).items[0]!;
    // Owner: deletes (no throw) and repeat is a no-op (no throw).
    await expect(ctrlFor(accountId).deleteSubmission({} as never, one.id)).resolves.toBeUndefined();
    await expect(ctrlFor(accountId).deleteSubmission({} as never, one.id)).resolves.toBeUndefined();
    // Attacker: a real (other-account) submission → 404, row untouched.
    const other = (await querySubmissions(db, formId, { status: 'completed', limit: 1 })).items[0]!;
    await expect(ctrlFor('attacker-account').deleteSubmission({} as never, other.id)).rejects.toMatchObject({
      status: 404,
    });
    expect((await querySubmissions(db, formId, { status: 'completed' })).total).toBe(2);
  });
});

describe('Summary tab (controller)', () => {
  function ctrlFor(actAccount: string) {
    const auth = {
      resolveHost: async () => ({ accountId: actAccount, memberId: 'm', role: 'owner' as const }),
    } as unknown as AuthService;
    return new AnalyticsController(db, auth, svc);
  }

  it('summarizes every answering step over the filtered rows', async () => {
    const all = await ctrlFor(accountId).formSummary({ headers: {} }, formId, {});
    expect(all.total).toBe(5);
    expect(all.questions.map((q) => q.key)).toEqual(['role', 'team_size', 'company', 'email']);
    const role = all.questions[0]!;
    expect(role.kind).toBe('choice');
    if (role.kind !== 'choice') return;
    expect(role.answered).toBe(5);
    expect(role.options.map((o) => [o.label, o.count, o.percent])).toEqual([
      ['Founder / Owner', 2, 40],
      ['Team lead', 2, 40],
      ['Individual', 1, 20],
    ]);

    const completed = await ctrlFor(accountId).formSummary({ headers: {} }, formId, { status: 'completed' });
    expect(completed.total).toBe(3);
    expect(completed.questions.find((q) => q.key === 'email')!.answered).toBe(3);
  });

  it('searches one text question, ignoring case, with who answered', async () => {
    const page = await ctrlFor(accountId).summaryAnswers({ headers: {} }, formId, 'email', {}, 'B@X');
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ text: 'b@x.io', respondent: 'b@x.io' });
  });

  it('404s a search on a question that is not text, and on another account', async () => {
    await expect(ctrlFor(accountId).summaryAnswers({ headers: {} }, formId, 'role', {})).rejects.toMatchObject({
      status: 404,
    });
    await expect(ctrlFor(accountId).summaryAnswers({ headers: {} }, formId, 'nope', {})).rejects.toMatchObject({
      status: 404,
    });
    await expect(ctrlFor('attacker-account').formSummary({ headers: {} }, formId, {})).rejects.toMatchObject({
      status: 404,
    });
  });

  it('404s a search of another account, even on a real text question and a query that matches', async () => {
    // The same call answers for the owner, so the 404 is the account scope and nothing else.
    expect((await ctrlFor(accountId).summaryAnswers({ headers: {} }, formId, 'email', {}, 'x.io')).total).toBe(3);
    await expect(
      ctrlFor('attacker-account').summaryAnswers({ headers: {} }, formId, 'email', {}, 'x.io'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('opens one submission by id for its own account and form only', async () => {
    const one = (await querySubmissions(db, formId, { status: 'completed', limit: 1 })).items[0]!;
    const got = await ctrlFor(accountId).submission({ headers: {} }, formId, one.id);
    expect(got).toMatchObject({ id: one.id, formId, score: one.score, completedAt: one.completedAt });
    await expect(ctrlFor('attacker-account').submission({ headers: {} }, formId, one.id)).rejects.toMatchObject({
      status: 404,
    });
    await expect(ctrlFor(accountId).submission({ headers: {} }, 'other-form', one.id)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('header filters (controller)', () => {
  function ctrlFor(actAccount: string) {
    const auth = {
      resolveHost: async () => ({ accountId: actAccount, memberId: 'm', role: 'owner' as const }),
    } as unknown as AuthService;
    return new AnalyticsController(db, auth, svc);
  }
  async function csv(query: Record<string, string>): Promise<string[]> {
    const chunks: string[] = [];
    const res = { setHeader: () => {}, write: (c: string) => void chunks.push(c), end: () => {} };
    await ctrlFor(accountId).exportCsv({ headers: {} }, res, formId, query);
    return chunks.join('').trimEnd().split('\r\n').slice(1);
  }
  const answers = (a: Record<string, unknown>) => JSON.stringify(a);

  it('summarizes, exports and searches only the rows the filter keeps', async () => {
    const q = { answers: answers({ role: ['lead', 'individual'] }) };
    const summary = await ctrlFor(accountId).formSummary({ headers: {} }, formId, q);
    expect(summary.total).toBe(3);
    expect(await csv(q)).toHaveLength(3);
    const narrowed = { ...q, status: 'completed', scoreMin: '5' };
    expect((await ctrlFor(accountId).formSummary({ headers: {} }, formId, narrowed)).total).toBe(1);
    expect(await csv(narrowed)).toHaveLength(1);
    const search = await ctrlFor(accountId).summaryAnswers({ headers: {} }, formId, 'email', q, 'x.io');
    expect(search.items.map((i) => i.text)).toEqual(['b@x.io']);
  });

  it('exports in the sort the table shows', async () => {
    const rows = await csv({ sort: 'score_asc' });
    // Score, then Submission id, then Page URL close every row.
    expect(rows.map((r) => r.split(',').at(-3))).toEqual(['2', '6', '6', '10', '10']);
  });

  it('drops keys that are not choice questions of this form, and refuses a malformed filter', async () => {
    // `email` is a question, but not a choice one; `ghost` is none at all.
    const loose = { answers: answers({ email: ['a@x.io'], ghost: ['x'] }) };
    expect((await ctrlFor(accountId).formSummary({ headers: {} }, formId, loose)).total).toBe(5);
    for (const bad of ['{', '[]', answers({ role: 'lead' }), answers({ role: [1] })]) {
      await expect(
        ctrlFor(accountId).formSummary({ headers: {} }, formId, { answers: bad }),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        ctrlFor(accountId).exportCsv(
          { headers: {} },
          { setHeader: () => {}, write: () => {}, end: () => {} },
          formId,
          { answers: bad },
        ),
      ).rejects.toMatchObject({ status: 400 });
    }
  });

  it('counts the menus over every response, for the owning account only', async () => {
    const facets = await ctrlFor(accountId).submissionFacets({ headers: {} }, formId);
    expect(facets).toMatchObject({ total: 5, completed: 3, partial: 2 });
    expect(Object.keys(facets.choices)).toEqual(['role']);
    expect(facets.choices.role!.map((o) => [o.value, o.count])).toEqual([
      ['founder', 2],
      ['lead', 2],
      ['individual', 1],
    ]);
    await expect(ctrlFor('attacker-account').submissionFacets({ headers: {} }, formId)).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe('bulk delete (controller HTTP semantics)', () => {
  function ctrlFor(actAccount: string) {
    const auth = {
      resolveHost: async () => ({ accountId: actAccount, memberId: 'm', role: 'owner' as const }),
    } as unknown as AuthService;
    return new AnalyticsController(db, auth, svc);
  }

  it('deletes the owned selection and answers with the count', async () => {
    const two = (await querySubmissions(db, formId, { limit: 2 })).items.map((s) => s.id);
    await expect(ctrlFor(accountId).deleteSubmissions({} as never, formId, { ids: two })).resolves.toEqual({
      deleted: 2,
    });
    expect((await querySubmissions(db, formId, {})).total).toBe(3);
  });

  it('404s a form of another account and leaves its rows alone', async () => {
    const ids = (await querySubmissions(db, formId, {})).items.map((s) => s.id);
    await expect(
      ctrlFor('attacker-account').deleteSubmissions({} as never, formId, { ids }),
    ).rejects.toMatchObject({ status: 404 });
    expect((await querySubmissions(db, formId, {})).total).toBe(5);
  });

  it('counts the cap after dropping repeats', async () => {
    const [one] = (await querySubmissions(db, formId, { limit: 1 })).items.map((s) => s.id);
    // 100 distinct ids plus a repeat of one of them: 101 entries, 100 ids, allowed.
    const ids = [one!, ...Array.from({ length: 99 }, (_, i) => `gone-${i}`), one!];
    await expect(ctrlFor(accountId).deleteSubmissions({} as never, formId, { ids })).resolves.toEqual({
      deleted: 1,
    });
  });

  it('400s an empty, oversized or malformed id list before touching anything', async () => {
    const ctrl = ctrlFor(accountId);
    const tooMany = Array.from({ length: 101 }, (_, i) => `id-${i}`);
    const tooLong = 'x'.repeat(65);
    for (const body of [{}, { ids: [] }, { ids: tooMany }, { ids: ['ok', 7] }, { ids: 'a,b' }, null, { ids: [tooLong] }]) {
      await expect(ctrl.deleteSubmissions({} as never, formId, body)).rejects.toMatchObject({ status: 400 });
    }
    expect((await querySubmissions(db, formId, {})).total).toBe(5);
  });
});

describe('CSV export (large sets, un-paginated)', () => {
  /** Drive the real controller with a stub auth + capture-only response. */
  async function runExport(ids?: string): Promise<string[]> {
    const auth = {
      resolveHost: async () => ({ accountId, memberId: 'test-member', role: 'owner' as const }),
    } as unknown as AuthService;
    const ctrl = new AnalyticsController(db, auth, svc);
    const chunks: string[] = [];
    const res = {
      setHeader: () => {},
      write: (c: string) => {
        chunks.push(c);
      },
      end: () => {},
    };
    await ctrl.exportCsv({ headers: {} }, res, formId, {}, ids);
    return chunks.join('').trimEnd().split('\r\n');
  }

  it('exports EVERY row past the 200-row table cap (250 seeded → 250 CSV rows)', async () => {
    // beforeEach seeded 5 submissions; add 245 more → exactly 250 total. The
    // paginated table query caps limit at 200, so this proves the export path
    // does NOT truncate or skip rows (OptiBot blocker).
    for (let i = 0; i < 245; i++) {
      await insertSubmission({
        session: `bulk-${i}`,
        data: { role: 'individual', email: `bulk${i}@x.io` },
        score: 2,
        startedAt: NOW + i,
        completedAt: NOW + i + 1000,
      });
    }
    expect((await querySubmissions(db, formId, {})).total).toBe(250);

    const lines = await runExport();
    expect(lines[0]).toBe(
      '\uFEFFWhat best describes you?,How big is your team?,What company do you work at?,Where should we send the results?,Submitted at,Status,Score,Submission id,Page URL',
    );
    expect(lines.length - 1).toBe(250); // header + one row per submission
  });

  it('exports only the selected rows with `?ids=`, same header', async () => {
    const all = await runExport();
    const picked = (await querySubmissions(db, formId, { limit: 2 })).items.map((s) => s.id);
    const lines = await runExport(`${picked[0]}, ${picked[1]},,${picked[0]}`);
    expect(lines[0]).toBe(all[0]);
    expect(lines).toHaveLength(3);
    for (const id of picked) expect(lines.some((l) => l.endsWith(`,${id},`))).toBe(true);
  });

  it('400s an empty or oversized `?ids=` before streaming anything', async () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `id-${i}`).join(',');
    for (const ids of ['', ' , ', tooMany, 'x'.repeat(65)]) {
      await expect(runExport(ids)).rejects.toMatchObject({ status: 400 });
    }
  });

  it('neutralizes a formula payload end-to-end in the exported CSV', async () => {
    await insertSubmission({
      session: 'inject-1',
      data: { role: '=HYPERLINK("http://evil.example","click")', email: '@import' },
      score: 0,
      startedAt: NOW,
      completedAt: NOW + 1,
    });
    const csv = (await runExport()).join('\n');
    expect(csv).toContain(`'=HYPERLINK`);
    expect(csv).toContain(`'@import`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m); // no bare leading formula
  });
});

describe('csvField formula-injection neutralization', () => {
  it('prefixes a quote on formula-trigger strings', () => {
    expect(csvField('=1+2')).toBe("'=1+2");
    expect(csvField('+SUM(A1)')).toBe("'+SUM(A1)");
    expect(csvField('-cmd')).toBe("'-cmd");
    expect(csvField('@import')).toBe("'@import");
    expect(csvField('\tpayload')).toBe("'\tpayload");
  });

  it('still RFC-4180-quotes when the neutralized value needs it', () => {
    // Leading `=` AND a comma: neutralize first, then quote.
    expect(csvField('=HYPERLINK("http://e.x","y")')).toBe('"\'=HYPERLINK(""http://e.x"",""y"")"');
  });

  it('exports an E.164 phone as a text formula so Excel neither rounds nor subtracts it', () => {
    // Bare, Excel would show 5.73E+11; with dashes it would evaluate a subtraction.
    expect(csvField('+573180087175')).toBe('"=""+573180087175"""');
    expect(csvField('+57 318 008 7175')).toBe('"=""+57 318 008 7175"""');
    expect(csvField('+57-318-008-7175')).toBe('"=""+57-318-008-7175"""');
    expect(csvField('+1 (305) 555-0100')).toBe('"=""+1 (305) 555-0100"""');
  });

  it('keeps the quote guard on a + followed by anything that is not a phone', () => {
    expect(csvField('+SUM(A1)')).toBe("'+SUM(A1)");
    expect(csvField('+1+cmd|calc')).toBe("'+1+cmd|calc");
    expect(csvField('+')).toBe("'+");
  });

  it('leaves genuine numbers/booleans and plain strings untouched', () => {
    expect(csvField(-5)).toBe('-5'); // negative score stays numeric
    expect(csvField(true)).toBe('true');
    expect(csvField('hello')).toBe('hello');
    expect(csvField(null)).toBe('');
  });

  it('neutralizes an array whose flattened head is a trigger', () => {
    expect(csvField(['=evil', 'b'])).toBe("'=evil; b");
  });
});

describe('parseIntParam (NaN guard for limit/offset)', () => {
  it('parses numeric strings and rejects everything else', () => {
    expect(parseIntParam('50')).toBe(50);
    expect(parseIntParam('0')).toBe(0);
    expect(parseIntParam('12.9')).toBe(12); // truncated to an int
    expect(parseIntParam('abc')).toBeUndefined(); // NaN must never reach SQL
    expect(parseIntParam('1e309')).toBeUndefined(); // Infinity guarded too
    expect(parseIntParam('')).toBeUndefined();
    expect(parseIntParam(undefined)).toBeUndefined();
  });

  it('undefined falls back to the query default (no LIMIT NaN)', async () => {
    const page = await querySubmissions(db, formId, { limit: parseIntParam('abc') });
    expect(page.limit).toBe(25); // default, not NaN
    expect(page.items.length).toBeGreaterThan(0);
  });
});

describe('workspace timezone: day cuts and the CSV local columns', () => {
  const HOUR = 3_600_000;
  // D1 = a UTC midnight; a submission at D1 + 2h is the PREVIOUS day in Bogota.
  const D1 = Math.floor(NOW / DAY) * DAY + 10 * DAY;

  it('buckets a submission at D1+2h into the previous day in Bogota, and names the zone', async () => {
    await insertSubmission({
      session: 'tz-1',
      data: { role: 'founder' },
      score: 10,
      startedAt: D1 + HOUR,
      completedAt: D1 + 2 * HOUR,
    });
    const utc = await svc.funnel(accountId, formId, { from: D1 - DAY, to: D1 + DAY - 1 });
    const bogota = await svc.funnel(accountId, formId, { from: D1 - DAY, to: D1 + DAY - 1 }, 'America/Bogota');
    const dayOf = (r: typeof utc, t: number) => r!.trends.find((p) => p.t === t)?.submissions ?? 0;
    expect(dayOf(utc, D1)).toBe(1);
    expect(dayOf(utc, D1 - DAY)).toBe(0);
    expect(dayOf(bogota, D1 - DAY)).toBe(1);
    expect(dayOf(bogota, D1)).toBe(0);
    expect(bogota!.range.timeZone).toBe('America/Bogota');
    expect(utc!.range.timeZone).toBe('UTC');
  });

  it('an unknown zone resolves as UTC rather than failing the request', async () => {
    const r = await svc.funnel(accountId, formId, {}, 'Mars/Olympus');
    expect(r!.range.timeZone).toBe('UTC');
  });

  it('the CSV reads Submitted at in the workspace zone with its offset, and nothing in UTC', async () => {
    await db.run(sql`UPDATE account SET timezone = 'America/Bogota' WHERE id = ${accountId}`);
    await insertSubmission({
      session: 'tz-csv',
      data: { role: 'founder', company: 'tz-csv' },
      score: 10,
      startedAt: Date.UTC(2026, 8, 3, 23, 30),
      completedAt: Date.UTC(2026, 8, 4, 0, 15),
    });
    const auth = {
      resolveHost: async () => ({ accountId, memberId: 'test-member', role: 'owner' as const }),
    } as unknown as AuthService;
    const ctrl = new AnalyticsController(db, auth, svc);
    const chunks: string[] = [];
    const res = { setHeader: () => {}, write: (c: string) => void chunks.push(c), end: () => {} };
    await ctrl.exportCsv({ headers: {} }, res, formId, {});
    const lines = chunks.join('').trimEnd().split('\r\n');
    expect(lines[0]).toMatch(/,Submitted at,Status,Score,Submission id,Page URL$/);
    const row = lines.find((l) => l.includes('tz-csv'))!;
    expect(row).toContain(',2026-09-03T19:15:00-05:00,Completed,10,');
    // The start instant and the UTC twins are gone.
    expect(row).not.toContain('2026-09-03T18:30:00-05:00');
    expect(row).not.toContain('Z,');
  });

  it('an invalid workspace zone exports local columns as +00:00', async () => {
    await db.run(sql`UPDATE account SET timezone = 'Mars/Olympus' WHERE id = ${accountId}`);
    await insertSubmission({
      session: 'tz-bad',
      data: { role: 'founder', company: 'tz-bad' },
      score: 10,
      startedAt: Date.UTC(2026, 8, 3, 23, 30),
      completedAt: Date.UTC(2026, 8, 3, 23, 45),
    });
    const auth = {
      resolveHost: async () => ({ accountId, memberId: 'test-member', role: 'owner' as const }),
    } as unknown as AuthService;
    const ctrl = new AnalyticsController(db, auth, svc);
    const chunks: string[] = [];
    const res = { setHeader: () => {}, write: (c: string) => void chunks.push(c), end: () => {} };
    await ctrl.exportCsv({ headers: {} }, res, formId, {});
    const row = chunks.join('').split('\r\n').find((l) => l.includes('tz-bad'))!;
    expect(row).toContain('2026-09-03T23:45:00+00:00');
  });
});

describe('CSV export: readable columns (BUGS-2310)', () => {
  const lyownSteps = [
    { key: 'intro', type: 'message', question: 'Bienvenido' },
    { key: 'name_18', type: 'name', question: 'Tu nombre' },
    { key: 'phone_3', type: 'phone', question: 'Phone number' },
    { key: 'text_21', type: 'text', question: '  *Nombre Completo de tu LLC*  ' },
    { key: 'text_22', type: 'text', question: 'City/Town' },
    { key: 'text_23', type: 'text', question: 'City/Town' },
    {
      key: 'multiple_choice_13',
      type: 'multiple_choice',
      question: 'Selecciona el tipo de sociedad',
      options: [
        { label: 'LLC de un solo miembro', value: 'single' },
        { label: 'LLC multimiembro', value: 'multi' },
      ],
    },
    {
      key: 'services',
      type: 'multiple_choice',
      selectionMode: 'multiple',
      question: 'Servicios',
      options: [
        { label: 'EIN', value: 'ein' },
        { label: 'Bienes raíces', value: 'real_estate' },
      ],
    },
    { key: 'passport', type: 'file', question: 'Pasaporte' },
    { key: 'done', type: 'reveal' },
    { key: 'nolabel', type: 'text', question: '' },
  ];

  async function makeForm(extra: Record<string, unknown> = {}): Promise<string> {
    const created = await createForm(db, accountId, {
      name: `csv-${crypto.randomUUID().slice(0, 8)}`,
      config: { version: 1, steps: lyownSteps, ...extra },
    });
    if (!created.ok) throw new Error('form creation failed');
    return created.value.id;
  }

  async function exportOf(id: string, memberId = 'test-member'): Promise<string> {
    const auth = {
      resolveHost: async () => ({ accountId, memberId, role: 'owner' as const }),
    } as unknown as AuthService;
    const ctrl = new AnalyticsController(db, auth, svc);
    const chunks: string[] = [];
    const res = { setHeader: () => {}, write: (c: string) => void chunks.push(c), end: () => {} };
    await ctrl.exportCsv({ headers: {} }, res, id, {});
    return chunks.join('');
  }

  async function answer(id: string, data: Record<string, unknown>) {
    await db.run(
      sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at, partial_at)
          VALUES (${'sub-1'}, ${id}, ${'sess-1'}, ${jsonParam(data)}, ${7}, ${NOW}, ${NOW + 1000}, ${null})`,
    );
  }

  const answers = {
    firstname: '  Laura ',
    lastname: 'Pérez',
    phone_3: '+573180087175',
    text_21: ' Lyown Consulting LLC ',
    text_22: 'Miami',
    text_23: 'Doral',
    multiple_choice_13: 'multi',
    services: ['ein', 'real_estate'],
    passport: {
      key: 'uploads/acc/form/sub/passport/pasaporte.pdf',
      mime: 'application/pdf',
      name: 'pasaporte.pdf',
      size: '2048',
    },
    nolabel: 'x',
  };

  it('starts with a BOM and heads each answering step with its question, technical columns last', async () => {
    const id = await makeForm();
    const [header] = (await exportOf(id)).split('\r\n');
    expect(header).toBe(
      '\uFEFFFirst name,Last name,Phone number,*Nombre Completo de tu LLC*,City/Town,City/Town (2),Selecciona el tipo de sociedad,Servicios,Pasaporte,nolabel,Submitted at,Status,Score,Submission id,Page URL',
    );
  });

  it('writes labels, file names, a raw phone and trimmed values, and no message or reveal column', async () => {
    const id = await makeForm();
    await answer(id, answers);
    const row = (await exportOf(id)).split('\r\n')[1]!;
    expect(row).toMatch(
      /^Laura,Pérez,"=""\+573180087175""",Lyown Consulting LLC,Miami,Doral,LLC multimiembro,EIN; Bienes raíces,pasaporte\.pdf,x,[^,]+,Completed,7,sub-1,$/,
    );
    expect(row).not.toContain('uploads/');
    expect(row).not.toContain('{');
  });

  it('keeps a negative slider value numeric and never repeats a header', async () => {
    const created = await createForm(db, accountId, {
      name: 'edge',
      config: {
        version: 1,
        steps: [
          { key: 'a', type: 'email', question: 'Email' },
          { key: 'b', type: 'email', question: 'Email' },
          { key: 'c', type: 'email', question: 'Email (2)' },
          { key: 'd', type: 'slider', question: 'Balance', min: -10, max: 10 },
        ],
      },
    });
    if (!created.ok) throw new Error('form creation failed');
    await answer(created.value.id, { d: -5 });
    const [header, row] = (await exportOf(created.value.id)).split('\r\n');
    expect(header).toMatch(/^\uFEFFEmail,Email \(3\),Email \(2\),Balance,/);
    expect(row).toMatch(/^,,,-5,/);
  });

  it('drops Score when the form has scoring off', async () => {
    const id = await makeForm({ scoring: { enabled: false } });
    await answer(id, answers);
    const [header, row] = (await exportOf(id)).split('\r\n');
    expect(header).toMatch(/,Submitted at,Status,Submission id,Page URL$/);
    expect(row).toMatch(/,Completed,sub-1,$/);
  });

  it('dates a partial row by its partial instant and names its status like the table', async () => {
    const id = await makeForm();
    await db.run(
      sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at, partial_at)
          VALUES (${'sub-p'}, ${id}, ${'sess-p'}, ${jsonParam({ text_21: 'Parcial LLC' })}, ${0},
            ${Date.UTC(2026, 8, 3, 10, 0)}, ${null}, ${Date.UTC(2026, 8, 3, 10, 5)})`,
    );
    await db.run(
      sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at, partial_at)
          VALUES (${'sub-s'}, ${id}, ${'sess-s'}, ${jsonParam({ text_21: 'Solo inicio' })}, ${0},
            ${Date.UTC(2026, 8, 2, 10, 0)}, ${null}, ${null})`,
    );
    const lines = (await exportOf(id)).split('\r\n');
    expect(lines.find((l) => l.includes('Parcial LLC'))).toMatch(/,2026-09-03T10:05:00\+00:00,Partial,0,sub-p,$/);
    expect(lines.find((l) => l.includes('Solo inicio'))).toMatch(/,2026-09-02T10:00:00\+00:00,Partial,0,sub-s,$/);
  });

  it('reads a booking in the workspace zone', async () => {
    await db.run(sql`UPDATE account SET timezone = 'America/Bogota' WHERE id = ${accountId}`);
    const created = await createForm(db, accountId, {
      name: 'booking',
      config: { version: 1, steps: [{ key: 'call', type: 'scheduler', question: 'Agenda' }] },
    });
    if (!created.ok) throw new Error('form creation failed');
    await answer(created.value.id, { call: '2026-09-03T14:30:00.000Z' });
    const row = (await exportOf(created.value.id)).split('\r\n')[1]!;
    expect(row).toMatch(/^2026-09-03 09:30 GMT-5,/);
  });

  it('keeps one column under the question when the name step has its own two fields', async () => {
    const steps = lyownSteps.map((s) => (s.type === 'name' ? { ...s, fields: ['nombre', 'apellido'] } : s));
    const created = await createForm(db, accountId, { name: 'two-custom', config: { version: 1, steps } });
    if (!created.ok) throw new Error('form creation failed');
    await answer(created.value.id, { nombre: 'Laura', apellido: 'Pérez' });
    const [header, row] = (await exportOf(created.value.id)).split('\r\n');
    expect(header).toMatch(/^\uFEFFTu nombre,Phone number,/);
    expect(row).toMatch(/^Laura Pérez,/);
  });

  it('keeps the joined name under the question when the step does not have two fields', async () => {
    const steps = lyownSteps.map((s) => (s.type === 'name' ? { ...s, fields: ['fullname'] } : s));
    const created = await createForm(db, accountId, { name: 'one-field', config: { version: 1, steps } });
    if (!created.ok) throw new Error('form creation failed');
    await answer(created.value.id, { fullname: ' Laura Pérez ' });
    const [header, row] = (await exportOf(created.value.id)).split('\r\n');
    expect(header).toMatch(/^\uFEFFTu nombre,Phone number,/);
    expect(row).toMatch(/^Laura Pérez,/);
  });

  it('names the technical columns in the member language, then the form language, then English', async () => {
    const id = await makeForm({ language: 'es' });
    await answer(id, answers);
    // No member locale: the form's language decides, for every header that is
    // not a question and for the status.
    const [esHeader, esRow] = (await exportOf(id)).split('\r\n');
    expect(esHeader).toMatch(/^\uFEFFNombre,Apellido,/);
    expect(esHeader).toMatch(/,Fecha de envío,Estado,Puntaje,ID de respuesta,URL de la página$/);
    expect(esRow).toMatch(/,Completada,7,sub-1,$/);
    // A member who chose English wins over a Spanish form.
    const member = await db.get<{ id: string }>(
      sql`SELECT id FROM member WHERE account_id = ${accountId} LIMIT 1`,
    );
    await db.run(sql`UPDATE member SET locale = 'en' WHERE id = ${member!.id}`);
    expect((await exportOf(id, member!.id)).split('\r\n')[0]).toMatch(
      /,Submitted at,Status,Score,Submission id,Page URL$/,
    );
    // And one who chose Spanish wins over an English default.
    const enForm = await makeForm();
    await db.run(sql`UPDATE member SET locale = 'es' WHERE id = ${member!.id}`);
    expect((await exportOf(enForm, member!.id)).split('\r\n')[0]).toMatch(
      /,Fecha de envío,Estado,Puntaje,ID de respuesta,URL de la página$/,
    );
  });
});

/**
 * The page a response was given on (#199), as the dashboard may read it: the
 * table, the panel and the CSV get the page and whether the visitor's HubSpot
 * cookie arrived, and the cookie itself never leaves the API.
 */
describe('the visit on the dashboard', () => {
  const HUTK = '0123456789abcdef0123456789abcdef';
  const VISIT = {
    pageUri: 'https://landing.example.com/offer?utm_source=fb',
    pageName: 'Home insurance',
    hutk: HUTK,
    embedded: true,
  };

  async function answered(id: string, visit: unknown) {
    await db.run(
      sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at, partial_at, visit)
          VALUES (${id}, ${formId}, ${`sess-${id}`}, ${jsonParam({ email: 'v@x.io' })}, ${0}, ${NOW}, ${NOW + 1}, ${null},
            ${visit == null ? null : jsonParam(visit)})`,
    );
  }

  function controller() {
    const auth = {
      resolveHost: async () => ({ accountId, memberId: 'test-member', role: 'owner' as const }),
    } as unknown as AuthService;
    return new AnalyticsController(db, auth, svc);
  }

  it('lists and opens a response with its page and a cookie-received flag, never the cookie', async () => {
    await answered('sub-visit', VISIT);
    const page = await svc.submissionsPage(formId, { limit: 200 });
    const listed = page.items.find((r) => r.id === 'sub-visit');
    const view = { pageUri: VISIT.pageUri, pageName: VISIT.pageName, embedded: true, hubspotCookie: true };
    expect(listed?.visit).toEqual(view);
    const one = await controller().submission({ headers: {} }, formId, 'sub-visit');
    expect(one.visit).toEqual(view);
    expect(JSON.stringify(page)).not.toContain(HUTK);
    expect(JSON.stringify(one)).not.toContain(HUTK);
  });

  it('exports the page URL as the last column, empty for a response without one, and never the cookie', async () => {
    await answered('sub-visit', VISIT);
    await answered('sub-plain', null);
    const chunks: string[] = [];
    const res = { setHeader: () => {}, write: (c: string) => void chunks.push(c), end: () => {} };
    await controller().exportCsv({ headers: {} }, res, formId, {});
    const csv = chunks.join('');
    const lines = csv.trimEnd().split('\r\n');
    expect(lines[0]).toMatch(/,Submission id,Page URL$/);
    expect(lines.find((l) => l.includes(',sub-visit,'))).toMatch(
      /,sub-visit,https:\/\/landing\.example\.com\/offer\?utm_source=fb$/,
    );
    expect(lines.find((l) => l.includes(',sub-plain,'))).toMatch(/,sub-plain,$/);
    expect(csv).not.toContain(HUTK);
  });
});

describe('drop-off: a session that went on to a later step or completed did not drop', () => {
  async function makeForm(layout: 'vertical' | 'slides', steps: unknown[]): Promise<string> {
    const created = await createForm(db, accountId, {
      name: `dropoff-${crypto.randomUUID().slice(0, 8)}`,
      config: { version: 1, layout, steps } as never,
    });
    if (!created.ok) throw new Error('form creation failed');
    return created.value.id;
  }

  async function event(form: string, session: string, type: string, stepIndex: number | null = null, stepKey: string | null = null) {
    await recordFormEvent(db, { formId: form, sessionId: session, type, stepIndex, stepKey, now: NOW });
  }

  async function complete(form: string, session: string) {
    await db.run(
      sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at)
          VALUES (${crypto.randomUUID()}, ${form}, ${session}, ${jsonParam({ service: 'x' })}, ${0}, ${NOW}, ${NOW + 10_000})`,
    );
  }

  const onePage = [
    { key: 'service', type: 'text', question: 'Which service?' },
    { key: 'notes', type: 'textarea', question: 'Anything else?', required: false },
  ];

  it('one page form: everyone completed and most skipped an optional question, so no row shows a drop', async () => {
    const form = await makeForm('vertical', onePage);
    for (const s of ['a', 'b', 'c']) {
      await event(form, s, 'view');
      await event(form, s, 'start');
      await event(form, s, 'step_complete', 0, 'service');
      await complete(form, s);
    }
    // Only one of the three answered the optional question.
    await event(form, 'a', 'step_complete', 1, 'notes');

    const a = (await svc.funnel(accountId, form, {}))!;
    expect(a.dropoffMode).toBe('answered');
    expect([a.starts, a.submissions]).toEqual([3, 3]);
    const rows = Object.fromEntries(a.dropoff.filter((r) => !r.isCover).map((r) => [r.key, r]));
    expect(rows.service).toMatchObject({ views: 3, dropoff: 0, dropoffPercent: 0 });
    expect(rows.notes).toMatchObject({ views: 1, dropoff: 0, dropoffPercent: 0 });
    expect(a.dropoff.map((r) => r.dropoff)).toEqual([0, 0, 0]);
  });

  it('one page form: a real abandon still shows exactly one drop', async () => {
    const form = await makeForm('vertical', onePage);
    for (const s of ['a', 'b']) {
      await event(form, s, 'view');
      await event(form, s, 'start');
      await event(form, s, 'step_complete', 0, 'service');
    }
    await event(form, 'a', 'step_complete', 1, 'notes');
    await complete(form, 'a');

    const a = (await svc.funnel(accountId, form, {}))!;
    expect([a.starts, a.submissions]).toEqual([2, 1]);
    const rows = a.dropoff.filter((r) => !r.isCover);
    expect(rows.reduce((n, r) => n + r.dropoff, 0)).toBe(1);
    expect(rows.find((r) => r.key === 'service')).toMatchObject({ views: 2, dropoff: 1, dropoffPercent: 50 });
  });

  it('slides: a step that logic skips for some people does not show them leaving at the step before it', async () => {
    const form = await makeForm('slides', [
      {
        key: 'role',
        type: 'dropdown',
        question: 'Role?',
        options: [
          { label: 'A', value: 'a', points: 0 },
          { label: 'B', value: 'b', points: 0 },
        ],
      },
      { key: 'company_size', type: 'text', question: 'Company size?', showWhen: { field: 'role', values: ['a'] } },
      { key: 'email', type: 'email', question: 'Email?' },
    ]);
    // One session answers 'a' and sees every step; two answer 'b' and skip company_size.
    for (const s of ['x', 'y', 'z']) {
      await event(form, s, 'view');
      await event(form, s, 'step_view', 0, 'role');
    }
    await event(form, 'x', 'step_view', 1, 'company_size');
    await event(form, 'x', 'step_view', 2, 'email');
    await event(form, 'y', 'step_view', 1, 'email');
    await event(form, 'z', 'step_view', 1, 'email');
    for (const s of ['x', 'y', 'z']) await complete(form, s);

    const a = (await svc.funnel(accountId, form, {}))!;
    expect(a.dropoffMode).toBe('viewed');
    const rows = Object.fromEntries(a.dropoff.filter((r) => !r.isCover).map((r) => [r.key, r]));
    expect(rows.role).toMatchObject({ views: 3, dropoff: 0 });
    expect(rows.company_size).toMatchObject({ views: 1, dropoff: 0 });
    expect(rows.email).toMatchObject({ views: 3, dropoff: 0 });
  });

  it('the cover row counts a session that answered any step or completed as continuing', async () => {
    const form = await makeForm('vertical', onePage);
    // Three open the form and one leaves at once. Two complete, but no
    // answer event of the first question reached dForms for either of them.
    for (const s of ['a', 'b', 'c']) await event(form, s, 'view');
    await event(form, 'a', 'step_complete', 1, 'notes');
    await complete(form, 'a');
    await complete(form, 'b');

    const a = (await svc.funnel(accountId, form, {}))!;
    const cover = a.dropoff.find((r) => r.isCover)!;
    expect(cover).toMatchObject({ views: 3, dropoff: 1 });
  });
});
