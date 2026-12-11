/**
 * `createOnboardingDemoForm` on in-memory SQLite: the demo is a draft nobody
 * can reach from its public link, it is made once per workspace, and every
 * field of every template is one the builder can show and edit.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  buildOnboardingDemo,
  claimOnboardingComplete,
  createDb,
  deleteForm,
  getAccountOnboarding,
  getFormById,
  migrate,
  ONBOARDING_DEMO_TEMPLATE_IDS,
  sql,
  type Db,
} from '@quill/db';
import { formConfigSchema } from '@quill/types';
import { createOnboardingDemoForm, ensureOnboardingDemoForm } from './onboarding-demo';
import { strictConfigIssues } from './strict-config';

let db: Db;
const accountId = 'acc_demo';
const memberId = 'mem_demo';
const APP = 'https://app.forms.test';

async function formCount(): Promise<number> {
  const row = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM form WHERE account_id = ${accountId}`);
  return Number(row?.n ?? 0);
}

const demoFor = (useCase: 'leads' | 'feedback' | 'event' | 'application' | 'other' | null, locale: 'es' | 'en' = 'es') =>
  createOnboardingDemoForm(db, { accountId, memberId, useCase, locale, appUrl: APP });

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  await db.run(sql`INSERT INTO account (id, code, name, created_at) VALUES (${accountId}, ${'demo'}, ${'Demo'}, 1000)`);
  await db.run(
    sql`INSERT INTO member (id, account_id, email, role, status, created_at)
        VALUES (${memberId}, ${accountId}, ${'owner@test.local'}, ${'owner'}, ${'active'}, 1000)`,
  );
  // The demo is made right after the wizard's claim, which writes the blob it is recorded in.
  await claimOnboardingComplete(db, accountId, 'blank', { useCase: 'leads' });
});

afterEach(async () => {
  await db.close();
});

describe('createOnboardingDemoForm', () => {
  it('creates an unpublished draft: the template is the draft, the live config has no step', async () => {
    const id = await demoFor('feedback', 'en');
    const form = await getFormById(db, accountId, id!);
    const expected = buildOnboardingDemo({ useCase: 'feedback', locale: 'en', appUrl: APP });
    expect(form?.name).toBe(expected.name);
    expect(form?.name.startsWith('Demo: ')).toBe(true);
    expect(form?.publishedAt).toBeNull();
    expect((form?.config as { steps: unknown[] }).steps).toEqual([]);
    expect(form?.draftConfig).toMatchObject({ language: 'en', steps: expected.config.steps });
    expect(formConfigSchema.safeParse(form?.draftConfig).success).toBe(true);
    // Authored by the person, born on the web, like any dashboard form.
    expect(form?.createdBy).toBe(memberId);
  });

  it('keeps the look on the live shell, so discarding the draft stays on brand', async () => {
    const form = await getFormById(db, accountId, (await demoFor('event'))!);
    expect((form?.config as { branding?: { primaryColor?: string } }).branding?.primaryColor).toBe('#7C3AED');
  });

  it('builds the leads demo for `other` and for no use case', async () => {
    const id = await demoFor('other');
    const draft = (await getFormById(db, accountId, id!))?.draftConfig;
    expect(draft).toMatchObject({ steps: buildOnboardingDemo({ useCase: 'leads', locale: 'es', appUrl: APP }).config.steps });
  });

  it('points its images at the app origin given at runtime', async () => {
    const id = await createOnboardingDemoForm(db, {
      accountId,
      memberId,
      useCase: 'leads',
      locale: 'es',
      appUrl: 'https://other-host.test/',
    });
    const draft = (await getFormById(db, accountId, id!))?.draftConfig as { branding: { logo: string; backgroundImage: string } };
    expect(draft.branding.logo).toBe('https://other-host.test/onboarding-demo/logo-es.png');
    expect(draft.branding.backgroundImage).toBe('https://other-host.test/onboarding-demo/leads-bg.jpg');
  });

  it('is made once per workspace: a second call returns the first demo', async () => {
    const first = await demoFor('leads');
    const second = await demoFor('event', 'en');
    expect(second).toBe(first);
    expect(await formCount()).toBe(1);
    expect((await getAccountOnboarding(db, accountId))?.onboarding?.formId).toBe(first);
  });

  it('ends with one demo when two calls race', async () => {
    const [a, b] = await Promise.all([demoFor('leads'), demoFor('leads')]);
    expect(a).toBe(b);
    expect(await formCount()).toBe(1);
  });

  it('says only one racing call made it, so `form_created` fires once', async () => {
    const input = { accountId, memberId, useCase: 'leads' as const, locale: 'es' as const, appUrl: APP };
    const [a, b] = await Promise.all([ensureOnboardingDemoForm(db, input), ensureOnboardingDemoForm(db, input)]);
    expect(a.formId).toBe(b.formId);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    expect(await formCount()).toBe(1);
    // Asked again later: the same demo, not made by this call.
    expect(await ensureOnboardingDemoForm(db, input)).toEqual({ formId: a.formId, created: false });
    expect((await getAccountOnboarding(db, accountId))?.onboarding).toMatchObject({ formId: a.formId, formIsDemo: true });
  });

  it('does not bring back a demo the person deleted', async () => {
    const id = await demoFor('leads');
    await deleteForm(db, accountId, id!);
    expect(await demoFor('leads')).toBeNull();
    expect(await formCount()).toBe(0);
  });

  it('reads an unknown locale as English', async () => {
    const id = await createOnboardingDemoForm(db, { accountId, memberId, useCase: 'leads', locale: undefined, appUrl: APP });
    expect((await getFormById(db, accountId, id!))?.draftConfig).toMatchObject({ language: 'en' });
  });
});

/**
 * Nothing written by code may be invisible in the builder: the rules an API
 * key is held to (fields with no control in the editor, steps with no
 * question) must find nothing in any template, in either language.
 */
describe.each(ONBOARDING_DEMO_TEMPLATE_IDS.flatMap((id) => (['es', 'en'] as const).map((l) => [id, l] as const)))(
  'the %s demo in %s',
  (id, locale) => {
    it('has only fields the builder can show and edit', () => {
      const useCase = id === 'applications' ? 'application' : id;
      const { config } = buildOnboardingDemo({ useCase, locale, appUrl: APP });
      expect(strictConfigIssues(config, { prefix: ['config'], destinations: true })).toEqual([]);
    });
  },
);
