import 'server-only';
import { findPlaybook, isPlaybookLocale, isPlaybookPublished, localizedPlaybook, PLAYBOOKS, publishedPlaybooks } from '@quill/shared/playbooks';
import type { OnboardingUseCase } from '@quill/types';
import { adminApi, type PlaybookCard } from '../admin-api';
import { guideOffer, handleOfSource, pickRecommendations, type RecursosArrival, type RecursosCandidate } from './script-recursos';

/**
 * What the resource hub's onboarding script (`script-recursos.ts`) reads once,
 * on arrival, on the server: the guide in the account's language and the
 * guides the person has not read. Everything else comes from what the app
 * already has: the account behind the guide from the sign-up's `utm_source`
 * (`ig_<account>`) and the offer from the guide's topic (`guideOffer`). A list that
 * cannot be read is left out: the script runs with what there is.
 */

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
  pdf = false,
  now = Date.now(),
  playbooks: playbooksRead = (l: string) => adminApi.playbooks(l),
}: {
  guide: string;
  useCase: OnboardingUseCase;
  locale: string;
  utmSource: unknown;
  name: string | null;
  /** They asked for the PDF on the landing (`?pdf=1`): the script starts the download once. */
  pdf?: boolean;
  now?: number;
  playbooks?: (locale: string) => Promise<{ playbooks: PlaybookCard[] }>;
}): Promise<RecursosArrival | null> {
  const base = findPlaybook(guide);
  if (!base || !isPlaybookPublished(base, now)) return null;
  const lang = isPlaybookLocale(locale) ? locale : 'es';
  const list = await playbooksRead(lang).catch(() => null);

  const { playbook } = localizedPlaybook(base, lang);
  const seen = new Set((list?.playbooks ?? []).filter((p) => p.seen).map((p) => p.slug));
  const candidates: RecursosCandidate[] = publishedPlaybooks(now, PLAYBOOKS).map((p) => {
    const shown = localizedPlaybook(p, lang).playbook;
    return { slug: p.slug, title: shown.title, summary: shown.summary, category: p.category, seen: seen.has(p.slug) };
  });
  return {
    guide: base.slug,
    useCase,
    pdf,
    context: {
      guide: {
        slug: base.slug,
        title: playbook.title,
        summary: playbook.summary,
        category: base.category,
        locale: playbook.locale,
      },
      recs: pickRecommendations(candidates, { slug: base.slug, category: base.category }),
      handle: handleOfSource(utmSource),
      name,
      // By the guide's topic, never the wizard's answer: this route asks none.
      offer: guideOffer(base),
    },
  };
}
