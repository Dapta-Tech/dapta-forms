/**
 * ONBOARDING — the first-run wizard's persistence.
 *
 * Two writes, and the difference between them is the whole design:
 *
 *   - `saveOnboardingProgress` runs on EVERY step advance. It is what makes an
 *     ABANDONED onboarding leave a trace. Storing only the finished result would
 *     mean the people who quit — the only ones a funnel is really about — write
 *     nothing at all, and "where do they quit" would be unanswerable from the
 *     database.
 *   - `claimOnboardingComplete` runs once, as a write-once CLAIM in the same
 *     sense as `claimAccountMilestone` (see milestones.ts): exactly one caller
 *     wins, so the first form is created once and the completion event fires
 *     once, even on a double-click or a replayed request.
 *
 * Both guard on `onboarding_completed_at IS NULL`. That guard is not decoration:
 * without it a PATCH arriving after completion — a stale tab, a retried request —
 * would rewrite the answers of a finished onboarding, and the record of what the
 * person actually chose would be lost.
 */
import { sql } from 'drizzle-orm';
import type { Db } from './client';
import { jsonParam, liveStepCountSql, parseJsonColumn } from './forms';
import {
  accountOnboardingSchema,
  ONBOARDING_COHORTS,
  ONBOARDING_STEPS,
  onboardingSteps,
  type AccountOnboarding,
  type FormTemplateId,
  type OnboardingAnswerSource,
  type OnboardingCohort,
  type OnboardingProgressInput,
  type OnboardingStep,
} from '@quill/types';

/** `account.onboarding` + `account.onboarding_completed_at`, as the API reports them. */
export interface OnboardingState {
  /** The wizard's answers so far; null when it was never opened. */
  onboarding: AccountOnboarding | null;
  /** Epoch-ms of completion; null = still owed the wizard. */
  completedAt: number | null;
}

/** An empty, well-formed blob — the shape a first write starts from. */
function emptyOnboarding(now: number): AccountOnboarding {
  return { version: 1, stepsSeen: [], startedAt: now };
}

/**
 * Read the stored blob, defensively.
 *
 * `safeParse` rather than a cast: this column can hold a blob written by an
 * OLDER build of the product, and one unknown enum value must not throw inside
 * a dashboard request. A blob that does not parse is treated as absent — the
 * wizard restarts, which is recoverable; a 500 on every page load is not.
 */
function readOnboarding(raw: unknown): AccountOnboarding | null {
  if (raw == null) return null;
  const parsed = accountOnboardingSchema.safeParse(parseJsonColumn(raw, null));
  return parsed.success ? parsed.data : null;
}

/** Append `step` to the trail unless it is already there (back-navigation repeats). */
function withStepSeen(seen: readonly OnboardingStep[], step: OnboardingStep | null | undefined) {
  if (!step || seen.includes(step)) return [...seen];
  return [...seen, step];
}

/**
 * The furthest of two steps, in wizard order.
 *
 * `lastStep` documents itself as "the furthest screen REACHED — the drop-off
 * bucket", and a bucket that can move BACKWARDS is not a bucket. The wizard is
 * pure client state, so a refresh or a return visit remounts at index 0 and its
 * arrival patch would write `role` over a stored `template` — recording someone
 * who reached the template picker as having quit on question one. That does not
 * lose a breadcrumb, it inverts the metric the whole feature was built to
 * produce, and it does it hardest for the people who came back to try again.
 *
 * Advancing only is also what makes an out-of-order PATCH harmless: two writes
 * racing can no longer disagree about which is later.
 */
function furthestStep(
  a: OnboardingStep | null | undefined,
  b: OnboardingStep | null | undefined,
): OnboardingStep | null | undefined {
  if (!a) return b;
  if (!b) return a;
  return ONBOARDING_STEPS.indexOf(b) > ONBOARDING_STEPS.indexOf(a) ? b : a;
}

