import { describe, expect, it } from 'vitest';
import { formsTotals } from './forms-summary';

describe('formsTotals', () => {
  it('sums submissions and weighs completion by starts', () => {
    expect(formsTotals([{ submissions: 3, starts: 10 }, { submissions: 1, starts: 10 }])).toEqual({
      totalSubmissions: 4,
      completionRate: 20,
    });
  });

  it('reads an unreadable form as nothing, and no starts as 0%', () => {
    expect(formsTotals([null, { submissions: 0, starts: 0 }])).toEqual({ totalSubmissions: 0, completionRate: 0 });
    expect(formsTotals([])).toEqual({ totalSubmissions: 0, completionRate: 0 });
  });

  it('never passes 100% when submissions outrun starts across windows', () => {
    expect(formsTotals([{ submissions: 7, starts: 5 }]).completionRate).toBe(100);
  });

  it('keeps one decimal', () => {
    expect(formsTotals([{ submissions: 1, starts: 3 }]).completionRate).toBe(33.3);
  });
});
