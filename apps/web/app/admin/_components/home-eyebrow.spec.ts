import { describe, expect, it } from 'vitest';
import { getMessages } from '@quill/shared';
import { HOME_EYEBROW } from './home-eyebrow';

describe('the home section labels', () => {
  it('are drawn in sentence case: no uppercase, no tracking, the same size and color', () => {
    expect(HOME_EYEBROW.split(' ')).not.toContain('uppercase');
    expect(HOME_EYEBROW).not.toMatch(/\btracking-/);
    expect(HOME_EYEBROW.split(' ')).toEqual(expect.arrayContaining(['text-xs', 'text-faint']));
  });

  it('carry sentence case copy in both locales', () => {
    for (const locale of ['en', 'es'] as const) {
      const h = getMessages(locale).admin.home;
      for (const label of [h.statForms, h.statSubmissions, h.statCompletion, h.recent]) {
        expect(label).not.toBe(label.toUpperCase());
        expect(label.slice(1)).toBe(label.slice(1).toLowerCase());
      }
    }
  });
});