/**
 * Merge one patch of answers into a blob.
 *
 * `!= null`, not `!== undefined`. Every answer field is `.nullable().optional()`
 * in `onboardingProgressSchema`, so `{"role": null}` is a VALID body that used to
 * pass an `undefined` check and blank an answer already given. Nothing in the
 * product ever needs to un-answer a question — the wizard has no clear button —
 * so "absent" and "explicitly null" mean the same thing here: do not write.
 *
 * The two texts a person writes (`purpose`, `industryText`) are the exception,
 * and only because each belongs to ONE answer, `other`: they go when the
 * question is answered with something else, or when the text comes empty.
 */
function mergeAnswers(base: AccountOnboarding, patch: OnboardingProgressInput): AccountOnboarding {
  const { purpose, industryText, ...merged }: AccountOnboarding = {
    ...base,
    ...(patch.role != null ? { role: patch.role } : {}),
    ...(patch.industry != null ? { industry: patch.industry } : {}),
    ...(patch.useCase != null ? { useCase: patch.useCase } : {}),
    ...(patch.crm != null ? { crm: patch.crm } : {}),
    ...(patch.leadVolume != null ? { leadVolume: patch.leadVolume } : {}),
    ...(patch.leadSource != null ? { leadSource: patch.leadSource } : {}),
    ...(patch.phone ? { phone: patch.phone } : {}),
    ...(patch.template != null ? { template: patch.template } : {}),
    ...(patch.flow != null ? { flow: patch.flow } : {}),
    ...(patch.purpose != null ? { purpose: patch.purpose } : {}),
    ...(patch.industryText != null ? { industryText: patch.industryText } : {}),
  };
  return {
    ...merged,
    ...(merged.useCase === 'other' && purpose ? { purpose } : {}),
    ...(merged.industry === 'other' && industryText ? { industryText } : {}),
  };
}

/** Which stored field each question writes into. */
const STEP_FIELD = {
  phone: 'phone',
  industry: 'industry',
  crm: 'crm',
  lead_volume: 'leadVolume',
  lead_source: 'leadSource',
  use_case: 'useCase',
} as const;

/**
 * Why each unasked answer is unasked — computed here rather than sent by the
 * client, so it always agrees with what was actually stored.
 *
 * Three states, and the third is the reason this exists at all:
 *
 *  - `asked`   — we asked and got an answer.
 *  - `skipped` — we asked and they declined. Only the phone screen allows it,
 *                and "declined" is a fact about a person, not a gap in the data.
 *  - `dapta`   — never shown, because Dapta AI already holds it. The IAM has no
 *                endpoint that returns a person's answers yet
 *                (`GET /onboarding/responses/:userId` is a 404 today), so this
 *                marks a POINTER rather than an absence. When that endpoint
 *                ships, every row carrying it is a backfill query instead of a
 *                re-survey; without it, half the accounts would just have a null
 *                industry and nobody would remember why.
 *
 * A step the `hub` flow left out of a list the cohort would have asked gets NO
 * entry: it was not asked, not declined, and Dapta holds nothing for it. The
 * blob's `flow` is what explains the empty field.
 */
function answerSources(
  answers: AccountOnboarding,
  cohort: OnboardingCohort,
): Partial<Record<OnboardingStep, OnboardingAnswerSource>> | null {
  // A cohort this build does not know about is metadata, not a reason to fail a
  // completion. The person answered the questions; recording why the OTHERS are
  // empty is strictly less important than letting them finish.
  const cohortSteps: readonly OnboardingStep[] | undefined = ONBOARDING_COHORTS[cohort];
  if (!cohortSteps) return null;
  const shown = onboardingSteps(cohort, answers.flow);
  const out: Partial<Record<OnboardingStep, OnboardingAnswerSource>> = {};
  for (const [step, field] of Object.entries(STEP_FIELD) as [
    OnboardingStep,
    (typeof STEP_FIELD)[keyof typeof STEP_FIELD],
  ][]) {
    if (shown.includes(step)) out[step] = answers[field] == null ? 'skipped' : 'asked';
    else if (!cohortSteps.includes(step)) out[step] = 'dapta';
    // Left out by the flow. An answer an earlier, longer visit stored still counts.
    else if (answers[field] != null) out[step] = 'asked';
  }
  return out;
}

