/**
 * The onboarding endpoints at their real call sites: the progress PATCH, the
 * completion POST, the gate `/v1/me` reports, and the mutual exclusion with the
 * demo-form seed.
 *
 * The things worth pinning here are the ones a unit test of the repository
 * cannot see — that the feature is inert with the flag off, that the account id
 * comes from the principal and never the body, that a double-submit produces one
 * form rather than two, and that a member cannot rewrite the owner's answers.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ForbiddenException, BadRequestException } from '@nestjs/common';
import {
  createDb,
  createForm,
  migrate,
  getAccountOnboarding,
  getFormById,
  listOutbox,
  sql,
  type Db,
  type OutboxRow,
} from '@quill/db';
import { AdminCrudController } from './admin-crud.controller';
import { AdminService } from './admin.service';
import { AuthService } from './auth.service';
import { LocalAuthProvider, maybeSeedDemoForm, type ReqLike } from './auth.provider';
import { AnalyticsEffects } from './analytics-effects';
import { Logger } from '@nestjs/common';

let db: Db;
let accountId: string;
let ownerId: string;
let memberId: string;

const asOwner = (): ReqLike => ({ headers: { 'x-quill-account': accountId, 'x-quill-member': ownerId } });
const asMember = (): ReqLike => ({ headers: { 'x-quill-account': accountId, 'x-quill-member': memberId } });

const LOCAL_ENV = {
  NODE_ENV: 'test',
  DEV_LOGIN_EMAIL: undefined,
  AUTH_LOCAL_STRICT: undefined,
  SEED_DEMO_FORM: false,
  ONBOARDING_WIZARD: false,
} as never;

const ANALYTICS_ON = { PRODUCT_ANALYTICS_KEY: 'phc_test', PRODUCT_ANALYTICS_HOST: 'https://x.test' };

/**
 * A controller wired with the wizard on or off. `onboardingEnabled` is the
 * fourth AdminService argument, which is exactly the switch under test.
 */
function controllerWith(enabled: boolean, productAnalytics?: AnalyticsEffects) {
  const auth = new AuthService(db, new LocalAuthProvider(db, LOCAL_ENV));
  return new AdminCrudController(
    db,
    auth,
    new AdminService(db, undefined, undefined, enabled),
    {} as never,
    {} as never,
    undefined,
    productAnalytics,
  );
}

async function formCount(): Promise<number> {
  const row = await db.get<{ n: number }>(
    sql`SELECT COUNT(*) AS n FROM form WHERE account_id = ${accountId}`,
  );
  return Number(row?.n ?? 0);
}

async function capturedEvents(): Promise<string[]> {
  const rows: OutboxRow[] = await listOutbox(db, { kind: 'analytics' });
  return rows.map((r) => (JSON.parse(String(r.payload)) as { event: string }).event);
}

/** The same rows, with their properties — for assertions about what was sent. */
async function capturedPayloads(): Promise<
  { event: string; properties?: Record<string, unknown> }[]
> {
  const rows: OutboxRow[] = await listOutbox(db, { kind: 'analytics' });
  return rows.map(
    (r) => JSON.parse(String(r.payload)) as { event: string; properties?: Record<string, unknown> },
  );
}

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  accountId = 'acc_onb';
  ownerId = 'mem_owner';
  memberId = 'mem_plain';
  await db.run(
    sql`INSERT INTO account (id, code, name, created_at) VALUES (${accountId}, ${'onb'}, ${'Onb'}, 1000)`,
  );
  await db.run(
    sql`INSERT INTO member (id, account_id, email, role, status, created_at)
        VALUES (${ownerId}, ${accountId}, ${'owner@test.local'}, ${'owner'}, ${'active'}, 1000)`,
  );
  await db.run(
    sql`INSERT INTO member (id, account_id, email, role, status, created_at)
        VALUES (${memberId}, ${accountId}, ${'member@test.local'}, ${'member'}, ${'active'}, 1000)`,
  );
});

afterEach(async () => {
  await db.close();
});

