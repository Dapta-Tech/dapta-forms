import { describe, expect, it } from 'vitest';
import { PLAYBOOKS } from '@quill/shared/playbooks';
import { daptiContextFor } from './context';
import { advanceScript, declinedOnScreen, scriptOwns, scriptTurn, SCRIPT_MAX_AGE_MS, withLiveForm } from './script';
import {
  guideOffer,
  handleOfSource,
  pickRecommendations,
  recsTopics,
  recsToShow,
  RECURSOS_SCRIPT,
  recursosData,
  recursosOfferAccepted,
  recursosOfferDeclined,
  recursosRecsAnswered,
  recursosRecsDone,
  recursosRecsSent,
  recursosRecsTurn,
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

describe('the offer, by the guide', () => {
  it.each([
    ['Calificador de leads (plantilla `lead` del builder)', 'leads'],
    ['Encuesta de opinión (plantilla `feedback` del builder)', 'feedback'],
    ['Registro (builder template `event`)', 'event'],
    ['Postulaciones (builder template `application`)', 'applications'],
    // The first template it names wins.
    ['Lead qualifier + Feedback survey (builder templates `lead` and `feedback`)', 'leads'],
    ['Encuesta (plantilla `feedback`) y calificador (`lead`)', 'feedback'],
  ] as const)('reads the builder template the front matter names: %s', (template, offer) => {
    expect(guideOffer({ template })).toBe(offer);
  });

  it.each([undefined, null, '', 'Desde cero: 3 preguntas con deslizadores', 'Usa `algo` raro'])(
    'is a form to qualify leads when the guide names no template (%s)',
    (template) => {
      expect(guideOffer({ template })).toBe('leads');
    },
  );

  it('maps every published playbook to a form, in both languages alike', () => {
    for (const p of PLAYBOOKS) expect(['leads', 'feedback', 'event', 'applications']).toContain(guideOffer(p));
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

  it('keeps each guide category, for the topics the question names', () => {
    expect(pickRecommendations(list, guide).map((r) => r.category)).toEqual(['marketing', 'marketing', 'ventas']);
  });
});

describe('the cards after a Yes', () => {
  const ctx = (recs: RecursosContext['recs']) => context({ recs });
  const rec = (slug: string, category?: string) => ({ slug, title: slug, summary: '', ...(category ? { category } : {}) });

  it('are two at most, never the guide itself nor one the message before named', () => {
    const c = ctx([rec('hook-de-dolor', 'ads'), rec('a', 'ads'), rec('b', 'ventas'), rec('c', 'agentes')]);
    expect(recsToShow(c).map((r) => r.slug)).toEqual(['a', 'b']);
    expect(recsToShow(c, ['a']).map((r) => r.slug)).toEqual(['b', 'c']);
  });

  it('are none when every guide left was named: the question is not asked', () => {
    const c = ctx([rec('a', 'ads')]);
    expect(recsToShow(c, ['a'])).toEqual([]);
    const s = startRecursosScript(recursosData('leads', arrival({ context: ctx([rec('hook-de-dolor', 'ads')]) })), 1);
    expect(s).toMatchObject({ step: 'offer', data: { recsWanted: null } });
  });

  it('name their topics once each, in order, and none for a kept script that knows none', () => {
    expect(recsTopics([rec('a', 'ads'), rec('b', 'ads'), rec('c', 'ventas')])).toEqual(['ads', 'ventas']);
    expect(recsTopics([rec('a'), rec('b')])).toEqual([]);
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

  it('a form taken asks for the website, as the general script does', () => {
    const s = recursosOfferAccepted(atOffer(arrival()));
    expect(s).toMatchObject({ step: 'website', data: { offerAccepted: true, start: 'leads' } });
    expect(s.data.demo).toBeUndefined();
    expect(advanceScript(RECURSOS_SCRIPT, s, 'website', { website: 'https://acme.co' }).step).toBe('reading');
    expect(advanceScript(RECURSOS_SCRIPT, s, 'website', { website: null }).step).toBe('business');
  });

  it('with a form published already: the guide and its recommendations, never the offer', () => {
    const s = startRecursosScript(recursosData('leads', { ...arrival(), noOffer: true }));
    expect(s).toMatchObject({ status: 'running', step: 'guide' });
    expect(recursosRecsAnswered(s, false)).toMatchObject({ status: 'done', endedBy: 'finished', step: 'guide' });
    const recs = recursosRecsDone(recursosRecsSent(recursosRecsAnswered(s, true)));
    expect(recs).toMatchObject({ status: 'done', step: 'recs' });
    // It stays above the free chat, as after "No, thanks".
    expect(scriptOwns(recursosRecsAnswered(s, false), null)).toBe(true);
  });

  it('the feedback offer builds a feedback form', () => {
    const s = recursosOfferAccepted(atOffer(arrival({ context: context({ offer: 'feedback' }) })));
    expect(s.data.start).toBe('feedback');
  });

  it('only takes the offer on its own step', () => {
    const s = startRecursosScript(recursosData('leads', arrival()));
    expect(recursosOfferAccepted(s)).toBe(s);
  });

  it('the build carries the guide, and the website typed in the url-input, into the [dForms] line', () => {
    const s = advanceScript(RECURSOS_SCRIPT, recursosOfferAccepted(atOffer(arrival())), 'website', { website: 'https://acme.co' });
    const turn = scriptTurn(s, 'build');
    expect(turn).toEqual({ flow: 'recursos', start: 'leads', website: 'https://acme.co', guide: 'hook-de-dolor' });
    expect(daptiContextFor({ kind: 'home' }, [], null, turn)).toContain(
      '- Onboarding: onboarding_start=leads website=https://acme.co onboarding_flow=recursos guide=hook-de-dolor',
    );
  });

  it('with no website, the build says there is none (no_website=1) and carries no ad spend', () => {
    const s = advanceScript(RECURSOS_SCRIPT, recursosOfferAccepted(atOffer(arrival())), 'website', { website: null, noWebsite: 'skipped' });
    const turn = scriptTurn(s, 'build');
    expect(turn).toEqual({ flow: 'recursos', start: 'leads', noWebsite: true, guide: 'hook-de-dolor' });
    expect(daptiContextFor({ kind: 'home' }, [], null, turn)).toContain(
      '- Onboarding: onboarding_start=leads no_website=1 onboarding_flow=recursos guide=hook-de-dolor',
    );
  });

  it('an event or applications offer builds that form', () => {
    expect(recursosOfferAccepted(atOffer(arrival({ context: context({ offer: 'event' }) })))).toMatchObject({
      step: 'website',
      data: { start: 'event' },
    });
    expect(recursosOfferAccepted(atOffer(arrival({ context: context({ offer: 'applications' }) }))).data.start).toBe('applications');
  });

  it('"No, thanks" ends the script cleanly at the offer, nothing left waiting', () => {
    const s = recursosOfferDeclined(atOffer(arrival()));
    expect(s).toMatchObject({ status: 'done', endedBy: 'finished', step: 'offer', data: { offerDeclined: true, offerAccepted: false } });
    expect(s.firstTurnAt).toBeUndefined();
    // Its steps and the goodbye stay on the empty home, for a day at most.
    expect(scriptOwns(s, null)).toBe(true);
    expect(scriptOwns(s, 'c1')).toBe(false);
    expect(declinedOnScreen(s, s.startedAt + SCRIPT_MAX_AGE_MS + 1)).toBe(false);
    // Only on its own step.
    const atGuide = startRecursosScript(recursosData('leads', arrival()));
    expect(recursosOfferDeclined(atGuide)).toBe(atGuide);
  });

  it('a message typed before the offer carries the use case and the guide, never onboarding_start', () => {
    const s = startRecursosScript(recursosData('event', arrival()));
    const turn = scriptTurn(s, 'typed');
    expect(turn).toEqual({ flow: 'recursos', useCase: 'event', guide: 'hook-de-dolor' });
  });
});

describe('the recommendations turn (recs)', () => {
  const started = () => startRecursosScript(recursosData('leads', arrival()));

  it('a Yes moves to recs with a turn pending; a No goes to the offer as before', () => {
    expect(recursosRecsAnswered(started(), true)).toMatchObject({ step: 'recs', trail: ['guide', 'recs'], data: { recsWanted: true, recsTurn: 'pending' } });
    const no = recursosRecsAnswered(started(), false);
    expect(no).toMatchObject({ step: 'offer', trail: ['guide', 'offer'], data: { recsWanted: false } });
    expect(no.data.recsTurn).toBeUndefined();
  });

  it('is sent once, and its end (or a send that never went out) goes to the offer', () => {
    const yes = recursosRecsAnswered(started(), true);
    const sent = recursosRecsSent(yes);
    expect(sent.data.recsTurn).toBe('sent');
    expect(recursosRecsSent(sent)).toBe(sent);
    const done = recursosRecsDone(sent);
    expect(done).toMatchObject({ step: 'offer', trail: ['guide', 'recs', 'offer'], data: { recsTurn: 'done' } });
    expect(recursosRecsDone(done)).toBe(done);
    expect(recursosRecsDone(yes).step).toBe('offer');
  });

  it('tells Dapti the resource hub and the guide, never to build', () => {
    const turn = recursosRecsTurn(recursosRecsAnswered(started(), true));
    expect(turn).toEqual({ flow: 'recursos', guide: 'hook-de-dolor' });
    const line = daptiContextFor({ kind: 'home' }, [], null, turn);
    expect(line).toContain('- Onboarding: onboarding_flow=recursos guide=hook-de-dolor');
    expect(line).not.toContain('onboarding_start');
  });

  it('a script kept from before (recsWanted alone) still goes straight to the offer', () => {
    const kept = advanceScript(RECURSOS_SCRIPT, started(), 'guide', { recsWanted: true });
    expect(kept).toMatchObject({ step: 'offer', trail: ['guide', 'offer'] });
  });

  it('answers nothing off its step', () => {
    const offer = recursosRecsAnswered(started(), false);
    expect(recursosRecsAnswered(offer, true)).toBe(offer);
    expect(recursosRecsSent(offer)).toBe(offer);
    expect(recursosRecsDone(offer)).toBe(offer);
  });

  it('with a form published since: the guide goes on without the offer, and a form not built yet is not asked for', () => {
    const guide = started();
    const live = withLiveForm(guide);
    expect(live).toMatchObject({ status: 'running', step: 'guide', data: { noOffer: true } });
    expect(withLiveForm(live)).toBe(live);
    const offer = recursosRecsAnswered(guide, false);
    expect(withLiveForm(offer)).toMatchObject({ status: 'done', endedBy: 'finished', data: { noOffer: true } });
    expect(withLiveForm(recursosOfferAccepted(offer))).toMatchObject({ status: 'done', endedBy: 'published' });
  });
});
