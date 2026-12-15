/**
 * The core public loop, end to end on in-memory SQLite: fetch the seeded form,
 * submit answers (score recomputed server-side), verify the row + the enqueued
 * outbox email, and record a funnel event.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createDb,
  migrate,
  seed,
  listOutbox,
  listSubmissions,
  recordFormEvent,
  upsertNotificationSetting,
  getAccountByCode,
  createForm,
  submissionFacetCounts,
  FORM_TEMPLATES,
  sql,
  type Db,
} from '@quill/db';
import { computeScore, nameFields, runtimeSteps, type Answers, type FormConfig } from '@quill/engine';
import { SubmissionNotifier, LogOnlyEmailProvider } from '@quill/notifications';
import { SubmissionService } from './submission.service';
import { EmailEffects } from './email-effects';
import { DestinationEffects } from './destination-effects';
import { NoopCaptchaVerifier, type CaptchaCheck, type CaptchaVerdict, type CaptchaVerifier } from './captcha';

let db: Db;
let svc: SubmissionService;

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  await seed(db);
  const email = new EmailEffects(new SubmissionNotifier(new LogOnlyEmailProvider()), db);
  svc = new SubmissionService(db, email);
});

afterEach(async () => {
  await db.close();
});

/**
 * The submit path fire-and-forgets its email enqueues (`void this.email…`);
 * yield one macrotask so those promise chains settle before asserting outbox
 * contents (the SQLite driver is synchronous — one turn drains everything).
 */
const flushEffects = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('public form', () => {
  it('serves the seeded form config', async () => {
    const f = await svc.publicForm('acme', 'lead-qualifier');
    expect(f?.name).toBe('Lead Qualifier');
    expect(f?.config.version).toBe(1);
    expect(f?.config.steps.length).toBeGreaterThan(0);
  });

  it('404s an unknown slug', async () => {
    expect(await svc.publicForm('acme', 'nope')).toBeNull();
  });
});