describe('/v1/me — the dashboard gate', () => {
  it('never requires onboarding while the flag is OFF', async () => {
    // The whole feature has to be inert by default: a deployment that has not
    // opted in must not start bouncing people into a wizard.
    const me = await controllerWith(false).me(asOwner());
    expect(me?.onboardingRequired).toBe(false);
  });

  it('requires it for a brand-new account when the flag is ON', async () => {
    const me = await controllerWith(true).me(asOwner());
    expect(me?.onboardingRequired).toBe(true);
    expect(me?.onboardingCompletedAt).toBeNull();
  });

  it('stops requiring it once the wizard is finished', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'blank' });
    const me = await c.me(asOwner());
    expect(me?.onboardingRequired).toBe(false);
    expect(me?.onboardingCompletedAt).toBeGreaterThan(0);
  });

  it('does not require it for an account that PREDATES the wizard', async () => {
    // Migration 0011 backfills these, which is what keeps existing users out of
    // a wizard they never asked for. Modelled by the stamped column.
    await db.run(sql`UPDATE account SET onboarding_completed_at = 500 WHERE id = ${accountId}`);
    const me = await controllerWith(true).me(asOwner());
    expect(me?.onboardingRequired).toBe(false);
  });

  /**
   * The lockout. The gate is account-scoped, the endpoints are admin-scoped, and
   * nothing used to reconcile the two.
   *
   * A colleague joining an org whose owner abandoned the wizard was sent to
   * `/onboarding` by the dashboard layout, had every PATCH silently 403'd, had
   * the completion 403'd outright, and was bounced back to `/onboarding` by the
   * same gate when the action fell through to `/admin`. The wizard renders no
   * sidebar and no sign-out, so that loop had no exit at all.
   */
  it('does NOT require it of a plain member — they cannot complete it', async () => {
    const me = await controllerWith(true).me(asMember());
    expect(me?.onboardingRequired).toBe(false);
    // Still genuinely un-onboarded — the account state is unchanged, only who is
    // asked to fix it.
    expect(me?.onboardingCompletedAt).toBeNull();
  });

  it('does not require it of an owner who already finished it in ANOTHER workspace (asked per person, not per workspace)', async () => {
    // The same human (one identity-service subject) owns a second, older
    // local account that is stamped: they did the wizard there. The account
    // under test predates their membership (created by a colleague's access
    // grant, so never stamped) and now names them owner.
    const other = randomUUID();
    await db.run(
      sql`INSERT INTO account (id, code, name, created_at, onboarding_completed_at)
          VALUES (${other}, ${'o' + other.slice(0, 6)}, 'Elsewhere', 1000, 900)`,
    );
    await db.run(
      sql`INSERT INTO member (id, account_id, external_id, email, role, status, created_at)
          VALUES (${randomUUID()}, ${other}, 'sub-human', 'owner@test.local', 'owner', 'active', 1000)`,
    );
    await db.run(sql`UPDATE member SET external_id = 'sub-human' WHERE id = ${ownerId}`);
    const me = await controllerWith(true).me(asOwner());
    expect(me?.onboardingRequired).toBe(false);
    // The account itself is still genuinely un-onboarded; only who is asked changed.
    expect(me?.onboardingCompletedAt).toBeNull();
  });

  it('still requires it of the owner of that same un-onboarded account', async () => {
    const c = controllerWith(true);
    expect((await c.me(asMember()))?.onboardingRequired).toBe(false);
    expect((await c.me(asOwner()))?.onboardingRequired).toBe(true);
  });
});