/** The onboarding state for one account, or null when the account does not exist. */
export async function getAccountOnboarding(
  db: Db,
  accountId: string,
): Promise<OnboardingState | null> {
  const row = await db.get<{ onboarding: unknown; onboarding_completed_at: number | null }>(
    sql`SELECT onboarding, onboarding_completed_at FROM account WHERE id = ${accountId} LIMIT 1`,
  );
  if (!row) return null;
  return {
    onboarding: readOnboarding(row.onboarding),
    // BIGINT, which node-postgres returns as a STRING while SQLite returns a
    // number. Coerce at the read site or a Postgres deployment hands the API a
    // string where its own type says number, and every consumer downstream
    // compares timestamps as text.
    completedAt: row.onboarding_completed_at == null ? null : Number(row.onboarding_completed_at),
  };
}

/**
 * Merge one step's worth of progress into `account.onboarding`.
 *
 * Returns the stored blob, or null when the account does not exist or its
 * onboarding is already complete (the guarded UPDATE matched nothing).
 *
 * Read-modify-write rather than a SQL-side merge, because there is no jsonb
 * concatenation SQLite also understands and the dual-dialect rule is not
 * negotiable. What makes that safe is that the merge is MONOTONIC in every
 * field but two: an answer is never blanked (see `mergeAnswers`), `lastStep`
 * only ever advances (see `furthestStep`), `stepsSeen` only grows, and
 * `startedAt` keeps the earliest. Two writes can therefore arrive in either
 * order and settle on the same result, so the ordering the network happens to
 * pick stops mattering.
 *
 * The two are `purpose` and `industryText`, which go when their question is
 * answered with something else or when they come empty: for them the last write
 * wins. What keeps that safe is the wizard sending its own patches one at a
 * time, so the last to arrive is the last one the person gave.
 *
 * The callers close the rest: the wizard sends its FULL accumulated answers on
 * every advance rather than a one-field delta — so a patch that never landed is
 * repaired by the next one — and it serializes them, so its own two writers
 * cannot interleave. The final answers do not depend on any of this at all:
 * `claimOnboardingComplete` writes them itself, in one statement.
 */
export async function saveOnboardingProgress(
  db: Db,
  accountId: string,
  patch: OnboardingProgressInput,
  now: number = Date.now(),
): Promise<AccountOnboarding | null> {
  const current = await getAccountOnboarding(db, accountId);
  if (!current || current.completedAt != null) return null;

  const base = current.onboarding ?? emptyOnboarding(now);
  const lastStep = furthestStep(base.lastStep, patch.lastStep);
  const next: AccountOnboarding = {
    ...mergeAnswers(base, patch),
    version: 1,
    ...(lastStep != null ? { lastStep } : {}),
    stepsSeen: withStepSeen(base.stepsSeen ?? [], patch.lastStep),
    startedAt: base.startedAt ?? now,
  };

  const written = await db.get<{ id: string }>(
    sql`UPDATE account SET onboarding = ${jsonParam(next)}
        WHERE id = ${accountId} AND onboarding_completed_at IS NULL
        RETURNING id`,
  );
  return written ? next : null;
}

