import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findPlaybook } from '@quill/shared/playbooks';

const { session, workspace } = vi.hoisted(() => ({
  session: { current: null as null | { provider: 'workos'; accessToken: string } | { provider: 'local'; email: string } },
  workspace: { current: null as string | null },
}));
vi.mock('../auth-session', () => ({
  getSession: async () => session.current,
  getWorkspace: async () => workspace.current,
}));
vi.mock('../admin-api', () => ({ adminApi: { playbooks: vi.fn(async () => ({ playbooks: [] })) } }));
vi.mock('../api-url', () => ({ serverApiUrl: 'http://api.internal' }));

import { fetchPersonaContext, loadRecursosArrival, parsePersonaContext, personaContextKey, type PersonaContextView } from './recursos-server';
import type { PlaybookCard } from '../admin-api';

const KEY = 'k'.repeat(40);
const NOW = Date.parse('2026-12-09T12:00:00Z');

const card = (slug: string, seen: boolean) => ({ slug, seen }) as PlaybookCard;

function load(over: {
  guide?: string;
  persona?: PersonaContextView | null;
  seen?: string[];
  utmSource?: unknown;
  locale?: string;
  useCase?: 'leads' | 'feedback' | 'event' | 'application' | 'other';
  platformUrl?: string | null;
  pdf?: boolean;
} = {}) {
  return loadRecursosArrival({
    guide: over.guide ?? 'hook-de-dolor',
    useCase: over.useCase ?? 'leads',
    locale: over.locale ?? 'es',
    utmSource: over.utmSource ?? null,
    name: 'Ana',
    platformUrl: over.platformUrl === undefined ? 'https://app.example.com' : over.platformUrl,
    now: NOW,
    ...(over.pdf === undefined ? {} : { pdf: over.pdf }),
    persona: async () => over.persona ?? null,
    playbooks: async () => ({ playbooks: (over.seen ?? []).map((s) => card(s, true)) }),
  });
}

describe('loadRecursosArrival', () => {
  it('reads the guide in the account language, with its summary', async () => {
    const es = await load();
    const en = await load({ locale: 'en' });
    expect(es!.context.guide).toMatchObject({ slug: 'hook-de-dolor', category: 'ads', locale: 'es', title: findPlaybook('hook-de-dolor')!.title });
    expect(en!.context.guide.locale).toBe('en');
    expect(en!.context.guide.title).not.toBe(es!.context.guide.title);
  });

  it('carries the PDF asked for on the landing, and none by default', async () => {
    expect((await load({ pdf: true }))!.pdf).toBe(true);
    expect((await load())!.pdf).toBe(false);
  });

  it('with a campaign form: its valid website, its ad spend and its account', async () => {
    const a = await load({ persona: { website: 'https://acme.co', ad_spend: '501_1500', persona: 'ig_homerovende', source: 'email' } });
    expect(a).toMatchObject({ website: 'https://acme.co', adSpend: '501_1500', context: { handle: 'homerovende', offer: 'leads', voiceUrl: null } });
  });

  it('a high ad spend offers the voice agent, with its link', async () => {
    const a = await load({ persona: { ad_spend: '3000_6000', source: 'email' } });
    expect(a!.context.offer).toBe('voice');
    expect(a!.context.voiceUrl).toContain('/agents-studio/voice-agents?utm_source=forms');
  });

  it('a high ad spend with no Dapta app offers the form', async () => {
    const a = await load({ persona: { ad_spend: '3000_6000', source: 'email' }, platformUrl: null });
    expect(a!.context).toMatchObject({ offer: 'leads', voiceUrl: null });
  });

  it('the feedback use case offers the feedback form', async () => {
    expect((await load({ useCase: 'feedback' }))!.context.offer).toBe('feedback');
  });

  it('a website the onboarding would not take (a social profile, a placeholder) is no website', async () => {
    for (const website of ['https://instagram.com/acme', 'https://example.com', 'notengo']) {
      expect((await load({ persona: { website, source: 'email' } }))!.website).toBeNull();
    }
  });

  it('without a campaign form (SEO, a direct link): no website, no ad spend, the account from the sign-up', async () => {
    const a = await load({ persona: null, utmSource: 'ig_burrovende' });
    expect(a).toMatchObject({ website: null, adSpend: null, context: { handle: 'burrovende', offer: 'leads' } });
  });

  it('recommends unread guides only, its own category first, then ads for whoever spends', async () => {
    const a = await load({ guide: 'formularios-que-venden-con-ia', seen: ['chatgpt-recomiende-tu-marca'], persona: { ad_spend: 'under_500', source: 'email' } });
    const slugs = a!.context.recs.map((r) => r.slug);
    expect(slugs).toHaveLength(3);
    expect(slugs).not.toContain('formularios-que-venden-con-ia');
    expect(slugs).not.toContain('chatgpt-recomiende-tu-marca');
    expect(slugs.slice(0, 2).every((s) => findPlaybook(s)!.category === 'ads')).toBe(true);
  });

  it('a slug that names no published playbook starts nothing', async () => {
    expect(await load({ guide: 'no-such-guide' })).toBeNull();
  });

  it('a failed read of the playbooks or the persona still starts the script', async () => {
    const a = await loadRecursosArrival({
      guide: 'hook-de-dolor',
      useCase: 'leads',
      locale: 'es',
      utmSource: null,
      name: null,
      platformUrl: null,
      now: NOW,
      persona: async () => {
        throw new Error('down');
      },
      playbooks: async () => {
        throw new Error('down');
      },
    });
    expect(a).toMatchObject({ website: null, adSpend: null, context: { handle: null, name: null } });
    expect(a!.context.recs).toHaveLength(3);
  });
});

