import type { FormConfig } from '@quill/engine';
import { PREVIEW_COVER_KEY } from '../preview-cover';
import type { DaptiChatMessage } from './chat-state';
import { leavesForm } from './preview-sync';

/**
 * The stages of the onboarding's build: Dapti saves the form in four drafts
 * (contract shared with its dForms skill), and each one shows in the preview
 * as it is saved. Read from the draft the preview drew and, when the preview
 * is closed and reads nothing, from how many writes finished.
 */

export const BUILD_STAGES = ['cover', 'brand', 'questions', 'ending'] as const;
export type BuildStage = (typeof BUILD_STAGES)[number];

/** The writes of an answer that left a draft of the form. */
export function buildWrites(message: Pick<DaptiChatMessage, 'tools'>): number {
  return message.tools.filter((tool) => tool.status === 'done' && leavesForm(tool.name)).length;
}

const hasEnding = (config: FormConfig) => config.ending != null;

/** The form has all of it: its questions and its ending. */
export function isBuilt(config: FormConfig): boolean {
  return config.steps.length > 0 && hasEnding(config);
}

/** How many of the stages are done, in order. */
export function stagesDone(config: FormConfig | null, writes: number): number {
  if (config && isBuilt(config)) return 4;
  if (writes >= 4) return 4;
  if (config?.steps.length) return 3;
  return config ? Math.min(Math.max(writes, 1), 3) : Math.min(writes, 4);
}

/** The whole form came in one write (an older skill): there are no stages to tell apart. */
export function builtAtOnce(config: FormConfig | null, writes: number): boolean {
  return writes === 1 && !!config && config.steps.length > 0;
}

/**
 * Once the build is over, the preview goes back to where the form starts (the
 * cover, or the first question without one): the screen anyone who opens the
 * link meets first, never the last one the build showed. After this long, so
 * the ending was on screen first.
 */
export const BUILT_SCREEN = PREVIEW_COVER_KEY;
export const BUILT_PAUSE_MS = 1500;

/** The screen the preview opens on what was just saved: the cover, the first question, then the reveal. */
export function buildScreen(config: FormConfig): string | null {
  if (!config.steps.length) return PREVIEW_COVER_KEY;
  const reveal = hasEnding(config) ? config.steps.find((s) => s.type === 'reveal') : undefined;
  return (reveal ?? config.steps[0]!).key;
}
