import { describe, expect, it } from 'vitest';
import { parseDcbYaml, splitDaptiSegments } from './dcb';
import { deltaRises, rowSummary, submissionsPath, toMetrics, toResponses } from './dcb-data';

/** A `dcb-metrics` body as the dforms-support skill writes it. */
const METRICS_BODY = [
  'title: "Esta semana en tus forms"',
  'figures:',
  '  - value: "312"',
  '    label: "Respuestas"',
  '    delta: "+18%"',
  '  - value: "58%"',
  '    label: "Completan"',
  '  - value: "44"',
  '    label: "Forms activos"',
  'bars:',
  '  - label: "Registro al evento"',
  '    value: "96"',
  '  - label: "Encuesta de satisfacción"',
  '    value: "71"',
  '  - label: "Cotización web"',
  '    value: "54"',
  'note: "Top 3 de 85 forms"',
  'actions:',
  '  - label: "Ver los 10"',
  '    prompt: "Muéstrame los 10 forms con más respuestas"',
  '  - label: "Descargar CSV"',
  '    prompt: "Descarga en CSV las respuestas de mis forms de esta semana"',
].join('\n');

/** A `dcb-responses` body as the skill writes it. */
const RESPONSES_BODY = [
  'form_id: "form_abc-1"',
  'total: "48"',
  'rows:',
  '  - response_id: "resp_1"',
  '    name: "Laura Gómez"',
  '    time: "Hoy, 9:42 a. m."',
  '    score: "82"',
  '    q1: "Empresa"',
  '    a1: "Café del Parque"',
  '    q2: "¿Cuántas personas asistirán?"',
  '    a2: "3"',
  '    q3: "¿Cómo te enteraste?"',
  '    a3: "Instagram"',
  '  - response_id: "resp_2"',
  '    name: "Andrés Ruiz"',
  '    time: "Ayer, 6:15 p. m."',
  '    summary: "Ruiz Consultores · 1 persona"',
  '    score: "64"',
].join('\n');

const metrics = (body: string) => toMetrics(parseDcbYaml(body));
const responses = (body: string) => toResponses(parseDcbYaml(body));

describe('toMetrics', () => {
  it('reads the figures, the ranking, the note and the two buttons', () => {
    expect(metrics(METRICS_BODY)).toEqual({
      title: 'Esta semana en tus forms',
      figures: [
        { value: '312', label: 'Respuestas', delta: '+18%' },
        { value: '58%', label: 'Completan', delta: '' },
        { value: '44', label: 'Forms activos', delta: '' },
      ],
      bars: [
        { label: 'Registro al evento', value: '96', amount: 96 },
        { label: 'Encuesta de satisfacción', value: '71', amount: 71 },
        { label: 'Cotización web', value: '54', amount: 54 },
      ],
      note: 'Top 3 de 85 forms',
      actions: [
        { label: 'Ver los 10', prompt: 'Muéstrame los 10 forms con más respuestas' },
        { label: 'Descargar CSV', prompt: 'Descarga en CSV las respuestas de mis forms de esta semana' },
      ],
    });
  });

  it('takes figures alone or bars alone, and counts grouped by thousands', () => {
    expect(metrics('figures:\n  - value: "1"\n    label: Form')?.bars).toEqual([]);
    expect(metrics('bars:\n  - label: A\n    value: "1,240"\n  - label: B\n    value: "1.005"')?.bars.map((b) => b.amount)).toEqual([1240, 1005]);
  });

  it.each([
    ['nothing to draw', 'title: Vacío'],
    ['an unknown key', 'figures:\n  - value: "1"\n    label: A\ncolor: red'],
    ['an unknown key in a figure', 'figures:\n  - value: "1"\n    label: A\n    href: /x'],
    ['a figure without a label', 'figures:\n  - value: "1"'],
    ['five figures', `figures:\n${'  - value: "1"\n    label: A\n'.repeat(5)}`],
    ['eleven bars', `bars:\n${'  - label: A\n    value: "1"\n'.repeat(11)}`],
    ['a bar that is not a count', 'bars:\n  - label: A\n    value: muchas'],
    ['a negative bar', 'bars:\n  - label: A\n    value: "-3"'],
    ['three buttons', `figures:\n  - value: "1"\n    label: A\nactions:\n${'  - label: B\n    prompt: P\n'.repeat(3)}`],
    ['a button without a prompt', 'figures:\n  - value: "1"\n    label: A\nactions:\n  - label: B'],
    ['a title that is a list', 'title: [a, b]\nfigures:\n  - value: "1"\n    label: A'],
    ['a label past its length', `bars:\n  - label: "${'x'.repeat(201)}"\n    value: "1"`],
  ])('refuses %s', (_, body) => {
    expect(metrics(body)).toBeNull();
  });

  it('keeps markup as text: nothing is interpreted', () => {
    const m = metrics('figures:\n  - value: "<b>3</b>"\n    label: "<img src=x onerror=alert(1)>"');
    expect(m?.figures[0]).toEqual({ value: '<b>3</b>', label: '<img src=x onerror=alert(1)>', delta: '' });
  });
});

