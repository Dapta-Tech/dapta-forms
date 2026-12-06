import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DaptiAvatar, DaptiGlyph } from './dapti-avatar';

describe('DaptiAvatar', () => {
  it('is decorative by default, at the size asked, with the theme rim', () => {
    const html = renderToStaticMarkup(<DaptiAvatar size={24} />);
    expect(html).toMatch(/^<svg[^>]*viewBox="0 0 32 32"[^>]*width="24"[^>]*height="24"/);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('role="presentation"');
    expect(html).not.toContain('<title>');
    expect(html).toContain('stroke:var(--signal-edge, #1fa35a)');
  });

  it('gives every avatar its own clip path, so two on one page never share one', () => {
    const html = renderToStaticMarkup(
      <>
        <DaptiAvatar />
        <DaptiAvatar />
      </>,
    );
    const ids = [...html.matchAll(/<clipPath id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids) expect(html).toContain(`clip-path="url(#${id})"`);
  });

  it('carries a name when it stands alone', () => {
    const html = renderToStaticMarkup(<DaptiAvatar title="Dapti" />);
    expect(html).toContain('role="img"');
    expect(html).not.toContain('aria-hidden');
    expect(html).toContain('<title>Dapti</title>');
  });
});

describe('DaptiGlyph', () => {
  it('draws on the rail icons\' grid: 24px viewBox, 2px round stroke, currentColor', () => {
    const html = renderToStaticMarkup(<DaptiGlyph />);
    expect(html).toMatch(/viewBox="0 0 24 24"/);
    expect(html).toContain('width="20"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('stroke-width="2"');
    expect(html).toContain('stroke-linecap="round"');
    expect(html).toContain('aria-hidden="true"');
    // No literal colour: it follows the rail's idle, hover and active text colour.
    expect(html).not.toMatch(/#[0-9a-f]{3,6}/i);
  });
});