describe('submit', () => {
  it('persists the submission with a SERVER-computed score and enqueues the email', async () => {
    const out = await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-1',
      // founder(10) + team 20→(8) = 18 ≥ 12 → qualified. Client-sent score is impossible by design.
      data: { role: 'founder', team_size: 20, company: 'Acme', email: 'lead@acme.io' },
    });
    expect('error' in out).toBe(false);
    if ('error' in out) return;
    expect(out.score).toBe(18);
    expect(out.outcome).toBe('qualified');
    await flushEffects();

    const form = await db.get<{ id: string }>(sql`SELECT id FROM form WHERE slug = 'lead-qualifier' LIMIT 1`);
    const rows = await listSubmissions(db, form!.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.score).toBe(18);
    expect(rows[0]!.completedAt).not.toBeNull();

    // Durable emails: the owner notice AND the respondent confirmation (the
    // answers carried an email) were both enqueued as outbox rows.
    const outbox = await listOutbox(db, { kind: 'email' });
    expect(outbox.map((r) => r.action).sort()).toEqual([
      'submission_confirmed',
      'submission_received',
    ]);
    const confirmed = outbox.find((r) => r.action === 'submission_confirmed')!;
    const payload = JSON.parse(confirmed.payload!) as { to: string[]; respondentEmail: string };
    expect(payload.to).toEqual(['lead@acme.io']); // addressed to the respondent
    expect(payload.respondentEmail).toBe('lead@acme.io');
  });

  it('the owner notice carries no score for a form with no scoring, and the score for a scored one', async () => {
    const account = await db.get<{ id: string }>(sql`SELECT id FROM account WHERE code = 'acme' LIMIT 1`);
    const config: FormConfig = {
      version: 1,
      steps: [
        { key: 'email', type: 'email', question: 'Email?' },
        { key: 'plan', type: 'multiple_choice', question: 'Plan?', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },
      ],
    } as FormConfig;
    // No points, ranges or outcomes anywhere: the form has no scoring.
    const created = await createForm(db, account!.id, { name: 'No scoring', config });
    if (!created.ok) throw new Error('createForm failed');
    const slug = created.value.slug;
    const out = await svc.submit('acme', slug, { sessionId: 'sess-noscore', data: { email: 'x@acme.io', plan: 'a' } });
    expect('error' in out).toBe(false);
    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-scored',
      data: { role: 'founder', team_size: 20, company: 'Acme', email: 'lead@acme.io' },
    });
    await flushEffects();

    const notices = (await listOutbox(db, { kind: 'email' }))
      .filter((r) => r.action === 'submission_received')
      .map((r) => JSON.parse(r.payload!) as { formName: string; score: number | null });
    expect(notices.find((n) => n.formName === 'No scoring')!.score).toBeNull();
    expect(notices.find((n) => n.formName === 'Lead Qualifier')!.score).toBe(18);
  });

  it('the respondent receipt renders in the language the respondent saw, then the form language, then none', async () => {
    const localeOf = async (sessionId: string, extra: Record<string, unknown>, language?: 'en' | 'es') => {
      if (language) {
        const form = await db.get<{ id: string; config: string }>(
          sql`SELECT id, config FROM form WHERE slug = 'lead-qualifier' LIMIT 1`,
        );
        const config = JSON.parse(form!.config) as Record<string, unknown>;
        await db.run(
          sql`UPDATE form SET config = ${JSON.stringify({ ...config, language })} WHERE id = ${form!.id}`,
        );
      }
      await svc.submit('acme', 'lead-qualifier', {
        sessionId,
        data: { role: 'founder', team_size: 20, email: 'lead@acme.io' },
        ...extra,
      });
      await flushEffects();
      const rows = await listOutbox(db, { kind: 'email' });
      const confirmed = rows.filter((r) => r.action === 'submission_confirmed').pop()!;
      return (JSON.parse(confirmed.payload!) as { locale: string | null }).locale;
    };
    expect(await localeOf('sess-loc-none', {})).toBeNull();
    expect(await localeOf('sess-loc-seen', { locale: 'es' })).toBe('es');
    expect(await localeOf('sess-loc-form', {}, 'es')).toBe('es');
    // What the respondent SAW wins over the form default (a ?lang=en link on a Spanish form).
    expect(await localeOf('sess-loc-both', { locale: 'en' }, 'es')).toBe('en');
  });

  it('both emails carry the answers as resolved {label, value} rows in step order', async () => {
    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-answers',
      data: { role: 'founder', team_size: 20, company: 'Acme', email: 'lead@acme.io' },
    });
    await flushEffects();
    const outbox = await listOutbox(db, { kind: 'email' });
    expect(outbox).toHaveLength(2);
    for (const row of outbox) {
      const payload = JSON.parse(row.payload!) as { answers: Array<{ label: string; value: string }> };
      expect(payload.answers.map((a) => a.label)).toEqual([
        'What best describes you?',
        'How big is your team?',
        'What company do you work at?',
        'Where should we send the results?',
      ]);
      // Option VALUE → option LABEL, numbers stringified.
      expect(payload.answers[0]!.value).not.toBe('founder');
      expect(payload.answers[1]!.value).toBe('20');
      expect(payload.answers[2]!.value).toBe('Acme');
      expect(payload.answers[3]!.value).toBe('lead@acme.io');
    }
  });

  it('a re-landed complete enqueues NO second round of effects', async () => {
    // `callActionWithRetry` cannot abort an in-flight request, so a complete
    // that landed slowly IS retried and this method runs twice for one real
    // submission. The row dedupes itself; the effects must too — without the
    // gate, owner and respondent each got a duplicate email and a drained CRM
    // delivery duplicated its activity.
    const payload = {
      sessionId: 'sess-retry',
      data: { role: 'founder', team_size: 20, company: 'Acme', email: 'lead@acme.io' },
    };
    const first = await svc.submit('acme', 'lead-qualifier', payload);
    const retried = await svc.submit('acme', 'lead-qualifier', payload);
    await flushEffects();

    // Same verdict both times — the retry is invisible to the visitor.
    expect('error' in first || 'error' in retried).toBe(false);
    if ('error' in first || 'error' in retried) return;
    expect(retried.id).toBe(first.id);
    expect(retried.score).toBe(first.score);

    // Exactly ONE owner notice and ONE respondent receipt, not two of each.
    const outbox = await listOutbox(db, { kind: 'email' });
    expect(outbox.map((r) => r.action).sort()).toEqual(['submission_confirmed', 'submission_received']);
  });

  it('a partial→complete transition still fires the complete effects once', async () => {
    // The gate must key on "was ALREADY completed", not "row existed" — the
    // normal partial-then-final flow reuses the row and must still notify.
    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-partial-then-final',
      partial: true,
      data: { role: 'founder' },
    });
    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-partial-then-final',
      data: { role: 'founder', team_size: 20, email: 'lead@acme.io' },
    });
    await flushEffects();
    const outbox = await listOutbox(db, { kind: 'email' });
    expect(outbox.map((r) => r.action).sort()).toEqual(['submission_confirmed', 'submission_received']);
  });

  it('a completed submission WITHOUT an email enqueues only the owner notice', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'No email form',
      config: { version: 1, steps: [{ key: 'company', type: 'text', question: 'Company?' }] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-noemail',
      data: { company: 'Acme' },
    });
    await flushEffects();
    const outbox = await listOutbox(db, { kind: 'email' });
    expect(outbox.map((r) => r.action)).toEqual(['submission_received']);
  });

  it.each([
    'Reach me at user@example.org',
    'lead.example.org',
    '',
    `${'é'.repeat(33)}@example.org`,
    `user@${'x'.repeat(64)}.org`,
    'user@example.org/path',
    'user@bad..example.org',
    'user@@example.org',
  ])('stores malformed candidates without sending receipts to another answer (%s)', async (candidate) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Free text',
      config: { version: 1, steps: [{ key: 'email_notes', type: 'text', question: 'Notes?' }] },
    });
    if (!created.ok) throw new Error('createForm failed');
    const data = {
      email_notes: candidate,
      email_hint: 'user@',
      email_alias: 'user@@example.org',
      note: 'user@bad..example.org',
      cc: 'a..b@example.org',
      handle: '@example.org',
      url: 'https://user@example.org',
      path: 'user@example.org/contact',
      trailing: 'user@example.org,',
      manager: 'someone-else@example.org',
    };
    const result = await svc.submit('acme', created.value.slug, { sessionId: 'sess-notes', data });
    expect('error' in result).toBe(false);
    await flushEffects();
    expect((await listSubmissions(db, created.value.id))[0]!.data).toEqual(data);
    expect((await listOutbox(db)).map((row) => row.action)).toEqual(['submission_received']);
  });

  it('keeps a legacy contact question on a branch that skips the typed email question', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Mixed',
      config: { version: 1, steps: [
        { key: 'team', type: 'multiple_choice', question: 'Team?',
          options: [{ label: 'Solo', value: 'solo' }, { label: 'Company', value: 'company' }],
          goto: [{ values: ['solo'], target: 'contact' }] },
        { key: 'work', type: 'email', question: 'Work address?' },
        { key: 'contact', type: 'text', question: 'Contact?' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-mixed', data: { team: 'solo', work: 'stale@example.org', contact: 'current@example.org' },
    });
    await flushEffects();
    const receipts = (await listOutbox(db)).filter((row) => row.action === 'submission_confirmed');
    expect(receipts.map((row) => JSON.parse(row.payload!).to)).toEqual([['current@example.org']]);
  });

  it.each(['email', 'text'] as const)('only selects a receipt address from the submitted branch (%s)', async (type) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Branch',
      config: { version: 1, steps: [
        { key: 'team', type: 'multiple_choice', question: 'Team?',
          options: [{ label: 'Solo', value: 'solo' }, { label: 'Company', value: 'company' }],
          goto: [{ values: ['solo'], target: 'contact' }] },
        { key: 'work', type, question: 'Work address?' },
        { key: 'contact', type, question: 'Contact?' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-branch',
      data: { team: 'solo', work: 'stale@example.org', contact: 'current@example.org' },
    });
    await flushEffects();
    const receipts = (await listOutbox(db)).filter((row) => row.action === 'submission_confirmed');
    expect(receipts.map((row) => JSON.parse(row.payload!).to)).toEqual([['current@example.org']]);
  });

  it.each([
    ['vertical', '', true],
    ['vertical', 'stop', false],
    ['slides', '', false],
  ] as const)('respects the %s terminal cutoff for "%s"', async (layout, stop, shouldSend) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Terminal',
      config: { version: 1, ...(layout === 'vertical' ? { layout: 'vertical' as const } : {}), steps: [
        { key: 'stop', type: 'text', question: 'Stop?', required: false, terminal: true },
        { key: 'contact', type: 'email', question: 'Email?' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-terminal', data: { stop, contact: 'current@example.org' },
    });
    await flushEffects();
    expect((await listOutbox(db)).filter((row) => row.action === 'submission_confirmed'))
      .toHaveLength(shouldSend ? 1 : 0);
  });

  it.each(['email', 'text'] as const)('sends the receipt to the %s answer after a terminal on the same slide', async (type) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Terminal slide',
      config: { version: 1, layout: 'slides', steps: [
        { key: 'stop', type: 'text', question: 'Stop?', terminal: true, screenGroup: 'screen_1' },
        { key: 'contact', type, question: 'Contact?', screenGroup: 'screen_1' },
        { key: 'later', type: 'email', question: 'Other email?' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    const out = await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-terminal-slide',
      data: { stop: 'yes', contact: 'current@example.org', later: 'stale@example.org' },
    });
    expect('error' in out).toBe(false);
    await flushEffects();
    const receipts = (await listOutbox(db)).filter((row) => row.action === 'submission_confirmed');
    expect(receipts.map((row) => JSON.parse(row.payload!).to)).toEqual([['current@example.org']]);
  });

  it('validates work email on a terminal slide before persisting or queuing receipts', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Work email',
      config: { version: 1, layout: 'slides', steps: [
        { key: 'stop', type: 'text', question: 'Stop?', terminal: true, screenGroup: 'screen_1' },
        { key: 'contact', type: 'email', question: 'Work email?', corporateEmailOnly: true, screenGroup: 'screen_1' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    const out = await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-work-slide', data: { stop: 'yes', contact: 'example@gmail.com' },
    });
    expect(out).toMatchObject({ error: 'INVALID_ANSWERS', status: 400 });
    await flushEffects();
    expect(await listSubmissions(db, created.value.id)).toHaveLength(0);
    expect(await listOutbox(db, {})).toHaveLength(0);
  });

  it.each([false, true])('ignores an address beyond a terminal slide (hidden=%s)', async (hidden) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'After terminal slide',
      config: { version: 1, steps: [
        { key: 'stop', type: 'text', question: 'Stop?', required: false, terminal: true, screenGroup: 'screen_1' },
        { key: 'name', type: 'text', question: 'Name?', screenGroup: 'screen_1' },
        { key: 'later', type: 'email', question: 'Email?', hidden },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    const out = await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-after-terminal-slide', data: { stop: '', name: 'Alex', later: 'stale@example.org' },
    });
    expect('error' in out).toBe(false);
    await flushEffects();
    expect((await listOutbox(db)).map((row) => row.action)).toEqual(['submission_received']);
  });

  it.each(['skipped', 'ambiguous', 'terminal'])('does not redirect a receipt to a %s hidden address', async (scenario) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Hidden',
      config: { version: 1, layout: 'vertical', steps: [
        { key: 'stop', type: 'text', question: 'Stop?', terminal: scenario !== 'ambiguous' },
        { key: 'prefill', type: 'email', hidden: true, question: 'Prefill?' },
        ...(scenario === 'terminal' ? [] : [
          { key: 'second', type: 'email' as const, question: 'Other?', hidden: scenario === 'ambiguous' },
        ]),
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-multiple', data: { stop: 'stop', prefill: 'stale@example.org', second: 'other@example.org' },
    });
    await flushEffects();
    expect((await listOutbox(db)).map((row) => row.action)).toEqual(['submission_received']);
  });

  it.each(['email', 'work_email'])('never uses hidden prefill in place of skipped %s text', async (key) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Prefilled branch',
      config: { version: 1, steps: [
        { key: 'prefill', type: 'email', hidden: true, question: 'Prefill?' },
        { key: 'team', type: 'multiple_choice', question: 'Team?',
          options: [{ label: 'Solo', value: 'solo' }, { label: 'Company', value: 'company' }],
          goto: [{ values: ['solo'], target: 'name' }] },
        { key, type: 'text', question: 'Work address?' },
        { key: 'name', type: 'text', question: 'Name?' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-legacy-branch', data: { team: 'solo', prefill: 'stale@example.org', name: 'Alex' },
    });
    await flushEffects();
    expect((await listOutbox(db)).map((row) => row.action)).toEqual(['submission_received']);
  });

  it('preserves a hidden email prefill for forms without a visible email question', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Prefilled',
      config: { version: 1, steps: [
        { key: 'contact', type: 'email', hidden: true, question: 'Email?' },
        { key: 'name', type: 'text', question: 'Name?' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-hidden', data: { contact: 'current@example.org', name: 'Alex' },
    });
    await flushEffects();
    const receipts = (await listOutbox(db)).filter((row) => row.action === 'submission_confirmed');
    expect(receipts.map((row) => JSON.parse(row.payload!).to)).toEqual([['current@example.org']]);
  });

  it('selects the configured email before checking syntax, regardless of answer order', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Contact',
      config: { version: 1, steps: [
        { key: 'manager', type: 'text', question: 'Manager?' },
        { key: 'email', type: 'text', question: 'Email?' },
      ] },
    });
    if (!created.ok) throw new Error('createForm failed');
    for (const email of ['lead.example.org', '', 'lead@example.org']) {
      await svc.submit('acme', created.value.slug, {
        sessionId: 'sess-address-' + email,
        data: { manager: 'manager@example.org', email },
      });
      await flushEffects();
    }
    const receipts = (await listOutbox(db)).filter((row) => row.action === 'submission_confirmed');
    expect(receipts.map((row) => JSON.parse(row.payload!).to)).toEqual([['lead@example.org']]);
  });

  it.each([
    "O'Brien+News@Mail.Example.org",
    'josé@ejemplo.es',
    `${'é'.repeat(32)}@example.org`,
    'user@例子.公司',
    'contact@l·l.cat',
    '"contact @ work"@example.org',
    'user@[192.0.2.1]',
  ])('keeps the original valid receipt address and its spelling (%s)', async (address) => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Contact',
      config: { version: 1, steps: [{ key: 'contact', type: 'text', question: 'Contact?' }] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-contact',
      data: { contact: `  ${address}  ` },
    });
    await flushEffects();
    const receipt = (await listOutbox(db)).find((row) => row.action === 'submission_confirmed');
    expect(JSON.parse(receipt!.payload!)).toMatchObject({ to: [address], respondentEmail: address });
  });

  it('the submission_confirmed notification toggle suppresses the receipt (owner notice unaffected)', async () => {
    const account = await db.get<{ id: string }>(sql`SELECT id FROM account WHERE code = 'acme' LIMIT 1`);
    await upsertNotificationSetting(db, account!.id, 'submission_confirmed', { enabled: false });
    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-muted',
      data: { role: 'founder', team_size: 20, email: 'lead@acme.io' },
    });
    await flushEffects();
    const outbox = await listOutbox(db, { kind: 'email' });
    expect(outbox.map((r) => r.action)).toEqual(['submission_received']);
  });

  it('threads the form id into the effects: a PER-FORM template override is snapshotted', async () => {
    const account = await db.get<{ id: string }>(sql`SELECT id FROM account WHERE code = 'acme' LIMIT 1`);
    const form = await db.get<{ id: string }>(sql`SELECT id FROM form WHERE slug = 'lead-qualifier' LIMIT 1`);
    // Account-level copy + a form-level pin — the form's copy must win.
    await upsertNotificationSetting(db, account!.id, 'submission_confirmed', { subject: 'ACCT {{formName}}' });
    await upsertNotificationSetting(
      db,
      account!.id,
      'submission_confirmed',
      { subject: 'FORM {{formName}}' },
      Date.now(),
      form!.id,
    );

    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-form-override',
      data: { role: 'founder', team_size: 20, email: 'lead@acme.io' },
    });
    await flushEffects();

    const outbox = await listOutbox(db, { kind: 'email' });
    const confirmed = outbox.find((r) => r.action === 'submission_confirmed')!;
    const payload = JSON.parse(confirmed.payload!) as { subjectTemplate: string | null };
    expect(payload.subjectTemplate).toBe('FORM {{formName}}');
  });

  it('a partial save does not enqueue any email', async () => {
    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-2',
      data: { role: 'individual', email: 'partial@acme.io' },
      partial: true,
    });
    await flushEffects();
    expect(await listOutbox(db, { kind: 'email' })).toHaveLength(0);
  });

  it('hands both emails the full name, the same one [name] shows on the form', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Name form',
      config: {
        version: 1,
        steps: [
          { key: 'name', type: 'name', question: 'Your name?' },
          { key: 'email', type: 'email', question: 'Your email?' },
        ],
      },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-name',
      data: { firstname: 'Ana', lastname: 'Ruiz', email: 'ana@example.com' },
    });
    await flushEffects();
    const rows = await listOutbox(db, { kind: 'email' });
    const names = rows.map(
      (r) => (JSON.parse(r.payload!) as { respondentName: string | null }).respondentName,
    );
    expect(rows.map((r) => r.action).sort()).toEqual([
      'submission_confirmed',
      'submission_received',
    ]);
    expect(names).toEqual(['Ana Ruiz', 'Ana Ruiz']);
  });

  it('a form without a name leaves {{respondentName}} empty, and a step keyed name keeps its value', async () => {
    await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-noname',
      data: { role: 'founder', team_size: 20, email: 'lead@acme.io' },
    });
    await flushEffects();
    const first = await listOutbox(db, { kind: 'email' });
    expect(
      first.every(
        (r) => (JSON.parse(r.payload!) as { respondentName: unknown }).respondentName === null,
      ),
    ).toBe(true);

    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Company form',
      config: { version: 1, steps: [{ key: 'name', type: 'text', question: 'Company?' }] },
    });
    if (!created.ok) throw new Error('createForm failed');
    await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-company',
      data: { name: 'Acme Inc' },
    });
    await flushEffects();
    const rows = await listOutbox(db, { kind: 'email' });
    const received = rows.filter((r) => r.action === 'submission_received').pop()!;
    expect((JSON.parse(received.payload!) as { respondentName: string }).respondentName).toBe(
      'Acme Inc',
    );
  });

  it('resolves the outcome WITH answers so answer-forced overrides match the client', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Override form',
      config: {
        version: 1,
        steps: [
          {
            key: 'leads',
            type: 'slider',
            question: 'Leads?',
            min: 0,
            max: 100,
            flowGroup: 'qualification',
            sliderScoring: [{ min: 0, max: 100, points: 10 }],
          },
        ],
        scoring: { enabled: true },
        outcomes: [
          { id: 'p1', label: 'P1', minScore: 5 },
          { id: 'p0', label: 'P0', minScore: -100, overrides: [{ field: 'leads', maxValue: 0 }] },
        ],
      },
    });
    if (!created.ok) throw new Error('createForm failed');

    // leads=0 scores +10 (≥ p1's minScore) — only the override can pick p0.
    const out = await svc.submit('acme', created.value.slug, {
      sessionId: 'sess-override',
      data: { leads: 0 },
    });
    expect('error' in out).toBe(false);
    if ('error' in out) return;
    expect(out.score).toBe(10);
    expect(out.outcome).toBe('p0');
  });

  it('rejects a long-text answer over the ceiling its question sets', async () => {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Long text form',
      config: {
        version: 1,
        steps: [
          { key: 'why', type: 'textarea', question: 'Why?', minChars: 20, maxChars: 50 },
          { key: 'other', type: 'textarea', question: 'Anything else?' },
        ],
      },
    });
    if (!created.ok) throw new Error('createForm failed');
    const slug = created.value.slug;

    const over = await svc.submit('acme', slug, {
      sessionId: 'sess-too-long',
      data: { why: 'a'.repeat(51) },
    });
    expect('error' in over).toBe(true);
    if (!('error' in over)) return;
    expect(over.error).toBe('ANSWER_TOO_LONG');
    expect(over.status).toBe(400);
    // Nothing was persisted: the check runs before the row is written.
    expect(await listSubmissions(db, created.value.id)).toHaveLength(0);

    // A partial save carries the same ceiling: a giant string is the same
    // problem whichever phase sends it.
    const partial = await svc.submit('acme', slug, {
      sessionId: 'sess-too-long-partial',
      data: { why: 'a'.repeat(51) },
      partial: true,
    });
    expect('error' in partial).toBe(true);

    // The FLOOR holds on a complete, exactly as the renderers hold it on the
    // button; a partial save in the middle of typing still lands.
    const short = await svc.submit('acme', slug, { sessionId: 'sess-short', data: { why: 'hi' } });
    expect('error' in short && short.error).toBe('INVALID_ANSWERS');
    const shortPartial = await svc.submit('acme', slug, {
      sessionId: 'sess-short-partial',
      data: { why: 'hi' },
      partial: true,
    });
    expect('error' in shortPartial).toBe(false);

    // A long-text question with NO ceiling is not measured at all.
    const unbounded = await svc.submit('acme', slug, {
      sessionId: 'sess-unbounded',
      data: { why: 'a'.repeat(30), other: 'b'.repeat(5000) },
    });
    expect('error' in unbounded).toBe(false);
  });

  it('a slider with no answer stays with no value: refused when required, scored and matched by nothing', async () => {
    const account = await getAccountByCode(db, 'acme');
    const config = (required: boolean) =>
      ({
        version: 1,
        steps: [
          {
            key: 'rating',
            type: 'slider',
            question: 'Rating?',
            min: 0,
            max: 10,
            required,
            sliderScoring: [
              { min: 0, max: 0, points: 8 },
              { min: 1, max: 10, points: 5 },
            ],
            goto: [{ values: ['0'], target: 'email' }],
          },
          { key: 'why', type: 'text', question: 'Why?' },
          { key: 'email', type: 'email', question: 'Email?' },
        ],
        scoring: { enabled: true },
        outcomes: [
          { id: 'ok', label: 'OK', minScore: 0 },
          { id: 'low', label: 'Low', minScore: -100, overrides: [{ field: 'rating', maxValue: 0 }] },
        ],
        destinations: [{ type: 'webhook', enabled: true, settings: { url: 'https://hooks.example.com/in' } }],
      }) as never;
    const create = async (name: string, required: boolean) => {
      const created = await createForm(db, account!.id, { name, config: config(required) });
      if (!created.ok) throw new Error('createForm failed');
      return created.value;
    };
    const email = new EmailEffects(new SubmissionNotifier(new LogOnlyEmailProvider()), db);
    const service = new SubmissionService(db, email, new DestinationEffects(db));
    const optional = await create('Optional slider', false);
    const required = await create('Required slider', true);

    const missing = await service.submit('acme', required.slug, { sessionId: 'sess-req', data: { why: 'x' } });
    expect(missing).toMatchObject({ error: expect.anything() });
    expect(await listSubmissions(db, required.id)).toHaveLength(0);

    // No value: no points, no jump ("why" stays on the path), no override.
    const skipped = await service.submit('acme', optional.slug, {
      sessionId: 'sess-none',
      data: { why: 'x', email: 'ana@example.com' },
    });
    expect(skipped).toMatchObject({ score: 0, outcome: 'ok' });
    // A 0 chosen on purpose is an answer like any other.
    const zero = await service.submit('acme', optional.slug, {
      sessionId: 'sess-zero',
      data: { rating: 0, email: 'ana@example.com' },
    });
    expect(zero).toMatchObject({ score: 8, outcome: 'low' });
    const five = await service.submit('acme', required.slug, { sessionId: 'sess-five', data: { rating: 5 } });
    expect(five).toMatchObject({ score: 5, outcome: 'ok' });

    await flushEffects();
    const rows = await listSubmissions(db, optional.id);
    expect(rows.map((r) => (r.data as Answers).rating).sort()).toEqual([0, undefined]);
    const sent = (await listOutbox(db, { kind: 'webhook' })).map((r) => r.payload ?? '');
    expect(sent.filter((p) => p.includes('"rating":0'))).toHaveLength(1);
    expect(sent.filter((p) => p.includes('"rating"'))).toHaveLength(2);
  });

  it('scores a jump on a screen (#200) exactly as the respondent walked it, like the client', async () => {
    const account = await getAccountByCode(db, 'acme');
    const option = (value: string, points: number) => ({ label: value, value, points });
    const config = {
      version: 1 as const,
      scoring: { enabled: true },
      steps: [
        // One screen: a jump on its FIRST question runs when the screen is
        // left, so `budget` is still shown and scored; `extra` is skipped.
        {
          key: 'fit',
          type: 'multiple_choice' as const,
          question: 'Fit?',
          options: [option('yes', 5), option('no', 0)],
          goto: [{ values: ['yes'], target: 'last' }],
          screenGroup: 'qualify',
        },
        {
          key: 'budget',
          type: 'multiple_choice' as const,
          question: 'Budget?',
          options: [option('high', 3), option('low', 1)],
          screenGroup: 'qualify',
        },
        { key: 'extra', type: 'multiple_choice' as const, question: 'Extra?', options: [option('x', 100)] },
        { key: 'last', type: 'multiple_choice' as const, question: 'Last?', options: [option('z', 7)] },
      ],
    };
    const created = await createForm(db, account!.id, { name: 'Screens score', config });
    if (!created.ok) throw new Error('createForm failed');

    // A stale answer to the skipped question never counts.
    const data = { fit: 'yes', budget: 'high', extra: 'x', last: 'z' };
    const out = await svc.submit('acme', created.value.slug, { sessionId: 'sess-screens', data });
    expect('error' in out).toBe(false);
    if ('error' in out) return;
    // fit(5) + budget(3) + last(7).
    expect(out.score).toBe(15);
    expect(out.score).toBe(computeScore(config, data));
  });
});