describe('toResponses', () => {
  it('reads each row with its answers in order, the total and the form', () => {
    const r = responses(RESPONSES_BODY)!;
    expect(r.formId).toBe('form_abc-1');
    expect(r.total).toBe(48);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toEqual({
      responseId: 'resp_1',
      name: 'Laura Gómez',
      time: 'Hoy, 9:42 a. m.',
      summary: '',
      score: '82',
      answers: [
        { label: 'Empresa', value: 'Café del Parque' },
        { label: '¿Cuántas personas asistirán?', value: '3' },
        { label: '¿Cómo te enteraste?', value: 'Instagram' },
      ],
    });
    expect(r.rows[1]!.answers).toEqual([]);
  });

  it('summarises a row with its first answers when Dapti wrote no summary', () => {
    const r = responses(RESPONSES_BODY)!;
    expect(rowSummary(r.rows[0]!)).toBe('Café del Parque · 3 · Instagram');
    expect(rowSummary(r.rows[1]!)).toBe('Ruiz Consultores · 1 persona');
  });

  it('takes a negative score and no score at all', () => {
    const r = responses('form_id: f\nrows:\n  - response_id: a\n    name: A\n    score: "-4"\n  - response_id: b\n    name: B')!;
    expect(r.rows.map((row) => row.score)).toEqual(['-4', '']);
    expect(r.total).toBeNull();
  });

  it.each([
    ['no form', 'rows:\n  - response_id: a\n    name: A'],
    ['a form id that is a path', 'form_id: "../x"\nrows:\n  - response_id: a\n    name: A'],
    ['a response id that is a link', 'form_id: f\nrows:\n  - response_id: "https://evil.example"\n    name: A'],
    ['no rows', 'form_id: f'],
    ['eleven rows', `form_id: f\nrows:\n${'  - response_id: a\n    name: A\n'.repeat(11)}`],
    ['a row without a name', 'form_id: f\nrows:\n  - response_id: a'],
    ['an answer without its question', 'form_id: f\nrows:\n  - response_id: a\n    name: A\n    a1: Sí'],
    ['a question without its answer', 'form_id: f\nrows:\n  - response_id: a\n    name: A\n    q1: ¿Vienes?'],
    ['a ninth answer', 'form_id: f\nrows:\n  - response_id: a\n    name: A\n    q9: Q\n    a9: A'],
    ['an email field', 'form_id: f\nrows:\n  - response_id: a\n    name: A\n    email: a@b.co'],
    ['a score that is not a number', 'form_id: f\nrows:\n  - response_id: a\n    name: A\n    score: alto'],
    ['a total under the rows shown', 'form_id: f\ntotal: "0"\nrows:\n  - response_id: a\n    name: A'],
    ['a link at the top', 'form_id: f\nlink: /admin\nrows:\n  - response_id: a\n    name: A'],
    ['the same response twice', 'form_id: f\nrows:\n  - response_id: a\n    name: A\n  - response_id: a\n    name: B'],
  ])('refuses %s', (_, body) => {
    expect(responses(body)).toBeNull();
  });
});

