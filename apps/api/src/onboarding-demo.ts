/**
 * The onboarding demo form: a DRAFT built by code from a fixed template
 * (`buildOnboardingDemo` in @quill/db) when a person finishes the wizard
 * choosing Dapti, so the home can open on a form that already exists instead of
 * an empty chat.
 *
 * Born the way `POST /v1/forms` with `publish: false` creates a form: the
 * config is the draft (`draft_config`), the live config is the empty shell
 * (`unpublishedShell`), so the builder and the forms list show it like any
 * other unpublished form and its public link serves nothing until someone
 * publishes it. The dForms colours fill only what the template leaves unset,
 * which today is nothing. The workspace brand kit is NOT applied: the demo is
 * shown in its approved look, and "make it mine" is a later step of the home.
 *
 * ONCE PER WORKSPACE. The id is recorded in the onboarding blob (`formId`, the
 * form the winning completion created), and a second call returns it instead
 * of building another. A demo the person deleted stays deleted: the call then
 * answers null rather than bringing it back.
 */
import {
  buildOnboardingDemo,
  createForm,
  deleteForm,
  getAccountOnboarding,
  getFormById,
  recordOnboardingFormId,
  unpublishedShell,
  type Db,
} from '@quill/db';
import { withNewFormBranding } from '@quill/engine';
import type { OnboardingUseCase } from '@quill/types';

export interface OnboardingDemoInput {
  accountId: string;
  /** The author, from the resolved principal; never from a request body. */
  memberId: string | null;
  useCase: OnboardingUseCase | null | undefined;
  /** The interface's language. Absent reads as English, like the wizard's other templates. */
  locale: 'es' | 'en' | null | undefined;
  /** The app's public origin (`PUBLIC_APP_URL`), for the images' absolute URLs. */
  appUrl: string | null | undefined;
}

/** What `ensureOnboardingDemoForm` answers. */
export interface OnboardingDemoResult {
  /** The workspace's demo; null when it was made and later deleted, or the create failed. */
  formId: string | null;
  /**
   * This call made it (and its form is the one kept). False when it already
   * existed, or a concurrent call recorded its own first. Exactly one call per
   * workspace ever answers true: it is the one that may emit `form_created`.
   */
  created: boolean;
}

/**
 * The workspace's demo form: the one it already has, or a new draft.
 *
 * Two calls at once (a double click, two tabs) may both find no record and
 * both build a form. The record is written by a guarded statement
 * (`recordOnboardingFormId`), so only one of them is kept: the other deletes
 * the form it built and answers the winner's, with `created: false`.
 */
export async function ensureOnboardingDemoForm(db: Db, input: OnboardingDemoInput): Promise<OnboardingDemoResult> {
  const recorded = (await getAccountOnboarding(db, input.accountId))?.onboarding?.formId;
  if (recorded) {
    return { formId: (await getFormById(db, input.accountId, recorded)) ? recorded : null, created: false };
  }

  const demo = buildOnboardingDemo({
    useCase: input.useCase,
    locale: input.locale === 'es' ? 'es' : 'en',
    appUrl: input.appUrl,
  });
  const config = withNewFormBranding(demo.config);
  const created = await createForm(
    db,
    input.accountId,
    { name: demo.name, config: unpublishedShell(config), draftConfig: config, createdVia: 'web' },
    input.memberId,
  );
  if (!created.ok) return { formId: null, created: false };

  if (await recordOnboardingFormId(db, input.accountId, created.value.id, { demo: true })) {
    return { formId: created.value.id, created: true };
  }
  // Another call recorded first: the workspace keeps that one, and this form goes.
  const winner = (await getAccountOnboarding(db, input.accountId))?.onboarding?.formId;
  if (winner && winner !== created.value.id) {
    await deleteForm(db, input.accountId, created.value.id);
    return { formId: winner, created: false };
  }
  // No blob to record in (never the case after a claim): the form stays, unrecorded, as before.
  return { formId: created.value.id, created: true };
}

/**
 * The workspace's demo form id: the one it already has, or a new draft.
 * Null when its demo was made and later deleted, or the create failed.
 */
export async function createOnboardingDemoForm(db: Db, input: OnboardingDemoInput): Promise<string | null> {
  return (await ensureOnboardingDemoForm(db, input)).formId;
}
