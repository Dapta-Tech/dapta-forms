import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { answerTextLocale, blockLocale } from './block-locale';
import { resolveChoice } from './choice-preview';
import { parseDcbBody, parseDcbYaml, splitDaptiSegments, toDaptiBlock } from './dcb';

/**
 * The values inside a DCB card read the way YAML reads them, so a card says
 * the same thing here as in adminpanel (js-yaml) and on WhatsApp (PyYAML).
 * Every table below that YAML can read is checked against js-yaml 4 itself.
 */

/** The value of `title` in a one-line body, as dForms reads it and as js-yaml does. */
const ours = (value: string) => parseDcbYaml(`title: ${value}`).title;
const theirs = (value: string) => (load(`title: ${value}`) as { title: unknown }).title;

describe('a quoted value reads as YAML reads it (js-yaml parity)', () => {
  // [written in the card, the text it means]
  const table: [string, string][] = [
    [String.raw`"He said \"hi\""`, 'He said "hi"'],
    [String.raw`"C:\\Users\\Ana"`, 'C:\\Users\\Ana'],
    [String.raw`"a\/b"`, 'a/b'],
    [String.raw`"line one\nline two"`, 'line one\nline two'],
    [String.raw`"col\tcol"`, 'col\tcol'],
    [String.raw`"end\r"`, 'end\r'],
    [String.raw`"\u00bfCu\u00e1l?"`, '¿Cuál?'],
    [String.raw`"\x41\x42"`, 'AB'],
    [String.raw`"\U0001F389 Listo"`, '🎉 Listo'],
    [String.raw`"\uD83C\uDF89"`, '🎉'],
    [String.raw`"\0\a\b\e\v\f"`, '\0\x07\b\x1b\v\f'],
    [String.raw`"\N\_\L\P\ x"`, '\u0085\u00a0\u2028\u2029 x'],
    [String.raw`"a\\nb"`, 'a\\nb'],
    [String.raw`'O''Brien'`, "O'Brien"],
    [String.raw`'It''s a \"test\"'`, String.raw`It's a \"test\"`],
    [String.raw`'C:\Users'`, 'C:\\Users'],
    [`"O'Brien"`, "O'Brien"],
    [`'He said "hi"'`, 'He said "hi"'],
    [`"Hora: 10:30, sala B"`, 'Hora: 10:30, sala B'],
    [`"🎉 ¡Publicado!"`, '🎉 ¡Publicado!'],
    [`"true"`, 'true'],
    [`'false'`, 'false'],
    [`"123"`, '123'],
    [`"#3DDC84"`, '#3DDC84'],
    [`"[Q4] resumen"`, '[Q4] resumen'],
    [`"  spaced  "`, '  spaced  '],
    [`""`, ''],
    [`''`, ''],
    [`"Hola" # a comment`, 'Hola'],
    [`'Hola'   # a comment`, 'Hola'],
    [`O'Brien`, "O'Brien"],
    [`Plain text, with a comma`, 'Plain text, with a comma'],
    [`https://app.example.com/x?a=1`, 'https://app.example.com/x?a=1'],
  ];

  it.each(table)('%s', (written, text) => {
    expect(ours(written)).toBe(text);
    expect(theirs(written)).toBe(text);
  });
});

describe('where YAML would refuse the card, dForms keeps the text', () => {
  // [written, what dForms shows, why js-yaml differs]
  const table: [string, string, string][] = [
    [String.raw`"\q is not an escape"`, String.raw`\q is not an escape`, 'unknown escape: js-yaml throws'],
    [String.raw`"\x4"`, String.raw`\x4`, 'short hex: js-yaml throws'],
    [String.raw`"\U00110000"`, String.raw`\U00110000`, 'past U+10FFFF: js-yaml writes garbage'],
    [`"Say "hi""`, 'Say "hi"', 'a bare quote inside: js-yaml throws'],
    [`'It's'`, "It's", 'a bare quote inside: js-yaml throws'],
    [`"never closed`, '"never closed', 'unclosed: js-yaml throws'],
    [String.raw`"path\"`, 'path\\', 'the old reading: outer quotes off, nothing decoded'],
    [`"Mesa "VIP" #2 por favor"`, 'Mesa "VIP" #2 por favor', 'a bare quote, then a comment-like tail: js-yaml throws'],
    [`"Mesa" #VIP"`, 'Mesa" #VIP', 'the line ends with the quote: the old reading, never a cut value'],
    [`'Rock 'n' # roll'`, "Rock 'n' # roll", 'the same with single quotes'],
    ['|', '|', 'a block header with nothing under it: the character, as before'],
  ];

  it.each(table)('%s', (written, text) => {
    expect(ours(written)).toBe(text);
  });
});

