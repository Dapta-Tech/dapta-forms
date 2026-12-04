import { describe, expect, it, vi } from 'vitest';
import type { FormBranding } from '@quill/engine';

// `next/font/google` resolves at build time and has no runtime in vitest.
vi.mock('next/font/google', () => {
  const font = () => ({ className: 'font', variable: '--font', style: { fontFamily: 'font' } });
  return {
    DM_Sans: font,
    Figtree: font,
    Fraunces: font,
    Hanken_Grotesk: font,
    JetBrains_Mono: font,
    Inter: font,
    Manrope: font,
    Playfair_Display: font,
    Poppins: font,
    Space_Grotesk: font,
    Work_Sans: font,
  };
});

import { cssImageUrl, formDesignProps } from './form-design';

const vars = (branding: FormBranding) => formDesignProps(branding).style as Record<string, string>;

describe('formDesignProps: button text color', () => {
  const base: FormBranding = { primaryColor: '#009DFF', background: '#ffffff' };

  it('without buttonTextColor the style has no --pf-btn-text and is unchanged', () => {
    const style = vars(base);
    expect('--pf-btn-text' in style).toBe(false);
    expect(vars({ ...base, buttonTextColor: null })).toEqual(style);
  });

  it('an absent buttonStyle resolves to solid and takes the color', () => {
    expect(vars({ ...base, buttonTextColor: '#ffffff' })['--pf-btn-text']).toBe('#ffffff');
  });

  it('outline and soft ignore it', () => {
    expect('--pf-btn-text' in vars({ ...base, buttonStyle: 'outline', buttonTextColor: '#ffffff' })).toBe(false);
    expect('--pf-btn-text' in vars({ ...base, buttonStyle: 'soft', buttonTextColor: '#ffffff' })).toBe(false);
  });

  it('a blank value counts as absent', () => {
    expect('--pf-btn-text' in vars({ ...base, buttonTextColor: '   ' })).toBe(false);
  });
});

describe('formDesignProps: background image url() token', () => {
  const bg = (backgroundImage: string) =>
    vars({ backgroundStyle: 'image', backgroundImage })['--pf-bg-image'];

  it('never loads http: a character the token cannot hold is encoded, not deleted', () => {
    // Deleting the quote, backslash or paren would join `http:` back together
    // after resolveDesign already decided the URL was not http.
    for (const raw of ['h"ttp://x.test/a.jpg', 'h\\ttp://x.test/a.jpg', 'ht)tp://x.test/a.jpg', 'http\\://x.test/a.jpg']) {
      expect(bg(raw)).not.toMatch(/url\("http:/i);
    }
    expect(bg('h"ttp://x.test/a.jpg')).toBe('url("h%22ttp://x.test/a.jpg")');
  });

  it('never loads http behind a leading control character', () => {
    // Upgraded by resolveDesign, then the control character is encoded.
    expect(bg('\u0001http://x.test/a.jpg')).toBe('url("%01https://x.test/a.jpg")');
  });

  it('leaves an ordinary https URL byte for byte', () => {
    expect(bg('https://x.test/a.jpg?w=1&h=2')).toBe('url("https://x.test/a.jpg?w=1&h=2")');
  });

  it('cssImageUrl encodes quotes, backslashes, parens and control characters', () => {
    expect(cssImageUrl('a"b\\c)d\ne')).toBe('url("a%22b%5Cc%29d%0Ae")');
  });
});