describe('PATCH /v1/account/onboarding', () => {
  it('stores the answer and reports it back', async () => {
    const res = await controllerWith(true).saveOnboarding(asOwner(), {
      role: 'founder',
      lastStep: 'role',
    });
    expect(res.saved).toBe(true);
    expect(res.onboarding).toMatchObject({ version: 1, role: 'founder', lastStep: 'role' });
  });

  it('writes nothing while the flag is OFF', async () => {
    const res = await controllerWith(false).saveOnboarding(asOwner(), {
      role: 'founder',
      lastStep: 'role',
    });
    expect(res.saved).toBe(false);
    expect((await getAccountOnboarding(db, accountId))?.onboarding).toBeNull();
  });

  it('scopes the write to the PRINCIPAL, ignoring an account id in the body', async () => {
    // Anyone can craft a body; letting it name an account would let a stranger
    // overwrite someone else's onboarding.
    const other = 'acc_other';
    await db.run(
      sql`INSERT INTO account (id, code, name, created_at) VALUES (${other}, ${'oth'}, ${'Oth'}, 1000)`,
    );
    await controllerWith(true).saveOnboarding(asOwner(), {
      accountId: other,
      role: 'sales',
      lastStep: 'role',
    } as never);
    expect((await getAccountOnboarding(db, other))?.onboarding).toBeNull();
    expect((await getAccountOnboarding(db, accountId))?.onboarding).toMatchObject({ role: 'sales' });
  });

  it('rejects a plain member — onboarding describes the WORKSPACE', async () => {
    await expect(
      controllerWith(true).saveOnboarding(asMember(), { role: 'sales', lastStep: 'role' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not throw on a junk body — a 400 behind an unskippable wizard is a dead end', async () => {
    const res = await controllerWith(true).saveOnboarding(asOwner(), { role: 'astronaut' });
    expect(res.saved).toBe(false);
  });

  it('strips an enum value the product does not offer', async () => {
    // The body is client-supplied, so the schema is the only thing keeping a
    // made-up role out of the column the funnel groups by.
    const res = await controllerWith(true).saveOnboarding(asOwner(), {
      role: 'sales',
      industry: 'not-a-real-industry',
      lastStep: 'industry',
    });
    expect(res.saved).toBe(false);
    expect((await getAccountOnboarding(db, accountId))?.onboarding).toBeNull();
  });
});

describe('POST /v1/account/onboarding/complete', () => {
  it('creates the first form from the chosen template', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), {
      template: 'lead-qualifier',
    });
    expect(res.completed).toBe(true);
    expect(res.formId).toBeTruthy();

    const form = await db.get<{ name: string; config: unknown }>(
      sql`SELECT name, config FROM form WHERE id = ${res.formId!}`,
    );
    expect(form?.name).toBe('Lead qualifier');
    // The config comes from the server-side registry, never the request body.
    expect(JSON.stringify(form?.config)).toContain('team_size');
  });

  it('records the AUTHOR from the principal', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), { template: 'blank' });
    const row = await db.get<{ created_by: string | null }>(
      sql`SELECT created_by FROM form WHERE id = ${res.formId!}`,
    );
    expect(row?.created_by).toBe(ownerId);
  });

  it('leaves `blank` as an empty form, matching the dashboard default', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), { template: 'blank' });
    const form = await db.get<{ config: unknown }>(
      sql`SELECT config FROM form WHERE id = ${res.formId!}`,
    );
    expect(JSON.parse(String(form?.config)).steps).toEqual([]);
  });

  it('a SECOND call creates no second form and points at the first', async () => {
    // A double-click must not leave the account with two "first" forms.
    const c = controllerWith(true);
    const first = await c.completeOnboarding(asOwner(), { template: 'lead-qualifier' });
    const second = await c.completeOnboarding(asOwner(), { template: 'application' });

    expect(second.completed).toBe(false);
    expect(second.formId).toBe(first.formId);
    expect(await formCount()).toBe(1);
  });

  it('a second call does not overwrite the recorded template', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'lead-qualifier' });
    await c.completeOnboarding(asOwner(), { template: 'application' });
    expect((await getAccountOnboarding(db, accountId))?.onboarding?.template).toBe('lead-qualifier');
  });

  it('leaves the first form to the chat with Dapti: a new workspace ends with no form at all', async () => {
    const analytics = new AnalyticsEffects(db, ANALYTICS_ON as never);
    const c = controllerWith(true, analytics);
    const res = await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', role: 'founder', useCase: 'leads' });
    // `formId` null is what keeps the wizard out of the builder.
    expect(res).toEqual({ completed: true, formId: null });
    expect(await formCount()).toBe(0);
    const state = await getAccountOnboarding(db, accountId);
    expect(state?.completedAt).toBeTruthy();
    expect(state?.onboarding).toMatchObject({ role: 'founder', useCase: 'leads' });
    expect(state?.onboarding).not.toHaveProperty('formId');
    // Completed, with the chat named; no form announced, since none was born.
    const payloads = await capturedPayloads();
    const completed = payloads.find((e) => e.event === 'forms_onboarding_completed')?.properties;
    expect(completed).toMatchObject({ start: 'chat', form_id: null });
    expect(completed).not.toHaveProperty('demo_form_id');
    expect(payloads.filter((e) => e.event === 'forms_form_created')).toHaveLength(0);
    // The gate lets them through to the home, where the chat is.
    const me = await c.me(asOwner());
    expect(me?.onboardingRequired).toBe(false);
    expect(me?.onboardingDemoFormId).toBeNull();
  });

  it('makes none for any use case, in either language, nor for a web that still asks for a demo', async () => {
    for (const [i, extra] of [
      { useCase: 'feedback', locale: 'es' },
      { useCase: 'event', locale: 'en' },
      { useCase: 'other', locale: 'es' },
      { useCase: 'leads', demo: true },
      {},
    ].entries()) {
      await db.run(sql`UPDATE account SET onboarding = NULL, onboarding_completed_at = NULL WHERE id = ${accountId}`);
      const res = await controllerWith(true).completeOnboarding(asOwner(), { template: 'blank', start: 'chat', ...extra });
      expect(res, String(i)).toEqual({ completed: true, formId: null });
    }
    expect(await formCount()).toBe(0);
  });

  it('sends a double-submit on the chat path home at once, with no form either', async () => {
    const c = controllerWith(true);
    const body = { template: 'blank', start: 'chat', useCase: 'leads' } as const;
    const started = Date.now();
    const [a, b] = await Promise.all([c.completeOnboarding(asOwner(), body), c.completeOnboarding(asOwner(), body)]);
    expect([a.completed, b.completed].sort()).toEqual([false, true]);
    expect([a.formId, b.formId]).toEqual([null, null]);
    // The loser used to wait for the winner's demo to be recorded.
    expect(Date.now() - started).toBeLessThan(1000);
    expect(await formCount()).toBe(0);
  });

  it('leaves the demo an earlier workspace already has where it is, and still names it', async () => {
    // Made by an earlier version: the form stays and /v1/me keeps it out of
    // "has this workspace made its first form".
    const made = await createForm(db, accountId, { name: 'Demo', config: { version: 1, steps: [] }, createdVia: 'web' }, ownerId);
    if (!made.ok) throw new Error('no demo');
    const demo = made.value.id;
    const blob = JSON.stringify({ version: 1, useCase: 'leads', formId: demo, formIsDemo: true });
    await db.run(sql`UPDATE account SET onboarding = ${blob}, onboarding_completed_at = ${2000} WHERE id = ${accountId}`);
    const c = controllerWith(true);
    expect((await c.me(asOwner()))?.onboardingDemoFormId).toBe(demo);
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', useCase: 'leads' });
    expect(await formCount()).toBe(1);
    expect((await getFormById(db, accountId, demo))?.name).toBe('Demo');
  });

  it('names no demo for a template form: that one the person chose', async () => {
    const c = controllerWith(true);
    const res = await c.completeOnboarding(asOwner(), { template: 'lead-qualifier' });
    expect(res.formId).toBeTruthy();
    expect((await c.me(asOwner()))?.onboardingDemoFormId).toBeNull();
  });

  it('makes no form for the resource hub\'s flow, whose arrival is the playbook', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), {
      template: 'blank',
      start: 'chat',
      flow: 'hub',
      playbook: 'hook-de-dolor',
    });
    expect(res).toEqual({ completed: true, formId: null });
    expect(await formCount()).toBe(0);
  });

  it('keeps the template path as it was: the template form', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), {
      template: 'lead-qualifier',
      useCase: 'leads',
    });
    expect(res.formId).toBeTruthy();
    expect(await formCount()).toBe(1);
  });

  it('reads an unknown start as the template path', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), { template: 'blank', start: 'nope' });
    expect(res.completed).toBe(true);
    expect(res.formId).toBeTruthy();
  });

  it('rejects an unknown template rather than quietly building a different form', async () => {
    await expect(
      controllerWith(true).completeOnboarding(asOwner(), { template: 'nope' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await formCount()).toBe(0);
  });

  it('rejects a prototype-chain key smuggled in as a template', async () => {
    await expect(
      controllerWith(true).completeOnboarding(asOwner(), { template: 'constructor' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a plain member', async () => {
    await expect(
      controllerWith(true).completeOnboarding(asMember(), { template: 'blank' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates nothing while the flag is OFF', async () => {
    const res = await controllerWith(false).completeOnboarding(asOwner(), { template: 'blank' });
    expect(res).toEqual({ completed: false, formId: null });
    expect(await formCount()).toBe(0);
  });

  it('emits forms_onboarding_completed exactly once', async () => {
    const analytics = new AnalyticsEffects(db, ANALYTICS_ON as never);
    const c = controllerWith(true, analytics);
    await c.completeOnboarding(asOwner(), { template: 'customer-feedback' });
    await c.completeOnboarding(asOwner(), { template: 'blank' });

    const events = (await capturedEvents()).filter((e) => e === 'forms_onboarding_completed');
    expect(events).toHaveLength(1);
  });

  // The activation funnel's second stage. The wizard creates a form without
  // going through `createForm`/`duplicateForm`, the only two other emitters, so
  // without this the whole wizard cohort reads as "never made a form" — and
  // because the funnel is ordered, every stage after it becomes unreachable too.
  it('emits forms_form_created so the wizard cohort enters the activation funnel', async () => {
    const analytics = new AnalyticsEffects(db, ANALYTICS_ON as never);
    const c = controllerWith(true, analytics);
    const res = await c.completeOnboarding(asOwner(), { template: 'lead-qualifier' });

    const created = (await capturedPayloads()).filter((e) => e.event === 'forms_form_created');
    expect(created).toHaveLength(1);
    // The id must be the form the wizard actually built, not just any truthy
    // value: a funnel stage pointing at a form that does not exist is worse
    // than a missing one.
    expect(created[0]?.properties).toMatchObject({
      form_id: res.formId,
      from_onboarding: true,
      template: 'lead-qualifier',
    });
  });

  it('does not re-announce the form when a second claim loses', async () => {
    const analytics = new AnalyticsEffects(db, ANALYTICS_ON as never);
    const c = controllerWith(true, analytics);
    await c.completeOnboarding(asOwner(), { template: 'blank' });
    await c.completeOnboarding(asOwner(), { template: 'blank' });

    const created = (await capturedEvents()).filter((e) => e === 'forms_form_created');
    expect(created).toHaveLength(1);
  });

  it('preserves the answers gathered on the way', async () => {
    const c = controllerWith(true);
    await c.saveOnboarding(asOwner(), { role: 'marketing', lastStep: 'role' });
    await c.saveOnboarding(asOwner(), { industry: 'marketing_advertising', lastStep: 'industry' });
    await c.saveOnboarding(asOwner(), { useCase: 'feedback', lastStep: 'use_case' });
    await c.completeOnboarding(asOwner(), { template: 'customer-feedback' });

    expect((await getAccountOnboarding(db, accountId))?.onboarding).toMatchObject({
      role: 'marketing',
      industry: 'marketing_advertising',
      useCase: 'feedback',
      template: 'customer-feedback',
      lastStep: 'template',
    });
  });

  /**
   * The template screen arms its CTA the moment question three is answered, so
   * the completion can be sent before that answer's PATCH has landed. Carrying
   * the answers ON the completion is what makes the record independent of which
   * request wins.
   */
  it('stores answers that arrive WITH the completion, never having been PATCHed', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), {
      template: 'lead-qualifier',
      role: 'founder',
      industry: 'computer_software',
      useCase: 'leads',
    });

    expect((await getAccountOnboarding(db, accountId))?.onboarding).toMatchObject({
      role: 'founder',
      industry: 'computer_software',
      useCase: 'leads',
      template: 'lead-qualifier',
    });
  });

  it('names the form in the locale the wizard rendered its cards in', async () => {
    // The card said "Calificador de leads"; a form called "Lead qualifier" is a
    // different answer to the same click.
    const res = await controllerWith(true).completeOnboarding(asOwner(), {
      template: 'lead-qualifier',
      locale: 'es',
    });
    const form = await db.get<{ name: string }>(sql`SELECT name FROM form WHERE id = ${res.formId!}`);
    expect(form?.name).toBe('Calificador de leads');
  });

  it('falls back to the registry name when no locale is named', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), { template: 'blank' });
    const form = await db.get<{ name: string }>(sql`SELECT name FROM form WHERE id = ${res.formId!}`);
    expect(form?.name).toBe('Untitled form');
  });

  /**
   * The losing claim used to be handed `ORDER BY created_at ASC LIMIT 1` — the
   * account's OLDEST form. On an account that already had one, that is an
   * unrelated form, and the loser lands in it with the first-run tour armed.
   */
  it('sends a losing claim to the form the WINNER made, not the oldest one', async () => {
    // A form that predates the wizard entirely — a re-gated workspace, or a fork
    // that toggled the flag off and on.
    await db.run(
      sql`INSERT INTO form (id, account_id, name, slug, config, created_at, updated_at)
          VALUES (${'form_old'}, ${accountId}, ${'Older form'}, ${'older'},
            ${'{"version":1,"steps":[]}'}, 100, 100)`,
    );

    const c = controllerWith(true);
    const winner = await c.completeOnboarding(asOwner(), { template: 'lead-qualifier' });
    const loser = await c.completeOnboarding(asOwner(), { template: 'lead-qualifier' });

    expect(loser.completed).toBe(false);
    expect(loser.formId).toBe(winner.formId);
    expect(loser.formId).not.toBe('form_old');
  });

  it('records the created form id on the account, so the loser has something to read', async () => {
    const res = await controllerWith(true).completeOnboarding(asOwner(), { template: 'blank' });
    expect((await getAccountOnboarding(db, accountId))?.onboarding?.formId).toBe(res.formId);
  });
});

