'use server';

/**
 * "I'll finish later": the person leaves the guided onboarding. Nothing to
 * store yet: the menu never goes away while this is all there is. The caller
 * then calls `router.refresh()`.
 */
export async function finishOnboardingLaterAction(): Promise<{ ok: boolean }> {
  return { ok: true };
}
