/**
 * The onboarding's persona context through the REAL controller on in-memory
 * SQLite (the Postgres reads are in packages/db persona-context.spec.ts), with
 * the local auth provider resolving real member rows. The campaign forms live
 * in their own workspace, as they do in production; the person signs up into
 * another one.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import type { ServerEnv } from '@quill/config/env';
import { createDb, migrate, seed, sql, type Db } from '@quill/db';
import { AuthService } from './auth.service';
import { LocalAuthProvider, type ReqLike } from './auth.provider';
import { PersonaContextController, PERSONA_CONTEXT_TOKEN_HEADER } from './persona-context.controller';
import { answersOf, guideOfForm, resolvePersonaContextSettings } from './persona-context';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-09T12:00:00-05:00');
const KEY = 'k'.repeat(40);
const ROUTE = '/internal/onboarding/persona-context';

/** A guide form as the character campaigns have it: email, website (url) and ad_spend, then the hub. */
const GUIDE_CONFIG = {
  version: 1,
  steps: [
    { key: 'email', type: 'email', question: 'Tu correo' },
    { key: 'website', type: 'url', question: 'Tu web' },
    { key: 'ad_spend', type: 'radio', question: 'Inversión en ads' },
  ],
  ending: { redirectUrl: 'https://dforms.ai/recursos/calificador-claude/?desde=guia&utm_source=ig_homerovende&utm_medium=guia' },
};
/** A community form: name, email, a dropdown for the spend, a text step for the web, a phone. */
const COMMUNITY_CONFIG = {
  version: 1,
  steps: [
    { key: 'name', type: 'name', question: 'Tu nombre' },
    { key: 'email', type: 'email', question: 'Tu correo' },
    { key: 'dropdown_2', type: 'dropdown', question: '¿Cuánto inviertes en ads?' },
    { key: 'text_4', type: 'text', question: '¿Cuál es tu página web?' },
    { key: 'phone_1', type: 'phone', question: 'WhatsApp' },
  ],
  ending: { redirectUrl: 'https://chat.whatsapp.com/abc' },
};

let db: Db;
let auth: AuthService;
let campaign: { id: string; code: string };
let guideForm: string;
let communityForm: string;
let unlistedForm: string;

async function addAccount(code = `c${randomUUID().slice(0, 7)}`): Promise<{ id: string; code: string }> {
  const id = randomUUID();
  await db.run(sql`INSERT INTO account (id, code, name, created_at) VALUES (${id}, ${code}, ${'Campaigns'}, ${NOW})`);
  return { id, code };
}

async function addForm(accountId: string, config: unknown): Promise<string> {
  const id = randomUUID();
  await db.run(
    sql`INSERT INTO form (id, account_id, name, slug, config, created_at, updated_at)
        VALUES (${id}, ${accountId}, ${'Form'}, ${id.slice(0, 8)}, ${JSON.stringify(config)}, ${NOW}, ${NOW})`,
  );
  return id;
}

async function respond(formId: string, data: Record<string, unknown>, completedAt = NOW - DAY): Promise<string> {
  const id = randomUUID();
  await db.run(
    sql`INSERT INTO submission (id, form_id, session_id, data, score, started_at, completed_at)
        VALUES (${id}, ${formId}, ${randomUUID()}, ${JSON.stringify(data)}, ${0}, ${completedAt - 60_000}, ${completedAt})`,
  );
  return id;
}

function env(over: Partial<ServerEnv> = {}): ServerEnv {
  return {
    PERSONA_CONTEXT_SERVICE_KEY: KEY,
    PERSONA_CONTEXT_FORM_IDS: [guideForm, communityForm],
    PERSONA_CONTEXT_ACCOUNT_CODE: campaign.code,
    ...over,
  } as unknown as ServerEnv;
}

function controller(over: Partial<ServerEnv> = {}, a: AuthService = auth): PersonaContextController {
  const c = new PersonaContextController(db, a, env(over));
  c.now = () => NOW;
  return c;
}

/** A request from inside the cluster, with the key, as the person with this email. */
function as(email: string, headers: Record<string, string> = {}, url = ROUTE): ReqLike & { url: string; method: string } {
  return { method: 'GET', url, headers: { [PERSONA_CONTEXT_TOKEN_HEADER]: KEY, 'x-quill-email': email, ...headers } };
}

