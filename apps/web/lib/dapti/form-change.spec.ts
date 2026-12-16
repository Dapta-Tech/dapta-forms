import { describe, expect, it } from 'vitest';
import type { FormConfig, FormStep } from '@quill/engine';
import { contentChanges, firstPicture, pictureSteps } from './form-change';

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
    ['logic', { showWhen: { field: 'q1', equals: 'x' } as unknown as FormStep['showWhen'] }],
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
