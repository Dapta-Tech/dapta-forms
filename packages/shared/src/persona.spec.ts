import { describe, expect, it } from 'vitest';
import { AD_SPEND_BUCKETS, isDistinctAdSpendValue, normalizeAdSpend, realWebsite, websiteVerdict } from './persona';

describe('normalizeAdSpend: both form families land on one bucket', () => {
  it('reads the guide forms values as they are', () => {
    for (const bucket of AD_SPEND_BUCKETS) expect(normalizeAdSpend(bucket)).toBe(bucket);
  });

  it('maps the community forms values onto the same buckets', () => {
    expect(normalizeAdSpend('no_invierto_en_ads')).toBe('none');
    expect(normalizeAdSpend('menos_de_500_usd')).toBe('under_500');
    expect(normalizeAdSpend('entre_501_1500_usd')).toBe('501_1500');
    expect(normalizeAdSpend('entre_1501_3000_usd')).toBe('1500_3000');
    expect(normalizeAdSpend('entre_3000_6000_usd')).toBe('3000_6000');
    expect(normalizeAdSpend('mas_de_6000_usd')).toBe('over_6000');
  });

  it('ignores case and spaces, and refuses anything else', () => {
    expect(normalizeAdSpend('  Over_6000 ')).toBe('over_6000');
    expect(normalizeAdSpend('1000')).toBeNull();
    expect(normalizeAdSpend('')).toBeNull();
    expect(normalizeAdSpend(500)).toBeNull();
    expect(normalizeAdSpend(undefined)).toBeNull();
    expect(normalizeAdSpend('__proto__')).toBeNull();
  });

  it('"none" alone proves nothing: other questions use it too', () => {
    expect(isDistinctAdSpendValue('none')).toBe(false);
    expect(isDistinctAdSpendValue('no_invierto_en_ads')).toBe(true);
    expect(isDistinctAdSpendValue('under_500')).toBe(true);
    expect(isDistinctAdSpendValue('yes')).toBe(false);
  });
});

describe('websiteVerdict: a real site, a social profile or nothing', () => {
  it('a real site, with or without a scheme, normalized', () => {
    expect(websiteVerdict('acme.co')).toEqual({ kind: 'website', url: 'https://acme.co/', host: 'acme.co' });
    expect(websiteVerdict(' https://www.Tienda-Lulu.com.co/catalogo ')).toEqual({
      kind: 'website',
      url: 'https://www.tienda-lulu.com.co/catalogo',
      host: 'tienda-lulu.com.co',
    });
    expect(realWebsite('http://panaderia.mx')).toBe('http://panaderia.mx/');
  });

  it('a "no" in any of its spellings is no website', () => {
    for (const no of ['no tengo', 'Notengo', 'NO TENGO.', 'ninguna', 'Ninguno', 'N/A', 'na', 'aún no', 'Todavía no tengo', 'none', 'no', '-', '.', 'nada', 'sin web']) {
      expect(websiteVerdict(no), no).toEqual({ kind: 'none' });
    }
  });

  it('placeholders and reserved names are no website', () => {
    for (const fake of ['test', 'test.com', 'www.example.com', 'https://example.org', 'notengo.com', 'ninguna.com', 'ejemplo.com', 'foo.test', 'localhost', 'asdf']) {
      expect(websiteVerdict(fake), fake).toEqual({ kind: 'none' });
    }
  });

  it('a social profile or a link in bio means no website of their own', () => {
    expect(websiteVerdict('instagram.com/homerovende')).toEqual({ kind: 'social', network: 'instagram' });
    expect(websiteVerdict('https://www.facebook.com/mi.tienda')).toEqual({ kind: 'social', network: 'facebook' });
    expect(websiteVerdict('https://vm.tiktok.com/abc')).toEqual({ kind: 'social', network: 'tiktok' });
    expect(websiteVerdict('wa.me/573001234567')).toEqual({ kind: 'social', network: 'whatsapp' });
    expect(websiteVerdict('linktr.ee/lulu')).toEqual({ kind: 'social', network: 'linktree' });
    expect(websiteVerdict('@mitienda')).toEqual({ kind: 'social', network: 'handle' });
    expect(realWebsite('instagram.com/homerovende')).toBeNull();
  });

  it('what is not a web address is no website', () => {
    for (const junk of ['', '   ', 'mi tienda de ropa', 'ftp://acme.co', 'javascript:alert(1)', 'http://192.168.0.1', 'acme', null, 42]) {
      expect(websiteVerdict(junk), String(junk)).toEqual({ kind: 'none' });
    }
  });
});
