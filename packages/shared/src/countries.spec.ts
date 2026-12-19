import { describe, it, expect } from 'vitest';
import {
  COUNTRIES,
  countryFlag,
  countryName,
  formatPhoneDigits,
  isPhoneValueTooShort,
  countryOfPhone,
  longestDialPrefix,
  parsePhoneEntry,
  PHONE_NSN_MAX,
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

  it('never reads an extra keystroke on a full number as a dial code', () => {
    const BR = { code: 'BR', dial: '+55' };
    const DE = { code: 'DE', dial: '+49' };
    // The box shows formatPhoneDigits of the stored digits; the edit is that
    // text with one more character in it. The caller's cap then drops it.
    // Brazil, area code 55, a full 11-digit mobile plus a stray digit at the end.
    expect(parsePhoneEntry('55 991 234 5678', BR, '55 991 234 567').digits).toBe('559912345678');
    // The same digit typed in the middle of the number.
    expect(parsePhoneEntry('55 991 2394 567', BR, '55 991 234 567').digits).toBe('559912394567');
    // A two-digit paste with nothing selected is an insertion too.
    expect(parsePhoneEntry('55 991 234 56712', BR, '55 991 234 567').digits).toBe('5599123456712');
    // Germany, area prefix 491: same rule.
    expect(parsePhoneEntry('49 112 345 6789', DE, '49 112 345 678').digits).toBe('491123456789');
  });

  it('still splits a bare dial code from a whole new number', () => {
    const BR = { code: 'BR', dial: '+55' };
    // Typed or autofilled into an empty box.
    expect(parsePhoneEntry('57 314 544 3322', CO, '').digits).toBe('3145443322');
    // Pasted over what was there (select all, paste), even the same number.
    expect(parsePhoneEntry('573145443322', CO, '31 454 433 22').digits).toBe('3145443322');
    expect(parsePhoneEntry('55 11 99123 4567', BR, '55 991 234 567').digits).toBe('11991234567');

    // NANP: a national number never starts with 1, so a typed leading 1 is the
    // code even when it arrives one key at a time.
    expect(parsePhoneEntry('(155) 512-34567', US, '(155) 512-3456').digits).toBe('5551234567');
  });

  it('waits on a dial code still being typed', () => {
    expect(parsePhoneEntry('+', CO).partialDial).toBe(true);
    expect(parsePhoneEntry('+5', CO).partialDial).toBe(true);
    expect(parsePhoneEntry('00', CO).partialDial).toBe(true);
    // Three digits that name no code: read them as the number.
    expect(parsePhoneEntry('+999', CO)).toEqual({ dial: '+57', digits: '999', partialDial: false });
  });
});

describe('PHONE_NSN_MAX', () => {
  it('is the longest national number any country issues', () => {
    expect(PHONE_NSN_MAX).toBe(Math.max(...COUNTRIES.map((c) => phoneNsnRange(c.code, c.dial)[1])));
  });
});

describe('countryOfPhone', () => {
  it('reads the country of the dial code, and nothing without one', () => {
    expect(countryOfPhone('+573005550142')).toBe('CO');
    expect(countryOfPhone('+15106005675')).toBe('US');
    expect(countryOfPhone('3005550142')).toBeNull();
    expect(countryOfPhone(null)).toBeNull();
  });
});
