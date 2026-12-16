// @vitest-environment happy-dom
/**
 * The page of a dead address declares the language it is written in, as
 * every other page that may not speak the dashboard's language does
 * (`components/document-lang.tsx`): a browser that thought Spanish was English
 * offered to translate it.
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';

const locale = vi.hoisted(() => ({ value: 'es' as 'es' | 'en' }));
vi.mock('@/lib/locale', () => ({ preferredLocale: async () => locale.value }));

import NotFound from './not-found';
import { DocumentLang } from '@/components/document-lang';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  document.documentElement.lang = '';
  document.body.innerHTML = '';
});

describe('the not-found page', () => {
  it.each(['es', 'en'] as const)('says it is in %s, in the language it speaks', async (lang) => {
    locale.value = lang;
    const html = renderToStaticMarkup(await NotFound());
    expect(html).toContain(getMessages(lang).renderer.notFoundTitle);
    expect(html).toContain(`document.documentElement.lang="${lang}"`);
  });
});

describe('DocumentLang', () => {
  it('sets the language of the page once mounted', async () => {
    document.documentElement.lang = 'en';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<DocumentLang locale="es" />));
    expect(document.documentElement.lang).toBe('es');
    await act(async () => root.unmount());
  });
});
