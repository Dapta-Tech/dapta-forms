import type { DaptiScriptData, DaptiScriptStep } from './script';

/**
 * The demo's steps of the onboarding script, shared by every script that can
 * open on a demo form (`script-general.ts`, `script-recursos.ts`):
 *
 *  1. `demo`: Dapti "building" the form, naming what it has one by one as read
 *     from its config (demo-build). No model: the form already exists.
 *  2. `tour`: "Here is the form I built for you", a walk through it in the
 *     preview, then the engine's three buttons (demo-tour):
 *      - "Adapt it to my business": the website and brand steps (skipped when
 *        the website is known), then the first turn, which edits the demo;
 *      - "Change the questions": a turn that asks Dapti, about the demo;
 *      - "Publish as is": published by the page, then the next steps.
 *
 * Every step is drawn by the page: only the turns that send a message reach
 * Dapti and count against the free messages.
 */
export const DEMO_STEPS: readonly DaptiScriptStep[] = [
  { id: 'demo', block: 'demo-build', place: 'before', next: () => 'tour' },
  { id: 'tour', block: 'demo-tour', place: 'before', next: tourNext },
];

/** Where the demo's buttons go. */
export function tourNext(d: DaptiScriptData): string | null {
  switch (d.demoAction) {
    case 'publish':
      return 'next';
    case 'change':
      return 'build';
    case 'adapt':
      // A website already known (or already declined) is not asked again; its brand is read if it never was.
      if (d.website === undefined) return 'website';
      return d.website && d.brand === undefined ? 'brand' : 'build';
    default:
      return null;
  }
}

/**
 * After the first turn: the next steps for the form it built or adapted. A
 * turn that only asked Dapti what to change ends the script there: the
 * conversation goes on with Dapti's question.
 */
export function buildNext(d: DaptiScriptData): string | null {
  return d.formId && d.demoAction !== 'change' ? 'next' : null;
}
