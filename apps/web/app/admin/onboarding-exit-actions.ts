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
 */
export async function finishOnboardingLaterAction(): Promise<{ ok: boolean }> {
  try {
    await adminApi.finishOnboardingLater();
    return { ok: true };
  } catch (e) {
    unstable_rethrow(e);
    return { ok: false };
  }
}
