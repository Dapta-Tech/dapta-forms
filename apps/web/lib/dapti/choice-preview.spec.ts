import { describe, expect, it } from 'vitest';
import { choiceImage, colorOptionName, fontAtStart, fontForName, hexIn, imageHost, normalizeHex, resolveChoice } from './choice-preview';
import { parseDcbYaml, toDaptiBlock, type DaptiBlock } from './dcb';

type Select = Extract<DaptiBlock, { type: 'dcb-select' }>;

function select(yaml: string): Select {
  const block = toDaptiBlock('dcb-select', parseDcbYaml(yaml));
  if (block?.type !== 'dcb-select') throw new Error('not a select');
  return block;
}

const SCREENSHOT_FONTS = ['Inter', 'Poppins', 'DM Sans', 'Figtree', 'Space Grotesk', 'Work Sans', 'Fraunces', 'Playfair'];

describe('fontForName', () => {
  it('reads every curated face by its id, its family name and the short "Playfair"', () => {
    expect(fontForName('Inter')).toBe('inter');
    expect(fontForName('DM Sans')).toBe('dm-sans');
    expect(fontForName('dm-sans')).toBe('dm-sans');
    expect(fontForName('space grotesk')).toBe('space-grotesk');
    expect(fontForName('Playfair')).toBe('playfair');
    expect(fontForName('Playfair Display')).toBe('playfair');
    expect(fontForName('  MANROPE ')).toBe('manrope');
  });

  it('is null for anything else: a custom face, a sentence, nothing', () => {
    expect(fontForName('custom')).toBeNull();
    expect(fontForName('Comic Sans')).toBeNull();
    expect(fontForName('Inter (recommended)')).toBeNull();
    expect(fontForName('')).toBeNull();
    expect(fontForName(undefined)).toBeNull();
  });
});

describe('normalizeHex and hexIn', () => {
  it('normalizes a hex to #RRGGBB', () => {
    expect(normalizeHex('#3ddc84')).toBe('#3DDC84');
    expect(normalizeHex('3DDC84')).toBe('#3DDC84');
    expect(normalizeHex('#abc')).toBe('#AABBCC');
    expect(normalizeHex('red')).toBeNull();
    expect(normalizeHex('#3DDC84FF')).toBeNull();
    expect(normalizeHex('rgb(0,0,0)')).toBeNull();
  });

  it('finds a six digit hex in a label, and a short one only when asked', () => {
    expect(hexIn('Verde #3DDC84')).toBe('#3DDC84');
    expect(hexIn('#1f8a4c (bosque)')).toBe('#1F8A4C');
    expect(hexIn('Paso #123')).toBeNull();
    expect(hexIn('Paso #123', true)).toBe('#112233');
    expect(hexIn('Pregunta #3DDC84A')).toBeNull();
    expect(hexIn('&#123456;')).toBeNull();
    expect(hexIn('Sin color')).toBeNull();
  });
});

