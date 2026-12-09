import { describe, expect, it } from 'vitest';
import { daptiContextFor } from './context';
import { advanceScript, endScript, scriptTurn } from './script';
import {
  handleOfSource,
  investsInAds,
  offerStart,
  personaHandle,
  pickRecommendations,
  RECURSOS_SCRIPT,
  recursosData,
  recursosOffer,
  recursosOfferAccepted,
  spendsHighOnAds,
  startRecursosScript,
  voiceAgentUrl,
  type RecursosArrival,
  type RecursosCandidate,
  type RecursosContext,
} from './script-recursos';

const context = (over: Partial<RecursosContext> = {}): RecursosContext => ({
  guide: { slug: 'hook-de-dolor', title: 'Hook de dolor', summary: 'Resumen', highlights: [], category: 'ads', locale: 'es' },
  recs: [
    { slug: 'meta-ads-leads-calificados', title: 'Meta Ads', summary: 'a' },
    { slug: 'manual-del-vendedor', title: 'Manual', summary: 'b' },
  ],
  handle: 'homerovende',
  name: 'Ana',
  offer: 'leads',
  voiceUrl: null,
  ...over,
});

const arrival = (over: Partial<RecursosArrival> = {}): RecursosArrival => ({
  guide: 'hook-de-dolor',
  useCase: 'leads',
  website: null,
  adSpend: null,
  pdf: false,
  context: context(),
  ...over,
});