/**
 * Claim COMPLETION for an account: the wizard was finished and the first form is
 * about to be created from `template`.
 *
 * True for exactly one caller, ever. The caller that wins is the one that may
 * create the form and emit the completion event — everyone else (a double-click,
 * a retried request, a second tab) gets false and must do neither, or the
 * account ends up with two "first" forms and the funnel counts one person twice.
 *
 * Writes the answers and the timestamp in ONE statement so the two can never
 * disagree: an account is never left marked complete with no record of what was
 * chosen, nor with a template recorded and no completion.
 *
 * `answers` comes from the wizard's own state, not from what happened to reach
 * the database first. The template screen arms its CTA as soon as question three
 * is answered, so that answer's PATCH and this claim are routinely in flight
 * together — and whichever read the row first would have written a blob without
 * the other's field. Taking the answers here removes the dependency: the winning
 * statement writes the complete set, and a PATCH that lands afterwards is
 * correctly refused by the `IS NULL` guard.
 */
export async function claimOnboardingComplete(
  db: Db,
  accountId: string,
  template: FormTemplateId,
  /** The wizard's answers, and the language they were read and given in. */
  answers: OnboardingProgressInput & Pick<AccountOnboarding, 'locale'> = {},
  cohort?: OnboardingCohort,
  now: number = Date.now(),
  /** `guidedBy`: the member the chat with Dapti takes over from here (see `readGuidedOnboarding`). */
  opts: { guidedBy?: string } = {},
): Promise<boolean> {
  const current = await getAccountOnboarding(db, accountId);
  if (!current) return false;

  const base = current.onboarding ?? emptyOnboarding(now);
  // The completing screen decides the flow: a flag left by an earlier visit that
  // was abandoned must not describe the wizard this person actually finished.
  const merged: AccountOnboarding = {
    ...mergeAnswers(base, answers),
    flow: answers.flow ?? undefined,
    ...(answers.locale ? { locale: answers.locale } : {}),
  };
  const next: AccountOnboarding = {
    ...merged,
    version: 1,
    template,
    lastStep: 'template',
    stepsSeen: withStepSeen(base.stepsSeen ?? [], 'template'),
    startedAt: base.startedAt ?? now,
    ...(cohort && ONBOARDING_COHORTS[cohort]
      ? { cohort, sources: answerSources(merged, cohort) ?? undefined }
      : {}),
    ...(opts.guidedBy ? { guidedBy: opts.guidedBy } : {}),
  };

  // The guard, not the read above, is what makes this single-winner: a caller
  // that lost a race between the read and this statement finds the column
  // already set and matches no row.
  const claimed = await db.get<{ id: string }>(
    sql`UPDATE account
        SET onboarding = ${jsonParam(next)}, onboarding_completed_at = ${now}
        WHERE id = ${accountId} AND onboarding_completed_at IS NULL
        RETURNING id`,
  );
  return Boolean(claimed);
}

/**
 * Record the form the winning claim created, so a LOSING claim can be sent to
 * that exact form.
 *
 * A second write rather than part of the claim, because the ordering is not
 * negotiable: only the claim's winner may create anything, so the form does not
 * exist yet when the claim is made. `onboarding_completed_at` is set by the time
 * this runs, which is precisely the condition under which
 * `saveOnboardingProgress` refuses to write.
 *
 * Guarded on the field still being empty so a retry cannot repoint a workspace's
 * recorded first form at something built later. The guard is IN the statement,
 * not only in the read before it: two writes at once may both read an empty
 * field, and only one of them may match.
 *
 * Only this key is set, inside the record as it is now and not as it was read:
 * the person may leave the guided onboarding in between
 * (`finishGuidedOnboarding`), and writing the read copy back would undo that.
 *
 * True when this call recorded `formId`; false when the field was already set
 * (by an earlier call or a concurrent one) or the account has no blob.
 */
