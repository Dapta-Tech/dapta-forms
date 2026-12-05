import { describe, expect, it } from 'vitest';
import { blockLocale, textLocale } from './block-locale';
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
