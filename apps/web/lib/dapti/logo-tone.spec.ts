import { describe, expect, it } from 'vitest';
import { toneFromUrl, toneOfPixels } from './logo-tone';

/** `n` pixels of one RGBA color. */
const px = (n: number, rgba: [number, number, number, number]) => Array.from({ length: n }, () => rgba).flat();

describe('toneOfPixels', () => {
  it('a white logo on transparent (dapta.ai: ~64% transparent, ink at 0.92) is light', () => {
    expect(toneOfPixels([...px(64, [0, 0, 0, 0]), ...px(36, [240, 240, 240, 255])])).toBe('light');
  });

  it('a black or colored logo on transparent is dark', () => {
    expect(toneOfPixels([...px(60, [0, 0, 0, 0]), ...px(40, [20, 20, 20, 255])])).toBe('dark');
    expect(toneOfPixels([...px(60, [0, 0, 0, 0]), ...px(40, [61, 220, 132, 255])])).toBe('dark');
  });

  it('weighs ink by its alpha: a faint white halo does not make a black logo light', () => {
    expect(toneOfPixels([...px(50, [0, 0, 0, 0]), ...px(30, [0, 0, 0, 255]), ...px(20, [255, 255, 255, 40])])).toBe('dark');
  });

  it('says nothing of an image with its own background, or of one with no ink', () => {
    expect(toneOfPixels(px(100, [255, 255, 255, 255]))).toBeNull();
    expect(toneOfPixels(px(100, [0, 0, 0, 0]))).toBeNull();
    expect(toneOfPixels([])).toBeNull();
  });
});

describe('toneFromUrl', () => {
  it('reads the light words of the file name, in English and Spanish', () => {
    for (const url of [
      'https://acme.co/logo-white.png',
      'https://acme.co/img/Logo_Blanco.svg?v=2',
      'https://acme.co/brand/acme-negative.svg',
      'https://acme.co/a/logo%20light.png',
      'https://acme.co/logo-inverse.png',
    ]) {
      expect(toneFromUrl(url), url).toBe('light');
    }
  });

  it('reads the dark words, and nothing in a name that says neither', () => {
    expect(toneFromUrl('https://acme.co/logo-black.png')).toBe('dark');
    expect(toneFromUrl('https://acme.co/logo_negro.svg')).toBe('dark');
    expect(toneFromUrl('https://acme.co/wp-content/uploads/2024/12/dapta_logo.png')).toBeNull();
    // A word inside another one is not the word.
    expect(toneFromUrl('https://acme.co/whitepaper-logo.png')).toBeNull();
  });

  it('never reads the host, the folders or the query, nor an inline image', () => {
    expect(toneFromUrl('https://light.example/logo.png')).toBeNull();
    expect(toneFromUrl('https://acme.co/white/logo.png')).toBeNull();
    expect(toneFromUrl('https://acme.co/logo.png?theme=white')).toBeNull();
    expect(toneFromUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeNull();
    expect(toneFromUrl(null)).toBeNull();
  });
});
