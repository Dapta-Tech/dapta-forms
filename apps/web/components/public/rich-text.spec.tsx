// @vitest-environment happy-dom
/**
 * The public renderer for a markdown description: every node is a known
 * element, a plain description renders exactly as it always did, and nothing
 * in a description can reach the page as HTML.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { RichText, StepDescription } from './rich-text';

describe('RichText', () => {
  it('draws lists, emphasis, links and images', () => {
    const html = renderToStaticMarkup(
      <RichText
        source={
          '**Scenario**\n\n- one\n- two\n\n[docs](https://x.test)\n\n![The screen](https://x.test/a.png)'
        }
        zoomLabel="Zoom"
      />,
    );
    expect(html).toContain('<strong>Scenario</strong>');
    expect(html).toContain('<ul><li><p>one</p></li><li><p>two</p></li></ul>');
    expect(html).toContain(
      '<a href="https://x.test" target="_blank" rel="noopener noreferrer nofollow ugc">docs</a>',
    );
    expect(html).toContain('src="https://x.test/a.png"');
    expect(html).toContain('alt="The screen"');
  });

  it('never renders HTML from the source', () => {
    const html = renderToStaticMarkup(
      <RichText source={'<img src=x onerror="alert(1)"> [x](javascript:alert(1))'} />,
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href="javascript');
    expect(html).toContain('&lt;img');
  });

  it('labels an image without alt text by the zoom label', () => {
    const html = renderToStaticMarkup(
      <RichText source={'![](https://x.test/a.png)'} zoomLabel="Open full size" />,
    );
    expect(html).toContain('aria-label="Open full size"');
  });
});

describe('StepDescription', () => {
  it('keeps a plain description as one paragraph of text, markup and all', () => {
    const html = renderToStaticMarkup(
      <StepDescription step={{ helper: '**not bold**' }} className="pf__helper" />,
    );
    expect(html).toBe('<p class="pf__helper">**not bold**</p>');
  });

  it('renders markdown when the step says so', () => {
    const html = renderToStaticMarkup(
      <StepDescription
        step={{ helper: '**bold**', helperFormat: 'markdown' }}
        className="pf__helper"
      />,
    );
    expect(html).toBe('<div class="pf-rich pf__helper"><p><strong>bold</strong></p></div>');
  });

  it('renders nothing for an empty description', () => {
    expect(
      renderToStaticMarkup(<StepDescription step={{ helper: '  ' }} className="pf__helper" />),
    ).toBe('');
  });
});
