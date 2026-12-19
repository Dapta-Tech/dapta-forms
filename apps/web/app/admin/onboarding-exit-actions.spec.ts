import { beforeEach, describe, expect, it, vi } from 'vitest';

const finishOnboardingLater = vi.fn();
vi.mock('@/lib/admin-api', () => ({
  adminApi: { finishOnboardingLater: (body?: unknown) => finishOnboardingLater(body) },
}));
const rethrow = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ unstable_rethrow: rethrow }));

import { finishOnboardingLaterAction } from './onboarding-exit-actions';

describe('finishOnboardingLaterAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rethrow.mockImplementation(() => {});
  });

  it('stores that the person left', async () => {
    finishOnboardingLater.mockResolvedValue({ ok: true });
    expect(await finishOnboardingLaterAction()).toEqual({ ok: true });
    expect(finishOnboardingLater).toHaveBeenCalledTimes(1);
    expect(finishOnboardingLater).toHaveBeenCalledWith(undefined);
  });

  it('stores a "No, thanks" to the offer of a guide as such', async () => {
    finishOnboardingLater.mockResolvedValue({ ok: true });
    expect(await finishOnboardingLaterAction({ declinedOffer: true })).toEqual({ ok: true });
    expect(finishOnboardingLater).toHaveBeenCalledWith({ declinedOffer: true });
  });

  it('says so when it could not be stored, instead of throwing into the chat', async () => {
    finishOnboardingLater.mockRejectedValue(new Error('down'));
    expect(await finishOnboardingLaterAction()).toEqual({ ok: false });
  });

  it('lets the sign-out of a dead session through', async () => {
    const signOut = new Error('NEXT_REDIRECT:/login');
    finishOnboardingLater.mockRejectedValue(signOut);
    rethrow.mockImplementation((e: unknown) => {
      throw e;
    });
    await expect(finishOnboardingLaterAction()).rejects.toBe(signOut);
  });
});
