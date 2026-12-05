import { describe, expect, it } from 'vitest';
import type { FormConfig } from '@quill/engine';
import { designChangeCount, designDiff } from './publish-preview';

function config(branding: FormConfig['branding'] = {}, extra: Partial<FormConfig> = {}): FormConfig {
  return { version: 1, branding, steps: [{ key: 'q1', type: 'text', question: 'Hola' }], ...extra } as FormConfig;
}

describe('designDiff', () => {
  it('has a row for the color, the font and the logo, each only when it changes', () => {
    const live = config({ primaryColor: '#ef4444', fontFamily: 'manrope' });
    expect(designDiff(live, config({ primaryColor: '#7c3aed', fontFamily: 'manrope' }))).toEqual({
      color: { from: '#ef4444', to: '#7c3aed' },
      font: null,
      logo: null,
      others: 0,
    });
    expect(designDiff(live, config({ primaryColor: '#EF4444 ', fontFamily: 'playfair' }))).toEqual({
      color: null,
      font: { from: { font: 'manrope', customName: null }, to: { font: 'playfair', customName: null } },
      logo: null,
      others: 0,
    });
  });

  it('names a custom face, reads the logo of the cover too, and counts the rest', () => {
    const live = config({ fontFamily: 'figtree' }, { cover: { enabled: true, logo: 'https://cdn.example.com/a.png' } } as Partial<FormConfig>);
    const draft = config(
      { fontFamily: 'custom', customFont: { name: 'Brand Sans', url: 'https://cdn.example.com/b.woff2' }, radius: 'sharp' },
      { cover: { enabled: true, logo: 'https://cdn.example.com/b.png' } } as Partial<FormConfig>,
    );
    const diff = designDiff(live, draft);
    expect(diff.font!.to).toEqual({ font: 'custom', customName: 'Brand Sans' });
    expect(diff.logo).toEqual({ from: 'https://cdn.example.com/a.png', to: 'https://cdn.example.com/b.png' });
    expect(diff.color).toBeNull();
    expect(diff.others).toBe(1);
    // The rows and the rest add up to the count the card always said.
    expect(designChangeCount(live, draft)).toBe(3);
  });

  it('says a color the live form never set is absent, and nothing changes when nothing does', () => {
    expect(designDiff(config(), config({ primaryColor: '#3DDC84' })).color).toEqual({ from: null, to: '#3DDC84' });
    expect(designDiff(config({ primaryColor: '#3DDC84' }), config({ primaryColor: '#3ddc84' }))).toEqual({ color: null, font: null, logo: null, others: 0 });
  });
});
