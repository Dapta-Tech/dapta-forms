/**
 * A guide's side column (contents, "Do it") is sticky at the top of the page.
 * While the onboarding holds the menu, the shell's bar is sticky there too
 * (`data-onboarding-bar`, admin-shell.tsx), and on a desktop it covered the
 * column's first lines once the page scrolled. The column sits below it then.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const page = readFileSync(join(__dirname, 'page.tsx'), 'utf8');
const shell = readFileSync(join(__dirname, '../../../../components/admin-shell.tsx'), 'utf8');

const px = (cls: string, prefix: string) => {
  const m = cls.match(new RegExp(`(?:^|\\s)${prefix.replace(/[[\]().*&]/g, '\\$&')}(?:\\[(\\d+)px\\]|(\\d+))(?:\\s|$)`));
  if (!m) return null;
  return m[1] ? Number(m[1]) : Number(m[2]) * 4;
};

describe("a guide's side column", () => {
  const sticky = page.match(/<aside[^>]*>[\s\S]*?<div className="([^"]*\bsticky\b[^"]*)"/)?.[1];
  const barHeight = Number(shell.match(/menuHeld \? '[^']*\bmd:h-\[(\d+)px\]/)?.[1]);

  it('is found, and so is the height of the onboarding bar', () => {
    expect(sticky).toBeTruthy();
    expect(barHeight).toBeGreaterThan(0);
  });

  it('keeps its usual gap below the onboarding bar', () => {
    const usual = px(sticky!, 'top-')!;
    const underBar = px(sticky!, '[html:has([data-onboarding-bar])_&]:top-');
    expect(usual).toBeGreaterThan(0);
    expect(underBar).toBe(barHeight + usual);
  });
});
