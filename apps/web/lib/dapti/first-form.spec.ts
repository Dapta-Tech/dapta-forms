import { describe, expect, it } from 'vitest';
import { hasNoOwnForm } from './first-form';

describe('hasNoOwnForm (the Dapti events\' `first_form`)', () => {
  it('is true for a workspace with no form at all', () => {
    expect(hasNoOwnForm([], null)).toBe(true);
    expect(hasNoOwnForm([], 'demo_1')).toBe(true);
  });

  it('is true when the only form is the onboarding demo', () => {
    expect(hasNoOwnForm([{ id: 'demo_1' }], 'demo_1')).toBe(true);
  });

  it('is false once the person has a form of their own, demo or not', () => {
    expect(hasNoOwnForm([{ id: 'demo_1' }, { id: 'mine' }], 'demo_1')).toBe(false);
    expect(hasNoOwnForm([{ id: 'mine' }], 'demo_1')).toBe(false);
  });

  it('counts every form when there is no demo to leave out', () => {
    expect(hasNoOwnForm([{ id: 'mine' }], null)).toBe(false);
    expect(hasNoOwnForm([{ id: 'mine' }], undefined)).toBe(false);
  });
});
