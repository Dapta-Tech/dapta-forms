/**
 * Whether the workspace has made no form of its own yet: the Dapti events'
 * `first_form`. The onboarding demo draft does not count. It is built by code
 * when the wizard ends on Dapti, so it exists before the person has made
 * anything, and counting it would mark the whole new cohort `first_form:false`.
 *
 * `demoFormId` is `Me.onboardingDemoFormId` (the API's record of the demo),
 * or, from an API older than that field, the `demo=` id the wizard landed with.
 */
export function hasNoOwnForm(forms: ReadonlyArray<{ id: string }>, demoFormId: string | null | undefined): boolean {
  return forms.every((form) => demoFormId != null && form.id === demoFormId);
}