export async function recordOnboardingFormId(
  db: Db,
  accountId: string,
  formId: string,
): Promise<boolean> {
  const current = await getAccountOnboarding(db, accountId);
  if (!current?.onboarding || current.onboarding.formId) return false;
  const postgres = db.dialect === 'postgres';
  const next = postgres
    ? sql`jsonb_set(onboarding, '{formId}', CAST(${jsonParam(formId)} AS jsonb))`
    : sql`json_set(onboarding, '$.formId', json(${jsonParam(formId)}))`;
  const unset = postgres
    ? sql`onboarding->>'formId' IS NULL`
    : sql`json_extract(onboarding, '$.formId') IS NULL`;
  const written = await db.get<{ id: string }>(
    sql`UPDATE account SET onboarding = ${next}
        WHERE id = ${accountId} AND ${unset}
        RETURNING id`,
  );
  return Boolean(written);
}

/** The guided onboarding as the dashboard reads it; `hasForm` is any form, published or not. */
export interface GuidedOnboarding {
  hasForm: boolean;
}

/**
 * The guided onboarding of `memberId` in this workspace, or null when it is
 * not on: it is another member's, it ended, or there never was one (every
 * account from before it).
 *
 * A published form ends it, and that is recorded here, on the read that finds
 * it, rather than in each of the ways a form goes live (the dashboard, the
 * chat, an agent over MCP, a form created live). Recorded and not only
 * answered: the form may be deleted later, and the menu must not go away again
 * because of it. A form deleted before this read ever saw it live is recorded
 * by the delete itself (`endGuidedOnboardingIfPublished`).
 */
export async function readGuidedOnboarding(
  db: Db,
  accountId: string,
  memberId: string,
  onboarding: AccountOnboarding | null,
  now: number = Date.now(),
): Promise<GuidedOnboarding | null> {
  if (!onboarding?.guidedBy || onboarding.guidedBy !== memberId || onboarding.guidedEndedAt != null) return null;
  const row = await db.get<{ forms: number | string; live: number | string | null }>(
    sql`SELECT COUNT(*) AS forms, SUM(CASE WHEN ${liveStepCountSql(db)} > 0 THEN 1 ELSE 0 END) AS live
        FROM form WHERE account_id = ${accountId}`,
  );
  if (Number(row?.live ?? 0) > 0) {
    await finishGuidedOnboarding(db, accountId, memberId, now);
    return null;
  }
  return { hasForm: Number(row?.forms ?? 0) > 0 };
}

/**
 * End the guided onboarding of `memberId`, for good. True on the call that
 * ended it; false when there was none of theirs to end.
 *
 * One guarded statement that sets one key, not a read-modify-write of the
 * blob: two tabs (or a click and a publish) can end it at once, and the first
 * date wins.
 */
export async function finishGuidedOnboarding(
  db: Db,
  accountId: string,
  memberId: string,
  now: number = Date.now(),
): Promise<boolean> {
  const at = String(Math.trunc(now));
  const written = await db.get<{ id: string }>(
    db.dialect === 'postgres'
      ? sql`UPDATE account SET onboarding = jsonb_set(onboarding, '{guidedEndedAt}', CAST(${at} AS jsonb))
            WHERE id = ${accountId} AND onboarding->>'guidedBy' = ${memberId}
              AND onboarding->>'guidedEndedAt' IS NULL
            RETURNING id`
      : sql`UPDATE account SET onboarding = json_set(onboarding, '$.guidedEndedAt', json(${at}))
            WHERE id = ${accountId} AND json_extract(onboarding, '$.guidedBy') = ${memberId}
              AND json_extract(onboarding, '$.guidedEndedAt') IS NULL
            RETURNING id`,
  );
  return Boolean(written);
}

/**
 * Record that `memberId`, the guided person, answered "No, thanks" to the
 * offer of a guide to build their form, so no guide offers it again, on any
 * device. True on the call that recorded it; false when it was recorded
 * before or the guided onboarding is someone else's (or there is none).
 *
 * Its own key and not `guidedEndedAt`: "I'll finish later" ends the guided
 * onboarding too, and a guide opened after that still offers. Not guarded on
 * the guided onboarding being on, since the offer comes after it ended as
 * well. One guarded statement that sets one key, as above.
 */
