import { describe, expect, it, vi } from 'vitest';
import {
  hasPublishedForm,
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