describe('the persona context route', () => {
  const fetchSpy = vi.fn();
  beforeEach(() => {
    fetchSpy.mockReset();
    vi.stubGlobal('fetch', fetchSpy);
    session.current = { provider: 'workos', accessToken: 'tok' };
    workspace.current = 'acc_1';
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is not called without a key long enough for the API', async () => {
    expect(personaContextKey({})).toBeNull();
    expect(personaContextKey({ PERSONA_CONTEXT_SERVICE_KEY: 'short' })).toBeNull();
    expect(await fetchPersonaContext({})).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends the service key and the person session, server to server', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ guide: 'hook-de-dolor', ad_spend: 'over_6000', source: 'response_id' }), { status: 200 }));
    const ctx = await fetchPersonaContext({ PERSONA_CONTEXT_SERVICE_KEY: KEY });
    expect(ctx).toEqual({ guide: 'hook-de-dolor', ad_spend: 'over_6000', source: 'response_id' });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('http://api.internal/internal/onboarding/persona-context');
    expect(init.headers).toMatchObject({ 'x-dapta-service-token': KEY, authorization: 'Bearer tok', 'x-quill-workspace': 'acc_1' });
  });

  it.each([404, 401, 403, 500])('reads as nothing on a %s', async (status) => {
    fetchSpy.mockResolvedValue(new Response('{}', { status }));
    expect(await fetchPersonaContext({ PERSONA_CONTEXT_SERVICE_KEY: KEY })).toBeNull();
  });

  it('reads as nothing without a session or when the call throws', async () => {
    session.current = null;
    expect(await fetchPersonaContext({ PERSONA_CONTEXT_SERVICE_KEY: KEY })).toBeNull();
    session.current = { provider: 'workos', accessToken: 'tok' };
    fetchSpy.mockRejectedValue(new Error('timeout'));
    expect(await fetchPersonaContext({ PERSONA_CONTEXT_SERVICE_KEY: KEY })).toBeNull();
  });

  it('keeps only the fields of the right shape', () => {
    expect(parsePersonaContext({ guide: 7, persona: 'ig_x', website: ['x'], ad_spend: 'lots', source: 'nope' })).toEqual({ persona: 'ig_x', source: null });
    expect(parsePersonaContext(null)).toBeNull();
    expect(parsePersonaContext([])).toBeNull();
  });
});
