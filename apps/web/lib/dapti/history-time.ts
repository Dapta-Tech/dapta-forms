import { localDayIndex, resolveTimeZone } from '@quill/shared';

/**
 * What a row of the Conversations panel says of when it was last used, in the
 * workspace zone: the time for today ("15:36") and for yesterday, the date
 * before that. Two conversations of the same day with the same title read
 * apart by their time.
 */
export type DaptiHistoryStamp =
  | { kind: 'today'; time: string }
  | { kind: 'yesterday'; time: string }
  | { kind: 'date'; date: string };

export function historyStamp(at: number, now: number, p: { locale: string; timeZone: string }): DaptiHistoryStamp {
  const zone = resolveTimeZone(p.timeZone);
  const days = localDayIndex(now, zone) - localDayIndex(at, zone);
  if (days === 0 || days === 1) {
    const time = new Intl.DateTimeFormat(p.locale, { timeStyle: 'short', timeZone: zone }).format(new Date(at));
    return days === 0 ? { kind: 'today', time } : { kind: 'yesterday', time };
  }
  return { kind: 'date', date: new Intl.DateTimeFormat(p.locale, { dateStyle: 'medium', timeZone: zone }).format(new Date(at)) };
}
