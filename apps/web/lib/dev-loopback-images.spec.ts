import { describe, expect, it } from 'vitest';
import { parseRichText } from '@quill/engine';
import { displayImages, storedImageSrc } from './dev-loopback-images';

const OWN = 'forms.example.org/img/0b6f1c4e-8d2a-4c1e-9f3b-2a7d5e6c8b90.png';

describe('displayImages', () => {
  const md = '![a](http://localhost:3200/q1.jpg)\n\n- ![b](http://example.com/x.png)';

  it('puts loopback images back on http in development', () => {
    const blocks = displayImages(parseRichText(md), true);
    expect(blocks[0]).toEqual({ type: 'image', src: 'http://localhost:3200/q1.jpg', alt: 'a' });
    // Any other host stays upgraded.
    expect(JSON.stringify(blocks[1])).toContain('https://example.com/x.png');
  });

  it('keeps loopback images upgraded outside development', () => {
    const blocks = displayImages(parseRichText(md), false);
    expect(blocks[0]).toEqual({ type: 'image', src: 'https://localhost:3200/q1.jpg', alt: 'a' });
  });

  it("draws the deployment's own uploads scheme-relative, so an http-only self-host still loads them", () => {
    for (const dev of [true, false]) {
      const blocks = displayImages(
        parseRichText(`![shot](http://${OWN})\n\nsee ![i](https://${OWN})`),
        dev,
      );
      expect(blocks[0]).toEqual({ type: 'image', src: `//${OWN}`, alt: 'shot' });
      expect(JSON.stringify(blocks[1])).toContain(`"//${OWN}"`);
    }
  });

  it('leaves anything that only resembles an upload on https', () => {
    for (const src of [
      'https://example.com/img/not-a-uuid.png',
      `https://${OWN}?x=1`,
      'https://example.com/img/0b6f1c4e-8d2a-4c1e-9f3b-2a7d5e6c8b90.svg',
    ]) {
      expect(displayImages(parseRichText(`![x](${src})`), false)[0]).toMatchObject({ src });
    }
  });
});

describe('storedImageSrc', () => {
  it('stores a scheme-relative image on https and leaves the rest alone', () => {
    expect(storedImageSrc(`//${OWN}`)).toBe(`https://${OWN}`);
    expect(storedImageSrc('http://localhost:3200/q1.jpg')).toBe('http://localhost:3200/q1.jpg');
  });
});
