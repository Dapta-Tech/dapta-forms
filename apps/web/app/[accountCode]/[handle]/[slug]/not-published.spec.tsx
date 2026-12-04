/**
 * The public link of a form that was never published: its live version has no
 * steps (it was created unpublished, or is still blank). The page says so, in
 * the form's language, instead of drawing an empty form, and never renders a
 * form renderer or the form's tracking.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { PublicForm } from '@quill/types';

vi.mock('next/font/google', () => {
  const font = () => ({ className: 'font', variable: '--font', style: { fontFamily: 'font' } });
  return {
    DM_Sans: font,
    Figtree: font,
    Fraunces: font,
    Hanken_Grotesk: font,
    JetBrains_Mono: font,
    Inter: font,
    Manrope: font,
    Playfair_Display: font,
    Poppins: font,
    Space_Grotesk: font,
    Work_Sans: font,
  };
});

let current: PublicForm;
vi.mock('@/lib/api', () => ({ getPublicForm: async () => current }));
vi.mock('@/lib/locale', () => ({
  publicLocale: async (_lang: string | undefined, formLanguage: string | null) => formLanguage ?? 'en',
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  permanentRedirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

import PublicFormPage from './page';

function request(query: Record<string, string> = {}) {
  return {
    params: Promise.resolve({ accountCode: 'acme', handle: 'f', slug: 'encuesta' }),
    searchParams: Promise.resolve(query),
  };
}

async function html(form: Partial<PublicForm> & { config: unknown }, query: Record<string, string> = {}) {
  current = { slug: 'encuesta', name: 'Encuesta', ...form } as unknown as PublicForm;
  return renderToStaticMarkup(await PublicFormPage(request(query)));
}

describe('a form never published', () => {
  it('says it is not published, in the form language, and draws no form', async () => {
    const out = await html({ config: { version: 1, language: 'es', steps: [], tracking: { gtmId: 'GTM-XXXX' } } });
    expect(out).toContain('data-testid="form-not-published"');
    expect(out).toContain('Este formulario aún no está publicado');
    expect(out).not.toContain('class="pf');
    expect(out).not.toContain('GTM-XXXX');
  });

  it('says it in English for an English form, embedded or not', async () => {
    const out = await html({ config: { version: 1, steps: [] } }, { embed: '1' });
    expect(out).toContain('This form is not published yet');
    expect(out).toContain('pf-embed-root');
  });

  it('draws the form as soon as its live version has a step', async () => {
    const out = await html({ config: { version: 1, steps: [{ key: 'q1', type: 'text', question: 'Your name?' }] } });
    expect(out).not.toContain('form-not-published');
  });
});
