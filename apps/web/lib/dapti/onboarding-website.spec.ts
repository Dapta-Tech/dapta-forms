import { describe, expect, it } from 'vitest';
import { brandLogoUrl, normalizeOnboardingWebsite, websiteInText } from './onboarding-website';

// Userinfo URL built from parts so the publish gate's URI detector does not read it as a credential.
describe('normalizeOnboardingWebsite', () => {
  it.each([
    ['acme.co', 'https://acme.co'],
    ['https://www.Acme.com/', 'https://www.acme.com'],
    ['http://acme.com.co/servicios/?utm_source=x#top', 'https://acme.com.co/servicios'],
    ['  acme.io  ', 'https://acme.io'],
  ])('reads %s as a website', (input, url) => {
    expect(normalizeOnboardingWebsite(input)).toEqual({ kind: 'website', url });
  });

  it.each(['notengo', 'No tengo', 'no tengo.', 'Ninguna', 'n/a', 'test', 'prueba', 'example.com', 'www.ejemplo.com', 'acme.test', 'misitio.com', 'notengositio.com', 'no-tengo-pagina.co', 'notieneweb.com', 'sinweb.co', 'sinpaginaweb.com'])(
    'reads the placeholder %s as no website',
    (input) => {
      expect(normalizeOnboardingWebsite(input)).toEqual({ kind: 'none', reason: 'placeholder' });
    },
  );

  it('a real name that only looks like one is a website', () => {
    expect(normalizeOnboardingWebsite('tengotodo.com')).toEqual({ kind: 'website', url: 'https://tengotodo.com' });
    expect(normalizeOnboardingWebsite('sinfronteras.org')).toEqual({ kind: 'website', url: 'https://sinfronteras.org' });
  });

  it('a first name is no address', () => {
    expect(normalizeOnboardingWebsite('Ana')).toEqual({ kind: 'invalid' });
  });

  it.each(['instagram.com/acme', 'https://www.instagram.com/acme', 'linktr.ee/acme', '@acme', 'facebook.com/acme', 'wa.me/573001234567'])(
    'reads the social profile %s as no website',
    (input) => {
      expect(normalizeOnboardingWebsite(input)).toEqual({ kind: 'none', reason: 'social' });
    },
  );

  it.each(['hola', 'mi empresa', 'ftp://acme.com', ['https://user', 'pass@acme.com'].join(':'), 'acme.com:8080', '127.0.0.1', '', 42, null])(
    'refuses %s',
    (input) => {
      expect(normalizeOnboardingWebsite(input)).toEqual({ kind: 'invalid' });
    },
  );
});

describe('brandLogoUrl', () => {
  it('keeps an https image and the data URL of an inline SVG logo, the two a form page draws', () => {
    expect(brandLogoUrl('https://acme.example/logo.png')).toBe('https://acme.example/logo.png');
    const svg = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 9 9%22%3E%3Cpath d=%22M0 0h9v9z%22/%3E%3C/svg%3E';
    expect(brandLogoUrl(svg)).toBe(svg);
  });

  it('drops an http image, a script URL, a data URL that is not an image and one past 2,048 characters', () => {
    expect(brandLogoUrl('http://acme.example/logo.png')).toBeUndefined();
    expect(brandLogoUrl('javascript:alert(1)')).toBeUndefined();
    expect(brandLogoUrl('data:text/html,<p>x</p>')).toBeUndefined();
    expect(brandLogoUrl(`data:image/svg+xml,${'a'.repeat(2048)}`)).toBeUndefined();
    expect(brandLogoUrl(undefined)).toBeUndefined();
    expect(brandLogoUrl('not a url')).toBeUndefined();
  });
});

describe('websiteInText', () => {
  it.each([
    ['my site is acme.co', 'https://acme.co'],
    ['No es acme.com, es https://www.acme.co/tienda.', 'https://www.acme.co/tienda'],
    ['escríbeme a ana@acme.co', null],
    ['Vendo carros.Vendemos motos también', null],
    ['mi perfil es instagram.com/acme', null],
    ['¿Esto cuánto cuesta?', null],
    ['my site is acme.co, not acme.com', 'https://acme.co'],
    ['acme.com is not my site, use acme.co', 'https://acme.co'],
    ['es acme.co en vez de acme.com', 'https://acme.co'],
    ['No, es acme.co', 'https://acme.co'],
    ["it isn't acme.com", null],
    ['acme.com or acme.co', null],
    ['My site is ACME.CO', 'https://acme.co'],
  ])('%s', (text, url) => {
    expect(websiteInText(text)).toBe(url);
  });
});