describe('the guided onboarding: /v1/me and POST /v1/account/onboarding/finish-later', () => {
  const CHAT = { template: 'blank', start: 'chat', flow: 'hub' } as const;
  const finishInChat = async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), CHAT);
    return c;
  };
  const publishOne = async (c: AdminCrudController) => {
    const form = await c.createForm(asOwner(), { name: 'First', config: { version: 1, steps: [] } });
    await c.updateForm(asOwner(), form.id, {
      config: { version: 1, steps: [{ key: 'a', type: 'text', question: 'A' }] },
    });
    await c.publishForm(asOwner(), form.id);
    return form.id;
  };

  it('is on for who finished the wizard in the chat, and says once a form exists', async () => {
    const c = await finishInChat();
    expect((await c.me(asOwner()))?.guidedOnboarding).toEqual({ hasForm: false });
    await c.createForm(asOwner(), { name: 'Draft', config: { version: 1, steps: [] } });
    expect((await c.me(asOwner()))?.guidedOnboarding).toEqual({ hasForm: true });
  });

  it('is off for an invited member of that same workspace', async () => {
    const c = await finishInChat();
    expect((await c.me(asMember()))?.guidedOnboarding).toBeNull();
  });

  it('is off before the wizard, on the template path, on the way elsewhere, and on an account that predates it', async () => {
    const c = controllerWith(true);
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();
    await c.completeOnboarding(asOwner(), { template: 'blank' });
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();

    const reset = () => db.run(sql`UPDATE account SET onboarding = NULL, onboarding_completed_at = NULL WHERE id = ${accountId}`);
    await reset();
    // `demo: false`: the signup lands on another page, the chat never leads it.
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', demo: false });
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();

    await reset();
    await db.run(
      sql`UPDATE account SET onboarding = ${'{"version":1,"template":"blank","lastStep":"template"}'}, onboarding_completed_at = 500
          WHERE id = ${accountId}`,
    );
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();
  });

  it('"I\'ll finish later" ends it for every later request, and twice is fine', async () => {
    const c = await finishInChat();
    expect(await c.finishOnboardingLater(asOwner())).toEqual({ ok: true });
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();
    expect(await c.finishOnboardingLater(asOwner())).toEqual({ ok: true });
  });

  it('says when it ended for this person, so a guide reopened later makes no offer', async () => {
    const c = await finishInChat();
    expect((await c.me(asOwner()))?.guidedOnboardingEnded).toBe(false);
    await c.finishOnboardingLater(asOwner());
    expect((await c.me(asOwner()))?.guidedOnboardingEnded).toBe(true);
    // Another member was never guided: nothing ended for them.
    expect((await c.me(asMember()))?.guidedOnboardingEnded).toBe(false);
  });

  it('"No, thanks" to a guide\'s offer is told apart from leaving for later, and only for that person', async () => {
    const c = await finishInChat();
    expect((await c.me(asOwner()))?.guideOfferDeclined).toBe(false);
    // "I'll finish later" ends it, and is no "No, thanks": a guide still offers.
    await c.finishOnboardingLater(asOwner());
    expect(await c.me(asOwner())).toMatchObject({ guidedOnboardingEnded: true, guideOfferDeclined: false });
    // The "No, thanks" after that is recorded, for every later request.
    expect(await c.finishOnboardingLater(asOwner(), { declinedOffer: true })).toEqual({ ok: true });
    expect(await c.me(asOwner())).toMatchObject({ guidedOnboarding: null, guidedOnboardingEnded: true, guideOfferDeclined: true });
    // Another member was never guided: their own "No, thanks" records nothing, and they see none.
    await c.finishOnboardingLater(asMember(), { declinedOffer: true });
    expect((await c.me(asMember()))?.guideOfferDeclined).toBe(false);
  });

  it('"No, thanks" during the guided onboarding ends it too', async () => {
    const c = await finishInChat();
    await c.finishOnboardingLater(asOwner(), { declinedOffer: true });
    expect(await c.me(asOwner())).toMatchObject({ guidedOnboarding: null, guidedOnboardingEnded: true, guideOfferDeclined: true });
  });

  it('a member\'s "No, thanks" records nothing for the guided person', async () => {
    const c = await finishInChat();
    await c.finishOnboardingLater(asMember(), { declinedOffer: true });
    expect(await c.me(asOwner())).toMatchObject({ guidedOnboarding: { hasForm: false }, guideOfferDeclined: false });
  });

  it('a member calling it ends nobody else\'s onboarding', async () => {
    const c = await finishInChat();
    expect(await c.finishOnboardingLater(asMember())).toEqual({ ok: true });
    expect((await c.me(asOwner()))?.guidedOnboarding).toEqual({ hasForm: false });
  });

  it('the person can always leave, even without an admin role by then', async () => {
    const c = await finishInChat();
    await db.run(sql`UPDATE member SET role = 'member' WHERE id = ${ownerId}`);
    expect(await c.finishOnboardingLater(asOwner())).toEqual({ ok: true });
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();
  });

  it('publishing the first form ends it, and deleting that form does not bring it back', async () => {
    const c = await finishInChat();
    const id = await publishOne(c);
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();
    await c.deleteForm(asOwner(), id);
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();
  });

  it('ends too when that form is published and deleted before the person loads the dashboard', async () => {
    const c = await finishInChat();
    await c.deleteForm(asMember(), await publishOne(c));
    expect((await c.me(asOwner()))?.guidedOnboarding).toBeNull();
  });

  it('deleting a draft ends nothing', async () => {
    const c = await finishInChat();
    const draft = await c.createForm(asOwner(), { name: 'Draft', config: { version: 1, steps: [] } });
    await c.deleteForm(asOwner(), draft.id);
    expect((await c.me(asOwner()))?.guidedOnboarding).toEqual({ hasForm: false });
  });
});

