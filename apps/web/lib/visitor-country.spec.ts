import { describe, expect, it } from 'vitest';
import { countryFromHeaders } from './visitor-country';

const from = (h: Record<string, string>) => countryFromHeaders(new Headers(h));

describe('the country a request comes from, as far as the server can tell', () => {
  it.each([
    ['es-CO,es;q=0.9,en;q=0.8', 'CO'],
    ['es-EC', 'EC'],
    ['en-GB,en;q=0.9', 'GB'],
    ['es-co', 'CO'],
    ['zh-Hant-TW,zh;q=0.9', 'TW'],
    // The region of the next tag of the SAME language still counts.
    ['es-419,es-CO;q=0.9,es;q=0.8', 'CO'],
    ['es,es-PE;q=0.9', 'PE'],
    // By preference, not by position.
    ['es-MX;q=0.5,es-AR;q=0.9', 'AR'],
  ])('reads the region of their language (%s)', (accept, country) => {
    expect(from({ 'accept-language': accept })).toBe(country);
  });

  it.each([
    ['es'],
    ['es-419,es;q=0.9'],
    // A second language says nothing of where they are: no +1 for a Spanish reader.
    ['es-419,es;q=0.9,en-US;q=0.8,en;q=0.7'],
    ['es-XX'],
    ['es-CO;q=0'],
    ['*'],
    [''],
    [';;,,q=1'],
  ])('answers nothing it does not know (%s), and the field falls back as before', (accept) => {
    expect(from({ 'accept-language': accept })).toBeNull();
  });

  it('answers nothing without the header', () => {
    expect(from({})).toBeNull();
  });

  it.each(['cloudfront-viewer-country', 'cf-ipcountry', 'x-vercel-ip-country'])(
    'trusts the country the CDN in front adds (%s) over the language',
    (header) => {
      expect(from({ [header]: 'ec', 'accept-language': 'es-CO' })).toBe('EC');
      // Unknown to the CDN (`XX`, Tor's `T1`): the language decides.
      expect(from({ [header]: 'XX', 'accept-language': 'es-CO' })).toBe('CO');
      expect(from({ [header]: 'T1' })).toBeNull();
    },
  );
});