/**
 * A verifier whose verdicts the test scripts, recording every check it is
 * asked for. The real adapter is covered in `captcha.spec.ts`; here the point
 * is what the SERVICE does with each verdict.
 */
class FakeVerifier implements CaptchaVerifier {
  readonly provider = 'turnstile' as const;
  readonly siteKey = 'site-key';
  readonly checks: CaptchaCheck[] = [];
  constructor(
    public verdict: CaptchaVerdict = { outcome: 'passed' },
    readonly enabled = true,
  ) {}
  async verify(check: CaptchaCheck): Promise<CaptchaVerdict> {
    this.checks.push(check);
    return this.verdict;
  }
}

describe('spam protection (captcha)', () => {
  let destinations: DestinationEffects;
  let verifier: FakeVerifier;
  let protectedSvc: SubmissionService;
  let formId: string;
  const slug = 'protected-form';

  /** A published form with the check switched on and both destinations listening. */
  async function publishProtected(spamProtection: Record<string, unknown> | null = { captcha: true }) {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Protected form',
      slug,
      config: {
        version: 1,
        steps: [
          { key: 'email', type: 'email', question: 'Email?' },
          { key: 'company', type: 'text', question: 'Company?' },
        ],
        // No `events`: the webhook listens to BOTH phases, the default a new
        // webhook is born with, and HubSpot always upserts on a partial.
        destinations: [
          { type: 'webhook', enabled: true, settings: { url: 'https://hooks.example.com/in' } },
          { type: 'hubspot', enabled: true, settings: {} },
        ],
        ...(spamProtection ? { spamProtection } : {}),
      } as never,
    });
    if (!created.ok) throw new Error('createForm failed');
    formId = created.value.id;
  }

  function build(v: CaptchaVerifier | undefined, uploads?: unknown) {
    const email = new EmailEffects(new SubmissionNotifier(new LogOnlyEmailProvider()), db);
    return new SubmissionService(db, email, destinations, undefined, undefined, uploads as never, v);
  }

  const deliveries = async () =>
    [...(await listOutbox(db, { kind: 'webhook' })), ...(await listOutbox(db, { kind: 'hubspot' }))];
  const emails = () => listOutbox(db, { kind: 'email' });
  const eventTypes = async () =>
    (
      await db.all<{ type: string }>(sql`SELECT type FROM form_event WHERE form_id = ${formId} ORDER BY created_at`)
    ).map((r) => r.type);

  beforeEach(async () => {
    destinations = new DestinationEffects(db);
    verifier = new FakeVerifier();
    protectedSvc = build(verifier);
    await publishProtected();
  });

  it('refuses a complete submit without a token: 403, a readable message, nothing written', async () => {
    const out = await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-no-token',
      data: { email: 'lead@example.com' },
    });
    expect(out).toMatchObject({ error: 'CAPTCHA_REQUIRED', status: 403 });
    // An old cached renderer shows `message` verbatim, so it has to be usable as is.
    expect((out as { message: string }).message).toMatch(/refresh the page/i);
    await flushEffects();
    expect(await listSubmissions(db, formId)).toHaveLength(0);
    expect(await deliveries()).toHaveLength(0);
    expect(await emails()).toHaveLength(0);
    expect(verifier.checks).toHaveLength(0);
  });

  it('refuses a token the verifier rejects: 403, no row, no outbox, a server-written event', async () => {
    verifier.verdict = { outcome: 'failed', reason: 'invalid-input-response' };
    const out = await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-bad-token',
      data: { email: 'lead@example.com' },
      captchaToken: 'forged',
    });
    expect(out).toMatchObject({ error: 'CAPTCHA_FAILED', status: 403 });
    await flushEffects();
    expect(await listSubmissions(db, formId)).toHaveLength(0);
    expect(await deliveries()).toHaveLength(0);
    expect(await emails()).toHaveLength(0);
    expect(await eventTypes()).toEqual(['captcha_failed']);
  });

  it('checks the token against THIS session and the client address the controller resolved', async () => {
    await protectedSvc.submit(
      'acme',
      slug,
      { sessionId: 'sess-ip', data: { email: 'lead@example.com' }, captchaToken: 'tok' },
      { remoteIp: '203.0.113.9' },
    );
    expect(verifier.checks).toEqual([{ token: 'tok', sessionId: 'sess-ip', remoteIp: '203.0.113.9' }]);
  });

  it('a verified complete is written and delivers everything: emails, webhook and HubSpot', async () => {
    const out = await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-ok',
      data: { email: 'lead@example.com', company: 'Acme' },
      captchaToken: 'tok',
    });
    expect('error' in out).toBe(false);
    await flushEffects();
    const rows = await listSubmissions(db, formId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.completedAt).not.toBeNull();
    expect((await deliveries()).map((r) => `${r.kind}:${r.action}`).sort()).toEqual([
      'hubspot:complete',
      'webhook:complete',
    ]);
    expect((await emails()).map((r) => r.action).sort()).toEqual(['submission_confirmed', 'submission_received']);
  });

  it('a partial is saved but NOTHING is delivered while protection is on, and the complete then delivers', async () => {
    const partial = await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-partial',
      data: { email: 'lead@example.com' },
      partial: true,
    });
    expect('error' in partial).toBe(false);
    await flushEffects();
    const rows = await listSubmissions(db, formId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.partialAt).not.toBeNull();
    expect(await deliveries()).toHaveLength(0);
    // A partial is never checked: there is nothing to challenge mid-form.
    expect(verifier.checks).toHaveLength(0);

    await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-partial',
      data: { email: 'lead@example.com', company: 'Acme' },
      captchaToken: 'tok',
    });
    await flushEffects();
    expect((await deliveries()).map((r) => `${r.kind}:${r.action}`).sort()).toEqual([
      'hubspot:complete',
      'webhook:complete',
    ]);
  });

  it('a direct partial carrying a full answer set is saved and still not delivered', async () => {
    await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-direct-partial',
      data: { email: 'bot@example.com', company: 'Bot Inc' },
      partial: true,
    });
    await flushEffects();
    expect(await listSubmissions(db, formId)).toHaveLength(1);
    expect(await deliveries()).toHaveLength(0);
  });

  it('when the check is unavailable the answers are kept as a partial and the API answers 503', async () => {
    verifier.verdict = { outcome: 'unavailable', reason: 'timeout' };
    const out = await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-down',
      data: { email: 'lead@example.com', company: 'Acme' },
      captchaToken: 'tok',
    });
    expect(out).toMatchObject({ error: 'CAPTCHA_UNAVAILABLE', status: 503 });
    await flushEffects();
    const rows = await listSubmissions(db, formId);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.completedAt).toBeNull();
    expect(rows[0]!.partialAt).not.toBeNull();
    expect(rows[0]!.data).toMatchObject({ email: 'lead@example.com', company: 'Acme' });
    expect(await deliveries()).toHaveLength(0);
    expect(await emails()).toHaveLength(0);
    expect(await eventTypes()).toEqual(['captcha_unavailable']);
  });

  it('a transport retry of a verified complete (same token) causes no second round of effects', async () => {
    const payload = { sessionId: 'sess-retry-captcha', data: { email: 'lead@example.com' }, captchaToken: 'tok' };
    const first = await protectedSvc.submit('acme', slug, payload);
    const again = await protectedSvc.submit('acme', slug, payload);
    await flushEffects();
    expect('error' in first || 'error' in again).toBe(false);
    expect((await deliveries()).map((r) => r.action)).toEqual(['complete', 'complete']);
    expect((await emails()).map((r) => r.action).sort()).toEqual(['submission_confirmed', 'submission_received']);
  });

  it('checks the token before touching uploads, which copy objects even on a partial', async () => {
    const verifyAnswers = vi.fn(async (_f: unknown, _s: string, data: Record<string, unknown>) => ({ answers: data }));
    const withUploads = build(verifier, { enabled: true, maxFileMb: 10, verifyAnswers });
    verifier.verdict = { outcome: 'failed', reason: 'invalid-input-response' };
    await withUploads.submit('acme', slug, {
      sessionId: 'sess-uploads',
      data: { email: 'lead@example.com' },
      captchaToken: 'forged',
    });
    expect(verifyAnswers).not.toHaveBeenCalled();
  });

  it('on a deployment without keys the switch is ignored: no check, partials delivered as today', async () => {
    const noKeys = build(new NoopCaptchaVerifier());
    const out = await noKeys.submit('acme', slug, { sessionId: 'sess-nokeys', data: { email: 'lead@example.com' } });
    expect('error' in out).toBe(false);
    await noKeys.submit('acme', slug, {
      sessionId: 'sess-nokeys-partial',
      data: { email: 'lead@example.com' },
      partial: true,
    });
    await flushEffects();
    expect((await deliveries()).map((r) => `${r.kind}:${r.action}`).sort()).toEqual([
      'hubspot:complete',
      'hubspot:partial',
      'webhook:complete',
      'webhook:partial',
    ]);
  });

  it('a built-without-verifier service (every existing construction) behaves exactly as before', async () => {
    const legacy = build(undefined);
    const out = await legacy.submit('acme', slug, { sessionId: 'sess-legacy', data: { email: 'lead@example.com' } });
    expect('error' in out).toBe(false);
  });

  it('with the switch off and keys loaded, nothing is checked and partials are delivered', async () => {
    await db.run(sql`DELETE FROM form WHERE id = ${formId}`);
    await publishProtected(null);
    const out = await protectedSvc.submit('acme', slug, { sessionId: 'sess-off', data: { email: 'lead@example.com' } });
    expect('error' in out).toBe(false);
    await protectedSvc.submit('acme', slug, { sessionId: 'sess-off-2', data: { email: 'x@example.com' }, partial: true });
    await flushEffects();
    expect(verifier.checks).toHaveLength(0);
    expect((await deliveries()).some((r) => r.action === 'partial')).toBe(true);
  });

  describe('the public payload', () => {
    it('carries the challenge only when the deployment has keys AND the form turned it on', async () => {
      const on = await protectedSvc.publicForm('acme', slug);
      expect(on?.captcha).toEqual({ provider: 'turnstile', siteKey: 'site-key' });
      // The owner's switch never reaches the page: the renderer acts on `captcha` alone.
      expect((on?.config as Record<string, unknown>).spamProtection).toBeUndefined();

      expect((await build(new NoopCaptchaVerifier()).publicForm('acme', slug))?.captcha).toBeUndefined();
      expect((await build(undefined).publicForm('acme', slug))?.captcha).toBeUndefined();
      expect((await protectedSvc.publicForm('acme', 'lead-qualifier'))?.captcha).toBeUndefined();
    });

    it('marks strict mode, and only while the check itself is on', async () => {
      await db.run(sql`DELETE FROM form WHERE id = ${formId}`);
      await publishProtected({ captcha: true, strict: true });
      expect((await protectedSvc.publicForm('acme', slug))?.captcha).toEqual({
        provider: 'turnstile',
        siteKey: 'site-key',
        strict: true,
      });
      await db.run(sql`DELETE FROM form WHERE id = ${formId}`);
      await publishProtected({ strict: true });
      expect((await protectedSvc.publicForm('acme', slug))?.captcha).toBeUndefined();
    });
  });

  describe('strict mode', () => {
    beforeEach(async () => {
      await db.run(sql`DELETE FROM form WHERE id = ${formId}`);
      await publishProtected({ captcha: true, strict: true });
    });

    const viewAt = (sessionId: string, at: number) =>
      recordFormEvent(db, { formId, sessionId, type: 'view', now: at });

    it('refuses a filled hidden field with the same answer as a bad token, and writes nothing', async () => {
      await viewAt('sess-hp', Date.now() - 60_000);
      const out = await protectedSvc.submit('acme', slug, {
        sessionId: 'sess-hp',
        data: { email: 'bot@example.com' },
        captchaToken: 'tok',
        hp: 'https://spam.example.com',
      });
      expect(out).toMatchObject({ error: 'CAPTCHA_FAILED', status: 403 });
      await flushEffects();
      expect(await listSubmissions(db, formId)).toHaveLength(0);
      expect(await deliveries()).toHaveLength(0);
      expect(await eventTypes()).toEqual(['view', 'spam_honeypot']);
    });

    it('refuses a complete that lands under 2 s after the session first viewed the form', async () => {
      await viewAt('sess-fast', Date.now() - 500);
      const out = await protectedSvc.submit('acme', slug, {
        sessionId: 'sess-fast',
        data: { email: 'bot@example.com' },
        captchaToken: 'tok',
        hp: '',
      });
      expect(out).toMatchObject({ error: 'CAPTCHA_FAILED', status: 403 });
      await flushEffects();
      expect(await listSubmissions(db, formId)).toHaveLength(0);
      expect(await eventTypes()).toEqual(['view', 'spam_too_fast']);
    });

    it('lets a person through: an empty hidden field, past the minimum time', async () => {
      await viewAt('sess-human', Date.now() - 45_000);
      const out = await protectedSvc.submit('acme', slug, {
        sessionId: 'sess-human',
        data: { email: 'lead@example.com' },
        captchaToken: 'tok',
        hp: '',
      });
      expect('error' in out).toBe(false);
    });

    it('never blocks a session whose view was lost: the challenge already covered it', async () => {
      const out = await protectedSvc.submit('acme', slug, {
        sessionId: 'sess-no-view',
        data: { email: 'lead@example.com' },
        captchaToken: 'tok',
      });
      expect('error' in out).toBe(false);
    });

    it('checks the token FIRST: a bad token is a plain challenge failure, whatever else is wrong', async () => {
      verifier.verdict = { outcome: 'failed', reason: 'invalid-input-response' };
      await viewAt('sess-both', Date.now() - 100);
      await protectedSvc.submit('acme', slug, {
        sessionId: 'sess-both',
        data: { email: 'bot@example.com' },
        captchaToken: 'forged',
        hp: 'filled',
      });
      expect(await eventTypes()).toEqual(['view', 'captcha_failed']);
    });
  });

  it('automatic mode ignores the hidden field and the timing', async () => {
    await recordFormEvent(db, { formId, sessionId: 'sess-auto', type: 'view', now: Date.now() - 100 });
    const out = await protectedSvc.submit('acme', slug, {
      sessionId: 'sess-auto',
      data: { email: 'lead@example.com' },
      captchaToken: 'tok',
      hp: 'filled by an extension',
    });
    expect('error' in out).toBe(false);
  });
});

