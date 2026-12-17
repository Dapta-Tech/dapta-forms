// @vitest-environment happy-dom
/**
 * The onboarding funnel's events (`onboarding-funnel.ts`): one per step, each
 * claimed once per journey, and properties that can only ever be one of a
 * closed set of values. Nothing the person typed, no website and no email can
 * reach the analytics vendor through them.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ONB_FUNNEL_EVENTS,
  ONB_FUNNEL_SCHEMA,
  claimOnbFunnelEvent,
  onbFunnelKey,
  onbFunnelProperties,
  type OnbFunnelBase,
  type OnbFunnelEvent,
} from './onboarding-funnel';

const BASE: OnbFunnelBase = { device: 'mobile', locale: 'es', path: 'general', useCase: 'leads', staff: false };

/** What must never be a property value: a link, a domain, an email, or words someone typed. */
const URL_LIKE = /https?:\/\/|www\.|\.[a-z]{2,}(\/|$)/i;
const EMAIL_LIKE = /@/;
const TEXT_LIKE = /\s/;
const POISON = [
  'https://acme.example.com/precios',
  'acme.example.com',
  'ana@example.com',
  'Vendo autos usados en Bogotá',
  '¿Cuándo puedes venir?',
  'Autos Ejemplo',
];

function assertClosed(props: Record<string, unknown>) {
  for (const [key, value] of Object.entries(props)) {
    expect(['string', 'number', 'boolean'], key).toContain(typeof value);
    if (typeof value === 'number') expect(Number.isInteger(value), key).toBe(true);
    if (typeof value !== 'string') continue;
    expect(value, key).not.toMatch(URL_LIKE);
    expect(value, key).not.toMatch(EMAIL_LIKE);
    expect(value, key).not.toMatch(TEXT_LIKE);
    expect(value.length, key).toBeLessThanOrEqual(24);
  }
}

describe('the events', () => {
  it('one per step of the journey, each named onb_ and different', () => {
    expect(Object.values(ONB_FUNNEL_EVENTS)).toEqual([
      'onb_website_asked',
      'onb_website_answered',
      'onb_business_answered',
      'onb_brand_confirmed',
      'onb_questions_approved',
      'onb_question_added',
      'onb_form_ready',
      'onb_form_seen',
      'onb_published',
      'onb_place_chosen',
      'onb_invite_copied',
      'onb_connection_opened',
      'onb_later',
    ]);
    expect(new Set(Object.values(ONB_FUNNEL_EVENTS)).size).toBe(Object.values(ONB_FUNNEL_EVENTS).length);
  });

  it('every value a schema allows is a closed token: no link, no email, no words', () => {
    for (const schema of Object.values(ONB_FUNNEL_SCHEMA)) {
      for (const rule of Object.values(schema)) {
        if (!Array.isArray(rule)) continue;
        for (const value of rule) assertClosed({ value });
      }
    }
  });
});

