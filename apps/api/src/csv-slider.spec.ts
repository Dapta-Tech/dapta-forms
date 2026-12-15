/**
 * A slider column in the submissions CSV: one nobody answered is an empty cell,
 * and a 0 chosen on purpose is a 0.
 */
import { describe, it, expect } from 'vitest';
import type { FormStep } from '@quill/engine';
import { exportColumns, type ExportLabels, type ExportRow } from './csv';

const labels: ExportLabels = {
  firstName: 'First name',
  lastName: 'Last name',
  submittedAt: 'Submitted at',
  status: 'Status',
  score: 'Score',
  submissionId: 'Submission ID',
  pageUrl: 'Page URL',
};

const row = (data: Record<string, unknown>): ExportRow => ({
  id: 'r1',
  data,
  score: null,
  status: 'Completed',
  submittedAt: '2026-11-02 10:00',
  pageUri: '',
});

describe('csv: slider column', () => {
  const steps: FormStep[] = [{ key: 'rating', type: 'slider', question: 'Rating', min: 0, max: 10, default: 4 }];
  const rating = exportColumns(steps, { scoring: false, labels }).find((c) => c.header === 'Rating')!;

  it('leaves the cell empty when unanswered, and prints a chosen 0', () => {
    expect(rating.value(row({}))).toBe('');
    expect(String(rating.value(row({ rating: 0 })))).toBe('0');
  });
});