/**
 * The page a submission was answered on (#199): what the service stores, what
 * it keeps of the HubSpot cookie, and which visit the deliveries carry.
 */
describe('the visit', () => {
  const HUTK = '0123456789ABCDEF0123456789abcdef';
  const LANDING = {
    pageUri: 'https://landing.example.com/offer?utm_source=fb#form',
    pageName: '  Home   insurance ',
    pageId: '12345',
    hutk: HUTK,
    hsPortalId: '4321',
    embedded: true,
  };
  const STORED = {
    pageUri: 'https://landing.example.com/offer?utm_source=fb',
    pageName: 'Home insurance',
    pageId: '12345',
    hutk: HUTK.toLowerCase(),
    hsPortalId: '4321',
    embedded: true,
  };
  const { hutk: _cookie, ...WITHOUT_COOKIE } = STORED;

  let destinations: DestinationEffects;
  let verifier: FakeVerifier;
  let formId: string;
  const slug = 'visit-form';

  async function publish(destinationsConfig: unknown[], extra: Record<string, unknown> = {}) {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: 'Visit form',
      slug,
      config: {
        version: 1,
        steps: [
          { key: 'email', type: 'email', question: 'Email?' },
          { key: 'company', type: 'text', question: 'Company?' },
        ],
        destinations: destinationsConfig,
        ...extra,
      } as never,
    });
    if (!created.ok) throw new Error('createForm failed');
    formId = created.value.id;
  }

  function service() {
    const email = new EmailEffects(new SubmissionNotifier(new LogOnlyEmailProvider()), db);
    return new SubmissionService(db, email, destinations, undefined, undefined, undefined, verifier);
  }

  const WEBHOOK = { type: 'webhook', enabled: true, settings: { url: 'https://hooks.example.com/in' } };
  const HUBSPOT_MIRROR = { type: 'hubspot', enabled: true, settings: { formActivity: true, formGuid: 'guid-1' } };

  const storedVisit = async () => (await listSubmissions(db, formId))[0]?.visit;
  const ctxOf = async (kind: 'webhook' | 'hubspot', action: 'partial' | 'complete') => {
    const row = (await listOutbox(db, { kind })).find((r) => r.action === action);
    return (JSON.parse(row!.payload!) as { ctx: Record<string, unknown> }).ctx;
  };

  beforeEach(() => {
    destinations = new DestinationEffects(db);
    verifier = new FakeVerifier();
  });

  it('stores the visit the browser reported, sanitized, and answers as usual', async () => {
    await publish([WEBHOOK]);
    const out = await service().submit('acme', slug, {
      sessionId: 'sess-visit',
      data: { email: 'lead@example.com' },
      visit: LANDING,
    });
    expect('error' in out).toBe(false);
    expect(await storedVisit()).toEqual(STORED);
  });

  it('never refuses a submission over a malformed visit', async () => {
    await publish([WEBHOOK]);
    for (const [i, visit] of [
      'https://landing.example.com',
      { pageUri: 'javascript:alert(1)', pageName: 7, hutk: 'abc', pageId: 'x', embedded: 'yes' },
      [LANDING],
    ].entries()) {
      const out = await service().submit('acme', slug, { sessionId: `sess-bad-${i}`, data: { email: 'a@example.com' }, visit });
      expect('error' in out).toBe(false);
    }
    const rows = await listSubmissions(db, formId);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.visit === null)).toBe(true);
  });

  it('logs a dropped cookie without ever printing it', async () => {
    await publish([WEBHOOK]);
    const svc = service();
    const warn = vi.spyOn((svc as unknown as { log: { warn: (m: string) => void } }).log, 'warn');
    await svc.submit('acme', slug, {
      sessionId: 'sess-bad-cookie',
      data: { email: 'a@example.com' },
      visit: { ...LANDING, hutk: 'not-a-hubspot-cookie' },
    });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/hutk dropped/));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('not-a-hubspot-cookie');
    expect(await storedVisit()).toEqual(WITHOUT_COOKIE);
  });

  it('keeps the cookie only when a webhook or a HubSpot form submission will use it', async () => {
    const cases: Array<[string, unknown[], boolean]> = [
      ['no destination', [], false],
      ['a webhook', [WEBHOOK], true],
      ['a switched-off webhook', [{ ...WEBHOOK, enabled: false }], false],
      ['HubSpot recording the form submission', [HUBSPOT_MIRROR], true],
      ['HubSpot with the form submission off', [{ type: 'hubspot', enabled: true, settings: {} }], false],
      [
        'HubSpot with the switch on but no mirror form yet',
        [{ type: 'hubspot', enabled: true, settings: { formActivity: true } }],
        false,
      ],
    ];
    for (const [label, config, kept] of cases) {
      await db.run(sql`DELETE FROM form WHERE slug = ${slug}`);
      await publish(config);
      await service().submit('acme', slug, { sessionId: `sess-${label}`, data: { email: 'a@example.com' }, visit: LANDING });
      expect(await storedVisit(), label).toEqual(kept ? STORED : WITHOUT_COOKIE);
    }
  });

  it('delivers the MERGED visit: a partial caught it, the complete came without one', async () => {
    await publish([WEBHOOK]);
    const svc = service();
    await svc.submit('acme', slug, { sessionId: 'sess-merge', data: { email: 'a@example.com' }, partial: true, visit: LANDING });
    await svc.submit('acme', slug, { sessionId: 'sess-merge', data: { email: 'a@example.com', company: 'Acme' } });
    expect((await ctxOf('webhook', 'partial')).visit).toEqual(STORED);
    expect((await ctxOf('webhook', 'complete')).visit).toEqual(STORED);
  });

  it('enqueues exactly the payload it always did when no visit was reported', async () => {
    await publish([WEBHOOK]);
    await service().submit('acme', slug, { sessionId: 'sess-plain', data: { email: 'a@example.com' } });
    expect(await ctxOf('webhook', 'complete')).not.toHaveProperty('visit');
    expect(await ctxOf('webhook', 'complete')).not.toHaveProperty('formTitle');
  });

  it('carries the public title with a visit, for HubSpot to name an untitled page', async () => {
    await publish([HUBSPOT_MIRROR], { title: 'Get your quote' });
    await service().submit('acme', slug, {
      sessionId: 'sess-title',
      data: { email: 'a@example.com' },
      visit: { pageUri: 'https://landing.example.com/', embedded: true },
    });
    const ctx = await ctxOf('hubspot', 'complete');
    expect(ctx.formName).toBe('Visit form');
    expect(ctx.formTitle).toBe('Get your quote');
  });

  describe('with spam protection on', () => {
    beforeEach(async () => {
      await publish([WEBHOOK, HUBSPOT_MIRROR], { spamProtection: { captcha: true } });
    });

    it('a partial stores its visit and delivers nothing; the verified complete delivers it', async () => {
      const svc = service();
      await svc.submit('acme', slug, { sessionId: 'sess-p', data: { email: 'a@example.com' }, partial: true, visit: LANDING });
      expect(await storedVisit()).toEqual(STORED);
      expect(await listOutbox(db, { kind: 'webhook' })).toHaveLength(0);

      await svc.submit('acme', slug, { sessionId: 'sess-p', data: { email: 'a@example.com' }, captchaToken: 'tok' });
      expect((await ctxOf('webhook', 'complete')).visit).toEqual(STORED);
      expect((await ctxOf('hubspot', 'complete')).visit).toEqual(STORED);
    });

    it('a refused check writes nothing, visit included', async () => {
      verifier.verdict = { outcome: 'failed', reason: 'invalid-input-response' };
      const out = await service().submit('acme', slug, {
        sessionId: 'sess-refused',
        data: { email: 'a@example.com' },
        captchaToken: 'forged',
        visit: LANDING,
      });
      expect(out).toMatchObject({ status: 403 });
      expect(await listSubmissions(db, formId)).toHaveLength(0);
    });

    it('an unavailable check keeps the answers AND the visit as a partial, for the retry to complete', async () => {
      verifier.verdict = { outcome: 'unavailable', reason: 'timeout' };
      const out = await service().submit('acme', slug, {
        sessionId: 'sess-down',
        data: { email: 'a@example.com' },
        captchaToken: 'tok',
        visit: LANDING,
      });
      expect(out).toMatchObject({ status: 503 });
      expect(await storedVisit()).toEqual(STORED);
      expect(await listOutbox(db, { kind: 'webhook' })).toHaveLength(0);
    });
  });
});

