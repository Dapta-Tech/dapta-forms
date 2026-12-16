// @vitest-environment happy-dom
/**
 * "I'll finish later" while the menu is away: the shell's bar draws one, and
 * globals.css hides it when the onboarding script draws its own. On a phone's
 * Preview tab the chat's messages are `hidden`, the script's button with
 * them: the shell's must show then, or the screen has no way out.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');
/** The selectors of the rule that hides the shell's button. */
const rule = (() => {
  const found = css.match(/([^{}]*\[data-onboarding-exit-shell\][^{}]*)\{\s*display:\s*none;?\s*\}/);
  if (!found) throw new Error('No rule hides the shell\'s "finish later" in globals.css');
  return found[1]!.replace(/\/\*[\s\S]*?\*\//g, '').trim();
})();

const shellHidden = (body: string) => {
  document.body.innerHTML = `<header><button data-onboarding-exit-shell>later</button></header>${body}`;
  return document.querySelector('[data-onboarding-exit-shell]')!.matches(rule);
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe("the shell's \"finish later\"", () => {
  it('shows when the script draws none', () => {
    expect(shellHidden('<main></main>')).toBe(false);
  });

  it("gives its place to the script's button in sight", () => {
    expect(shellHidden('<section><div><button data-onboarding-exit>later</button></div></section>')).toBe(true);
  });

  it("shows on the Preview tab, where the script's button is hidden with the chat", () => {
    expect(shellHidden('<section data-collapsed><div hidden><button data-onboarding-exit>later</button></div></section>')).toBe(false);
  });
});
