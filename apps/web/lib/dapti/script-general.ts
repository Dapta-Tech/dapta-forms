import type { DaptiOnboardingFlow } from './onboarding-context';
import type { DaptiScriptDefinition } from './script';
import { RECURSOS_SCRIPT } from './script-recursos';

/**
 * The general onboarding script: for the person who finished the wizard
 * with "Create my form" where the home has the chat with Dapti.
 *
 *  1. `website`: Dapti asks for their web (url-input, with "I have no web").
 *  2. `brand`: with a web, the page reads its brand (scan-progress) and shows
 *     the logo, colors and font; a read that fails goes on without a brand.
 *  3. `build`: the first turn to Dapti, with the contract's context. Dapti
 *     builds the draft; the steps it takes show as they come (build-progress)
 *     and the form opens in the preview.
 *  4. `next`: what to do with it, publishing first (next-steps).
 *
 * After that the conversation goes on freely, the context already in it.
 */
export const GENERAL_SCRIPT: DaptiScriptDefinition = {
  flow: 'general',
  steps: [
    { id: 'website', block: 'url-input', place: 'before', next: (d) => (d.website ? 'brand' : 'build') },
    { id: 'brand', block: 'scan-progress', place: 'before', next: () => 'build' },
    { id: 'build', block: 'build-progress', place: 'turn', next: (d) => (d.formId ? 'next' : null) },
    { id: 'next', block: 'next-steps', place: 'after', next: () => null },
  ],
};

/** Every script the home knows, by flow (`recursos`: the resource hub's, `script-recursos.ts`). */
export const DAPTI_SCRIPTS: Readonly<Record<DaptiOnboardingFlow, DaptiScriptDefinition>> = {
  general: GENERAL_SCRIPT,
  recursos: RECURSOS_SCRIPT,
};
