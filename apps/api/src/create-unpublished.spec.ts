/**
 * POST /v1/forms with `publish: false`: a form born UNPUBLISHED, through the
 * REAL admin controller on in-memory SQLite (the harness of
 * draft-publish.spec.ts).
 *
 *   - the config sent becomes the draft; the live config is an empty shell, so
 *     the public surface serves nothing of it;
 *   - publish makes it live, discard leaves it empty and still unpublished;
 *   - the list says it was never published (`liveStepCount` 0);
 *   - leaving `publish` out (or `true`) creates a live form, as before;
 *   - another workspace can neither see nor publish it.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { createDb, migrate, seed, getPublishedForm, sql, type Db } from '@quill/db';
import { AdminCrudController } from './admin-crud.controller';
import { AdminService } from './admin.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { SubmissionService } from './submission.service';
import { EmailEffects } from './email-effects';
import { SubmissionNotifier, LogOnlyEmailProvider } from '@quill/notifications';
import { AuthService } from './auth.service';
import { LocalAuthProvider } from './auth.provider';
import type { HostPrincipal, ReqLike } from './auth.provider';

let db: Db;
let auth: AuthService;
let controller: AdminCrudController;

/** No identity: the local provider resolves the seeded demo owner. */
const asOwner = (): ReqLike => ({ headers: {} });

const CONFIG = {
  version: 1,
  language: 'es',
  steps: [
    { key: 'name', type: 'name', question: '¿Cómo te llamas?', required: true },
    { key: 'email', type: 'email', question: '¿Tu correo?', required: true },
  ],
};

const WEBHOOK = {
  id: 'wh-1',
  type: 'webhook',
  enabled: true,
  settings: { url: 'https://hooks.example.com/forms' },
};

function controllerAs(principal: () => Promise<HostPrincipal>): AdminCrudController {
  const as = { resolveHost: principal } as unknown as AuthService;
  return new AdminCrudController(db, as, new AdminService(db), {} as never, {} as never);
}

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  await seed(db); // account "acme"
  const provider = new LocalAuthProvider(db, {
    NODE_ENV: 'test',
    DEV_LOGIN_EMAIL: undefined,
    AUTH_LOCAL_STRICT: undefined,
    SEED_DEMO_FORM: false,
    ONBOARDING_WIZARD: false,
  });
  auth = new AuthService(db, provider);
  controller = new AdminCrudController(db, auth, new AdminService(db), {} as never, {} as never);
});

afterEach(async () => {
  await db.close();
});

const steps = (c: unknown) => ((c as { steps?: unknown[] } | null)?.steps ?? []) as Array<{ key: string }>;

