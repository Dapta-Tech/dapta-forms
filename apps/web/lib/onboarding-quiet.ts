/**
 * A new workspace's quiet start. Right after the first-run wizard the person
 * is making their first form (with Dapti, on the home, or anywhere else in
 * /admin), and nothing the dashboard shows on its own may interrupt that: no
 * announcement (its pop-up and its "New" in the rail), no referral strip, no
 * referral toast and no celebration. The quiet ends when the workspace has a
 * published form or 24 hours after the wizard was finished, whichever comes
 * first.
 *
 * The layout decides it once per server render (`onboardingQuietFor`) and the
 * shell keeps that answer for the rest of the load (`admin-shell.tsx`): what
 * the end of the quiet lets through waits for the next load, so publishing the
 * first form from the chat never pops anything up at that moment, and the
 * strip never pushes a conversation down in the middle of it.
 *
 * One exception, on purpose: the chat's own celebration of that first form
 * (the confetti and its line, `dapti-script-after.tsx`). It is part of the
 * onboarding script, not something the dashboard shows on its own, and it
 * shows once per workspace (a server record next to the end of the guided
 * onboarding). Everything listed above stays quiet for the rest of that load.
 *
 * A workspace that never ran the wizard (null, the ones made before it, or a
 * value that is not a date) is never quiet: it renders as it always did.
 *
 * The MENU is apart (`onboardingMenuHold`, at the end): it is the API that
 * says whether this person is in the guided onboarding, it does not run out
 * after 24 hours, and the person can end it ("I'll finish later").
 */

/** How long after the wizard the quiet lasts when no form gets published. */
export const ONBOARDING_QUIET_MS = 24 * 60 * 60 * 1000;

/**
 * How far in the future a stamp may be and still count as "just now": the API
 * and the web server's clocks may disagree by a little. Further than that is
 * not a date this workspace finished anything on, and keeps nothing quiet.
 */
export const ONBOARDING_QUIET_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Whether the wizard was finished less than 24 hours ago (a valid stamp only). */
export function onboardingQuietWindowOpen(completedAt: number | null | undefined, now: number): boolean {
  if (typeof completedAt !== 'number' || !Number.isFinite(completedAt) || completedAt <= 0) return false;
  if (!Number.isFinite(now)) return false;
  const age = now - completedAt;
  return age >= -ONBOARDING_QUIET_CLOCK_SKEW_MS && age < ONBOARDING_QUIET_MS;
}

/**
 * Whether this workspace is in its quiet start: the wizard was finished less
 * than 24 hours ago and no form of it is published yet.
 */
export function onboardingQuiet({
  completedAt,
  hasPublishedForm,
  now,
}: {
  /** `Me.onboardingCompletedAt`: epoch ms the wizard was finished, null when it never was. */
  completedAt: number | null | undefined;
  /** At least one form of the workspace is live (a published version with a step). */
  hasPublishedForm: boolean;
  now: number;
}): boolean {
  if (hasPublishedForm) return false;
  return onboardingQuietWindowOpen(completedAt, now);
}

/** A form as the forms list reports it: `liveStepCount` 0 (or absent, an older API) is never published. */
export interface QuietFormRef {
  liveStepCount?: number;
}

/** Whether any of these forms is published: its live version has at least one step. */
export function hasPublishedForm(forms: readonly QuietFormRef[] | null | undefined): boolean {
  return !!forms?.some((f) => typeof f.liveStepCount === 'number' && f.liveStepCount > 0);
}

/**
 * The layout's answer, reading the forms only while it can matter: an old
 * workspace (or one that never ran the wizard) costs no request. A failed read
 * counts as nothing published, so the quiet lasts at most its 24 hours.
 */
export async function onboardingQuietFor(
  completedAt: number | null | undefined,
  now: number,
  listForms: () => Promise<readonly QuietFormRef[]>,
): Promise<boolean> {
  if (!onboardingQuietWindowOpen(completedAt, now)) return false;
  const forms = await listForms().catch(() => null);
  return onboardingQuiet({ completedAt, hasPublishedForm: hasPublishedForm(forms), now });
}

/**
 * How long the script on the home may go without a form before the way out
 * shows anyway. Dapti builds one in a couple of minutes: past this the person
 * is stuck, and nobody stays without a menu. A turn that failed does not
 * wait for it (`scriptLeads` in lib/dapti/script.ts).
 */
export const ONBOARDING_EXIT_GRACE_MS = 10 * 60 * 1000;

/** No menu for this person; `exitDue` says whether "I'll finish later" shows while the script is on screen. */
export interface OnboardingMenuHold {
  exitDue: boolean;
  /** Epoch ms from which it is due whatever happened. */
  exitDueAt: number;
}

/**
 * Whether the shell leaves the menu out, and when it must offer the way out.
 * Null: the menu, as always.
 *
 * `exitDue` only matters on the home with the onboarding script on screen, the
 * one place that is leading the person to a form. Anywhere else (another page,
 * another device, a script that ended or had a turn that failed) the shell
 * offers the way out at once.
 */
export function onboardingMenuHold({
  guided,
  dapti,
  completedAt,
  now,
}: {
  /** `Me.guidedOnboarding`: absent on an older API, which reads as none. */
  guided: { hasForm: boolean } | null | undefined;
  /** The home is the chat with Dapti here (`daptiChatEnabled`): without it nothing leads the person. */
  dapti: boolean;
  completedAt: number | null | undefined;
  now: number;
}): OnboardingMenuHold | null {
  if (!guided || !dapti) return null;
  const exitDueAt = (completedAt ?? 0) + ONBOARDING_EXIT_GRACE_MS;
  return { exitDue: guided.hasForm || now >= exitDueAt, exitDueAt };
}