export async function declineGuideOffer(
  db: Db,
  accountId: string,
  memberId: string,
  now: number = Date.now(),
): Promise<boolean> {
  const at = String(Math.trunc(now));
  const written = await db.get<{ id: string }>(
    db.dialect === 'postgres'
      ? sql`UPDATE account SET onboarding = jsonb_set(onboarding, '{guideOfferDeclinedAt}', CAST(${at} AS jsonb))
            WHERE id = ${accountId} AND onboarding->>'guidedBy' = ${memberId}
              AND onboarding->>'guideOfferDeclinedAt' IS NULL
            RETURNING id`
      : sql`UPDATE account SET onboarding = json_set(onboarding, '$.guideOfferDeclinedAt', json(${at}))
            WHERE id = ${accountId} AND json_extract(onboarding, '$.guidedBy') = ${memberId}
              AND json_extract(onboarding, '$.guideOfferDeclinedAt') IS NULL
            RETURNING id`,
  );
  return Boolean(written);
}

/**
 * End the workspace's guided onboarding, whoever it guides, when it has a
 * published form. For a form about to be deleted: it may have been published
 * since the last `readGuidedOnboarding` (by an agent, by a colleague), and once
 * it is gone nothing else says the workspace ever published. One guarded
 * statement, as above. True on the call that ended it.
 */
export async function endGuidedOnboardingIfPublished(
  db: Db,
  accountId: string,
  now: number = Date.now(),
): Promise<boolean> {
  const at = String(Math.trunc(now));
  const published = sql`EXISTS (SELECT 1 FROM form WHERE account_id = ${accountId} AND ${liveStepCountSql(db)} > 0)`;
  const written = await db.get<{ id: string }>(
    db.dialect === 'postgres'
      ? sql`UPDATE account SET onboarding = jsonb_set(onboarding, '{guidedEndedAt}', CAST(${at} AS jsonb))
            WHERE id = ${accountId} AND onboarding->>'guidedBy' IS NOT NULL
              AND onboarding->>'guidedEndedAt' IS NULL AND ${published}
            RETURNING id`
      : sql`UPDATE account SET onboarding = json_set(onboarding, '$.guidedEndedAt', json(${at}))
            WHERE id = ${accountId} AND json_extract(onboarding, '$.guidedBy') IS NOT NULL
              AND json_extract(onboarding, '$.guidedEndedAt') IS NULL AND ${published}
            RETURNING id`,
  );
  return Boolean(written);
}

/**
 * Claim the celebration of the workspace's first published form (the
 * confetti in the chat), once per workspace. True on the one call that
 * claimed it; false when it was claimed before, nothing of the workspace is
 * live yet, or the workspace never ran the wizard.
 *
 * Kept next to the end of the guided onboarding (`guidedEndedAt`) and written
 * the same way: one guarded statement that sets one key, so two tabs (or a
 * reload in the middle) can never both win.
 */
export async function claimOnboardingCelebration(
  db: Db,
  accountId: string,
  now: number = Date.now(),
): Promise<boolean> {
  const at = String(Math.trunc(now));
  const published = sql`EXISTS (SELECT 1 FROM form WHERE account_id = ${accountId} AND ${liveStepCountSql(db)} > 0)`;
  const written = await db.get<{ id: string }>(
    db.dialect === 'postgres'
      ? sql`UPDATE account SET onboarding = jsonb_set(onboarding, '{celebratedAt}', CAST(${at} AS jsonb))
            WHERE id = ${accountId} AND onboarding IS NOT NULL
              AND onboarding->>'celebratedAt' IS NULL AND ${published}
            RETURNING id`
      : sql`UPDATE account SET onboarding = json_set(onboarding, '$.celebratedAt', json(${at}))
            WHERE id = ${accountId} AND onboarding IS NOT NULL
              AND json_extract(onboarding, '$.celebratedAt') IS NULL AND ${published}
            RETURNING id`,
  );
  return Boolean(written);
}
