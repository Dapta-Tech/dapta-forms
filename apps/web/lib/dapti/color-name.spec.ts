import { describe, expect, it } from 'vitest';
import { getMessages } from '@quill/shared';
import { colorNameKey, type ColorNameKey } from './color-name';

describe('colorNameKey', () => {
  it.each<[string, ColorNameKey]>([
    ['#ef4444', 'red'],
    ['#dc2626', 'red'],
    ['#f97316', 'orange'],
    ['#f59e0b', 'orange'],
    ['#eab308', 'yellow'],
    ['#3DDC84', 'green'],
    ['#16a34a', 'green'],
    ['#14b8a6', 'teal'],
    ['#06b6d4', 'teal'],
    ['#2563eb', 'blue'],
    ['#0ea5e9', 'blue'],
    ['#7c3aed', 'purple'],
    ['#8b5cf6', 'purple'],
    ['#ec4899', 'pink'],
    ['#78350f', 'brown'],
    ['#000000', 'black'],
    ['#0a0c0e', 'black'],
    ['#ffffff', 'white'],
    ['#f8fafc', 'white'],
    ['#6b7280', 'gray'],
  ])('names %s %s', (hex, name) => {
    expect(colorNameKey(hex)).toBe(name);
  });

  it('reads the short form and any case', () => {
    expect(colorNameKey('#F00')).toBe('red');
    expect(colorNameKey('7C3AED')).toBe('purple');
  });

  it('has no name for what is not a hex', () => {
    expect(colorNameKey('rebeccapurple')).toBeNull();
    expect(colorNameKey('rgb(255, 0, 0)')).toBeNull();
    expect(colorNameKey('hsl(68 76% 61%)')).toBeNull();
    expect(colorNameKey('')).toBeNull();
    expect(colorNameKey(null)).toBeNull();
  });

  it('has a word for every name in both languages', () => {
    for (const locale of ['en', 'es'] as const) {
      const names = getMessages(locale).admin.home.dapti.renders.colorNames;
      for (const key of ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'brown', 'black', 'white', 'gray'] as const) {
        expect(names[key]).toMatch(/^\p{Ll}/u);
      }
    }
  });
});
