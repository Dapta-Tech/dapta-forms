// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import { FormsStatsBand } from './forms-summary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('next/link', () => ({ default: ({ href, ...p }: { href: string }) => <a href={href} {...p} /> }));

const h = getMessages('en').admin.home;

async function band(dense: boolean) {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () =>
    root.render(<FormsStatsBand h={h} forms={3} totalSubmissions={9} completionRate={45} dense={dense} />),
  );
  return host;
}

describe('FormsStatsBand', () => {
  it('links each figure to its page on the home', async () => {
    const host = await band(false);
    expect([...host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/admin/forms',
      '/admin/submissions',
      '/admin/analytics',
    ]);
  });

  it('on the Forms page (dense) keeps three across and does not link the page to itself', async () => {
    const host = await band(true);
    expect(host.querySelector('[data-testid="forms-stats"]')!.className).toContain('grid-cols-3');
    expect([...host.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/admin/submissions',
      '/admin/analytics',
    ]);
    expect(host.textContent).toContain('3');
  });
});
