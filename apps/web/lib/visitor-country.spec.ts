import { describe, expect, it } from 'vitest';
import { countryFromHeaders } from './visitor-country';

const from = (h: Record<string, string>) => countryFromHeaders(new Headers(h));
const NOTHING = { address: null, language: null };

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
    expect(from({ 'accept-language': accept })).toEqual({ address: null, language: country });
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
  ])('answers nothing it does not know (%s): the browser decides (countryFromTimezone), else the default', (accept) => {
    expect(from({ 'accept-language': accept })).toEqual(NOTHING);
  });

  it('answers nothing without the header', () => {
    expect(from({})).toEqual(NOTHING);
  });

  it.each(['cloudfront-viewer-country', 'cf-ipcountry', 'x-vercel-ip-country'])(
    'keeps the country the CDN in front adds (%s) apart from the language, which only suggests one',
    (header) => {
      expect(from({ [header]: 'ec', 'accept-language': 'es-CO' })).toEqual({ address: 'EC', language: 'CO' });
      // Unknown to the CDN (`XX`, Tor's `T1`).
      expect(from({ [header]: 'XX', 'accept-language': 'es-CO' })).toEqual({ address: null, language: 'CO' });
      expect(from({ [header]: 'T1' })).toEqual(NOTHING);
    },
  );
});