describe('events', () => {
  it('records a funnel event for a valid form', async () => {
    const out = await svc.event('acme', 'lead-qualifier', { sessionId: 'sess-3', type: 'view' });
    expect('error' in out).toBe(false);
    const row = await db.get<{ n: number }>(sql`SELECT COUNT(*) AS n FROM form_event`);
    expect(Number(row?.n)).toBe(1);
  });
});

describe('booking callbacks', () => {
  it('persists a booking_event tied to the session (no enqueue without BookingEffects wired)', async () => {
    const out = await svc.booking('acme', 'lead-qualifier', {
      sessionId: 'sess-4',
      provider: 'calendly',
      eventUri: 'https://api.calendly.com/scheduled_events/abc',
      startTime: '2026-08-01T15:00:00Z',
    });
    expect('error' in out).toBe(false);

    const row = await db.get<Record<string, unknown>>(
      sql`SELECT * FROM booking_event WHERE session_id = 'sess-4' LIMIT 1`,
    );
    expect(row).toBeTruthy();
    expect(row!.provider).toBe('calendly');
    expect(Number(row!.start_time)).toBe(Date.parse('2026-08-01T15:00:00Z'));
    // BookingEffects is optional and not wired here, so nothing is enqueued —
    // the persisted booking_event stays the durable fact regardless. The
    // enqueue + booking_sync delivery path is covered in booking-sync.spec.ts.
    expect(await listOutbox(db, {})).toHaveLength(0);
  });

  it('404s an unknown form', async () => {
    const out = await svc.booking('acme', 'nope', { sessionId: 's', provider: 'calendly' });
    expect('error' in out && out.error === 'NOT_FOUND').toBe(true);
  });

  it('rejects an invalid payload (zod)', async () => {
    await expect(
      svc.booking('acme', 'lead-qualifier', { sessionId: '', provider: 'zoom' }),
    ).rejects.toThrow();
  });
});