describe('choiceImage', () => {
  it('draws https and inline images, names an http one by its site, and refuses the rest', () => {
    expect(choiceImage('https://teashop.example/logo.png')).toEqual({ src: 'https://teashop.example/logo.png' });
    const svg = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E';
    expect(choiceImage(svg)).toEqual({ src: svg });
    expect(choiceImage('data:image/png;base64,iVBORw0KGgo=')).toEqual({ src: 'data:image/png;base64,iVBORw0KGgo=' });
    expect(choiceImage('http://teashop.example/logo.png')).toEqual({ host: 'teashop.example' });
    expect(choiceImage('javascript:alert(1)')).toBeNull();
    expect(choiceImage('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(choiceImage('/relative/logo.png')).toBeNull();
    expect(choiceImage('')).toBeNull();
  });

  it('names the site of an image, never of an inline one', () => {
    expect(imageHost('https://cdn.teashop.example/a.png')).toBe('cdn.teashop.example');
    expect(imageHost('data:image/png;base64,AAAA')).toBe('');
  });
});

describe('resolveChoice', () => {
  it('draws a named font card, with the face of each option and the one in use', () => {
    const choice = resolveChoice(
      select(['kind: font', 'question: Which font?', 'options:', '  - label: Manrope', '    font: Manrope', '    current: true', '  - label: Playfair', '    font: Playfair Display'].join('\n')),
    );
    expect(choice?.kind).toBe('font');
    expect(choice?.explicit).toBe(true);
    expect(choice?.options.map((o) => [o.label, o.previewFont, o.current ?? false])).toEqual([
      ['Manrope', 'manrope', true],
      ['Playfair', 'playfair', false],
    ]);
  });

  it('draws the card of the screenshot (8 plain font labels, no fields) as fonts too', () => {
    const choice = resolveChoice(select(['allow_other: false', 'question: Which font?', 'options:', ...SCREENSHOT_FONTS.map((f) => `  - label: ${f}`)].join('\n')));
    expect(choice?.kind).toBe('font');
    expect(choice?.explicit).toBe(false);
    expect(choice?.options.every((o) => o.previewFont)).toBe(true);
  });

  it('needs two font labels to guess: one "Inter" among other answers stays a plain list', () => {
    expect(resolveChoice(select(['question: Q', 'options:', '  - label: Inter', '  - label: Otra cosa'].join('\n')))).toBeNull();
  });

  it('draws a named color card from `color`, from a hex in the label, or from a short hex', () => {
    const choice = resolveChoice(
      select(
        [
          'kind: color',
          'question: Which color?',
          'options:',
          '  - label: Verde',
          '    color: "#3ddc84"',
          '    current: true',
          '  - label: "Bosque #1F8A4C"',
          '  - label: "Menta #9f9"',
        ].join('\n'),
      ),
    );
    expect(choice?.kind).toBe('color');
    expect(choice?.explicit).toBe(true);
    expect(choice?.options.map((o) => o.previewColor)).toEqual(['#3DDC84', '#1F8A4C', '#99FF99']);
  });

  it('guesses a color card from hex labels, the way Dapti wrote them before the fields', () => {
    const choice = resolveChoice(select(['question: Q', 'options:', '  - label: "#3DDC84"', '  - label: "Azul #2563EB"', '  - label: Otro'].join('\n')));
    expect(choice?.kind).toBe('color');
    expect(choice?.explicit).toBe(false);
    expect(choice?.options.map((o) => o.previewColor)).toEqual(['#3DDC84', '#2563EB', null]);
  });

  it('draws a logo card, and keeps an option whose image cannot be drawn as a tile with its site', () => {
    const choice = resolveChoice(
      select(
        [
          'kind: logo',
          'question: Which logo?',
          'options:',
          '  - label: Encabezado',
          '    image: "https://teashop.example/logo.svg"',
          '    hint: Más probable',
          '  - label: Ícono',
          '    image: "http://teashop.example/icon.png"',
          '  - label: Malo',
          '    image: "javascript:alert(1)"',
        ].join('\n'),
      ),
    );
    expect(choice?.kind).toBe('logo');
    expect(choice?.options.map((o) => o.previewImage)).toEqual([{ src: 'https://teashop.example/logo.svg' }, { host: 'teashop.example' }, null]);
    expect(choice?.options[0]?.hint).toBe('Más probable');
  });

  it('marks only the first option Dapti marked as the one in use', () => {
    const choice = resolveChoice(
      select(['kind: font', 'question: Q', 'options:', '  - label: Inter', '    current: true', '  - label: Poppins', '    current: true'].join('\n')),
    );
    expect(choice?.options.map((o) => o.current ?? false)).toEqual([true, false]);
  });

  it('reads a plural or British kind as the kind, and needs two hex labels to guess a color card', () => {
    expect(resolveChoice(select(['kind: colours', 'question: Q', 'options:', '  - label: Mint', '    color: "#B8F5D0"'].join('\n')))).toMatchObject({ kind: 'color', explicit: true });
    expect(resolveChoice(select(['kind: fonts', 'question: Q', 'options:', '  - label: Inter'].join('\n')))).toMatchObject({ kind: 'font', explicit: true });
    expect(resolveChoice(select(['question: Which order?', 'options:', '  - label: "Order #102345"', '  - label: Another order'].join('\n')))).toBeNull();
  });

  it('keeps one option per label: the click sends the label, so a twin could not be told apart', () => {
    const choice = resolveChoice(
      select(
        [
          'kind: logo',
          'question: Q',
          'options:',
          '  - label: acme.com',
          '    image: "https://acme.example/a.png"',
          '  - label: acme.com',
          '    image: "https://acme.example/b.png"',
          '  - label: Icon',
          '    image: "https://acme.example/c.png"',
        ].join('\n'),
      ),
    );
    expect(choice?.options.map((o) => o.label)).toEqual(['acme.com', 'Icon']);
    expect(choice?.options[0]?.previewImage).toEqual({ src: 'https://acme.example/a.png' });
  });

  it('falls back to the labels when a named kind has nothing to draw, and to the plain list after that', () => {
    expect(resolveChoice(select(['kind: color', 'question: Q', 'options:', '  - label: Sí', '  - label: No'].join('\n')))).toBeNull();
    expect(resolveChoice(select(['kind: banana', 'question: Q', 'options:', '  - label: Inter', '  - label: Poppins'].join('\n')))?.kind).toBe('font');
    expect(resolveChoice(select(['question: ¿Publicamos?', 'options:', '  - label: Publicar ahora', '  - label: Dejar en borrador'].join('\n')))).toBeNull();
  });
});

describe('labels of two faces and brackets around a hex', () => {
  it('reads two faces in one label as no face with a note', () => {
    expect(fontAtStart('Inter/Poppins')).toBeNull();
    expect(fontAtStart('Poppins y Figtree juntas')).toBeNull();
    expect(fontAtStart('Playfair Display, con Inter en el texto')).toBeNull();
  });

  it('keeps the words a bracket held with the hex, and drops a bracket left empty', () => {
    expect(colorOptionName('Verde (#3DDC84, primario)', '#3DDC84')).toBe('Verde (primario)');
    expect(colorOptionName('Verde (#3DDC84)', '#3DDC84')).toBe('Verde');
    expect(colorOptionName('Verde (oscuro) #3DDC84', '#3DDC84')).toBe('Verde (oscuro)');
  });
});

describe('fontAtStart', () => {
  it('finds the face at the start of a label in every shape Dapti writes it', () => {
    expect(fontAtStart('Figtree')).toEqual({ font: 'figtree', name: 'Figtree', rest: '' });
    expect(fontAtStart('Figtree (moderna y limpia)')).toEqual({ font: 'figtree', name: 'Figtree', rest: 'moderna y limpia' });
    expect(fontAtStart('Figtree: moderna')).toEqual({ font: 'figtree', name: 'Figtree', rest: 'moderna' });
    expect(fontAtStart('1. Figtree')).toEqual({ font: 'figtree', name: 'Figtree', rest: '' });
    expect(fontAtStart('2) Poppins, redonda')).toEqual({ font: 'poppins', name: 'Poppins', rest: 'redonda' });
    expect(fontAtStart('- Inter')).toEqual({ font: 'inter', name: 'Inter', rest: '' });
    expect(fontAtStart('Figtree, sans serif')).toEqual({ font: 'figtree', name: 'Figtree', rest: 'sans serif' });
    expect(fontAtStart('Figtree - moderna')).toEqual({ font: 'figtree', name: 'Figtree', rest: 'moderna' });
    expect(fontAtStart('Fraunces con serifas')).toEqual({ font: 'fraunces', name: 'Fraunces', rest: 'con serifas' });
    expect(fontAtStart('inter [neutral]')).toEqual({ font: 'inter', name: 'inter', rest: 'neutral' });
  });

  it('takes the longest name: "DM Sans", "Playfair Display", "Space Grotesk", "Work Sans"', () => {
    expect(fontAtStart('DM Sans (cercana)')).toEqual({ font: 'dm-sans', name: 'DM Sans', rest: 'cercana' });
    expect(fontAtStart('Playfair Display: editorial')).toEqual({ font: 'playfair', name: 'Playfair Display', rest: 'editorial' });
    expect(fontAtStart('Playfair (editorial)')).toEqual({ font: 'playfair', name: 'Playfair', rest: 'editorial' });
    expect(fontAtStart('Space Grotesk, técnica')?.font).toBe('space-grotesk');
    expect(fontAtStart('Work Sans')?.font).toBe('work-sans');
  });

  it('is null when the label starts with no face, or a face runs into more letters', () => {
    expect(fontAtStart('Interior design')).toBeNull();
    expect(fontAtStart('Inter-company transfers')).toBeNull();
    expect(fontAtStart('Comic Sans')).toBeNull();
    expect(fontAtStart('Usar Inter')).toBeNull();
    expect(fontAtStart('Workshop')).toBeNull();
    expect(fontAtStart('')).toBeNull();
  });
});

describe('font cards Dapti writes with descriptions in the labels', () => {
  it('becomes a font card, the name and the rest apart, the label sent as written', () => {
    const choice = resolveChoice(
      select('question: "¿Qué fuente prefieres?"\noptions:\n  - label: "Figtree (moderna y limpia)"\n  - label: "Fraunces: con serifas"\n  - label: "1. DM Sans, cercana"'),
    );
    expect(choice?.kind).toBe('font');
    expect(choice?.explicit).toBe(false);
    expect(choice?.options.map((o) => [o.label, o.previewFont, o.name, o.detail])).toEqual([
      ['Figtree (moderna y limpia)', 'figtree', 'Figtree', 'moderna y limpia'],
      ['Fraunces: con serifas', 'fraunces', 'Fraunces', 'con serifas'],
      ['1. DM Sans, cercana', 'dm-sans', 'DM Sans', 'cercana'],
    ]);
  });

  it('needs two such labels before guessing, and a select whose labels only contain a common word stays a list', () => {
    expect(resolveChoice(select('question: Q\noptions:\n  - label: "Figtree (moderna)"\n  - label: Otra cosa'))).toBeNull();
    expect(resolveChoice(select('question: Q\noptions:\n  - label: Interior\n  - label: Inter-company\n  - label: Workshop'))).toBeNull();
    expect(resolveChoice(select('question: Q\noptions:\n  - label: Usar Inter\n  - label: Usar Poppins'))).toBeNull();
  });

  it('keeps a label whole when its face is not the one the option sets', () => {
    const choice = resolveChoice(select('kind: font\nquestion: Q\noptions:\n  - label: "Inter, como antes"\n    font: Poppins\n  - label: Manrope'));
    expect(choice?.options[0]).toMatchObject({ previewFont: 'poppins', name: 'Inter, como antes', detail: '' });
  });
});

describe('colorOptionName', () => {
  it('takes the hex out of the name, with the punctuation around it', () => {
    expect(colorOptionName('Oliva suave #6F7251', '#6F7251')).toBe('Oliva suave');
    expect(colorOptionName('Verde oliva #6F7251', '#6F7251')).toBe('Verde oliva');
    expect(colorOptionName('Verde (#3DDC84)', '#3DDC84')).toBe('Verde');
    expect(colorOptionName('Verde: #3ddc84', '#3DDC84')).toBe('Verde');
    expect(colorOptionName('#3DDC84 · Verde', '#3DDC84')).toBe('Verde');
    expect(colorOptionName('Gris #abc', '#AABBCC')).toBe('Gris');
    expect(colorOptionName('Verde (oscuro) #1B5E20', '#1B5E20')).toBe('Verde (oscuro)');
    expect(colorOptionName('Verde [#1B5E20] (oscuro)', '#1B5E20')).toBe('Verde (oscuro)');
  });

  it('leaves a label without that hex as it is, and a label that is only the hex empty', () => {
    expect(colorOptionName('Mint', '#B8F5D0')).toBe('Mint');
    expect(colorOptionName('Rojo #FF0000', '#00FF00')).toBe('Rojo #FF0000');
    expect(colorOptionName('#FFFFFF', '#FFFFFF')).toBe('');
  });

  it('works on a color card as Dapti wrote it', () => {
    const choice = resolveChoice(select('question: Q\noptions:\n  - label: "Verde oliva #6F7251"\n  - label: "Terracota #A65E43"'));
    expect(choice?.kind).toBe('color');
    expect(choice?.options.map((o) => [o.name, o.previewColor])).toEqual([
      ['Verde oliva', '#6F7251'],
      ['Terracota', '#A65E43'],
    ]);
  });
});