describe('the blocks in an answer', () => {
  it('draws both blocks as cards', () => {
    const segments = splitDaptiSegments(
      `Esta semana en tus forms:\n\n\`\`\`dcb-metrics\n${METRICS_BODY}\n\`\`\`\n\nY las últimas:\n\n\`\`\`dcb-responses\n${RESPONSES_BODY}\n\`\`\``,
    );
    expect(segments.map((s) => (s.kind === 'block' ? s.block.type : s.kind))).toEqual(['markdown', 'dcb-metrics', 'markdown', 'dcb-responses']);
  });

  it('shows a malformed block as its text, never drops it', () => {
    const segments = splitDaptiSegments('Mira:\n\n```dcb-metrics\ntitle: Sin cifras\n```');
    expect(segments[1]).toEqual({ kind: 'text', type: 'dcb-metrics', text: 'title: Sin cifras' });
  });

  it('reads a value YAML breaks over lines, and shows one it cannot read whole as text, never as a card that lost part of it', () => {
    const responsesWith = (answer: string[]) =>
      splitDaptiSegments(['```dcb-responses', 'form_id: frm_1', 'rows:', '  - response_id: r1', '    name: Ana', '    q1: Comentario', ...answer, '```'].join('\n'))[0];
    const answerOf = (seg: ReturnType<typeof responsesWith>) =>
      seg?.kind === 'block' && seg.block.type === 'dcb-responses' ? seg.block.rows[0]!.answers[0]!.value : null;
    // A block scalar and a quoted value over two lines are YAML: read as js-yaml reads them.
    expect(answerOf(responsesWith(['    a1: |', '      Queremos mesa', '      cerca de la tarima']))).toBe('Queremos mesa\ncerca de la tarima');
    expect(answerOf(responsesWith(['    a1: >-', '      Queremos mesa', '      cerca de la tarima']))).toBe('Queremos mesa cerca de la tarima');
    expect(answerOf(responsesWith(['    a1: "Queremos mesa cerca', '      de la tarima"']))).toBe('Queremos mesa cerca de la tarima');
    // A plain value broken over lines, or a quote that never closes, is not read whole: text.
    expect(responsesWith(['    a1: Queremos mesa', '      cerca de la tarima'])?.kind).toBe('text');
    expect(responsesWith(['    a1: "Queremos mesa cerca', '    q2: Otra'])?.kind).toBe('text');
    expect(responsesWith(['    a1: "Queremos mesa: cerca de la tarima"'])?.kind).toBe('block');
  });

  it('keeps every value of a data block as written: no lists, no booleans', () => {
    const metrics = (title: string) => splitDaptiSegments(`\`\`\`dcb-metrics\ntitle: ${title}\nbars:\n  - label: A\n    value: "3"\n\`\`\``)[0];
    expect(metrics('[Q4] resumen [beta]')).toMatchObject({ kind: 'block', block: { title: '[Q4] resumen [beta]' } });
    expect(metrics('true')).toMatchObject({ kind: 'block', block: { title: 'true' } });
    expect(metrics('"false"')).toMatchObject({ kind: 'block', block: { title: 'false' } });
  });

  it('reads form_id on a confirm card, and drops one that is not an id', () => {
    const card = (id: string) => splitDaptiSegments(`\`\`\`dcb-confirm\ntitle: "Publicar"\nconfirm: Publicar\ncancel: Descartar cambios\nform_id: ${id}\n\`\`\``)[0];
    expect(card('frm_1')).toMatchObject({ kind: 'block', block: { type: 'dcb-confirm', formId: 'frm_1' } });
    const bad = card('"../../x"');
    expect(bad?.kind === 'block' && bad.block.type === 'dcb-confirm' && 'formId' in bad.block).toBe(false);
  });
});

describe('keys that name an object\'s own machinery', () => {
  it('are never fields, so they cannot smuggle keys past the schema', () => {
    const data = parseDcbYaml('bars:\n  - label: A\n    value: "1"\n__proto__:\n  title: smuggled\nconstructor: x');
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
    expect(Object.keys(data)).toEqual(['bars']);
    expect(toMetrics(data)!.title).toBe('');
  });
});

describe('helpers', () => {
  it('builds the Submissions links from ids only, encoded', () => {
    expect(submissionsPath('f1')).toBe('/admin/forms/f1/submissions');
    expect(submissionsPath('f1', 'r_2')).toBe('/admin/forms/f1/submissions?response=r_2');
  });

  it('reads a rise only from a leading plus', () => {
    expect(deltaRises('+18%')).toBe(true);
    expect(deltaRises('-3%')).toBe(false);
    expect(deltaRises('igual')).toBe(false);
  });
});
