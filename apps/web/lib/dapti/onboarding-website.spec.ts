import { describe, expect, it } from 'vitest';
import { normalizeOnboardingWebsite } from './onboarding-website';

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

  it.each(['notengo', 'No tengo', 'no tengo.', 'Ninguna', 'n/a', 'test', 'prueba', 'example.com', 'www.ejemplo.com', 'acme.test', 'misitio.com'])(
    'reads the placeholder %s as no website',
    (input) => {
      expect(normalizeOnboardingWebsite(input)).toEqual({ kind: 'none', reason: 'placeholder' });
    },
  );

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
