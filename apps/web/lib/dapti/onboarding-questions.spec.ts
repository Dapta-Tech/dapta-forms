import { describe, expect, it } from 'vitest';
import { addQuestion, buildMessage, mergeQuestions, parsePastedQuestions, proposedQuestions, questionText } from './onboarding-questions';

const labels = (text: string) => {
  const r = parsePastedQuestions(text);
  return r.ok ? r.questions.map(questionText) : r;
};

describe('pasted questions', () => {
  it('one per line, without numbers or blank lines', () => {
    expect(labels('1. ¿Cómo te llamas?\n\n2) ¿Cuál es tu WhatsApp?\n 3 - Presupuesto\nCiudad')).toEqual([
      '¿Cómo te llamas?',
      '¿Cuál es tu WhatsApp?',
      'Presupuesto',
      'Ciudad',
    ]);
  });

  it('the bullets under a question are its options', () => {
    expect(labels('1. ¿Qué carro buscas?\n- Sedán\n* SUV\n\u2022 Pickup\n2. ¿Cuándo?\na) Hoy\nb) Mañana')).toEqual([
      '¿Qué carro buscas? (Sedán, SUV, Pickup)',
      '¿Cuándo? (Hoy, Mañana)',
    ]);
    expect(labels('Tipo de carro:\n- Sedán\n- SUV\nTu nombre')).toEqual(['Tipo de carro: (Sedán, SUV)', 'Tu nombre']);
  });

  it('a list that is all bullets is a list of questions, its title left out', () => {
    expect(labels('- Nombre\n- Correo\n- ¿Qué buscas?')).toEqual(['Nombre', 'Correo', '¿Qué buscas?']);
    expect(labels('Mis preguntas:\n- Nombre\n- Correo')).toEqual(['Nombre', 'Correo']);
    expect(labels('Mis preguntas:\n1. Nombre\n2. Correo')).toEqual(['Nombre', 'Correo']);
    expect(labels('- ¿Qué buscas?\n  - Casa\n  - Apartamento')).toEqual(['¿Qué buscas? (Casa, Apartamento)']);
  });

  it('a number that belongs to the question stays', () => {
    expect(labels('2026 es tu primer año?\n1.5 millones te sirve?')).toEqual(['2026 es tu primer año?', '1.5 millones te sirve?']);
  });

  it('every one is the person\u0027s own', () => {
    const r = parsePastedQuestions('Nombre');
    expect(r).toEqual({ ok: true, questions: [{ label: 'Nombre', own: true }] });
  });

  it('past a limit it says which one and takes nothing', () => {
    expect(parsePastedQuestions(' \n ')).toEqual({ ok: false, reason: 'empty' });
    expect(parsePastedQuestions(Array.from({ length: 31 }, (_, i) => `Pregunta ${i}`).join('\n'))).toEqual({ ok: false, reason: 'many' });
    expect(parsePastedQuestions(`Nombre\n${'a'.repeat(201)}`)).toEqual({ ok: false, reason: 'long', at: 2 });
    // The options count too.
    expect(parsePastedQuestions(`¿Cuál?\n- ${'a'.repeat(100)}\n- ${'b'.repeat(100)}`)).toEqual({ ok: false, reason: 'long', at: 1 });
  });
});

describe('the list before the build', () => {
  const proposed = proposedQuestions([{ label: '¿Qué carro buscas?', description: 'Sedán, SUV, Pickup' }, { label: '¿Cómo te llamas?', description: '' }]);

  it('a new proposal keeps what the person added and it does not name', () => {
    const list = addQuestion(addQuestion(proposed, '  ¿Tienes carro  hoy? ')!, '¿Cuál es tu correo?')!;
    expect(list[2]).toEqual({ label: '¿Tienes carro hoy?', own: true });
    const next = mergeQuestions(list, proposedQuestions([{ label: '¿cómo te llamas?' }, { label: '¿Cuál es tu correo?' }]));
    expect(next.map((x) => x.label)).toEqual(['¿cómo te llamas?', '¿Cuál es tu correo?', '¿Tienes carro hoy?']);
  });

  it('takes no empty, long nor thirty-first question', () => {
    expect(addQuestion(proposed, '  ')).toBeNull();
    expect(addQuestion(proposed, 'a'.repeat(201))).toBeNull();
    expect(addQuestion(Array.from({ length: 30 }, (_, i) => ({ label: `${i}` })), 'una más')).toBeNull();
  });

  it('goes to Dapti numbered, options in parentheses', () => {
    expect(buildMessage('Arma mi form con estas preguntas:', proposed)).toBe(
      'Arma mi form con estas preguntas:\n1. ¿Qué carro buscas? (Sedán, SUV, Pickup)\n2. ¿Cómo te llamas?',
    );
  });
});
