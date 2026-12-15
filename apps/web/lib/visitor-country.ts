import { headers } from 'next/headers';
import { COUNTRIES } from '@quill/shared';

/**
 * The country header a CDN in front of the app adds, when there is one: it
 * resolved the visitor's address already. A deployment without a CDN has none
 * of them, and the language decides.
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
 * The country a request comes from (ISO alpha-2), from what it already says:
 * the CDN's header, else the region of the person's own language (`es-CO`).
 * Null when it says neither, and the caller keeps its own default.
 *
 * Only regions of their FIRST language count. `es-419,es,en-US` is someone who
 * reads Spanish somewhere in Latin America and has English as a fallback, which
 * browsers add by themselves: reading the US out of it would be wrong.
 *
 * A guess for a default, nothing more: the sender writes these headers, so it
 * must never decide anything that matters.
 */
export function countryFromHeaders(h: Pick<Headers, 'get'>): string | null {
  for (const name of CDN_COUNTRY_HEADERS) {
    const country = known(h.get(name));
    if (country) return country;
  }
  const tags = (h.get('accept-language') ?? '')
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

/** `countryFromHeaders` for the request being served; null outside of one. */
export async function visitorCountry(): Promise<string | null> {
  try {
    return countryFromHeaders(await headers());
  } catch {
    return null;
  }
}