describe('POST /v1/account/onboarding/celebrate: the confetti, once per workspace', () => {
  const publishOne = async (c: AdminCrudController) => {
    const form = await c.createForm(asOwner(), { name: 'First', config: { version: 1, steps: [] } });
    await c.updateForm(asOwner(), form.id, {
      config: { version: 1, steps: [{ key: 'a', type: 'text', question: 'A' }] },
    });
    await c.publishForm(asOwner(), form.id);
    return form.id;
  };

  it('answers yes once the first form is live, and no to every later call, whoever makes it', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', flow: 'hub' });
    expect(await c.celebrateOnboarding(asOwner())).toEqual({ celebrate: false });
    await publishOne(c);
    expect(await c.celebrateOnboarding(asOwner())).toEqual({ celebrate: true });
    expect(await c.celebrateOnboarding(asOwner())).toEqual({ celebrate: false });
    expect(await c.celebrateOnboarding(asMember())).toEqual({ celebrate: false });
    // Publishing changes later celebrates nothing.
    await publishOne(c);
    expect(await c.celebrateOnboarding(asOwner())).toEqual({ celebrate: false });
  });
});

describe('the wizard and the demo seed are mutually exclusive', () => {
  const log = new Logger('test');

  it('seeds the demo form when only SEED_DEMO_FORM is on', async () => {
    await maybeSeedDemoForm(db, accountId, { SEED_DEMO_FORM: true, ONBOARDING_WIZARD: false }, log);
    expect(await formCount()).toBe(1);
  });

  it('seeds NOTHING when the wizard is on', async () => {
    // Structural, not stylistic: `seedDemoFormForAccount` only writes into an
    // account with zero forms, so a demo seeded at first login would make the
    // account non-empty and the form the person picked a template for would
    // silently never be created.
    await maybeSeedDemoForm(db, accountId, { SEED_DEMO_FORM: true, ONBOARDING_WIZARD: true }, log);
    expect(await formCount()).toBe(0);
  });

  it('lets the wizard create the first form on an account the seed skipped', async () => {
    await maybeSeedDemoForm(db, accountId, { SEED_DEMO_FORM: true, ONBOARDING_WIZARD: true }, log);
    const res = await controllerWith(true).completeOnboarding(asOwner(), { template: 'application' });
    expect(res.completed).toBe(true);
    expect(await formCount()).toBe(1);
  });
});

