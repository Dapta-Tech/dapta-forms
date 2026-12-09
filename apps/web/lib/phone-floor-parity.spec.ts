/**
 * The engine caps the phone floor at each country's maximum with its own
 * per-dial table (it stays dependency-free), while the field caps input with
 * `phoneNsnRange` in @quill/shared. If the two drift, a floor could again sit
 * above what the field lets a respondent type. This pins them together.
 */
import { describe, expect, it } from 'vitest';
import { phoneMinDigitsFor } from '@quill/engine';
import { COUNTRIES, PHONE_NSN_MAX, phoneNsnRange } from '@quill/shared';

describe('phone floor ceiling: engine and shared agree', () => {
  it('caps every dial at the smallest maximum among its countries', () => {
    const expected = new Map<string, number>();
    for (const c of COUNTRIES) {
      const max = phoneNsnRange(c.code, c.dial)[1];
      expected.set(c.dial, Math.min(expected.get(c.dial) ?? Infinity, max));
    }
    const floor = { phoneMinDigits: PHONE_NSN_MAX + 1 };
    for (const [dial, max] of expected) {
      expect(phoneMinDigitsFor(floor, `${dial}0`), dial).toBe(max);
    }
  });
});
