import { describe, expect, it, vi } from 'vitest';
import {
  hasPublishedForm,
  ONBOARDING_EXIT_GRACE_MS,
  onboardingMenuHold,
  ONBOARDING_QUIET_CLOCK_SKEW_MS,
  ONBOARDING_QUIET_MS,
  onboardingQuiet,
  onboardingQuietFor,
  onboardingQuietWindowOpen,
} from './onboarding-quiet';

const NOW = Date.UTC(2026, 11, 10, 15, 0, 0);
const HOUR = 60 * 60 * 1000;

describe('onboardingQuiet', () => {
  it('is quiet right after the wizard, with nothing published', () => {
    expect(onboardingQuiet({ completedAt: NOW, hasPublishedForm: false, now: NOW })).toBe(true);
    expect(onboardingQuiet({ completedAt: NOW - 3 * HOUR, hasPublishedForm: false, now: NOW })).toBe(true);
  });

  it('ends at exactly 24 hours, and is still quiet one millisecond before', () => {
    expect(onboardingQuiet({ completedAt: NOW - ONBOARDING_QUIET_MS + 1, hasPublishedForm: false, now: NOW })).toBe(true);
    expect(onboardingQuiet({ completedAt: NOW - ONBOARDING_QUIET_MS, hasPublishedForm: false, now: NOW })).toBe(false);
    expect(onboardingQuiet({ completedAt: NOW - 30 * HOUR, hasPublishedForm: false, now: NOW })).toBe(false);
  });

  it('ends as soon as a form is published, inside the 24 hours', () => {
    expect(onboardingQuiet({ completedAt: NOW - HOUR, hasPublishedForm: true, now: NOW })).toBe(false);
  });

  it('never quiets a workspace that never ran the wizard (an old one)', () => {
    expect(onboardingQuiet({ completedAt: null, hasPublishedForm: false, now: NOW })).toBe(false);
    expect(onboardingQuiet({ completedAt: undefined, hasPublishedForm: false, now: NOW })).toBe(false);
  });

  it('ignores a stamp that is not a date', () => {
    for (const completedAt of [Number.NaN, Number.POSITIVE_INFINITY, 0, -5, '2026-12-10' as unknown as number]) {
      expect(onboardingQuiet({ completedAt, hasPublishedForm: false, now: NOW })).toBe(false);
    }
    expect(onboardingQuietWindowOpen(NOW, Number.NaN)).toBe(false);
  });

  it('tolerates a few minutes of clock skew, not a stamp far in the future', () => {
    expect(onboardingQuietWindowOpen(NOW + ONBOARDING_QUIET_CLOCK_SKEW_MS, NOW)).toBe(true);
    expect(onboardingQuietWindowOpen(NOW + ONBOARDING_QUIET_CLOCK_SKEW_MS + 1, NOW)).toBe(false);
    expect(onboardingQuietWindowOpen(NOW + 48 * HOUR, NOW)).toBe(false);
  });
});

describe('hasPublishedForm', () => {
  it('counts a form whose live version has a step', () => {
    expect(hasPublishedForm([{ liveStepCount: 0 }, { liveStepCount: 3 }])).toBe(true);
  });

  it('does not count drafts (the onboarding demo), an older API without the field, or no list', () => {
    expect(hasPublishedForm([{ liveStepCount: 0 }])).toBe(false);
    expect(hasPublishedForm([{}])).toBe(false);
    expect(hasPublishedForm([])).toBe(false);
    expect(hasPublishedForm(null)).toBe(false);
  });
});

describe('onboardingQuietFor (the layout)', () => {
  it('does not read the forms of an old workspace', async () => {
    const listForms = vi.fn(async () => []);
    expect(await onboardingQuietFor(null, NOW, listForms)).toBe(false);
    expect(await onboardingQuietFor(NOW - 2 * ONBOARDING_QUIET_MS, NOW, listForms)).toBe(false);
    expect(listForms).not.toHaveBeenCalled();
  });

  it('reads them inside the 24 hours: quiet until one is published', async () => {
    expect(await onboardingQuietFor(NOW - HOUR, NOW, async () => [{ liveStepCount: 0 }])).toBe(true);
    expect(await onboardingQuietFor(NOW - HOUR, NOW, async () => [{ liveStepCount: 2 }])).toBe(false);
  });

  it('stays quiet when the forms cannot be read (bounded by the 24 hours)', async () => {
    expect(await onboardingQuietFor(NOW - HOUR, NOW, () => Promise.reject(new Error('down')))).toBe(true);
  });
});

describe('onboardingMenuHold (no menu while the chat leads the first form)', () => {
  const hold = (over: Partial<Parameters<typeof onboardingMenuHold>[0]> = {}) =>
    onboardingMenuHold({ guided: { hasForm: false }, dapti: true, completedAt: NOW, now: NOW, ...over });

  it('holds the menu right after the wizard, with no way out offered yet', () => {
    expect(hold()).toEqual({ exitDue: false, exitDueAt: NOW + ONBOARDING_EXIT_GRACE_MS });
  });

  it('offers the way out once a form exists', () => {
    expect(hold({ guided: { hasForm: true } })?.exitDue).toBe(true);
  });

  it('offers it without a form once it has taken too long (the build failed, Dapti is away)', () => {
    expect(hold({ completedAt: NOW - ONBOARDING_EXIT_GRACE_MS + 1 })?.exitDue).toBe(false);
    expect(hold({ completedAt: NOW - ONBOARDING_EXIT_GRACE_MS })?.exitDue).toBe(true);
    expect(hold({ completedAt: null })?.exitDue).toBe(true);
  });

  it('does not end by itself after the 24 hours of the notices', () => {
    expect(hold({ completedAt: NOW - 40 * ONBOARDING_QUIET_MS })).not.toBeNull();
  });

  it('never holds it for a person the API reports none for (an old account, an invited member, it ended)', () => {
    expect(hold({ guided: null })).toBeNull();
    expect(hold({ guided: undefined })).toBeNull();
  });

  it('never holds it on a deployment without the chat: nothing there leads the person', () => {
    expect(hold({ dapti: false })).toBeNull();
  });
});
