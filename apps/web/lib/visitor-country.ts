import { headers } from 'next/headers';
import { COUNTRIES } from '@quill/shared';

/**
 * The country header a CDN in front of the app adds, when there is one: it
 * resolved the visitor's address already. A deployment without a CDN has none
 * of them.
 */
const CDN_COUNTRY_HEADERS = ['cloudfront-viewer-country', 'cf-ipcountry', 'x-vercel-ip-country'];

/** The code when the phone picker knows it; null for `XX`, `T1` and anything else. */
function known(code: string | null | undefined): string | null {
  const iso = code?.trim().toUpperCase();
  return iso && COUNTRIES.some((c) => c.code === iso) ? iso : null;
}

/** `es-CO` → its language and region; null for what is not a language tag (`*`). */
function parseTag(tag: string): { language: string; region: string | undefined } | null {
  try {
    const { language, region } = new Intl.Locale(tag);
    return { language, region };
  } catch {
    return null;
  }
}

/**
 * What a request says of where its sender is (ISO alpha-2). `address`: the
 * CDN resolved it. `language`: the region of their own language (`es-CO`),
 * only a hint: plenty of browsers in Colombia say `es-419`, `es` or `en-US`,
 * so the browser's time zone, which no request carries, goes before it.
 */
export interface VisitorCountry {
  address: string | null;
  language: string | null;
}

/**
 * The country a request comes from, from what it already says. Null in each
 * part it does not say, and the caller keeps its own default.
 *
 * Only regions of their FIRST language count. `es-419,es,en-US` is someone who
 * reads Spanish somewhere in Latin America and has English as a fallback, which
 * browsers add by themselves: reading the US out of it would be wrong.
 *
 * A guess for a default, nothing more: the sender writes these headers, so it
 * must never decide anything that matters.
 */
export function countryFromHeaders(h: Pick<Headers, 'get'>): VisitorCountry {
  return {
    address: CDN_COUNTRY_HEADERS.map((name) => known(h.get(name))).find(Boolean) ?? null,
    language: languageCountry(h.get('accept-language') ?? ''),
  };
}

function languageCountry(acceptLanguage: string): string | null {
  const tags = acceptLanguage
    .split(',')
    .map((part) => {
      const [tag = '', ...params] = part.split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/i.exec(p)?.[1]).find(Boolean);
      return { ...parseTag(tag.trim()), q: q === undefined ? 1 : Number(q) };
    })
    .filter((tag) => tag.language && tag.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const tag of tags) {
    if (tag.language !== tags[0]?.language) continue;
    const country = known(tag.region);
    if (country) return country;
  }
  return null;
}

/** `countryFromHeaders` for the request being served; nothing outside of one. */
export async function visitorCountry(): Promise<VisitorCountry> {
  try {
    return countryFromHeaders(await headers());
  } catch {
    return { address: null, language: null };
  }
}
