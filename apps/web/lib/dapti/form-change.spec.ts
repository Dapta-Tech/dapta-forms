import { describe, expect, it } from 'vitest';
import type { FormConfig, FormStep } from '@quill/engine';
import { askedCount, contentChanges, firstPicture, openableKey, pictureSteps } from './form-change';

const step = (n: number, extra: Partial<FormStep> = {}): FormStep => ({ key: `q${n}`, type: 'text', question: `Pregunta ${n}`, ...extra }) as FormStep;
const steps = (n: number) => Array.from({ length: n }, (_, i) => step(i + 1));
const form = (s: FormStep[], extra: Partial<FormConfig> = {}): FormConfig => ({ version: 1, steps: s, ...extra }) as FormConfig;
const swap = (at: number, s: Partial<FormStep>) => steps(6).map((q, i) => (i === at ? ({ ...q, ...s } as FormStep) : q));
const q = (key: string) => ({ kind: 'step', key });

describe('contentChanges', () => {
  const live = form(steps(6));

  it('finds a change in question 5, on question 5 of both versions', () => {
    const [first, ...rest] = contentChanges(live, form(swap(4, { question: 'Otra cosa' })));
    expect(first).toEqual({ kind: 'text', n: 5, live: q('q5'), draft: q('q5'), openKey: 'q5' });
    expect(rest).toEqual([]);
  });

  it.each<[string, Partial<FormStep>]>([
    ['answer', { type: 'slider', min: 1, max: 10, question: 'Y otro texto' }],
    ['text', { helper: 'Una ayuda' }],
    ['text', { buttonText: 'Seguir' }],
    ['options', { options: [{ label: 'A', value: 'a' }] }],
    ['logic', { showWhen: { field: 'q1', values: ['x'] } as unknown as FormStep['showWhen'] }],
    ['settings', { required: true }],
  ])('says what changed in it: %s', (kind, s) => {
    expect(contentChanges(live, form(swap(4, s))).map((c) => c.kind)).toEqual([kind]);
  });

  it('points of an option are a setting, not other options', () => {
    const o = (points?: number) => form([step(1, { type: 'multiple_choice', options: [{ label: 'A', value: 'a', ...(points ? { points } : {}) }] })]);
    expect(contentChanges(o(), o(5)).map((c) => c.kind)).toEqual(['settings']);
  });

  it('a new question has no picture in the live form, a removed one none in the draft', () => {
    const added = contentChanges(live, form([...steps(3), step(9), ...steps(6).slice(3)]));
    expect(added).toEqual([{ kind: 'added', n: 4, live: null, draft: q('q9'), openKey: 'q9' }]);
    const removed = contentChanges(live, form(steps(6).filter((s) => s.key !== 'q5')));
    // The preview opens on the question that took its place.
    expect(removed).toEqual([{ kind: 'removed', n: 5, live: q('q5'), draft: null, openKey: 'q6' }]);
  });

  it('a question replaced by another in the same place is one change, before and after', () => {
    const changes = contentChanges(live, form(swap(4, { key: 'budget', type: 'slider' })));
    expect(changes).toEqual([{ kind: 'answer', n: 5, live: q('q5'), draft: q('budget'), openKey: 'budget' }]);
  });

  it('the same question under another key is no change', () => {
    expect(contentChanges(live, form(swap(4, { key: 'renamed' })))).toEqual([]);
  });

  it('only the order', () => {
    const moved = [step(5), ...steps(4), step(6)];
    expect(contentChanges(live, form(moved))).toEqual([{ kind: 'moved', n: 1, live: q('q5'), draft: q('q5'), openKey: 'q5' }]);
  });

  it('a new order is told after the edits, once', () => {
    const edited = (s: FormStep) => (s.key === 'q6' ? ({ ...s, question: 'X' } as FormStep) : s);
    const kinds = (s: FormStep[]) => contentChanges(live, form(s)).map((c) => [c.kind, c.n]);
    expect(kinds([step(4), ...steps(3), step(5), step(6)].map(edited))).toEqual([['text', 6], ['moved', 1]]);
    expect(kinds([step(2), step(1), ...steps(6).slice(2)].map(edited))).toEqual([['text', 6], ['moved', 1]]);
    // One more or one less shifts the others without a new order.
    expect(kinds([step(9), ...steps(6)])).toEqual([['added', 1]]);
    expect(kinds(steps(6).slice(1))).toEqual([['removed', 1]]);
    expect(kinds([step(9), step(2), step(1), ...steps(6).slice(2)])).toEqual([['added', 1], ['moved', 2]]);
  });

  describe('the final screen of a result', () => {
    const scored = (outcomes: unknown[], extra: Partial<FormConfig> = {}) => form(steps(2), { outcomes, ...extra } as Partial<FormConfig>);
    const good = { id: 'good', label: 'Calificas', message: 'Te llamamos', minScore: 5 };
    const low = { id: 'low', label: 'Gracias', minScore: 0 };
    const was = scored([good, low]);
    const ending = (outcome: string) => ({ kind: 'ending', outcome });

    it('its words are an ending, pictured for that result', () => {
      for (const words of [{ message: 'Otro mensaje' }, { label: 'Sí calificas' }])
        expect(contentChanges(was, scored([{ ...good, ...words }, low]))).toEqual([
          { kind: 'ending', n: null, live: ending('good'), draft: ending('good'), openKey: null },
        ]);
    });

    it('a result that is new or gone has a picture on one side only', () => {
      expect(contentChanges(scored([low]), was)).toEqual([{ kind: 'ending', n: null, live: null, draft: ending('good'), openKey: null }]);
      expect(contentChanges(was, scored([low]))).toEqual([{ kind: 'ending', n: null, live: ending('good'), draft: null, openKey: null }]);
    });

    it('its scores and its range are settings, and so are the words nobody sees with the scores off', () => {
      expect(contentChanges(was, scored([{ ...good, minScore: 7 }, low])).map((c) => c.kind)).toEqual(['form']);
      expect(contentChanges(was, scored([{ ...good, minScore: 7, message: 'X' }, low])).map((c) => c.kind)).toEqual(['ending', 'form']);
      const off = { scoring: { enabled: false } } as Partial<FormConfig>;
      expect(contentChanges(scored([good], off), scored([{ ...good, message: 'X' }], off)).map((c) => c.kind)).toEqual(['form']);
    });
  });

  it('the cover, the ending and the rest, after the questions', () => {
    const cover = (headline: string) => ({ cover: { enabled: true, headline } }) as Partial<FormConfig>;
    const a = form(steps(6), cover('Hola'));
    const b = form(swap(1, { question: 'X' }), { ...cover('Buenas'), ending: { headline: 'Gracias' }, language: 'es' } as Partial<FormConfig>);
    expect(contentChanges(a, b).map((c) => c.kind)).toEqual(['text', 'cover', 'ending', 'form']);
    expect(contentChanges(a, form(steps(6), cover('Buenas')))[0]).toMatchObject({ live: { kind: 'cover' }, draft: { kind: 'cover' }, openKey: '__cover__' });
    // A cover switched on has no before.
    expect(contentChanges(form(steps(6)), a)[0]).toMatchObject({ kind: 'cover', live: null, draft: { kind: 'cover' } });
    expect(contentChanges(a, { ...a, ending: { headline: 'Gracias' } } as FormConfig)[0]).toMatchObject({ kind: 'ending', live: { kind: 'ending' }, draft: { kind: 'ending' }, openKey: null });
  });

  it('a logo, an empty value or the canvas positions are no content change', () => {
    expect(contentChanges(form(steps(2)), form(steps(2), { cover: { logo: 'https://cdn.example.com/a.png' } } as Partial<FormConfig>))).toEqual([]);
    expect(contentChanges(live, form(swap(4, { helper: null, placeholder: '', required: false })))).toEqual([]);
    expect(contentChanges(live, form(steps(6), { logicLayout: { q1: { x: 1, y: 2 } } } as Partial<FormConfig>))).toEqual([]);
  });

  it('a cover that is off changes the form, not the cover nobody sees', () => {
    const off = (bannerText: string) => form(steps(2), { cover: { enabled: false, bannerText } } as Partial<FormConfig>);
    expect(contentChanges(off('a'), off('b')).map((c) => [c.kind, c.draft])).toEqual([['form', q('q1')]]);
  });
});

