import { describe, expect, it } from 'vitest';
import { ONBOARDING_TEXT_MAX, onboardingCompleteSchema, onboardingProgressSchema } from './index';

/**
 * The two answers a person writes in the wizard (what they want the form for,
 * an industry the list does not have). They arrive behind screens nobody can
 * skip, so a text the schema does not like must never refuse the rest.
 */
describe.each([
  ['progress', onboardingProgressSchema, {}],
  ['complete', onboardingCompleteSchema, { template: 'blank' }],
] as const)('the own words in the %s body', (_name, schema, base) => {
  const parse = (extra: Record<string, unknown>) => {
    const res = schema.safeParse({ ...base, ...extra });
    if (!res.success) throw res.error;
    return res.data;
  };

  it('takes them trimmed and on one line', () => {
    expect(parse({ purpose: '  Book\n\tvisits\u0000 to a  house ', industryText: ' Farming ' })).toMatchObject({
      purpose: 'Book visits to a house',
      industryText: 'Farming',
    });
  });

  it('cuts a text past the limit, and reads a value that is no text as absent', () => {
    expect(parse({ purpose: 'a'.repeat(ONBOARDING_TEXT_MAX + 50) }).purpose).toHaveLength(ONBOARDING_TEXT_MAX);
    const odd = parse({ purpose: { a: 1 }, industryText: 7, useCase: 'other' });
    expect(odd.purpose).toBeUndefined();
    expect(odd.industryText).toBeUndefined();
    expect(odd.useCase).toBe('other');
  });

  it('never splits a character in two at the cut', () => {
    const cut = parse({ purpose: 'a'.repeat(ONBOARDING_TEXT_MAX - 1) + '\u{1F600}' }).purpose ?? '';
    expect(cut).toBe('a'.repeat(ONBOARDING_TEXT_MAX - 1));
  });

  it('keeps an empty one, which clears it, apart from an absent one', () => {
    expect(parse({ purpose: '   ' }).purpose).toBe('');
    expect(parse({}).purpose).toBeUndefined();
    expect(parse({ purpose: null }).purpose).toBeNull();
  });

  it('still refuses an industry or a use case the list does not have', () => {
    expect(schema.safeParse({ ...base, industry: 'Farming' }).success).toBe(false);
    expect(schema.safeParse({ ...base, useCase: 'Book visits' }).success).toBe(false);
  });
});
