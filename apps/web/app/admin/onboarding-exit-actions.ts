'use server';

import { unstable_rethrow } from 'next/navigation';
import { adminApi } from '@/lib/admin-api';

/**
 * "I'll finish later": the person leaves the guided onboarding and their menu
 * is back, on this and every other device. For the shell's button and the
 * chat's own one.
 *
 * It only stores it. The caller then calls `router.refresh()`, which draws the
 * shell again with its menu. No `revalidatePath` here: the onboarding script
 * takes its parameters out of the address without Next knowing, and a
 * revalidation sent from that page falls back to a full reload in the middle
 * of the conversation (see `claimWorkspaceTimezoneAction`).
 *
 * A button of another part of the page that calls this carries
 * `data-onboarding-exit`: while one is on the page, the shell's own button is
 * not drawn (globals.css), so there is never a double one.
 *
 * `declinedOffer`: the chat's "No, thanks" to the offer of a guide, stored as
 * such so no guide offers it again (a plain "later" keeps that offer).
 */
export async function finishOnboardingLaterAction(opts?: { declinedOffer: true }): Promise<{ ok: boolean }> {
  try {
    await adminApi.finishOnboardingLater(opts);
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
}

/**
 * The confetti of the workspace's first published form, in the chat: true for
 * the one call that claims it, on any device; false for every other (a reload
 * in the middle, a second tab, a publish of changes later) and on any failure,
 * which costs the confetti and never the steps after it. Stored next to the
 * end of the guided onboarding, on the server.
 */
export async function claimOnboardingCelebrationAction(): Promise<{ celebrate: boolean }> {
  try {
    const res = await adminApi.celebrateOnboarding();
    return { celebrate: res.celebrate === true };
  } catch (e) {
    unstable_rethrow(e);
    return { celebrate: false };
  }
}