/**
 * A completed response is checked against the form it claims to answer: the
 * steps on the path its answers took, with the validator the renderers run.
 */
describe('submit: a complete must be one the form could have produced', () => {
  /**
   * What a respondent who walked the form would send: the answers are built
   * step by step along the live path, so skip logic decides what gets asked.
   */
  function walk(config: FormConfig): Answers {
    const answers: Answers = {};
    for (let guard = 0; guard < 50; guard += 1) {
      const next = runtimeSteps(config, answers).find((s) => {
        if (s.type === 'message' || s.type === 'reveal') return false;
        return s.type === 'name' ? nameFields(s).some((f) => answers[f] == null) : answers[s.key] == null;
      });
      if (!next) break;
      switch (next.type) {
        case 'name':
          for (const f of nameFields(next)) answers[f] = 'Ana';
          break;
        case 'multiple_choice':
        case 'dropdown': {
          const first = next.options?.[0]?.value ?? '';
          answers[next.key] = next.selectionMode === 'multiple' ? [first] : first;
          break;
        }
        case 'email':
          answers[next.key] = 'ana@acme.io';
          break;
        case 'phone':
          answers[next.key] = '+573001234567';
          break;
        case 'url':
          answers[next.key] = 'https://acme.io';
          break;
        case 'slider':
          answers[next.key] = next.default ?? next.min ?? 0;
          break;
        case 'textarea':
          answers[next.key] = 'x'.repeat(Math.max(1, next.minChars ?? 1));
          break;
        case 'scheduler':
          answers[next.key] = '2026-10-21T15:00:00Z';
          break;
        default:
          answers[next.key] = 'Acme';
      }
    }
    return answers;
  }

  async function formFrom(config: unknown, name: string): Promise<{ id: string; slug: string }> {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, { name, config: config as never });
    if (!created.ok) throw new Error('createForm failed');
    return { id: created.value.id, slug: created.value.slug };
  }

  it('refuses an option the step does not have, writes nothing and keeps the facets clean', async () => {
    const out = await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-nope',
      data: { role: 'nope', team_size: 20, email: 'lead@acme.io' },
    });
    expect(out).toMatchObject({ error: 'INVALID_ANSWERS', status: 400 });
    if ('error' in out) expect(out.message).toContain('"role"');
    const form = await db.get<{ id: string }>(sql`SELECT id FROM form WHERE slug = 'lead-qualifier'`);
    expect(await listSubmissions(db, form!.id)).toHaveLength(0);
    const facets = await submissionFacetCounts(db, form!.id, ['role']);
    expect(facets.choices.role?.values).toEqual({});
    await flushEffects();
    expect(await listOutbox(db, {})).toHaveLength(0);
  });

  it('refuses a complete missing a required answer on its path (the QA case)', async () => {
    const out = await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-missing',
      data: { role: 'founder' },
    });
    expect(out).toMatchObject({ error: 'INVALID_ANSWERS', status: 400 });
    if ('error' in out) expect(out.message).toContain('"email"');
  });

  it('names the missing field of a name question sent under its own key', async () => {
    const { slug } = await formFrom(
      {
        version: 1,
        steps: [
          { key: 'full', type: 'name', question: 'Your name?', required: true },
          { key: 'email', type: 'email', question: 'Your email?', required: true },
        ],
      },
      'Name shape',
    );
    const out = await svc.submit('acme', slug, { sessionId: 'sess-name', data: { full: 'Eva Retest', email: 'eva@acme.io' } });
    expect(out).toMatchObject({ error: 'INVALID_ANSWERS', status: 400 });
    if ('error' in out) expect(out.message).toBe('Answer for "firstname" is not valid (required). A name question is sent as its fields (firstname, lastname), not under its own key.');
  });

  it('still saves the same answers as a partial, step by step', async () => {
    for (const data of [{ role: 'founder' }, { role: 'founder', team_size: 20 }]) {
      const out = await svc.submit('acme', 'lead-qualifier', { sessionId: 'sess-steps', data, partial: true });
      expect('error' in out).toBe(false);
    }
    const done = await svc.submit('acme', 'lead-qualifier', {
      sessionId: 'sess-steps',
      data: { role: 'founder', team_size: 20, email: 'lead@acme.io' },
    });
    expect('error' in done).toBe(false);
  });

  it('accepts a walked response for every built-in template and the demo form', async () => {
    for (const [id, template] of Object.entries(FORM_TEMPLATES)) {
      if (!template.config) continue;
      const form = await formFrom(template.config, `T ${id}`);
      const data = walk(template.config as FormConfig);
      const out = await svc.submit('acme', form.slug, { sessionId: `sess-${id}`, data });
      expect({ id, out }).toMatchObject({ id, out: { id: expect.any(String) } });
    }
  });

  it('reads only the path taken: skipped and hidden steps, prefills, UTMs and messages pass', async () => {
    const config = {
      version: 1,
      steps: [
        {
          key: 'team',
          type: 'multiple_choice',
          required: true,
          options: [
            { label: 'Solo', value: 'solo' },
            { label: 'Team', value: 'team' },
          ],
          goto: [{ values: ['solo'], target: 'email' }],
        },
        {
          key: 'size',
          type: 'dropdown',
          required: true,
          options: [{ label: 'Big', value: 'big' }],
        },
        {
          key: 'budget',
          type: 'multiple_choice',
          required: true,
          showWhen: { field: 'team', values: ['team'] },
          options: [{ label: 'High', value: 'high' }],
        },
        { key: 'intro', type: 'message', question: 'Last one' },
        { key: 'src', type: 'text', hidden: true, required: true },
        { key: 'email', type: 'email', required: true },
        { key: 'name', type: 'name', required: false },
      ],
    };
    const form = await formFrom(config, 'Skip logic');
    // Solo jumps over `size`; `budget` only shows for teams; a stale `size`
    // from a URL prefill and the hidden `src` ride along unchecked.
    const solo = await svc.submit('acme', form.slug, {
      sessionId: 'sess-solo',
      data: { team: 'solo', size: 'from-the-url', email: 'ana@acme.io', utm_source: 'li', firstname: 'Ana' },
    });
    expect('error' in solo).toBe(false);
    // The team path asks both; without them the complete is refused.
    const team = await svc.submit('acme', form.slug, {
      sessionId: 'sess-team',
      data: { team: 'team', email: 'ana@acme.io' },
    });
    expect(team).toMatchObject({ error: 'INVALID_ANSWERS' });
    const teamOk = await svc.submit('acme', form.slug, {
      sessionId: 'sess-team-ok',
      data: { team: 'team', size: 'big', budget: 'high', email: 'ana@acme.io' },
    });
    expect('error' in teamOk).toBe(false);
  });

  it('accepts a booked scheduler and a terminal disqualify that ends the form early', async () => {
    const config = {
      version: 1,
      steps: [
        {
          key: 'gate',
          type: 'multiple_choice',
          required: true,
          options: [
            { label: 'Yes', value: 'yes' },
            { label: 'No', value: 'no' },
          ],
        },
        {
          key: 'bye',
          type: 'multiple_choice',
          required: true,
          terminal: true,
          showWhen: { field: 'gate', values: ['no'] },
          options: [{ label: 'Ok', value: 'ok' }],
        },
        { key: 'call', type: 'scheduler', required: true },
      ],
    };
    const form = await formFrom(config, 'Scheduler');
    const booked = await svc.submit('acme', form.slug, {
      sessionId: 'sess-booked',
      data: { gate: 'yes', call: '2026-10-21T15:00:00Z' },
    });
    expect('error' in booked).toBe(false);
    const unbooked = await svc.submit('acme', form.slug, { sessionId: 'sess-unbooked', data: { gate: 'yes' } });
    expect(unbooked).toMatchObject({ error: 'INVALID_ANSWERS' });
    // The disqualify step ends the form: the calendar after it was never shown.
    const out = await svc.submit('acme', form.slug, { sessionId: 'sess-out', data: { gate: 'no', bye: 'ok' } });
    expect('error' in out).toBe(false);
  });
});

