import type { OnboardingUseCase } from '@quill/types';
import type { Me } from '@/lib/admin-api';
import { companyDomain } from './company-domain';
import type { RecursosArrival } from './script-recursos';

/**
 * The script someone arriving from the wizard gets (`useDaptiScript`'s
 * `arrival`), decided on the server. It starts from what is known of them: the
 * domain of a company email, for the website field, and what they wrote in
 * the wizard (read here, never from the address). Someone with a form live
 * needs no help with their first one: no general script, and a guide's comes
 * without the offer to build a form.
 */
export function onboardingArrival({
  me,
  useCase,
  recursos,
  hasLiveForm,
}: {
  me: Pick<Me, 'email' | 'onboardingAbout'>;
  useCase: OnboardingUseCase | null;
  recursos: RecursosArrival | null;
  hasLiveForm: boolean;
}) {
  const known = { domain: companyDomain(me.email), about: me.onboardingAbout ?? null };
  if (recursos) return { flow: 'recursos' as const, useCase: recursos.useCase, recursos: { ...recursos, noOffer: hasLiveForm }, ...known };
  return useCase && !hasLiveForm ? { flow: 'general' as const, useCase, ...known } : null;
}
