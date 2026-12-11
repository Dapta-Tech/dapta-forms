import { describe, expect, it } from 'vitest';
import { nextScriptLine, scriptTypingMs, SCRIPT_TYPING_MAX_MS, SCRIPT_TYPING_MIN_MS } from './script-typing';

describe('the dots before a scripted message', () => {
  it('last longer for a longer message, between 600 and 1200 ms', () => {
    expect(scriptTypingMs(0)).toBe(SCRIPT_TYPING_MIN_MS);
    expect(scriptTypingMs(40)).toBeGreaterThan(scriptTypingMs(10));
    expect(scriptTypingMs(5000)).toBe(SCRIPT_TYPING_MAX_MS);
    expect(SCRIPT_TYPING_MIN_MS).toBe(600);
    expect(SCRIPT_TYPING_MAX_MS).toBe(1200);
  });

  it.each([-5, Number.NaN, Number.POSITIVE_INFINITY])('never go out of bounds for %s', (n) => {
    const ms = scriptTypingMs(n);
    expect(ms).toBeGreaterThanOrEqual(SCRIPT_TYPING_MIN_MS);
    expect(ms).toBeLessThanOrEqual(SCRIPT_TYPING_MAX_MS);
  });

  it('are for the first message not shown yet, in order', () => {
    const lines = [
      { key: 'a', length: 1 },
      { key: 'b', length: 1 },
      { key: 'c', length: 1 },
    ];
    expect(nextScriptLine(lines, new Set())?.key).toBe('a');
    expect(nextScriptLine(lines, new Set(['a']))?.key).toBe('b');
    expect(nextScriptLine(lines, new Set(['a', 'b', 'c']))).toBeNull();
  });
});
