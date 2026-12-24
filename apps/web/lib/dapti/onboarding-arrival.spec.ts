import { describe, expect, it } from 'vitest';
import { onboardingArrival } from './onboarding-arrival';
import type { RecursosArrival } from './script-recursos';

const me = { email: 'ana@acme.co', onboardingAbout: { purpose: 'agendar visitas', industry: 'Salud' } };
const guide = { useCase: 'leads', offer: 'leads' } as unknown as RecursosArrival;

describe('onboardingArrival', () => {
  it('starts the general script with the domain of a company email and what they wrote', () => {
    expect(onboardingArrival({ me, useCase: 'leads', recursos: null, hasLiveForm: false })).toEqual({
      flow: 'general',
      useCase: 'leads',
      domain: 'acme.co',
      about: { purpose: 'agendar visitas', industry: 'Salud' },
    });
  });

  it('a Gmail fills no domain, and an API that keeps nothing of the wizard leaves it out', () => {
    expect(onboardingArrival({ me: { email: 'ana@gmail.com' }, useCase: 'other', recursos: null, hasLiveForm: false })).toEqual({
      flow: 'general',
      useCase: 'other',
      domain: null,
      about: null,
    });
  });

  it('with a form live there is no general script; a guide keeps its script, without the offer', () => {
    expect(onboardingArrival({ me, useCase: 'leads', recursos: null, hasLiveForm: true })).toBeNull();
    expect(onboardingArrival({ me, useCase: null, recursos: guide, hasLiveForm: true })).toMatchObject({ flow: 'recursos', recursos: { noOffer: true } });
    expect(onboardingArrival({ me, useCase: null, recursos: guide, hasLiveForm: false })).toMatchObject({ recursos: { noOffer: false } });
  });

  it('a guide reopened after its guided onboarding was left for later still comes with the offer', () => {
    const later = { ...me, guidedOnboardingEnded: true, guideOfferDeclined: false };
    expect(onboardingArrival({ me: later, useCase: null, recursos: guide, hasLiveForm: false })).toMatchObject({ flow: 'recursos', recursos: { noOffer: false } });
    // An older API, without the field: not declined.
    expect(onboardingArrival({ me: { ...me, guidedOnboardingEnded: true }, useCase: null, recursos: guide, hasLiveForm: false })).toMatchObject({ recursos: { noOffer: false } });
  });

  it('a guide reopened after a "No, thanks" to its offer (on any device) comes without the offer', () => {
    const declined = { ...me, guidedOnboardingEnded: true, guideOfferDeclined: true };
    expect(onboardingArrival({ me: declined, useCase: null, recursos: guide, hasLiveForm: false })).toMatchObject({ flow: 'recursos', recursos: { noOffer: true } });
  });

  it('with a form live a guide makes no offer, whatever came before', () => {
    const later = { ...me, guidedOnboardingEnded: true, guideOfferDeclined: false };
    expect(onboardingArrival({ me: later, useCase: null, recursos: guide, hasLiveForm: true })).toMatchObject({ flow: 'recursos', recursos: { noOffer: true } });
  });

  it('no script without a use case', () => {
    expect(onboardingArrival({ me, useCase: null, recursos: null, hasLiveForm: false })).toBeNull();
  });
});

describe('what the first form is built with', () => {
  const arrive = (extra: object) => onboardingArrival({ me: { ...me, ...extra } as never, useCase: 'leads', recursos: null, hasLiveForm: false });

  it('carries the CRM and the country of their phone', () => {
    expect(arrive({ onboardingSetup: { crm: 'hubspot', phoneCountry: 'CO' }, timezone: 'America/Mexico_City' })).toMatchObject({ crm: 'hubspot', phoneCountry: 'CO' });
  });

  it('with no phone given, the country of their time zone; with neither, nothing', () => {
    expect(arrive({ timezone: 'America/Bogota' })).toMatchObject({ phoneCountry: 'CO' });
    expect(arrive({ timezone: null })).not.toHaveProperty('phoneCountry');
  });
});
