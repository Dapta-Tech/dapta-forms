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
  for (const token of cls.split(/\s+/)) {
    if (!token.startsWith(prefix)) continue;
    const m = token.slice(prefix.length).match(/^(?:\[(\d+)px\]|(\d+))$/);
    if (m) return m[1] ? Number(m[1]) : Number(m[2]) * 4;
  }
  return null;
};

it('matches class prefixes literally, including backslashes and regex metacharacters', () => {
  expect(px('md:top-8 md\\:top-3', 'md\\:top-')).toBe(12);
  expect(px('aab:top-8 a+b:top-[9px]', 'a+b:top-')).toBe(9);
  expect(px('md:top-8 top-4x', 'top-')).toBeNull();
});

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
