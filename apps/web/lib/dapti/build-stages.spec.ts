import { describe, expect, it } from 'vitest';
import type { FormConfig } from '@quill/engine';
import { PREVIEW_COVER_KEY } from '../preview-cover';
import { buildScreen, buildWrites, builtAtOnce, isBuilt, stagesDone } from './build-stages';

const config = (c: Record<string, unknown>) => ({ version: 1, steps: [], ...c }) as unknown as FormConfig;
const steps = [
  { key: 'name', type: 'question' },
  { key: 'reveal', type: 'reveal' },
];
const cover = config({ cover: { enabled: true } });
const asked = config({ cover: { enabled: true }, steps });
const whole = config({ cover: { enabled: true }, steps, ending: { headline: 'Thanks' } });

describe('the stages of the build', () => {
  it('four saved drafts: cover, brand, questions, ending', () => {
    expect([stagesDone(null, 0), stagesDone(cover, 1), stagesDone(cover, 2), stagesDone(asked, 3), stagesDone(whole, 4)]).toEqual([0, 1, 2, 3, 4]);
  });

  it('with the preview closed, the writes that finished count them', () => {
    expect([0, 1, 2, 3, 4, 5].map((n) => stagesDone(null, n))).toEqual([0, 1, 2, 3, 4, 4]);
  });

  it('opens the cover, the cover with its brand, the first question, then the reveal', () => {
    expect([cover, cover, asked, whole].map(buildScreen)).toEqual([PREVIEW_COVER_KEY, PREVIEW_COVER_KEY, 'name', 'reveal']);
    expect(buildScreen(config({ steps: steps.slice(0, 1), ending: {} }))).toBe('name');
  });

  it('is built with its questions and its ending, not with one of them', () => {
    expect([cover, asked, config({ ending: {} }), whole].map(isBuilt)).toEqual([false, false, false, true]);
  });

  it('a form that came whole in one write has no stages', () => {
    expect(builtAtOnce(whole, 1)).toBe(true);
    expect(builtAtOnce(cover, 1)).toBe(false);
    expect(builtAtOnce(null, 1)).toBe(false);
  });

  it('counts only the writes that left a draft', () => {
    const tool = (name: string, status: string) => ({ name, status });
    const tools = [tool('dforms_create_form', 'done'), tool('dforms_update_form', 'failed'), tool('dforms_update_form', 'done'), tool('dforms_get_form', 'done')];
    expect(buildWrites({ tools } as never)).toBe(2);
  });
});