describe('the offer', () => {
  it.each(['1500_3000', '3000_6000', 'over_6000', 'entre_1501_3000_usd', 'mas_de_6000_usd'])(
    'is the voice agent for an ad spend of 1,500 USD a month or more (%s)',
    (adSpend) => {
      expect(spendsHighOnAds(adSpend)).toBe(true);
      expect(recursosOffer({ start: 'leads', adSpend, voiceAvailable: true })).toBe('voice');
      expect(recursosOffer({ start: 'feedback', adSpend, voiceAvailable: true })).toBe('voice');
    },
  );

  it.each([null, undefined, 'none', 'under_500', '501_1500', 'garbage'])('is a form below that (%s)', (adSpend) => {
    expect(recursosOffer({ start: 'leads', adSpend, voiceAvailable: true })).toBe('leads');
  });

  it('is the feedback form for the feedback use case, and the leads form for every other', () => {
    expect(recursosOffer({ start: 'feedback', adSpend: null, voiceAvailable: true })).toBe('feedback');
    for (const start of ['leads', 'event', 'applications', 'other'] as const) {
      expect(recursosOffer({ start, adSpend: null, voiceAvailable: true })).toBe('leads');
    }
  });

  it('is never the voice agent where the deployment names no Dapta app', () => {
    expect(recursosOffer({ start: 'leads', adSpend: 'over_6000', voiceAvailable: false })).toBe('leads');
    expect(recursosOffer({ start: 'feedback', adSpend: 'over_6000', voiceAvailable: false })).toBe('feedback');
  });

  it('a form offer becomes the onboarding_start of the first turn; the voice agent has none', () => {
    expect(offerStart('leads')).toBe('leads');
    expect(offerStart('feedback')).toBe('feedback');
    expect(offerStart('voice')).toBeNull();
  });

  it('counts any ad spend but none as spending on ads', () => {
    expect(investsInAds('under_500')).toBe(true);
    expect(investsInAds('none')).toBe(false);
    expect(investsInAds(null)).toBe(false);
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

  it('never names the guide itself nor one already opened, and names three', () => {
    const recs = pickRecommendations(list, guide, null);
    expect(recs.map((r) => r.slug)).toEqual(['mkt-1', 'mkt-2', 'ventas-1']);
  });

  it('puts the ads guides right after the same category for whoever spends on ads', () => {
    expect(pickRecommendations(list, guide, 'under_500').map((r) => r.slug)).toEqual(['mkt-1', 'mkt-2', 'ads-1']);
    expect(pickRecommendations(list, guide, 'none').map((r) => r.slug)).toEqual(['mkt-1', 'mkt-2', 'ventas-1']);
  });

  it('is empty when everything else was read', () => {
    expect(pickRecommendations([c('guide', 'ads'), c('x', 'ads', true)], { slug: 'guide', category: 'ads' }, null)).toEqual([]);
  });
});

describe("the guide's account", () => {
  it('comes from the sign-up utm_source first, then from the campaign form', () => {
    expect(personaHandle('ig_HomeroVende', 'ig_burrovende')).toBe('homerovende');
    expect(personaHandle(null, 'ig_burrovende')).toBe('burrovende');
    expect(personaHandle('google', 'ig_burrovende')).toBe('burrovende');
  });

  it.each([null, '', 'google', 'ig_', 'fb_ads', 'ig_<script>', 42])('is unknown for %s', (source) => {
    expect(handleOfSource(source)).toBeNull();
  });
});

describe('the voice agent link', () => {
  it("opens Dapta's voice agents with dForms' UTMs", () => {
    const url = new URL(voiceAgentUrl('https://app.example.com/some/page?x=1', 'hook-de-dolor')!);
    expect(url.origin + url.pathname).toBe('https://app.example.com/agents-studio/voice-agents');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      utm_source: 'forms',
      utm_medium: 'dapti_onboarding',
      utm_campaign: 'recursos',
      utm_content: 'hook-de-dolor',
    });
  });

  it.each([null, '', 'not a url', 'javascript:alert(1)'])('is absent without a Dapta app (%s)', (base) => {
    expect(voiceAgentUrl(base, 'x')).toBeNull();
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

  it('a form taken without a valid website asks for one, then builds', () => {
    let s = recursosOfferAccepted(atOffer(arrival()));
    expect(s).toMatchObject({ step: 'website', data: { offerAccepted: true, start: 'leads' } });
    s = advanceScript(RECURSOS_SCRIPT, s, 'website', { website: null, noWebsite: 'skipped' });
    expect(s.step).toBe('build');
  });

  it('a form taken with the campaign form website reads its brand, without asking', () => {
    const s = recursosOfferAccepted(atOffer(arrival({ website: 'https://acme.co' })));
    expect(s).toMatchObject({ step: 'brand', trail: ['guide', 'offer', 'brand'], data: { website: 'https://acme.co' } });
  });

  it('the feedback offer builds a feedback form', () => {
    const s = recursosOfferAccepted(atOffer(arrival({ context: context({ offer: 'feedback' }) })));
    expect(s.data.start).toBe('feedback');
  });

  it('the voice offer takes nothing: the script stays on the offer', () => {
    const at = atOffer(arrival({ context: context({ offer: 'voice', voiceUrl: 'https://app.example.com/x' }) }));
    expect(recursosOfferAccepted(at)).toBe(at);
  });

  it('the first turn carries the resource hub context into the [dForms] line', () => {
    const s = recursosOfferAccepted(atOffer(arrival({ website: 'https://acme.co', adSpend: '501_1500' })));
    const turn = scriptTurn(s, 'first');
    expect(turn).toEqual({ flow: 'recursos', start: 'leads', website: 'https://acme.co', guide: 'hook-de-dolor', adSpend: '501_1500' });
    expect(daptiContextFor({ kind: 'home' }, [], null, turn)).toContain(
      '- Onboarding: onboarding_start=leads website=https://acme.co onboarding_flow=recursos guide=hook-de-dolor ad_spend=501_1500',
    );
  });

  it('a message typed before the offer carries the use case and what is known, never onboarding_start', () => {
    const s = startRecursosScript(recursosData('event', arrival({ website: 'https://acme.co', adSpend: 'none' })));
    const turn = scriptTurn(endScript(s, 'cut'), 'cut');
    expect(turn).toEqual({ flow: 'recursos', useCase: 'event', website: 'https://acme.co', guide: 'hook-de-dolor', adSpend: 'none' });
  });

  it('without a campaign form (SEO, a direct link) carries no website and no ad spend', () => {
    const turn = scriptTurn(startRecursosScript(recursosData('leads', arrival())), 'cut');
    expect(turn).toEqual({ flow: 'recursos', useCase: 'leads', guide: 'hook-de-dolor' });
  });
});
