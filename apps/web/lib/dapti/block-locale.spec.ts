import { describe, expect, it } from 'vitest';
import { answerTextLocale, blockLocale, daptiConversationLocales, textLocale } from './block-locale';
import { parseDcbYaml, toDaptiBlock } from './dcb';

const block = (type: string, yaml: string) => {
  const b = toDaptiBlock(type, parseDcbYaml(yaml));
  if (!b) throw new Error('no block');
  return b;
};

describe('textLocale', () => {
  it('reads Spanish from its punctuation or its everyday words', () => {
    expect(textLocale('¿Cuál quieres probar como color primario?')).toBe('es');
    expect(textLocale('Borrar las respuestas de este form')).toBe('es');
  });

  it('reads English from its everyday words', () => {
    expect(textLocale('Which color should the buttons use?')).toBe('en');
  });

  it('never reads the words of a web address or a link target', () => {
    // A Spanish slug in an English answer: the answer is English.
    expect(textLocale('Your form is live: https://acme.dforms.ai/f/encuesta-de-satisfaccion-del-cliente-en-la-tienda')).toBe('en');
    expect(textLocale('It is ready: [the form](/admin/forms/registro-de-la-feria-en-la-tienda) and www.tienda.com/es/de-la-casa')).toBe('en');
    // The words a link shows are still read.
    expect(textLocale('Abre [el form de la tienda](https://acme.dforms.ai/f/store)')).toBe('es');
  });

  it('says nothing about names alone', () => {
    expect(textLocale('Oliva suave #6F7251')).toBeNull();
    expect(textLocale('Inter')).toBeNull();
    expect(textLocale('')).toBeNull();
  });
});

describe('blockLocale', () => {
  it('reads a card from its question and options, never from its links or colors', () => {
    expect(blockLocale(block('dcb-select', 'question: "¿Qué logo usamos?"\noptions:\n  - label: Icono'))).toBe('es');
    expect(blockLocale(block('dcb-select', 'question: Fuentes\noptions:\n  - label: Inter\n  - label: Poppins'))).toBeNull();
    expect(blockLocale(block('dcb-card', 'title: Registro\nlink: /admin/the/forms/of/the/workspace'))).toBeNull();
  });

  it('takes the language an upgrade card declares', () => {
    expect(blockLocale(block('dcb-upgrade', 'lang: es'))).toBe('es');
    expect(blockLocale(block('dcb-upgrade', 'lang: en'))).toBe('en');
  });

  it('reads a confirm card from its title and description', () => {
    expect(blockLocale(block('dcb-confirm', 'title: "Delete 12 responses from the form"\nconfirm: Delete'))).toBe('en');
    expect(blockLocale(block('dcb-confirm', 'title: "Borrar las 12 respuestas del form"\nconfirm: Borrar'))).toBe('es');
  });

  it('never reads the form data a card shows: answers, names, field values, bars', () => {
    const rows = 'form_id: "f1"\nrows:\n  - response_id: "r1"\n    name: "Laura de la Cruz"\n    q1: "Empresa"\n    a1: "Quiero una cotización para la tienda"';
    expect(blockLocale(block('dcb-responses', rows))).toBeNull();
    expect(blockLocale(block('dcb-confirm', 'title: Publish\nfields:\n  - label: Name\n    value: "Registro de clientes para la tienda"\nconfirm: Publish'))).toBeNull();
  });
});

describe('daptiConversationLocales', () => {
  const u = (text: string) => ({ role: 'user' as const, text });
  const a = (text: string) => ({ role: 'assistant' as const, text });

  it('gives an answer that does not say the language of the question before it, and keeps it through short messages', () => {
    const list = [u('Muéstrame las últimas respuestas de Leads'), a(''), u('ok'), a('HubSpot, Calendly.'), u('Show me the forms you have for the team'), a('')];
    expect(daptiConversationLocales(list)).toEqual(['es', 'es', 'es', 'es', 'en', 'en']);
  });

  it('reads the short requests of the QA run', () => {
    expect(textLocale('show me my forms')).toBe('en');
    expect(textLocale('Delete the form QA-REL contacto')).toBe('en');
    expect(textLocale('muéstrame mis formularios')).toBe('es');
  });

  it('is null until a message says, and skips the clicks of a card', () => {
    const list = [u('ok'), a('Leads Q1'), u('Cambia el color de mi form'), a('Listo.'), u('Cancelo')];
    expect(daptiConversationLocales(list, (i) => i === 4)).toEqual([null, null, 'es', 'es', 'es']);
  });

  it('reads an answer from its words, else from its first card that says', () => {
    expect(answerTextLocale('```dcb-confirm\ntitle: Delete the form for good\nconfirm: Delete\n```')).toBe('en');
    expect(answerTextLocale('Listo, ya está el form para tu equipo.')).toBe('es');
    expect(answerTextLocale('Leads Q1')).toBeNull();
  });
});
