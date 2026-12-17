import 'server-only';
import { findPlaybook, isPlaybookPublished } from '@quill/shared/playbooks';
import { PLAYBOOK_PDF_PARAM } from './playbooks';

/**
 * Did this signup come from the resource hub?
 *
 * A playbook page of the landing sends people to `/admin/playbooks/<slug>`,
 * which is parked as the return path (lib/return-path.ts) through the login and
 * the first-run wizard. That parked destination is the whole signal: the wizard
 * reads it to ask two questions instead of the cohort's list, and its completion
 * names the playbook so the API can email it.
 *
 * Read from the PATH alone, and only for a playbook that exists and is
 * published: anyone can compose a return path, and a made-up one must not
 * shorten the wizard. The query only says how to show the page, so it never
 * changes the answer; its `lang`, when it is a playbook language, is the
 * language the person was reading in, and its `pdf=1` says they asked for the
 * PDF (the landing's «Download the PDF»).
 *
 * Server only: the catalog carries every playbook's body. A client component
 * imports the type alone.
 */
export interface HubEntry {
  /** The playbook they were on their way to. */
  playbook: string;
  /** The language the link asked for, or null when it said none. */
  playbookLocale: 'es' | 'en' | null;
  /** They asked for the PDF (`?pdf=1`): wherever they land, the download starts once. */
  pdf: boolean;
}

/** A playbook page: one slug (lowercase words joined by hyphens), never the gallery. */
const PLAYBOOK_PAGE = /^\/admin\/playbooks\/([a-z0-9]+(?:-[a-z0-9]+)*)(?:\?(.*))?$/;

/** The hub entry inside a parked return path, or null for every other destination. */
export function hubEntry(next: string | null | undefined, now: number = Date.now()): HubEntry | null {
  const match = next && next.length <= 200 ? PLAYBOOK_PAGE.exec(next) : null;
  const playbook = match?.[1] ? findPlaybook(match[1]) : undefined;
  if (!match || !playbook || !isPlaybookPublished(playbook, now)) return null;
  const query = new URLSearchParams(match[2] ?? '');
  const lang = query.get('lang');
  return {
    playbook: playbook.slug,
    playbookLocale: lang === 'es' || lang === 'en' ? lang : null,
    pdf: query.get(PLAYBOOK_PDF_PARAM) === '1',
  };
}

/** The Dapti home the wizard's chat path lands on. What they wrote stays out of the address: the home reads it from the API. */
export function chatHomePath(useCase: string | null | undefined): string {
  const params = ['start=chat'];
  if (useCase) params.push(`use_case=${encodeURIComponent(useCase)}`);
  return `/admin?${params.join('&')}`;
}

/**
 * Where a signup from the resource hub that chose Dapti lands: the Dapti home
 * with the resource hub's onboarding script (`lib/dapti/script-recursos.ts`)
 * for that playbook, instead of the playbook itself. The playbook is still
 * emailed (the completion carries it) and the script links to it. A PDF they
 * asked for on the landing (`pdf`) rides along as `pdf=1`: the script starts
 * that download once, as the playbook's reader would have.
 */
export function recursosHomePath(
  playbook: string,
  useCase: string | null | undefined,
  { pdf = false }: { pdf?: boolean } = {},
): string {
  const params = new URLSearchParams({ start: 'chat', flow: 'recursos', guide: playbook });
  if (useCase) params.set('use_case', useCase);
  if (pdf) params.set(PLAYBOOK_PDF_PARAM, '1');
  return `/admin?${params.toString()}`;
}
