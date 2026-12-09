import { describe, expect, it } from 'vitest';
import { daptiContextFor } from './context';
import { advanceScript, endScript, scriptTurn } from './script';
import {
  handleOfSource,
  pickRecommendations,
  RECURSOS_SCRIPT,
  recursosData,
  recursosOffer,
  recursosOfferAccepted,
  startRecursosScript,
  type RecursosArrival,
  type RecursosCandidate,
  type RecursosContext,
} from './script-recursos';

const context = (over: Partial<RecursosContext> = {}): RecursosContext => ({
  guide: { slug: 'hook-de-dolor', title: 'Hook de dolor', summary: 'Resumen', category: 'ads', locale: 'es' },
  recs: [
    { slug: 'meta-ads-leads-calificados', title: 'Meta Ads', summary: 'a' },
    { slug: 'manual-del-vendedor', title: 'Manual', summary: 'b' },
  ],
  handle: 'homerovende',
  name: 'Ana',
  offer: 'leads',
  ...over,
});

const arrival = (over: Partial<RecursosArrival> = {}): RecursosArrival => ({
  guide: 'hook-de-dolor',
  useCase: 'leads',
  pdf: false,
  context: context(),
  ...over,
});

describe('the offer', () => {
  it('is the feedback form for the feedback use case, and the leads form for every other', () => {
    expect(recursosOffer('feedback')).toBe('feedback');
    for (const start of ['leads', 'event', 'applications', 'other'] as const) {
      expect(recursosOffer(start)).toBe('leads');
    }
  });
});

describe('the recommendations', () => {
  const c = (slug: string, category: string, seen = false): RecursosCandidate => ({ slug, title: slug, summary: '', category, seen });
  const list = [
    c('guide', 'marketing'),
    c('ventas-1', 'ventas'),
    c('ads-1', 'ads'),
    c('mkt-1', 'marketing'),
    c('mkt-read', 'marketing', true),
    c('agentes-1', 'agentes'),
    c('mkt-2', 'marketing'),
    c('ads-2', 'ads'),
  ];
  const guide = { slug: 'guide', category: 'marketing' };

  it('never names the guide itself nor one already opened, and names three of its category first', () => {
    const recs = pickRecommendations(list, guide);
    expect(recs.map((r) => r.slug)).toEqual(['mkt-1', 'mkt-2', 'ventas-1']);
  });

  it('fills up with the rest in the gallery order, with no category weighted over another', () => {
    expect(pickRecommendations(list, { slug: 'guide', category: 'agentes' }).map((r) => r.slug)).toEqual(['agentes-1', 'ventas-1', 'ads-1']);
  });

  it('is empty when everything else was read', () => {
    expect(pickRecommendations([c('guide', 'ads'), c('x', 'ads', true)], { slug: 'guide', category: 'ads' })).toEqual([]);
  });
});

describe("the guide's account", () => {
  it('comes from the sign-up utm_source ig_<account>', () => {
    expect(handleOfSource('ig_HomeroVende')).toBe('homerovende');
    expect(handleOfSource(' ig_burro.vende ')).toBe('burro.vende');
  });

  it.each([null, undefined, '', 'google', 'ig_', 'fb_ads', 'ig_<script>', 42])('is unknown for %s', (source) => {
    expect(handleOfSource(source)).toBeNull();
  });
});

describe('the recursos script', () => {
  it('starts at the guide with its question when there is something to recommend', () => {
    const s = startRecursosScript(recursosData('leads', arrival()), 1);
    expect(s).toMatchObject({ flow: 'recursos', step: 'guide', trail: ['guide'], data: { guide: 'hook-de-dolor', start: 'leads' } });
  });

  it('keeps the PDF asked for on the landing as pending, and nothing when nobody asked', () => {
    expect(recursosData('leads', arrival({ pdf: true })).pdf).toBe('pending');
    expect(recursosData('leads', arrival()).pdf).toBeUndefined();
  });

  it('starts at the offer when there is nothing to recommend', () => {
    const s = startRecursosScript(recursosData('leads', arrival({ context: context({ recs: [] }) })), 1);
    expect(s).toMatchObject({ step: 'offer', trail: ['guide', 'offer'], data: { recsWanted: null } });
  });

  it.each([true, false])('goes to the offer after a %s to the recommendations', (yes) => {
    const s = advanceScript(RECURSOS_SCRIPT, startRecursosScript(recursosData('leads', arrival())), 'guide', { recsWanted: yes });
    expect(s).toMatchObject({ step: 'offer', data: { recsWanted: yes } });
  });

  const atOffer = (a: RecursosArrival) => advanceScript(RECURSOS_SCRIPT, startRecursosScript(recursosData('event', a)), 'guide', { recsWanted: false });

  it('a form taken asks for the website, as the general script does, then builds', () => {
    let s = recursosOfferAccepted(atOffer(arrival()));
    expect(s).toMatchObject({ step: 'website', trail: ['guide', 'offer', 'website'], data: { offerAccepted: true, start: 'leads' } });
    s = advanceScript(RECURSOS_SCRIPT, s, 'website', { website: null, noWebsite: 'skipped' });
    expect(s.step).toBe('build');
  });

  it('a website typed in the url-input reads its brand', () => {
    const s = advanceScript(RECURSOS_SCRIPT, recursosOfferAccepted(atOffer(arrival())), 'website', { website: 'https://acme.co' });
    expect(s).toMatchObject({ step: 'brand', trail: ['guide', 'offer', 'website', 'brand'], data: { website: 'https://acme.co' } });
  });

  it('the feedback offer builds a feedback form', () => {
    const s = recursosOfferAccepted(atOffer(arrival({ context: context({ offer: 'feedback' }) })));
    expect(s.data.start).toBe('feedback');
  });

  it('only takes the offer on its own step', () => {
    const s = startRecursosScript(recursosData('leads', arrival()));
    expect(recursosOfferAccepted(s)).toBe(s);
  });

  it('the first turn carries the guide, and the website typed in the url-input, into the [dForms] line', () => {
    const typed = advanceScript(RECURSOS_SCRIPT, recursosOfferAccepted(atOffer(arrival())), 'website', { website: 'https://acme.co' });
    const s = advanceScript(RECURSOS_SCRIPT, typed, 'brand', {});
    const turn = scriptTurn(s, 'first');
    expect(turn).toEqual({ flow: 'recursos', start: 'leads', website: 'https://acme.co', guide: 'hook-de-dolor' });
    expect(daptiContextFor({ kind: 'home' }, [], null, turn)).toContain(
      '- Onboarding: onboarding_start=leads website=https://acme.co onboarding_flow=recursos guide=hook-de-dolor',
    );
  });

  it('with no website typed, the first turn carries no website and no ad spend', () => {
    const s = advanceScript(RECURSOS_SCRIPT, recursosOfferAccepted(atOffer(arrival())), 'website', { website: null, noWebsite: 'skipped' });
    expect(scriptTurn(s, 'first')).toEqual({ flow: 'recursos', start: 'leads', guide: 'hook-de-dolor' });
  });

  it('a message typed before the offer carries the use case and the guide, never onboarding_start', () => {
    const s = startRecursosScript(recursosData('event', arrival()));
    const turn = scriptTurn(endScript(s, 'cut'), 'cut');
    expect(turn).toEqual({ flow: 'recursos', useCase: 'event', guide: 'hook-de-dolor' });
  });
});
