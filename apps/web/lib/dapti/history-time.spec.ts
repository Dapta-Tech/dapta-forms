import { describe, expect, it } from 'vitest';
import { historyStamp } from './history-time';

const NOW = Date.parse('2026-12-02T23:30:00Z');

describe('historyStamp', () => {
  it('gives the time for today, so two rows of the same day read apart', () => {
    const a = historyStamp(Date.parse('2026-12-02T15:36:00Z'), NOW, { locale: 'es', timeZone: 'UTC' });
    const b = historyStamp(Date.parse('2026-12-02T15:41:00Z'), NOW, { locale: 'es', timeZone: 'UTC' });
    expect(a).toEqual({ kind: 'today', time: '15:36' });
    expect(b).toEqual({ kind: 'today', time: '15:41' });
  });

  it('gives the time for yesterday and the date before that', () => {
    expect(historyStamp(Date.parse('2026-12-01T09:05:00Z'), NOW, { locale: 'es', timeZone: 'UTC' })).toEqual({ kind: 'yesterday', time: '9:05' });
    const older = historyStamp(Date.parse('2026-11-30T09:05:00Z'), NOW, { locale: 'en', timeZone: 'UTC' });
    expect(older).toEqual({ kind: 'date', date: 'Nov 30, 2026' });
  });

  it('reads today and yesterday in the workspace zone, not in UTC', () => {
    // 23:30 UTC on Dec 2 is still 17:30 on Dec 2 in Guatemala; 03:00 UTC on Dec 2 was Dec 1 there.
    expect(historyStamp(Date.parse('2026-12-02T03:00:00Z'), NOW, { locale: 'en', timeZone: 'America/Guatemala' })).toEqual({
      kind: 'yesterday',
      time: '9:00 PM',
    });
  });
});
