/**
 * Where the chat's live preview should open after Dapti writes a form again:
 * the step that write added or changed, so the person sees it without walking
 * the form with Next.
 *
 * Pure on purpose (two configs in, a step key out): the preview reads the draft
 * after every write, and this decides what changed between the read on screen
 * and the fresh one without a DOM.
 */

/** The only part of a form config this reads: its steps, each with its key. */
interface StepsOnly {
  steps: readonly { key: string }[];
}

/** JSON with object keys sorted, so a reordered object is the same content. */
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const body = Object.keys(value as Record<string, unknown>)
      .sort()
      .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`);
    return `{${body.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * The key of the first step of `next` that is new or whose content changed, in
 * the order of `next.steps`.
 *
 *  - Only a step was removed: the step now at its index, or the last step when
 *    the removed one was last.
 *  - Only the order changed: the first step that sits somewhere else.
 *  - Nothing in `steps` changed (a colour, the cover, the theme, settings): null,
 *    so the preview stays where it was.
 */
export function changedStepKey(prev: StepsOnly, next: StepsOnly): string | null {
  const before = new Map(prev.steps.map((step) => [step.key, stableJson(step)]));
  for (const step of next.steps) {
    const was = before.get(step.key);
    if (was === undefined || was !== stableJson(step)) return step.key;
  }
  if (next.steps.length === 0) return null;

  const kept = new Set(next.steps.map((step) => step.key));
  const removedAt = prev.steps.findIndex((step) => !kept.has(step.key));
  if (removedAt >= 0) return next.steps[Math.min(removedAt, next.steps.length - 1)]!.key;

  const movedAt = next.steps.findIndex((step, i) => prev.steps[i]?.key !== step.key);
  return movedAt >= 0 ? next.steps[movedAt]!.key : null;
}
