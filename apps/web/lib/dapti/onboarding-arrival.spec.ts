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

  it('a guide reopened after its guided onboarding ended (a "No, thanks", on any device) comes without the offer', () => {
    const ended = { ...me, guidedOnboardingEnded: true };
    expect(onboardingArrival({ me: ended, useCase: null, recursos: guide, hasLiveForm: false })).toMatchObject({ flow: 'recursos', recursos: { noOffer: true } });
    expect(onboardingArrival({ me: { ...me, guidedOnboardingEnded: false }, useCase: null, recursos: guide, hasLiveForm: false })).toMatchObject({ recursos: { noOffer: false } });
  });

  it('no script without a use case', () => {
    expect(onboardingArrival({ me, useCase: null, recursos: null, hasLiveForm: false })).toBeNull();
  });
});