describe('plain values stay exactly as written', () => {
  it('keeps what YAML would read as a comment, a null or another boolean', () => {
    // A hex color and "Paso #2" are text on a card: js-yaml reads `null` and `Paso`.
    expect(ours('#3DDC84')).toBe('#3DDC84');
    expect(ours('Paso #2')).toBe('Paso #2');
    expect(ours('True')).toBe('True');
    expect(ours('[Q4] resumen')).toBe('[Q4] resumen');
    expect(ours('[Q4, Q1]')).toEqual(['Q4', 'Q1']);
  });
});

describe('a quoted true/false or number at the top level stays text', () => {
  it('reads unquoted true/false as booleans and quoted ones as text', () => {
    expect(parseDcbYaml('a: true\nb: "true"\nc: false\nd: \'false\'\ne: 12\nf: "12"')).toEqual({
      a: true,
      b: 'true',
      c: false,
      d: 'false',
      e: '12',
      f: '12',
    });
  });

  it('draws a confirm card titled "true", quoted or not', () => {
    for (const title of ['"true"', 'true', "'false'"]) {
      const [seg] = splitDaptiSegments(`\`\`\`dcb-confirm\ntitle: ${title}\nconfirm: Sí\ncancel: No\n\`\`\``);
      expect(seg).toMatchObject({ kind: 'block', block: { type: 'dcb-confirm', title: title.replace(/['"]/g, '') } });
    }
  });

  it('still reads a quoted yes/no setting the way cards wrote it before', () => {
    const select = (allow: string) => toDaptiBlock('dcb-select', parseDcbYaml(`question: Q\nallow_other: ${allow}\noptions:\n  - label: A`));
    expect(select('false')).toMatchObject({ allowOther: false });
    expect(select('"false"')).toMatchObject({ allowOther: false });
    expect(select('"true"')).toMatchObject({ allowOther: true });
    const panel = toDaptiBlock('dcb-context-panel', parseDcbYaml('label: Cargando\nloading: "true"'));
    expect(panel).toMatchObject({ loading: true });
  });

  it('keeps an inline list for unquoted brackets only', () => {
    expect(parseDcbYaml('a: [US, "MX", \'CO\']\nb: "[US, MX]"')).toEqual({ a: ['US', 'MX', 'CO'], b: '[US, MX]' });
  });
});

describe('values over several lines (js-yaml parity)', () => {
  const table: [string, string][] = [
    ['literal', 'title: |\n  Línea 1\n  Línea 2\nnext: x\n'],
    ['literal, strip', 'title: |-\n  Línea 1\n\n  Línea 3\nnext: x\n'],
    ['literal, keep', 'title: |+\n  x\n\nnext: x\n'],
    ['literal, keep at the end', 'title: |+\n  x\n\n'],
    ['literal, leading empty line', 'title: |\n\n  x\n'],
    ['literal, indentation digit', 'title: |2\n   x\n  y\n'],
    ['literal, a comment and a key inside', 'title: |\n  # not a comment\n  key: not a key\nnext: x\n'],
    ['literal, more indented lines', 'title: |\n  a\n    b\n  c\n'],
    ['folded', 'title: >\n  a\n  b\n\n  c\n    d\n  e\n'],
    ['folded, strip', 'title: >-\n  Queremos mesa\n  cerca de la tarima\n'],
    ['folded, header comment', 'title: > # note\n  a\n  b\n'],
    ['double quoted over two lines', 'title: "Queremos mesa\n  cerca de la tarima"\nnext: x\n'],
    ['double quoted, empty line', 'title: "a   \n\n  b"\n'],
    ['double quoted, escaped break', 'title: "a \\\n   b"\n'],
    ['double quoted, escape before a break', 'title: "a\\t\n  b"\n'],
    ['single quoted over two lines', "title: 'It''s\n  here'\n"],
    ['literal, a blank line with extra spaces', 'title: |\n  a\n     \n  b\n'],
    ['folded, a blank line with extra spaces', 'title: >\n  a\n     \n  b\n'],
    ['literal, trailing blank line with extra spaces', 'title: |+\n  a\n     \nnext: x\n'],
    ['literal clip, trailing blank line with extra spaces', 'title: |\n  a\n     \nnext: x\n'],
    ['folded strip, trailing blank line with extra spaces', 'title: >-\n  a\n     \nnext: x\n'],
  ];

  it.each(table)('%s', (_, body) => {
    const expected = (load(body) as Record<string, unknown>).title;
    expect(parseDcbYaml(body).title).toBe(expected);
    expect(parseDcbBody(body).complete).toBe(true);
  });

  it('reads them inside list items and maps too', () => {
    const body = [
      'options:',
      '  - label: |',
      '      Uno',
      '      Dos',
      '    description: "Línea \\"1\\"\n      y 2"',
      '  - label: \'O\'\'Brien\'',
      '    description: >-',
      '      plegado',
      '      en uno',
      'mapping:',
      '  Nombre: "Ana\\u00ed"',
      'columns:',
      '  - "Tel\\u00e9fono"',
      '  - |',
      '    Correo',
      'next: x',
    ].join('\n');
    expect(parseDcbYaml(body)).toEqual(load(body));
  });

  it('keeps a block scalar under a select option as the option label', () => {
    const block = toDaptiBlock('dcb-select', parseDcbYaml('question: Q\noptions:\n  - label: >-\n      Una opción\n      larga\n  - label: B'));
    expect(block).toMatchObject({ options: [{ label: 'Una opción larga' }, { label: 'B' }] });
  });
});

/** An answer written under the no-escape rule: three cards, every value plain or quoted without escapes. */
const NO_ESCAPE_ANSWER = [
  'Aquí va:',
  '',
  '```dcb-select',
  'question: "¿Qué color prefieres?"',
  'options:',
  '  - label: "Verde #3DDC84"',
  '    color: "#3DDC84"',
  '  - label: "Azul \'cielo\'"',
  '```',
  '',
  '```dcb-confirm',
  "title: 'Publicar \"Leads Q1\"'",
  'fields:',
  '  - label: Preguntas',
  '    value: "4"',
  'confirm: Publicar',
  'cancel: Cancelar',
  '```',
  '',
  '```dcb-responses',
  'form_id: frm_1',
  'rows:',
  '  - response_id: r1',
  '    name: "Ana O\'Brien"',
  '    q1: "¿Presupuesto?"',
  '    a1: "$500: urgente"',
  '```',
].join('\n');

describe('cards written under the no-escape rule render exactly as before', () => {
  // Engine PR 240: plain double- or single-quoted text, no escapes. What the
  // parser read before YAML escapes, value by value.
  it.each([
    ['title: "Publicar Leads Q1"', 'Publicar Leads Q1'],
    ["title: 'Publicar Leads Q1'", 'Publicar Leads Q1'],
    ['title: "Ana dijo: quiero la demo"', 'Ana dijo: quiero la demo'],
    ["title: \"O'Brien\"", "O'Brien"],
    ["title: 'Dijo \"sí\"'", 'Dijo "sí"'],
    ['title: "¿Cuál prefieres? 🎨"', '¿Cuál prefieres? 🎨'],
    ['title: "Verde #3DDC84"', 'Verde #3DDC84'],
    ['title: "https://app.example.com/f/abc?x=1"', 'https://app.example.com/f/abc?x=1'],
    ['title: "[Q4] resumen"', '[Q4] resumen'],
    ['title: Leads Q1', 'Leads Q1'],
    ['title: "Say "hi""', 'Say "hi"'],
  ])('%s', (body, text) => {
    expect(parseDcbYaml(body).title).toBe(text);
  });

  it('parses a whole select, confirm and responses card the same', () => {
    const blocks = splitDaptiSegments(NO_ESCAPE_ANSWER).flatMap((s) => (s.kind === 'block' ? [s.block] : []));
    expect(blocks.map((b) => b.type)).toEqual(['dcb-select', 'dcb-confirm', 'dcb-responses']);
    expect(blocks[0]).toMatchObject({ question: '¿Qué color prefieres?', options: [{ label: 'Verde #3DDC84', color: '#3DDC84' }, { label: "Azul 'cielo'" }] });
    expect(blocks[1]).toMatchObject({ title: 'Publicar "Leads Q1"', fields: [{ label: 'Preguntas', value: '4' }] });
    expect(blocks[2]).toMatchObject({ rows: [{ name: "Ana O'Brien", answers: [{ label: '¿Presupuesto?', value: '$500: urgente' }] }] });
  });
});

describe('a data card never loses the end of a value', () => {
  const responsesWith = (answer: string) =>
    splitDaptiSegments(['```dcb-responses', 'form_id: frm_1', 'rows:', '  - response_id: r1', '    name: Ana', '    q1: Mesa', answer, '    summary: |', '```'].join('\n'))[0];

  it('reads a mid-value quote before a hash as part of the value', () => {
    const [seg] = splitDaptiSegments(['```dcb-responses', 'form_id: frm_1', 'rows:', '  - response_id: r1', '    name: Ana', '    q1: Mesa', '    a1: "Mesa "VIP" #2 por favor"', '```'].join('\n'));
    expect(seg).toMatchObject({ kind: 'block', block: { rows: [{ answers: [{ value: 'Mesa "VIP" #2 por favor' }] }] } });
  });

  it('shows a card whose block scalar has no lines as text, not as an empty value', () => {
    expect(responsesWith('    a1: Sí')?.kind).toBe('text');
  });

  it('keeps only the first line of a quote continued at its key\'s own column, and says so (YAML would join it)', () => {
    // js-yaml reads `a b`; dForms only joins lines indented past the key, so
    // an unclosed quote never swallows the next key. A data card falls back to text.
    const body = 'title: "a\nb"';
    expect(parseDcbBody(body)).toEqual({ data: { title: '"a' }, complete: false });
  });
});

describe('what reads the card text sees the decoded text', () => {
  it('detects the language of a card written with escapes', () => {
    const [seg] = splitDaptiSegments('```dcb-select\nquestion: "\\u00bfCu\\u00e1l de estos prefieres para tu formulario?"\noptions:\n  - label: Uno\n  - label: Dos\n```');
    expect(seg?.kind === 'block' && blockLocale(seg.block)).toBe('es');
    expect(answerTextLocale('```dcb-confirm\ntitle: "Which one do you want to use for the form?"\nconfirm: "Yes"\ncancel: \'No\'\n```')).toBe('en');
  });

  it('previews a color option whose label carries an escaped quote', () => {
    const block = toDaptiBlock('dcb-select', parseDcbYaml('kind: color\nquestion: Q\noptions:\n  - label: "Verde \\"oliva\\" #6F7251"\n  - label: Azul #1D4ED8'));
    expect(block?.type).toBe('dcb-select');
    const choice = block?.type === 'dcb-select' ? resolveChoice(block) : null;
    expect(choice?.options[0]).toMatchObject({ label: 'Verde "oliva" #6F7251', previewColor: '#6F7251' });
  });
});

describe('no pathological input stalls the parser', () => {
  it('reads long runs of quotes, spaces and backslashes in linear time', () => {
    const n = 200_000;
    const bodies = [
      `title: "${'"'.repeat(n)}`,
      `title: "${'" '.repeat(n)}x`,
      `title: "${' '.repeat(n)}x\n  y"`,
      `title: '${"''".repeat(n)}`,
      `title: "${'\\'.repeat(n)}"`,
      `title: |\n${'  x\n'.repeat(n)}`,
      `rows:\n${'  - a: "x\n'.repeat(n / 10)}`,
      `title: "${'x  \n  '.repeat(n)}"`,
      `title: '${'x \n\n  '.repeat(n)}'`,
    ];
    const start = Date.now();
    for (const body of bodies) parseDcbBody(body);
    expect(Date.now() - start).toBeLessThan(2000);
  });
});
