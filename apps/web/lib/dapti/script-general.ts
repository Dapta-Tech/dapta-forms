import type { DaptiOnboardingFlow } from './onboarding-context';
import type { DaptiScriptDefinition } from './script';
import { FORM_STEPS } from './script-form';
import { RECURSOS_SCRIPT } from './script-recursos';

/** The general onboarding script: for the person who finished the wizard with "Create my form" where the home has the chat with Dapti. */
export const GENERAL_SCRIPT: DaptiScriptDefinition = { flow: 'general', steps: FORM_STEPS };

/** Every script the home knows, by flow (`recursos`: the resource hub's, `script-recursos.ts`). */
export const DAPTI_SCRIPTS: Readonly<Record<DaptiOnboardingFlow, DaptiScriptDefinition>> = {
  general: GENERAL_SCRIPT,
  recursos: RECURSOS_SCRIPT,
};