describe('submit: a checkbox is stored as true or not at all (#128)', () => {
  async function checkboxForm(required: boolean): Promise<{ id: string; slug: string }> {
    const account = await getAccountByCode(db, 'acme');
    const created = await createForm(db, account!.id, {
      name: `Consent ${required ? 'required' : 'optional'}`,
      config: {
        version: 1,
        steps: [
          { key: 'email', type: 'email', question: 'Email?' },
          { key: 'consent', type: 'checkbox', question: 'Acepto la [política](https://example.com/p)', required },
        ],
      } as never,
    });
    if (!created.ok) throw new Error('createForm failed');
    return { id: created.value.id, slug: created.value.slug };
  }
  const stored = async (formId: string, sessionId: string) =>
    (await listSubmissions(db, formId)).find((r) => r.sessionId === sessionId)!.data as Record<string, unknown>;

  it("drops false on a complete, and stores 'true' as the boolean", async () => {
    const form = await checkboxForm(false);
    const off = await svc.submit('acme', form.slug, { sessionId: 's-false', data: { email: 'a@acme.io', consent: false } });
    expect('error' in off).toBe(false);
    expect('consent' in (await stored(form.id, 's-false'))).toBe(false);

    const on = await svc.submit('acme', form.slug, { sessionId: 's-true', data: { email: 'a@acme.io', consent: 'true' } });
    expect('error' in on).toBe(false);
    expect((await stored(form.id, 's-true')).consent).toBe(true);
  });

  it("keeps only a checked box: 'false', 'on' and 0 drop the key on a partial and an optional complete", async () => {
    const partialForm = await checkboxForm(true);
    const optionalForm = await checkboxForm(false);
    for (const [i, value] of (['false', 'on', 0] as const).entries()) {
      await svc.submit('acme', partialForm.slug, { sessionId: `p-odd-${i}`, data: { email: 'a@acme.io', consent: value }, partial: true });
      expect('consent' in (await stored(partialForm.id, `p-odd-${i}`))).toBe(false);
    }
    // A complete validates the raw value first: these are not a checkbox answer.
    const odd = await svc.submit('acme', optionalForm.slug, { sessionId: 's-odd', data: { email: 'a@acme.io', consent: 'on' } });
    expect('error' in odd && odd.error).toBe('INVALID_ANSWERS');
  });

  it("does the same on a partial save", async () => {
    const form = await checkboxForm(true);
    await svc.submit('acme', form.slug, { sessionId: 'p-false', data: { email: 'a@acme.io', consent: false }, partial: true });
    expect('consent' in (await stored(form.id, 'p-false'))).toBe(false);
    await svc.submit('acme', form.slug, { sessionId: 'p-true', data: { email: 'a@acme.io', consent: 'true' }, partial: true });
    expect((await stored(form.id, 'p-true')).consent).toBe(true);
  });

  it('a required box sent as false is still refused on a complete', async () => {
    const form = await checkboxForm(true);
    const out = await svc.submit('acme', form.slug, { sessionId: 's-refused', data: { email: 'a@acme.io', consent: false } });
    expect('error' in out && out.error).toBe('INVALID_ANSWERS');
    expect(await listSubmissions(db, form.id)).toHaveLength(0);
  });
});
