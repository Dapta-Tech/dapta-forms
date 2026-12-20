import { describe, expect, it } from 'vitest';
import { parseRichText } from '@quill/engine';
import { devLoopbackImages } from './dev-loopback-images';

describe('devLoopbackImages', () => {
  const md = '![a](http://localhost:3200/q1.jpg)\n\n- ![b](http://example.com/x.png)';

  it('puts loopback images back on http when enabled', () => {
    const blocks = devLoopbackImages(parseRichText(md), true);
    expect(blocks[0]).toEqual({ type: 'image', src: 'http://localhost:3200/q1.jpg', alt: 'a' });
    // Any other host stays upgraded.
    expect(JSON.stringify(blocks[1])).toContain('https://example.com/x.png');
  });

  it('changes nothing when disabled (production)', () => {
    const blocks = parseRichText(md);
    expect(devLoopbackImages(blocks, false)).toBe(blocks);
    expect(blocks[0]).toEqual({ type: 'image', src: 'https://localhost:3200/q1.jpg', alt: 'a' });
  });
});
