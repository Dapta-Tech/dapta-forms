'use client';

import { useEffect } from 'react';
import type { Locale } from '@quill/shared';

/**
 * Keep `<html lang>` on the language this surface is written in.
 *
 * The root layout declares the dashboard's saved language, the only one it can
 * know. A surface that speaks another one (the wizard follows the browser of
 * someone with nothing saved yet, a public form has its own language) declared
 * Spanish text as English, so the browser offered to translate a page the
 * person was already reading in their language.
 */
export function useDocumentLang(locale: Locale | undefined): void {
  useEffect(() => {
    if (locale) document.documentElement.lang = locale;
  }, [locale]);
}

/**
 * The same from a Server Component: the script sets it while the page loads,
 * before the browser decides whether to offer a translation; the effect keeps
 * it through client navigations and a change of language with no reload.
 */
export function DocumentLang({ locale }: { locale: Locale }) {
  useDocumentLang(locale);
  return <script dangerouslySetInnerHTML={{ __html: `document.documentElement.lang=${JSON.stringify(locale)}` }} />;
}
