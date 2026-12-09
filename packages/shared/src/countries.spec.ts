import { describe, it, expect } from 'vitest';
import {
  COUNTRIES,
  countryFlag,
  countryName,
  formatPhoneDigits,
  isPhoneValueTooShort,
  longestDialPrefix,
  parsePhoneEntry,
  phoneNsnRange,
  phoneSubscriberDigits,
} from './countries';

describe('countries data', () => {
  it('exposes the ISO list with derived flags and dial codes', () => {
    expect(COUNTRIES.length).toBeGreaterThan(200);
    const us = COUNTRIES.find((c) => c.code === 'US')!;
    expect(us.dial).toBe('+1');
    expect(us.flag).toBe('🇺🇸');
    expect(COUNTRIES.find((c) => c.code === 'MX')!.dial).toBe('+52');
  });

  it('derives a flag from any alpha-2 code', () => {
    expect(countryFlag('CO')).toBe('🇨🇴');
  });

  it('localizes country names (falls back to the code)', () => {
    expect(countryName('MX', 'en')).toBe('Mexico');
    expect(countryName('MX', 'es')).toBe('México');
  });
});

describe('E.164 subscriber-digit helpers', () => {
  it('finds the longest (exact) dial prefix — codes are prefix-free', () => {
    expect(longestDialPrefix('+525512345678')).toBe('+52');
    expect(longestDialPrefix('+15106005675')).toBe('+1');
    expect(longestDialPrefix('5551234')).toBe(''); // no leading '+'
  });

  it('counts subscriber digits excluding the dial code', () => {
    expect(phoneSubscriberDigits('+525512345678')).toBe('5512345678'); // 10
    expect(phoneSubscriberDigits('+15106005675')).toBe('5106005675'); // 10
    expect(phoneSubscriberDigits('+57 300 123 4567')).toBe('3001234567'); // spaces ignored
    expect(phoneSubscriberDigits('')).toBe('');
  });

  it('flags a value that is shorter than the country issues', () => {
    expect(isPhoneValueTooShort('+52551234')).toBe(true); // MX needs 10
    expect(isPhoneValueTooShort('+525512345678')).toBe(false);
    expect(isPhoneValueTooShort('')).toBe(false); // empty is not "too short"
  });

  it('groups digits for display without changing the stored value', () => {
    expect(formatPhoneDigits('+1', '5106005675')).toBe('(510) 600-5675');
    expect(formatPhoneDigits('+52', '5512345678')).toBe('55 123 456 78');
    expect(phoneNsnRange('MX', '+52')).toEqual([10, 10]);
    expect(phoneNsnRange('US', '+1')).toEqual([10, 10]);
  });
});

describe('parsePhoneEntry', () => {
  const CO = { code: 'CO', dial: '+57' };
  const US = { code: 'US', dial: '+1' };

  it('drops separators from a national entry', () => {
    expect(parsePhoneEntry('31 454 433 22', CO)).toEqual({ dial: '+57', digits: '3145443322', partialDial: false });
    expect(parsePhoneEntry('(555) 123-4567', US)).toEqual({ dial: '+1', digits: '5551234567', partialDial: false });
  });

  it('splits an entry that names its dial code with + or 00', () => {
    expect(parsePhoneEntry('+57 314 544 3322', CO).digits).toBe('3145443322');
    expect(parsePhoneEntry('0057 314 544 3322', CO).digits).toBe('3145443322');
    expect(parsePhoneEntry('+52 55 1234 5678', CO)).toEqual({ dial: '+52', digits: '5512345678', partialDial: false });
  });

  it('drops a bare dial code only when the rest fits the country', () => {
    expect(parsePhoneEntry('57 314 544 3322', CO).digits).toBe('3145443322');
    expect(parsePhoneEntry('1 555 123 4567', US).digits).toBe('5551234567');
    // A national number that merely starts with the code's digits is kept.
    expect(parsePhoneEntry('5731454433', CO).digits).toBe('5731454433');
    // Too long to be the code plus a national number: left for the cap.
    expect(parsePhoneEntry('57 314 544 3322 1', CO).digits).toBe('5731454433221');
  });

  it('waits on a dial code still being typed', () => {
    expect(parsePhoneEntry('+', CO).partialDial).toBe(true);
    expect(parsePhoneEntry('+5', CO).partialDial).toBe(true);
    expect(parsePhoneEntry('00', CO).partialDial).toBe(true);
    // Three digits that name no code: read them as the number.
    expect(parsePhoneEntry('+999', CO)).toEqual({ dial: '+57', digits: '999', partialDial: false });
  });
});
