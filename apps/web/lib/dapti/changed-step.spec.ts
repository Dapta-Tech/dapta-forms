/**
 * The step the chat's live preview opens on after a write: the one the write
 * added or changed, a neighbour of a removed one, or none for a style change.
 */
import { describe, expect, it } from 'vitest';
import { changedStepKey } from './changed-step';

const step = (key: string, question = `Q ${key}`, extra: Record<string, unknown> = {}) => ({ key, type: 'text', question, ...extra });
const form = (...steps: ReturnType<typeof step>[]) => ({ version: 1, steps });

describe('changedStepKey', () => {
  const base = form(step('a'), step('b'), step('c'), step('d'));

  it('points at an added step', () => {
    expect(changedStepKey(base, form(step('a'), step('b'), step('c'), step('d'), step('e')))).toBe('e');
    expect(changedStepKey(base, form(step('a'), step('new'), step('b'), step('c'), step('d')))).toBe('new');
  });

  it('points at an edited step', () => {
    expect(changedStepKey(base, form(step('a'), step('b'), step('c', 'Changed'), step('d')))).toBe('c');
    expect(changedStepKey(base, form(step('a'), step('b'), step('c', 'Q c', { required: true }), step('d')))).toBe('c');
  });

  it('reads the same content in another key order as unchanged', () => {
    const reordered = form(step('a'), step('b'), { question: 'Q c', type: 'text', key: 'c' }, step('d'));
    expect(changedStepKey(base, reordered)).toBeNull();
  });

  it('lands a removed middle step on its neighbour', () => {
    expect(changedStepKey(base, form(step('a'), step('c'), step('d')))).toBe('c');
  });

  it('lands a removed last step on the new last step', () => {
    expect(changedStepKey(base, form(step('a'), step('b'), step('c')))).toBe('c');
  });

  it('keeps the place on a change outside the steps', () => {
    const styled = { ...base, theme: { primary: '#3DDC84' }, cover: { enabled: true, title: 'Hi' } };
    expect(changedStepKey(base, styled)).toBeNull();
    expect(changedStepKey(base, base)).toBeNull();
  });

  it('points at the first step that moved', () => {
    expect(changedStepKey(base, form(step('a'), step('c'), step('b'), step('d')))).toBe('c');
  });

  it('has nothing to point at when every step is gone', () => {
    expect(changedStepKey(base, form())).toBeNull();
  });
});