describe('/v1/me: what the person said about their business in the wizard', () => {
  const words = { industry: 'other', industryText: 'Agricultura', useCase: 'other', purpose: 'Agendar visitas' } as const;

  it('hands the web what they wrote, once the wizard is done', async () => {
    const c = controllerWith(true);
    await c.saveOnboarding(asOwner(), { ...words, lastStep: 'template' });
    expect((await c.me(asOwner()))?.onboardingAbout).toBeNull();
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', locale: 'es', ...words });
    expect((await c.me(asOwner()))?.onboardingAbout).toEqual({ purpose: 'Agendar visitas', industry: 'Agricultura' });
  });

  it.each([
    ['es', 'Construcción'],
    ['en', 'Construction'],
  ])('names an industry of the list by the label they saw (%s)', async (locale, industry) => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', locale, industry: 'construction', useCase: 'leads' });
    expect((await c.me(asOwner()))?.onboardingAbout).toEqual({ industry });
  });

  it('is null when they said nothing of the sort: "other" with no text, or never asked', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', locale: 'es', industry: 'other', useCase: 'leads' });
    expect((await c.me(asOwner()))?.onboardingAbout).toBeNull();
  });

  it('stays with who can answer the wizard: a plain member does not get it', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', locale: 'es', ...words });
    expect((await c.me(asMember()))?.onboardingAbout).toBeNull();
  });

  it('hands the web the CRM and the country of the phone, to the owner only', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', locale: 'es', useCase: 'leads', crm: 'hubspot', phone: '+573005550142' });
    expect((await c.me(asOwner()))?.onboardingSetup).toEqual({ crm: 'hubspot', phoneCountry: 'CO' });
    expect((await c.me(asMember()))?.onboardingSetup).toBeNull();
  });

  it('no CRM and no phone: nothing to hand', async () => {
    const c = controllerWith(true);
    await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', locale: 'es', useCase: 'leads', crm: 'none' });
    expect((await c.me(asOwner()))?.onboardingSetup).toBeNull();
  });

  it('a text that is no text costs neither the progress nor the completion', async () => {
    const c = controllerWith(true);
    expect((await c.saveOnboarding(asOwner(), { useCase: 'other', purpose: { a: 1 }, lastStep: 'template' })).saved).toBe(true);
    const res = await c.completeOnboarding(asOwner(), { template: 'blank', start: 'chat', useCase: 'other', purpose: ['x'] });
    expect(res.completed).toBe(true);
    expect((await getAccountOnboarding(db, accountId))?.onboarding?.useCase).toBe('other');
  });
});
