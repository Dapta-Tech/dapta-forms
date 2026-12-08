import { describe, expect, it } from 'vitest';
import { disambiguate, sameNameKey } from './workspace-names';

const row = (key: string, name: string, code: string | null, memberCount: number) => ({
  key,
  name,
  code,
  memberCount,
});

describe('sameNameKey', () => {
  it('ignores case, accents and surrounding spaces', () => {
    expect(sameNameKey('  Dápta ')).toBe('dapta');
    expect(sameNameKey('DAPTA')).toBe(sameNameKey('dapta'));
    expect(sameNameKey('Diseño')).toBe('diseno');
  });
});

describe('disambiguate', () => {
  it('gives two rows with the same name different second lines (link code first)', () => {
    const lines = disambiguate([
      row('a', 'dapta', 'dapta', 12),
      row('b', 'dapta', 'dapta-2', 3),
      row('c', 'Acme', 'acme', 1),
    ]);
    expect(lines.get('a')).toEqual({ kind: 'code', code: 'dapta' });
    expect(lines.get('b')).toEqual({ kind: 'code', code: 'dapta-2' });
    expect(lines.get('a')).not.toEqual(lines.get('b'));
  });

  it('leaves rows with a unique name alone', () => {
    const lines = disambiguate([row('a', 'dapta', 'dapta', 12), row('c', 'Acme', 'acme', 1)]);
    expect(lines.size).toBe(0);
  });

  it('compares names without case and accents', () => {
    const lines = disambiguate([row('a', 'Dapta', 'x1', 2), row('b', ' dápta', 'x2', 2)]);
    expect(lines.get('a')).toEqual({ kind: 'code', code: 'x1' });
    expect(lines.get('b')).toEqual({ kind: 'code', code: 'x2' });
  });

  it('falls back to the member count when a row has no link code', () => {
    const lines = disambiguate([row('a', 'dapta', 'dapta', 12), row('w', 'dapta', null, 1)]);
    expect(lines.get('a')).toEqual({ kind: 'code', code: 'dapta' });
    expect(lines.get('w')).toEqual({ kind: 'members', count: 1 });
  });

  it('treats an empty link code as none', () => {
    const lines = disambiguate([row('a', 'dapta', '', 4), row('b', 'dapta', '  ', 5)]);
    expect(lines.get('a')).toEqual({ kind: 'members', count: 4 });
    expect(lines.get('b')).toEqual({ kind: 'members', count: 5 });
  });

  it('returns nothing for an empty list', () => {
    expect(disambiguate([]).size).toBe(0);
  });
});