describe('POST /v1/forms with publish: false', () => {
  it('stores the config as a draft and serves nothing of it publicly', async () => {
    const created = await controller.createForm(asOwner(), { name: 'Encuesta', config: CONFIG, publish: false });

    expect(steps(created.draftConfig).map((s) => s.key)).toEqual(['name', 'email']);
    expect(steps(created.config)).toEqual([]);
    expect(created.publishedAt ?? null).toBeNull();
    // The shell keeps the language, so the notice the link shows is in it.
    expect((created.config as { language?: string }).language).toBe('es');
    // dForms filled the look in: into the draft, the config the author wrote.
    expect((created.draftConfig as { branding?: unknown }).branding).toBeTruthy();

    const pub = await getPublishedForm(db, 'acme', created.slug);
    expect(pub).not.toBeNull();
    expect(steps(pub!.config)).toEqual([]);
    expect(JSON.stringify(pub)).not.toContain('¿Tu correo?');
  });

  it('keeps destinations on the live form, never in the draft', async () => {
    const created = await controller.createForm(asOwner(), {
      name: 'Con webhook',
      config: { ...CONFIG, destinations: [WEBHOOK] },
      publish: false,
    });
    expect((created.draftConfig as { destinations?: unknown }).destinations).toBeUndefined();
    const live = (created.config as { destinations?: Array<{ id: string }> }).destinations ?? [];
    expect(live.map((d) => d.id)).toEqual(['wh-1']);

    // Publishing carries them over, as for any draft.
    const published = await controller.publishForm(asOwner(), created.id);
    expect(((published.config as { destinations?: Array<{ id: string }> }).destinations ?? []).map((d) => d.id)).toEqual([
      'wh-1',
    ]);
  });

  it('the public read of it serves only its language: no name, no look', async () => {
    const created = await controller.createForm(asOwner(), { name: 'Encuesta privada', config: CONFIG, publish: false });
    const submissions = new SubmissionService(
      db,
      new EmailEffects(new SubmissionNotifier(new LogOnlyEmailProvider()), db),
    );
    const pub = await submissions.publicForm('acme', created.slug);
    expect(pub).not.toBeNull();
    expect(pub!.name).toBe('');
    expect(pub!.config).toEqual({ version: 1, steps: [], language: 'es' });
    expect(JSON.stringify(pub)).not.toContain('Encuesta privada');

    // Once published, the read is the full form again.
    await controller.publishForm(asOwner(), created.id, { expectedUpdatedAt: created.updatedAt });
    const live = await submissions.publicForm('acme', created.slug);
    expect(live!.name).toBe('Encuesta privada');
    expect(steps(live!.config).map((s) => s.key)).toEqual(['name', 'email']);
  });

  it('publish makes the draft live at the public link', async () => {
    const created = await controller.createForm(asOwner(), { name: 'Encuesta', config: CONFIG, publish: false });
    const published = await controller.publishForm(asOwner(), created.id, { expectedUpdatedAt: created.updatedAt });

    expect(published.draftConfig == null).toBe(true);
    expect(steps(published.config).map((s) => s.key)).toEqual(['name', 'email']);
    expect(published.publishedAt).not.toBeNull();
    const pub = await getPublishedForm(db, 'acme', created.slug);
    expect(steps(pub!.config).map((s) => s.key)).toEqual(['name', 'email']);
  });

  it('discard leaves the form empty and still unpublished', async () => {
    const created = await controller.createForm(asOwner(), { name: 'Encuesta', config: CONFIG, publish: false });
    const discarded = await controller.discardDraft(asOwner(), created.id, {});

    expect(discarded.draftConfig == null).toBe(true);
    expect(steps(discarded.config)).toEqual([]);
    expect(discarded.publishedAt ?? null).toBeNull();
    const pub = await getPublishedForm(db, 'acme', created.slug);
    expect(steps(pub!.config)).toEqual([]);
  });

  it('the list reports it as never published', async () => {
    const draft = await controller.createForm(asOwner(), { name: 'Borrador', config: CONFIG, publish: false });
    const live = await controller.createForm(asOwner(), { name: 'Publicado', config: CONFIG });
    const list = (await controller.listForms(asOwner(), {})) as Array<{ id: string; hasDraft: boolean; liveStepCount: number }>;

    expect(list.find((f) => f.id === draft.id)).toMatchObject({ hasDraft: true, liveStepCount: 0 });
    expect(list.find((f) => f.id === live.id)).toMatchObject({ hasDraft: false, liveStepCount: 2 });
  });

  it('has analytics like any form with no answers yet, alone and in the workspace view', async () => {
    const draft = await controller.createForm(asOwner(), { name: 'Borrador', config: CONFIG, publish: false });
    const analytics = new AnalyticsController(db, auth, new AnalyticsService(db));

    const one = (await analytics.formAnalytics(asOwner(), draft.id)) as unknown as Record<string, unknown>;
    expect(one).toMatchObject({ submissions: 0 });
    const all = (await analytics.formsAnalytics(asOwner(), draft.id)) as unknown as {
      forms: Array<{ id: string }>;
      missing: string[];
    };
    expect(all.missing).toEqual([]);
    expect(all.forms.map((f) => f.id)).toContain(draft.id);
  });

  it('refuses answers, funnel events and bookings until it is published, and writes nothing', async () => {
    const draft = await controller.createForm(asOwner(), {
      name: 'Borrador',
      config: { ...CONFIG, destinations: [WEBHOOK] },
      publish: false,
    });
    const submissions = new SubmissionService(
      db,
      new EmailEffects(new SubmissionNotifier(new LogOnlyEmailProvider()), db),
    );
    const refused = { error: 'NOT_PUBLISHED', status: 404 };
    expect(
      await submissions.submit('acme', draft.slug, { sessionId: 's1', data: { x: 'spam' }, partial: false } as never),
    ).toMatchObject(refused);
    expect(await submissions.event('acme', draft.slug, { sessionId: 's1', type: 'view' })).toMatchObject(refused);
    expect(
      await submissions.booking('acme', draft.slug, { sessionId: 's1', provider: 'calendly' }),
    ).toMatchObject(refused);
    const count = async (table: string) =>
      Number(
        (await db.get<{ n: unknown }>(sql`SELECT COUNT(*) AS n FROM ${sql.raw(table)} WHERE form_id = ${draft.id}`))!.n,
      );
    expect(await count('submission')).toBe(0);
    expect(await count('form_event')).toBe(0);
    expect(await count('booking_event')).toBe(0);
    const outbox = await db.get<{ n: unknown }>(sql`SELECT COUNT(*) AS n FROM outbox`);
    expect(Number(outbox!.n)).toBe(0);

    // Published, it takes answers (a partial save: no completeness check).
    await controller.publishForm(asOwner(), draft.id);
    const ok = await submissions.submit('acme', draft.slug, {
      sessionId: 's2',
      data: { email: 'ana@example.com' },
      partial: true,
    } as never);
    expect(ok).not.toHaveProperty('error');
  });

  it('refuses a publish that is not a boolean', async () => {
    await expect(
      controller.createForm(asOwner(), { name: 'Encuesta', config: CONFIG, publish: 'no' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('is open to an API key, with its stricter checks', async () => {
    const owner = await auth.resolveHost(asOwner());
    const viaKey = controllerAs(async () => ({ ...owner, via: 'api_key', apiKeyId: 'key_1' }));
    const created = await viaKey.createForm(asOwner(), { name: 'Por API', config: CONFIG, publish: false });
    expect(steps(created.draftConfig)).toHaveLength(2);
    expect(steps(created.config)).toEqual([]);
  });
});

describe('POST /v1/forms without publish: false', () => {
  it.each([undefined, true])('with publish %s the config is live at once, as before', async (publish) => {
    const created = await controller.createForm(asOwner(), {
      name: 'Encuesta',
      config: CONFIG,
      ...(publish === undefined ? {} : { publish }),
    });
    expect(created.draftConfig == null).toBe(true);
    expect(steps(created.config).map((s) => s.key)).toEqual(['name', 'email']);
    const pub = await getPublishedForm(db, 'acme', created.slug);
    expect(steps(pub!.config)).toHaveLength(2);
  });
});

describe('an unpublished form belongs to its workspace', () => {
  it('another workspace cannot read, list, publish or discard it', async () => {
    const created = await controller.createForm(asOwner(), { name: 'Privado', config: CONFIG, publish: false });
    const owner = await auth.resolveHost(asOwner());
    const stranger = controllerAs(async () => ({ ...owner, accountId: 'acct-elsewhere', memberId: 'member-elsewhere' }));

    await expect(stranger.getForm(asOwner(), created.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(stranger.publishForm(asOwner(), created.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(stranger.discardDraft(asOwner(), created.id, {})).rejects.toBeInstanceOf(NotFoundException);
    const list = (await stranger.listForms(asOwner(), {})) as Array<{ id: string }>;
    expect(list.map((f) => f.id)).not.toContain(created.id);

    // Still unpublished, with its draft, for its own workspace.
    const mine = await controller.getForm(asOwner(), created.id);
    expect(steps(mine.draftConfig)).toHaveLength(2);
    expect(steps(mine.config)).toEqual([]);
    const row = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM form WHERE id = ${created.id}`);
    expect(Number(row!.n)).toBe(1);
  });
});
