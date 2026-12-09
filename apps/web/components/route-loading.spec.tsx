import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

let path = '/admin';
vi.mock('next/navigation', () => ({ usePathname: () => path }));

const { RouteLoading } = await import('./route-loading');

const props = { className: 'list', titleClassName: 'title', rows: 3 };

describe('RouteLoading', () => {
  it('draws no list skeleton before a page that is not a list', () => {
    path = '/admin';
    const html = renderToStaticMarkup(<RouteLoading plain={['/admin']} {...props} />);
    expect(html).toContain('route-loading-plain');
    expect(html).not.toContain('animate-pulse');
  });

  it('keeps the list skeleton for the pages that are lists', () => {
    path = '/admin/forms';
    expect(renderToStaticMarkup(<RouteLoading plain={['/admin']} {...props} />)).toContain('animate-pulse');
  });

  it('matches a prefix ending in a slash, and the bare path', () => {
    for (const p of ['/admin', '/admin/forms/abc']) {
      path = p;
      expect(renderToStaticMarkup(<RouteLoading plain={['/admin/']} {...props} />)).toContain('route-loading-plain');
    }
    path = '/acme/form';
    expect(renderToStaticMarkup(<RouteLoading plain={['/admin/']} {...props} />)).toContain('animate-pulse');
  });
});
