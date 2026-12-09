import 'server-only';
import { normalizeAdSpend, type AdSpend } from '@quill/shared';
import { findPlaybook, isPlaybookLocale, isPlaybookPublished, localizedPlaybook, PLAYBOOKS, publishedPlaybooks } from '@quill/shared/playbooks';
import type { OnboardingUseCase } from '@quill/types';
import { adminApi, type PlaybookCard } from '../admin-api';
import { serverApiUrl } from '../api-url';
import { getSession, getWorkspace } from '../auth-session';
import { onboardingStartFor } from './onboarding-context';
import { normalizeOnboardingWebsite } from './onboarding-website';
import {
  personaHandle,
  pickRecommendations,
  recursosOffer,
  voiceAgentUrl,
  type RecursosArrival,
  type RecursosCandidate,
} from './script-recursos';

/**
 * What the resource hub's onboarding script (`script-recursos.ts`) reads once,
 * on arrival, on the server: the guide in the account's language, the guides
 * the person has not read, and what they told the guide's campaign form
 * before signing up (`GET /internal/onboarding/persona-context`). Anything
 * that cannot be read is left out: the script runs with what there is (a
 * person who came from SEO or a direct link has no campaign form at all).
 */

/** The answer of the persona context route (apps/api/src/persona-context.ts). */
export interface PersonaContextView {
  guide?: string;
  persona?: string;
  website?: string;
  ad_spend?: AdSpend;
  source: 'response_id' | 'email' | null;
}

/** The header the internal route reads the shared key from. */
const SERVICE_TOKEN_HEADER = 'x-dapta-service-token';
/** The route never holds the home: past this the script goes on without it. */
const PERSONA_TIMEOUT_MS = 2500;

type Env = Record<string, string | undefined>;

/** The service key, when the deployment set one long enough for the API to take it. */
export function personaContextKey(env: Env = process.env): string | null {
  const key = env.PERSONA_CONTEXT_SERVICE_KEY?.trim();
  return key && key.length >= 32 ? key : null;
}

/** The route's JSON, kept only where each field has the shape it promises. */
export function parsePersonaContext(body: unknown): PersonaContextView | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const out: PersonaContextView = { source: b.source === 'response_id' || b.source === 'email' ? b.source : null };
  if (typeof b.guide === 'string' && b.guide.length <= 100) out.guide = b.guide;
  if (typeof b.persona === 'string' && b.persona.length <= 80) out.persona = b.persona;
  if (typeof b.website === 'string' && b.website.length <= 2048) out.website = b.website;
  const spend = normalizeAdSpend(b.ad_spend);
  if (spend) out.ad_spend = spend;
  return out;
}

/**
 * The signed-in person's persona context, or null when the deployment has no
 * key, the route is off (404), refuses, is slow, or answers anything else.
 * Server to server: the person's own session rides along, as on every
 * `/v1/me` call, and the API resolves who they are.
 */
export async function fetchPersonaContext(env: Env = process.env): Promise<PersonaContextView | null> {
  const key = personaContextKey(env);
  if (!key) return null;
  try {
    const session = await getSession();
    if (!session) return null;
    const headers: Record<string, string> = { [SERVICE_TOKEN_HEADER]: key };
    if (session.provider === 'workos') headers.authorization = `Bearer ${session.accessToken}`;
    else headers['x-quill-email'] = session.email;
    const workspace = await getWorkspace();
    if (workspace) headers['x-quill-workspace'] = workspace;
    const res = await fetch(`${serverApiUrl}/internal/onboarding/persona-context`, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(PERSONA_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return parsePersonaContext(await res.json());
  } catch {
    return null;
  }
}

/**
 * Everything the script needs, or null when the guide is not a published
 * playbook (anyone can write the address). The person's playbooks are read in
 * the account's language for what they have opened; the guide's text comes
 * from the catalog in that language (the Spanish one when it has none).
 */
export async function loadRecursosArrival({
  guide,
  useCase,
  locale,
  utmSource,
  name,
  platformUrl,
  pdf = false,
  now = Date.now(),
  persona: personaRead = fetchPersonaContext,
  playbooks: playbooksRead = (l: string) => adminApi.playbooks(l),
}: {
  guide: string;
  useCase: OnboardingUseCase;
  locale: string;
  utmSource: unknown;
  name: string | null;
  platformUrl: string | null;
  /** They asked for the PDF on the landing (`?pdf=1`): the script starts the download once. */
  pdf?: boolean;
  now?: number;
  persona?: () => Promise<PersonaContextView | null>;
  playbooks?: (locale: string) => Promise<{ playbooks: PlaybookCard[] }>;
}): Promise<RecursosArrival | null> {
  const base = findPlaybook(guide);
  if (!base || !isPlaybookPublished(base, now)) return null;
  const lang = isPlaybookLocale(locale) ? locale : 'es';
  const [persona, list] = await Promise.all([
    personaRead().catch(() => null),
    playbooksRead(lang).catch(() => null),
  ]);

  const { playbook } = localizedPlaybook(base, lang);
  const seen = new Set((list?.playbooks ?? []).filter((p) => p.seen).map((p) => p.slug));
  const candidates: RecursosCandidate[] = publishedPlaybooks(now, PLAYBOOKS).map((p) => {
    const shown = localizedPlaybook(p, lang).playbook;
    return { slug: p.slug, title: shown.title, summary: shown.summary, category: p.category, seen: seen.has(p.slug) };
  });
  const site = normalizeOnboardingWebsite(persona?.website);
  const adSpend = normalizeAdSpend(persona?.ad_spend);
  const voiceUrl = voiceAgentUrl(platformUrl, base.slug);
  const offer = recursosOffer({ start: onboardingStartFor(useCase), adSpend, voiceAvailable: voiceUrl !== null });
  return {
    guide: base.slug,
    useCase,
    website: site.kind === 'website' ? site.url : null,
    adSpend,
    pdf,
    context: {
      guide: {
        slug: base.slug,
        title: playbook.title,
        summary: playbook.summary,
        highlights: [...playbook.highlights],
        category: base.category,
        locale: playbook.locale,
      },
      recs: pickRecommendations(candidates, { slug: base.slug, category: base.category }, adSpend),
      handle: personaHandle(utmSource, persona?.persona),
      name,
      offer,
      voiceUrl: offer === 'voice' ? voiceUrl : null,
    },
  };
}
