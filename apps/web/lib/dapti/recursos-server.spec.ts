import { describe, expect, it, vi } from 'vitest';
import { findPlaybook } from '@quill/shared/playbooks';

vi.mock('../admin-api', () => ({ adminApi: { playbooks: vi.fn(async () => ({ playbooks: [] })) } }));

import { loadRecursosArrival } from './recursos-server';
import type { PlaybookCard } from '../admin-api';

const NOW = Date.parse('2026-12-09T12:00:00Z');

const card = (slug: string, seen: boolean) => ({ slug, seen }) as PlaybookCard;

function load(over: {
  guide?: string;
  seen?: string[];
  utmSource?: unknown;
  locale?: string;
  useCase?: 'leads' | 'feedback' | 'event' | 'application' | 'other';
  pdf?: boolean;
} = {}) {
  return loadRecursosArrival({
    guide: over.guide ?? 'hook-de-dolor',
    useCase: over.useCase ?? 'leads',
    locale: over.locale ?? 'es',
    utmSource: over.utmSource ?? null,
    name: 'Ana',
    now: NOW,
    ...(over.pdf === undefined ? {} : { pdf: over.pdf }),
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

  it('names the account from the sign-up utm_source ig_<account>, and none without it', async () => {
    expect((await load({ utmSource: 'ig_homerovende' }))!.context.handle).toBe('homerovende');
    expect((await load({ utmSource: 'google' }))!.context.handle).toBeNull();
    expect((await load())!.context.handle).toBeNull();
  });

  it("offers the form the guide's topic calls for, whatever the wizard's use case (it asks none on this route)", async () => {
    // hook-de-dolor names no builder template: a form to qualify leads.
    for (const useCase of ['leads', 'feedback', 'event', 'application', 'other'] as const) {
      expect((await load({ useCase }))!.context.offer).toBe('leads');
    }
    // A guide that names the `lead` template first.
    expect((await load({ guide: 'chatgpt-recomiende-tu-marca', useCase: 'feedback' }))!.context.offer).toBe('leads');
  });

  it('carries nothing of a campaign form: no website and no ad spend', async () => {
    const a = await load({ utmSource: 'ig_burrovende' });
    expect(a).not.toHaveProperty('website');
    expect(a).not.toHaveProperty('adSpend');
    expect(a!.context).toEqual(expect.objectContaining({ handle: 'burrovende', offer: 'leads', name: 'Ana' }));
  });

  it('recommends unread guides only, its own category first', async () => {
    const a = await load({ guide: 'calificador-claude', seen: ['equipo-4-subagentes-ventas'] });
    const slugs = a!.context.recs.map((r) => r.slug);
    expect(slugs).toHaveLength(3);
    expect(slugs).not.toContain('calificador-claude');
    expect(slugs).not.toContain('equipo-4-subagentes-ventas');
    expect(slugs[0]).toBe('vender-en-autopiloto-con-ia');
    expect(slugs.slice(1).every((s) => findPlaybook(s)!.category !== 'agentes')).toBe(true);
  });

  it('a slug that names no published playbook starts nothing', async () => {
    expect(await load({ guide: 'no-such-guide' })).toBeNull();
  });

  it('a failed read of the playbooks still starts the script', async () => {
    const a = await loadRecursosArrival({
      guide: 'hook-de-dolor',
      useCase: 'leads',
      locale: 'es',
      utmSource: null,
      name: null,
      now: NOW,
      playbooks: async () => {
        throw new Error('down');
      },
    });
    expect(a).toMatchObject({ context: { handle: null, name: null } });
    expect(a!.context.recs).toHaveLength(3);
  });
});