describe('the properties', () => {
  it('every event carries the device, the language, the path, the use case and whether the person is on the team', () => {
    for (const event of Object.keys(ONB_FUNNEL_SCHEMA) as OnbFunnelEvent[]) {
      expect(onbFunnelProperties(event, BASE)).toMatchObject({ device: 'mobile', locale: 'es', path: 'general', use_case: 'leads', is_staff: false });
    }
    expect(onbFunnelProperties('onb_form_ready', { ...BASE, device: 'desktop', locale: 'en', path: 'guide', useCase: 'applications', staff: true })).toEqual({
      device: 'desktop',
      locale: 'en',
      path: 'guide',
      use_case: 'applications',
      is_staff: true,
    });
  });

  it('a regional language is its base language; anything else is left out', () => {
    expect(onbFunnelProperties('onb_form_ready', { ...BASE, locale: 'es-CO' }).locale).toBe('es');
    expect(onbFunnelProperties('onb_form_ready', { ...BASE, locale: 'Hola, soy Ana' })).not.toHaveProperty('locale');
  });

  it('the step answers carry only their closed values', () => {
    expect(onbFunnelProperties('onb_website_answered', BASE, { answer: 'social' })).toMatchObject({ answer: 'social' });
    expect(onbFunnelProperties('onb_brand_confirmed', BASE, { choice: 'changed', applied: true })).toMatchObject({ choice: 'changed', applied: true });
    expect(onbFunnelProperties('onb_questions_approved', BASE, { count: 5, own: 1 })).toMatchObject({ count: 5, own: 1 });
    expect(onbFunnelProperties('onb_place_chosen', BASE, { place: 'qr' })).toMatchObject({ place: 'qr' });
    expect(onbFunnelProperties('onb_connection_opened', BASE, { kind: 'calendar' })).toMatchObject({ kind: 'calendar' });
    expect(onbFunnelProperties('onb_later', BASE, { step: 'next' })).toMatchObject({ step: 'next' });
    expect(onbFunnelProperties('onb_published', BASE, { by: 'builder' })).toMatchObject({ by: 'builder' });
  });

  it('no property can carry free text, a website or an email, whatever the caller hands it', () => {
    for (const event of Object.keys(ONB_FUNNEL_SCHEMA) as OnbFunnelEvent[]) {
      const keys = [...Object.keys(ONB_FUNNEL_SCHEMA[event]), 'website', 'email', 'text', 'name', 'form_name', 'url', 'business'];
      for (const poison of POISON) {
        const extra = Object.fromEntries(keys.map((k) => [k, poison]));
        const base = { device: poison, locale: poison, path: poison, useCase: poison, staff: poison } as unknown as OnbFunnelBase;
        for (const props of [onbFunnelProperties(event, base, extra), onbFunnelProperties(event, BASE, extra)]) {
          assertClosed(props);
          expect(Object.values(props)).not.toContain(poison);
          for (const k of ['website', 'email', 'text', 'name', 'form_name', 'url', 'business']) expect(props).not.toHaveProperty(k);
        }
      }
    }
  });

  it('a count is a whole number in range, never a string or a long number', () => {
    expect(onbFunnelProperties('onb_questions_approved', BASE, { count: '5', own: 1.5 })).not.toHaveProperty('count');
    expect(onbFunnelProperties('onb_questions_approved', BASE, { count: 5, own: 1.5 })).not.toHaveProperty('own');
    expect(onbFunnelProperties('onb_questions_approved', BASE, { count: 31_234_567_890 })).not.toHaveProperty('count');
  });
});

describe('once per journey', () => {
  beforeEach(() => window.localStorage.clear());

  it('the first claim wins; a reload (a new read of the storage) claims nothing again', () => {
    expect(claimOnbFunnelEvent('acc_1', 100, 'onb_form_ready')).toBe(true);
    expect(claimOnbFunnelEvent('acc_1', 100, 'onb_form_ready')).toBe(false);
    expect(claimOnbFunnelEvent('acc_1', 100, 'onb_published')).toBe(true);
    expect(JSON.parse(window.localStorage.getItem(onbFunnelKey('acc_1'))!)).toEqual({ journey: 100, sent: ['onb_form_ready', 'onb_published'] });
  });

  it('another workspace, or another journey of the same one, starts over', () => {
    expect(claimOnbFunnelEvent('acc_1', 100, 'onb_form_ready')).toBe(true);
    expect(claimOnbFunnelEvent('acc_2', 100, 'onb_form_ready')).toBe(true);
    expect(claimOnbFunnelEvent('acc_1', 200, 'onb_form_ready')).toBe(true);
    expect(claimOnbFunnelEvent('acc_1', 200, 'onb_form_ready')).toBe(false);
  });

  it('a key that never collides with the script, which the shell listens to', () => {
    expect(onbFunnelKey('acc_1').startsWith('dapti:script:')).toBe(false);
  });

  it('storage that cannot be read reports anyway: an event lost is worse than one sent twice', () => {
    window.localStorage.setItem(onbFunnelKey('acc_1'), '{not json');
    expect(claimOnbFunnelEvent('acc_1', 100, 'onb_form_ready')).toBe(true);
    expect(claimOnbFunnelEvent('acc_1', 100, 'onb_form_ready', null)).toBe(true);
  });
});
