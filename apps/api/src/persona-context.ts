/**
 * The onboarding's persona context: what a person told one of the
 * deployment's own campaign forms (the character guides and their
 * communities) before signing up, read into one small answer:
 *
 *   { guide?, persona?, website?, ad_spend?, source }
 *
 *   - `guide`: the playbook slug the form sends people to (its redirect to
 *     `/recursos/<slug>/`), when it is a playbook of the catalog.
 *   - `persona`: the account behind the guide, the `utm_source` of that same
 *     redirect (`ig_homerovende`), as the catalog's `promisedBy` names it.
 *   - `website`: their site, normalized, only when it is a real one
 *     (`websiteVerdict`: a social profile or a "no tengo" is no website).
 *   - `ad_spend`: their monthly ad spend, one bucket for both form families
 *     (`normalizeAdSpend`).
 *   - `source`: how the response was found: `response_id` (the id their
 *     sign-up link carried, and its email is theirs), `email` (their email,
 *     newest response of the last 90 days) or null (nothing found; every
 *     other field is then absent).
 *
 * The reads and their fences are in `@quill/db` (`persona-context.ts`); this
 * file is the pure part, plus the settings.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { ServerEnv } from '@quill/config/env';
import { isDistinctAdSpendValue, normalizeAdSpend, realWebsite, type AdSpend } from '@quill/shared';
import { findPlaybook, PLAYBOOKS, type Playbook } from '@quill/shared/playbooks';

/** How far back a campaign response still says something about the person. */
export const PERSONA_CONTEXT_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

export interface PersonaContext {
  guide?: string;
  persona?: string;
  website?: string;
  ad_spend?: AdSpend;
  source: 'response_id' | 'email' | null;
}

/** What the route needs from the environment, or null when it is off. */
export interface PersonaContextSettings {
  formIds: readonly string[];
  accountCode: string | null;
  /** True when `token` is the configured service key (constant time). */
  authorize(token: string | undefined): boolean;
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();

/**
 * The route's settings: on only with BOTH the service key and at least one
 * campaign form. A key alone would answer for nothing; a form list alone
 * would have no door.
 */
export function resolvePersonaContextSettings(
  env: Pick<ServerEnv, 'PERSONA_CONTEXT_SERVICE_KEY' | 'PERSONA_CONTEXT_FORM_IDS' | 'PERSONA_CONTEXT_ACCOUNT_CODE'>,
): PersonaContextSettings | null {
  const key = env.PERSONA_CONTEXT_SERVICE_KEY?.trim();
  const formIds = [...new Set((env.PERSONA_CONTEXT_FORM_IDS ?? []).map((id) => id.trim()).filter(Boolean))];
  if (!key || formIds.length === 0) return null;
  const keyDigest = digest(key);
  return {
    formIds,
    accountCode: env.PERSONA_CONTEXT_ACCOUNT_CODE?.trim() || null,
    authorize: (token) => typeof token === 'string' && token.trim() !== '' && timingSafeEqual(digest(token.trim()), keyDigest),
  };
}

/** A social account handle as the catalog's `promisedBy` writes it. */
const ACCOUNT_HANDLE = /^[a-z0-9][a-z0-9_.]{0,63}$/;
/** `/recursos/<slug>/` or `/en/recursos/<slug>/`, the landing's resource pages. */
const RESOURCE_PATH = /^\/(?:en\/)?recursos\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/;

type Loose = Record<string, unknown>;
const asObject = (v: unknown): Loose | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : null);

/** Every redirect the form's live config may send a person to: the ending's, then each outcome's. */
function redirectsOf(config: unknown): string[] {
  const c = asObject(config);
  if (!c) return [];
  const out: string[] = [];
  const ending = asObject(c.ending);
  if (typeof ending?.redirectUrl === 'string') out.push(ending.redirectUrl);
  if (Array.isArray(c.outcomes)) {
    for (const o of c.outcomes) {
      const url = asObject(o)?.redirectUrl;
      if (typeof url === 'string') out.push(url);
    }
  }
  return out;
}

/**
 * The guide and the persona a campaign form stands for, read off its own
 * redirect to the resource hub. A slug that is not a playbook of the catalog
 * is no guide; a `utm_source` that is not a handle is no persona.
 */
export function guideOfForm(config: unknown, catalog: readonly Playbook[] = PLAYBOOKS): { guide?: string; persona?: string } {
  for (const raw of redirectsOf(config)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const slug = RESOURCE_PATH.exec(url.pathname)?.[1];
    if (!slug || !findPlaybook(slug, catalog)) continue;
    const out: { guide?: string; persona?: string } = { guide: slug };
    const source = url.searchParams.get('utm_source')?.trim().toLowerCase();
    if (source && ACCOUNT_HANDLE.test(source)) out.persona = source;
    return out;
  }
  return {};
}

/** Keys and question words that mark a website step. */
const WEBSITE_KEYS = ['website', 'web', 'sitio_web', 'pagina_web'];
const WEBSITE_QUESTION = /\b(web|website|sitio|p[aá]gina|site)\b/i;

/**
 * The step keys that may hold a website, best first: the known keys, the
 * `url` steps, then a text step whose question asks for a web or a site
 * (the community forms ask it as a plain text step).
 */
function websiteKeys(config: unknown): string[] {
  const keys = [...WEBSITE_KEYS];
  const steps = asObject(config)?.steps;
  if (Array.isArray(steps)) {
    const all = steps.map(asObject).filter((s): s is Loose => !!s && typeof s.key === 'string');
    for (const s of all) if (s.type === 'url') keys.push(s.key as string);
    for (const s of all) {
      if ((s.type === 'text' || s.type === 'short_text') && typeof s.question === 'string' && WEBSITE_QUESTION.test(s.question)) {
        keys.push(s.key as string);
      }
    }
  }
  return [...new Set(keys)];
}

/** The answers worth carrying: a real website and the ad spend bucket. */
export function answersOf(data: Loose, config: unknown): { website?: string; ad_spend?: AdSpend } {
  const out: { website?: string; ad_spend?: AdSpend } = {};
  for (const key of websiteKeys(config)) {
    const site = realWebsite(data[key]);
    if (site) {
      out.website = site;
      break;
    }
  }
  const spend =
    normalizeAdSpend(data.ad_spend) ?? normalizeAdSpend(Object.values(data).find((v) => isDistinctAdSpendValue(v)));
  if (spend) out.ad_spend = spend;
  return out;
}

/** The whole answer for one matched response. */
export function personaContextOf(
  row: { data: Loose; formConfig: unknown },
  source: 'response_id' | 'email',
  catalog: readonly Playbook[] = PLAYBOOKS,
): PersonaContext {
  return { ...guideOfForm(row.formConfig, catalog), ...answersOf(row.data, row.formConfig), source };
}

/** Nothing found. */
export const NO_PERSONA_CONTEXT: PersonaContext = { source: null };