/** The person signs up: their workspace exists, and its attribution may carry a response id. */
async function signUp(email: string, responseId?: string): Promise<void> {
  const p = await auth.resolveHost(as(email));
  if (responseId) {
    await db.run(sql`UPDATE account SET attribution = ${JSON.stringify({ utmSource: 'recursos', responseId })} WHERE id = ${p.accountId}`);
  }
}

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  await seed(db);
  auth = new AuthService(
    db,
    new LocalAuthProvider(db, {
      NODE_ENV: 'test',
      DEV_LOGIN_EMAIL: undefined,
      AUTH_LOCAL_STRICT: undefined,
      SEED_DEMO_FORM: false,
      ONBOARDING_WIZARD: false,
    }),
  );
  campaign = await addAccount('campaigns');
  guideForm = await addForm(campaign.id, GUIDE_CONFIG);
  communityForm = await addForm(campaign.id, COMMUNITY_CONFIG);
  unlistedForm = await addForm(campaign.id, GUIDE_CONFIG);
});

afterEach(async () => {
  await db.close();
});

describe('the door: server to server only', () => {
  it('does not exist without the key or without the form list', async () => {
    await expect(controller({ PERSONA_CONTEXT_SERVICE_KEY: undefined }).personaContext(as('a@b.co'))).rejects.toMatchObject({ status: 404 });
    await expect(controller({ PERSONA_CONTEXT_FORM_IDS: [] } as Partial<ServerEnv>).personaContext(as('a@b.co'))).rejects.toMatchObject({ status: 404 });
  });

  it('answers 404 to a request a load balancer forwarded, or to another spelling of the path', async () => {
    await expect(controller().personaContext(as('a@b.co', { 'x-amzn-trace-id': 'Root=1-abc' }))).rejects.toMatchObject({ status: 404 });
    await expect(controller().personaContext(as('a@b.co', {}, '/INTERNAL/onboarding/persona-context'))).rejects.toMatchObject({ status: 404 });
  });

  it('answers 401 without the right key', async () => {
    await expect(controller().personaContext(as('a@b.co', { [PERSONA_CONTEXT_TOKEN_HEADER]: 'nope' }))).rejects.toMatchObject({ status: 401 });
    const { [PERSONA_CONTEXT_TOKEN_HEADER]: _dropped, ...noKey } = as('a@b.co').headers;
    await expect(controller().personaContext({ ...as('a@b.co'), headers: noKey })).rejects.toMatchObject({ status: 401 });
  });

  it('refuses an API key or an MCP connection: a person signed in to the web only', async () => {
    for (const via of ['api_key', 'mcp_connection'] as const) {
      const agentAuth = { resolveHost: async (req: ReqLike) => ({ ...(await auth.resolveHost(req)), via }) } as unknown as AuthService;
      await expect(controller({}, agentAuth).personaContext(as('ana@shop.co'))).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('is on only with both settings, and compares the key whole', () => {
    expect(resolvePersonaContextSettings({ PERSONA_CONTEXT_SERVICE_KEY: KEY, PERSONA_CONTEXT_FORM_IDS: [], PERSONA_CONTEXT_ACCOUNT_CODE: undefined })).toBeNull();
    const s = resolvePersonaContextSettings({ PERSONA_CONTEXT_SERVICE_KEY: KEY, PERSONA_CONTEXT_FORM_IDS: [' f1 ', 'f1', 'f2'], PERSONA_CONTEXT_ACCOUNT_CODE: '' })!;
    expect(s.formIds).toEqual(['f1', 'f2']);
    expect(s.accountCode).toBeNull();
    expect(s.authorize(KEY)).toBe(true);
    expect(s.authorize(KEY.slice(1))).toBe(false);
    expect(s.authorize(undefined)).toBe(false);
  });
});

describe('finding the response', () => {
  it('uses the response id of the sign-up link when its email is the person own', async () => {
    const id = await respond(guideForm, { email: 'Ana@Shop.co', website: 'tienda-ana.co', ad_spend: '1500_3000' }, NOW - 5 * DAY);
    // A newer response with the same email exists: the id still wins.
    await respond(communityForm, { email: 'ana@shop.co', dropdown_2: 'mas_de_6000_usd' }, NOW - DAY);
    await signUp('ana@shop.co', id);
    expect(await controller().personaContext(as('ana@shop.co'))).toEqual({
      guide: 'calificador-claude',
      persona: 'ig_homerovende',
      website: 'https://tienda-ana.co/',
      ad_spend: '1500_3000',
      source: 'response_id',
    });
  });

  it('ignores a response id whose email is someone else, and never reads it out', async () => {
    const theirs = await respond(guideForm, { email: 'luis@other.co', website: 'luis-secreto.co', ad_spend: 'over_6000' });
    await signUp('ana@shop.co', theirs);
    const res = await controller().personaContext(as('ana@shop.co'));
    expect(res).toEqual({ source: null });
    expect(JSON.stringify(res)).not.toContain('luis');
  });

  it('falls back to the email when the id is someone else, or absent', async () => {
    const theirs = await respond(guideForm, { email: 'luis@other.co', ad_spend: 'over_6000' });
    await respond(communityForm, { email: 'ana@shop.co', dropdown_2: 'menos_de_500_usd', text_4: 'www.ana.com.co' });
    await signUp('ana@shop.co', theirs);
    expect(await controller().personaContext(as('ana@shop.co'))).toEqual({
      website: 'https://www.ana.com.co/',
      ad_spend: 'under_500',
      source: 'email',
    });
    await respond(guideForm, { email: 'pedro@shop.co', ad_spend: 'none', website: 'pedro.mx' });
    expect(await controller().personaContext(as('PEDRO@shop.co'))).toMatchObject({ guide: 'calificador-claude', ad_spend: 'none', source: 'email' });
  });

  it('ignores responses older than 90 days, by id and by email', async () => {
    const old = await respond(guideForm, { email: 'ana@shop.co', ad_spend: 'under_500' }, NOW - 91 * DAY);
    await signUp('ana@shop.co', old);
    expect(await controller().personaContext(as('ana@shop.co'))).toEqual({ source: null });
    await respond(guideForm, { email: 'ana@shop.co', ad_spend: '501_1500' }, NOW - 89 * DAY);
    expect(await controller().personaContext(as('ana@shop.co'))).toMatchObject({ ad_spend: '501_1500', source: 'email' });
  });

  it('ignores forms outside the list, and listed forms of another account', async () => {
    const id = await respond(unlistedForm, { email: 'ana@shop.co', ad_spend: 'under_500' });
    await signUp('ana@shop.co', id);
    expect(await controller().personaContext(as('ana@shop.co'))).toEqual({ source: null });

    const stranger = await addAccount();
    const foreign = await addForm(stranger.id, GUIDE_CONFIG);
    await respond(foreign, { email: 'ana@shop.co', ad_spend: 'under_500' });
    const listed = { PERSONA_CONTEXT_FORM_IDS: [guideForm, foreign] } as Partial<ServerEnv>;
    expect(await controller(listed).personaContext(as('ana@shop.co'))).toEqual({ source: null });
  });

  it('a person with no response gets nothing', async () => {
    expect(await controller().personaContext(as('nadie@shop.co'))).toEqual({ source: null });
  });
});

describe('reading the answers', () => {
  it('normalizes both ad spend vocabularies onto one bucket', () => {
    const pairs: Array<[string, string]> = [
      ['no_invierto_en_ads', 'none'],
      ['menos_de_500_usd', 'under_500'],
      ['entre_501_1500_usd', '501_1500'],
      ['entre_1501_3000_usd', '1500_3000'],
      ['entre_3000_6000_usd', '3000_6000'],
      ['mas_de_6000_usd', 'over_6000'],
    ];
    for (const [community, bucket] of pairs) {
      expect(answersOf({ email: 'a@b.co', dropdown_2: community }, COMMUNITY_CONFIG).ad_spend).toBe(bucket);
      expect(answersOf({ email: 'a@b.co', ad_spend: bucket }, GUIDE_CONFIG).ad_spend).toBe(bucket);
    }
    // `none` on some other question is not an ad spend.
    expect(answersOf({ other: 'none' }, COMMUNITY_CONFIG).ad_spend).toBeUndefined();
  });

  it('leaves a fake website or a social profile out', () => {
    for (const fake of ['notengo', 'Ninguna', 'test.com', 'www.example.com', 'instagram.com/ana', '@ana', 'no tengo web']) {
      expect(answersOf({ website: fake }, GUIDE_CONFIG).website, fake).toBeUndefined();
      expect(answersOf({ text_4: fake }, COMMUNITY_CONFIG).website, fake).toBeUndefined();
    }
    expect(answersOf({ text_4: 'ana.co' }, COMMUNITY_CONFIG).website).toBe('https://ana.co/');
  });

  it('reads the guide and the persona off the form redirect, only for a playbook of the catalog', () => {
    expect(guideOfForm(GUIDE_CONFIG)).toEqual({ guide: 'calificador-claude', persona: 'ig_homerovende' });
    expect(guideOfForm({ ending: { redirectUrl: 'https://dforms.ai/en/recursos/calificador-claude/' } })).toEqual({ guide: 'calificador-claude' });
    expect(guideOfForm({ outcomes: [{ redirectUrl: 'https://dforms.ai/recursos/no-existe/?utm_source=ig_x' }] })).toEqual({});
    expect(guideOfForm({ ending: { redirectUrl: 'https://dforms.ai/recursos/calificador-claude/?utm_source=<script>' } })).toEqual({ guide: 'calificador-claude' });
    expect(guideOfForm(COMMUNITY_CONFIG)).toEqual({});
    expect(guideOfForm(null)).toEqual({});
  });
});
