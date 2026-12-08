import { describe, expect, it } from 'vitest';
import { publicLinkOf } from './public-link';

const ORIGIN = 'https://forms.example.com';

describe('publicLinkOf', () => {
  it('reads a public form or page of this app, absolute or as a path', () => {
    expect(publicLinkOf('https://forms.example.com/acme/f/qa-evento', ORIGIN)).toEqual({
      kind: 'form',
      slug: 'qa-evento',
      url: 'https://forms.example.com/acme/f/qa-evento',
    });
    expect(publicLinkOf('/acme/p/links', ORIGIN)).toEqual({ kind: 'page', slug: 'links', url: 'https://forms.example.com/acme/p/links' });
    expect(publicLinkOf('/acme/f/caf%C3%A9/', ORIGIN)?.slug).toBe('café');
  });

  it('leaves every other link alone', () => {
    for (const href of [
      'https://other.example.com/acme/f/qa',
      '/admin/forms/frm_1/edit',
      '/acme/f/qa/extra',
      '/acme/x/qa',
      'https://forms.example.com/acme/f/',
    ]) {
      expect(publicLinkOf(href, ORIGIN)).toBeNull();
    }
    expect(publicLinkOf('/acme/f/qa', null)).toBeNull();
  });
});
