import type { OnboardingUseCase } from '@quill/types';
import type { Me } from '@/lib/admin-api';
import { countryFromTimezone } from '@/lib/timezones';
import { companyDomain } from './company-domain';
import type { RecursosArrival } from './script-recursos';

/**
 * The script someone arriving from the wizard gets (`useDaptiScript`'s
 * `arrival`), decided on the server. It starts from what is known of them: the
 * domain of a company email, for the website field, and what they wrote in
 * the wizard (read here, never from the address). Someone with a form live
 * needs no help with their first one: no general script, and a guide's comes
 * without the offer to build a form. Nor does a guide reopened once this
 * person said "No, thanks" to that offer (on any device). A guided onboarding
 * left with "Lo termino después" keeps the offer: Dapti offers after the guide.
 */
export function onboardingArrival({
  me,
  useCase,
  recursos,
  hasLiveForm,
}: {
  me: Partial<Pick<Me, 'timezone'>> & Pick<Me, 'email' | 'onboardingAbout' | 'onboardingSetup' | 'guidedOnboardingEnded' | 'guideOfferDeclined'>;
  useCase: OnboardingUseCase | null;
  recursos: RecursosArrival | null;
  hasLiveForm: boolean;
}) {
  const crm = me.onboardingSetup?.crm;
  // Their own phone first; without one, where their clock says they are.
  const phoneCountry = me.onboardingSetup?.phoneCountry ?? countryFromTimezone(me.timezone ?? null);
  const known = {
    domain: companyDomain(me.email),
    about: me.onboardingAbout ?? null,
    ...(crm ? { crm } : {}),
    ...(phoneCountry ? { phoneCountry } : {}),
  };
  if (recursos) return { flow: 'recursos' as const, useCase: recursos.useCase, recursos: { ...recursos, noOffer: hasLiveForm || !!me.guideOfferDeclined }, ...known };
  return useCase && !hasLiveForm ? { flow: 'general' as const, useCase, ...known } : null;
}