describe('askedCount', () => {
  it('leaves out the screens that ask nothing and the questions nobody is shown', () => {
    const asked = steps(3);
    asked[1] = { ...asked[1]!, showWhen: { field: 'q1', values: ['x'] } as unknown as FormStep['showWhen'] };
    const rest = [step(4, { type: 'message' }), step(5, { hidden: true }), step(6, { type: 'reveal' })];
    expect(askedCount(form([...asked, ...rest]))).toBe(3);
    expect(askedCount(form([]))).toBe(0);
  });
});

describe('openableKey', () => {
  const when = { showWhen: { field: 'q1', values: ['x'] } as unknown as FormStep['showWhen'] };
  const conditional = steps(6).map((s, i) => (i === 3 || i === 4 ? ({ ...s, ...when } as FormStep) : s));
  it('the question itself, or the nearest one before it that shows without an answer', () => {
    expect(openableKey(form(conditional), 'q6')).toBe('q6');
    expect(openableKey(form(conditional), 'q5')).toBe('q3');
    expect(openableKey(form([step(1, { hidden: true }), step(2)]), 'q1')).toBe('q2');
    expect(openableKey(form(conditional), '__cover__')).toBe('__cover__');
  });
});

describe('firstPicture', () => {
  it('the cover when the form shows one, else its first question', () => {
    expect(firstPicture(form(steps(2), { cover: { headline: 'Hola' } } as Partial<FormConfig>))).toEqual({ kind: 'cover' });
    expect(firstPicture(form(steps(2), { cover: { enabled: false, headline: 'Hola' } } as Partial<FormConfig>))).toEqual(q('q1'));
    expect(firstPicture(form([step(1, { hidden: true }), step(2)]))).toEqual(q('q2'));
    expect(firstPicture(form([]))).toBeNull();
  });
});

describe('pictureSteps', () => {
  const grouped = steps(5).map((s, i) => (i >= 1 && i <= 3 ? ({ ...s, screenGroup: 'screen_1' } as FormStep) : s));
  it('a question alone on its screen, or its screen from that question on', () => {
    expect(pictureSteps(form(grouped), 'q1').map((s) => s.key)).toEqual(['q1']);
    expect(pictureSteps(form(grouped), 'q3').map((s) => s.key)).toEqual(['q3', 'q4']);
  });
  it('on one page, the questions from that one on', () => {
    expect(pictureSteps(form(steps(6), { layout: 'vertical' }), 'q5').map((s) => s.key)).toEqual(['q5', 'q6']);
  });
});
