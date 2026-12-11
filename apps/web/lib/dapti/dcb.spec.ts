import { describe, expect, it } from 'vitest';
import { DCB_MULTI_SEPARATOR, inAppPath, isNoneOption, multiSelectLabels, parseDcbYaml, splitDaptiSegments, toDaptiBlock, waitingBlock, WAITING_BLOCK_TYPES } from './dcb';
import { DAPTA_HANDOFF_DCB_TYPES, SUPPORTED_DCB_TYPES, isSupportedDcbType } from './dcb-types';
import { CREATE_FORM_ANSWER } from './fixtures';

/** Every type in Dapti's documented block list at the time this chat was built. */
const DOCUMENTED = [
  'dcb-select',
  'dcb-confirm',
  'dcb-card',
  'dcb-web-call',
  'dcb-phone-call',
  'dcb-phone-input',
  'dcb-template-select',
  'dcb-context-panel',
  'dcb-upgrade',
  'dcb-sequence-dates',
  'dcb-sequence-attempts',
  'dcb-sequence-schedule',
  'dcb-sequence-file-setup',
  'dcb-sequence-property-mapping',
  'dcb-sequence-webhook-config',
  'dcb-sequence-http-api-config',
  // dForms only (contract C9): Dapti in Dapta never receives it.
  'dcb-dapta-handoff',
  // dForms only: data Dapti already read, drawn as cards.
  'dcb-metrics',
  'dcb-responses',
];

describe('SUPPORTED_DCB_TYPES', () => {
  it('covers every documented block type', () => {
    expect([...SUPPORTED_DCB_TYPES].sort()).toEqual([...DOCUMENTED].sort());
  });

  it('has a renderer shape for every supported type', () => {
    const minimal: Record<string, string> = {
      'dcb-select': 'question: Q\noptions:\n  - label: A',
      'dcb-template-select': 'question: Q\noptions:\n  - label: A',
      'dcb-confirm': 'title: T\nconfirm: Ok\ncancel: No',
      'dcb-card': 'title: T',
      'dcb-phone-input': 'label: Phone',
      'dcb-context-panel': 'route: /admin\nlabel: Home',
      'dcb-upgrade': 'lang: es',
      'dcb-dapta-handoff': 'title: T\nprompt: P',
      'dcb-metrics': 'figures:\n  - value: "3"\n    label: Forms',
      'dcb-responses': 'form_id: f1\nrows:\n  - response_id: r1\n    name: Ana',
    };
    for (const type of SUPPORTED_DCB_TYPES) {
      expect(toDaptiBlock(type, parseDcbYaml(minimal[type] ?? 'id: x')), type).not.toBeNull();
    }
  });

  it('does not know an invented type', () => {
    expect(isSupportedDcbType('dcb-hologram')).toBe(false);
  });
});

describe('parseDcbYaml', () => {
  it('reads scalars, booleans, item lists, scalar lists, inline lists and maps', () => {
    const data = parseDcbYaml(
      [
        'question: "¿Cuál?"',
        'allow_other: false',
        'options:',
        '  - label: Uno',
        '    description: El primero',
        '  - label: Dos',
        'columns:',
        '  - Phone',
        '  - Email',
        'allowed_countries: [US, MX, CO]',
        'prefill_mapping:',
        '  Phone: phone_number',
        '  Name: contact_name',
        'link: https://app.example.com/x',
      ].join('\n'),
    );
    expect(data).toEqual({
      question: '¿Cuál?',
      allow_other: false,
      options: [{ label: 'Uno', description: 'El primero' }, { label: 'Dos' }],
      columns: ['Phone', 'Email'],
      allowed_countries: ['US', 'MX', 'CO'],
      prefill_mapping: { Phone: 'phone_number', Name: 'contact_name' },
      link: 'https://app.example.com/x',
    });
  });
});

describe('toDaptiBlock: the preview fields of a select', () => {
  it('keeps kind and the option fields Dapti wrote, a quoted hex and an inline image intact', () => {
    const svg = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 4 4%22/%3E';
    const block = toDaptiBlock(
      'dcb-select',
      parseDcbYaml(
        [
          'kind: Color',
          'question: Q',
          'options:',
          '  - label: "Verde #3DDC84"',
          '    color: "#3DDC84"',
          '    current: true',
          '  - label: Logo',
          `    image: "${svg}"`,
          '    hint: Más probable',
          '    font: Inter',
          '    current: no',
        ].join('\n'),
      ),
    );
    expect(block).toEqual({
      type: 'dcb-select',
      question: 'Q',
      allowOther: true,
      kind: 'color',
      options: [
        { label: 'Verde #3DDC84', description: '', color: '#3DDC84', current: true },
        { label: 'Logo', description: '', image: svg, hint: 'Más probable', font: 'Inter' },
      ],
    });
  });

  it("reads the card's id (dforms-onboarding, dforms-demo-extras) with its multiple flag", () => {
    const block = toDaptiBlock(
      'dcb-select',
      parseDcbYaml('id: dforms-demo-extras\nquestion: ¿Algo más?\nmultiple: true\noptions:\n  - label: Agendar con dCal\n  - label: Nada por ahora'),
    );
    expect(block).toMatchObject({ type: 'dcb-select', id: 'dforms-demo-extras', multiple: true });
    const closing = waitingBlock('Listo.\n```dcb-select\nid: dforms-onboarding\nquestion: ¿Cómo lo ves?\noptions:\n  - label: Publicar y copiar el link\n```');
    expect(closing).toMatchObject({ type: 'dcb-select', id: 'dforms-onboarding' });
  });

  it('parses a card without them exactly as before: no kind, no extra keys', () => {
    const block = toDaptiBlock('dcb-select', parseDcbYaml('question: Q\noptions:\n  - label: A\n  - label: B'));
    expect(block).toEqual({ type: 'dcb-select', question: 'Q', allowOther: true, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] });
  });
});

describe('splitDaptiSegments', () => {
  it('splits an answer into markdown and typed blocks', () => {
    const segments = splitDaptiSegments(CREATE_FORM_ANSWER);
    expect(segments.map((s) => s.kind)).toEqual(['markdown', 'block', 'block']);
    expect(segments[1]).toMatchObject({ kind: 'block', block: { type: 'dcb-card', title: 'Leads Q1', link: '/admin/forms/frm_01example/edit' } });
    expect(segments[2]).toMatchObject({
      kind: 'block',
      block: { type: 'dcb-select', allowOther: true, options: [{ label: 'Publicarlo' }, { label: 'Agregar una pregunta' }] },
    });
  });

  it('shows an invented block type as its text', () => {
    const segments = splitDaptiSegments('Mira:\n```dcb-hologram\ntitle: Algo nuevo\nsize: big\n```\nFin');
    expect(segments).toEqual([
      { kind: 'markdown', text: 'Mira:\n' },
      { kind: 'text', type: 'dcb-hologram', text: 'title: Algo nuevo\nsize: big' },
      { kind: 'markdown', text: '\nFin' },
    ]);
  });

  it('shows a known block too malformed to draw as its text', () => {
    const segments = splitDaptiSegments('```dcb-select\nquestion: Sin opciones\n```');
    expect(segments).toEqual([{ kind: 'text', type: 'dcb-select', text: 'question: Sin opciones' }]);
  });

  it('hides a block that is still streaming in', () => {
    const segments = splitDaptiSegments('Un momento\n```dcb-confirm\ntitle: Publicar');
    expect(segments).toEqual([
      { kind: 'markdown', text: 'Un momento\n' },
      { kind: 'pending', type: 'dcb-confirm' },
    ]);
  });

  it('maps the confirm, phone, panel, upgrade and Dapta-only blocks', () => {
    const text = [
      '```dcb-confirm\ntitle: Publicar form\ndescription: Lo verán todos\nconfirm: Publicar\ncancel: Editar\n```',
      '```dcb-phone-input\nlabel: ¿Tu número?\nallowed_countries: [co, mx]\n```',
      '```dcb-context-panel\nloading: true\nlabel: Creando\ntab_id: pending\n```',
      '```dcb-upgrade\nlang: es\ncontinue_message: Sigue en Lite.\n```',
      '```dcb-web-call\nagent_id: agent_1\nagent_name: Luna\n```',
    ].join('\n');
    const blocks = splitDaptiSegments(text).flatMap((s) => (s.kind === 'block' ? [s.block] : []));
    expect(blocks).toEqual([
      { type: 'dcb-confirm', title: 'Publicar form', description: 'Lo verán todos', fields: [], confirm: 'Publicar', cancel: 'Editar' },
      { type: 'dcb-phone-input', label: '¿Tu número?', allowedCountries: ['CO', 'MX'] },
      { type: 'dcb-context-panel', label: 'Creando', route: '', loading: true },
      { type: 'dcb-upgrade', lang: 'es', continueMessage: 'Sigue en Lite.' },
      { type: 'dapta-handoff', source: 'dcb-web-call', name: 'Luna' },
    ]);
  });
});

describe('inAppPath', () => {
  it('keeps app paths and same-origin URLs, drops everything else', () => {
    expect(inAppPath('/admin/forms/x/edit')).toBe('/admin/forms/x/edit');
    expect(inAppPath('https://app.example.com/admin?x=1', 'https://app.example.com')).toBe('/admin?x=1');
    expect(inAppPath('https://evil.example.com/admin', 'https://app.example.com')).toBeNull();
    expect(inAppPath('//evil.example.com')).toBeNull();
    expect(inAppPath('/\\evil.example.com')).toBeNull();
    expect(inAppPath('javascript:alert(1)', 'https://app.example.com')).toBeNull();
    expect(inAppPath('')).toBeNull();
  });

  it('drops paths a browser would turn into another site once it strips tabs and newlines', () => {
    for (const link of ['/\t/evil.example.com', '/\n/evil.example.com', '/\r\n/evil.example.com', '/\t\\evil.example.com']) {
      expect(inAppPath(link)).toBeNull();
      expect(inAppPath(link, 'https://app.example.com')).toBeNull();
    }
    expect(inAppPath('/admin/forms/x/edit?q=1#a', 'https://app.example.com')).toBe('/admin/forms/x/edit?q=1#a');
  });

  it('drops paths whose dot segments normalize to another host', () => {
    for (const link of ['/.//evil.example.com', '/a/..//evil.example.com', '/%2e//evil.example.com', '/./\\evil.example.com']) {
      expect(inAppPath(link)).toBeNull();
      expect(inAppPath(link, 'https://app.example.com')).toBeNull();
      expect(inAppPath(`https://app.example.com${link}`, 'https://app.example.com')).toBeNull();
    }
    expect(inAppPath('/admin/./forms/../forms/x', 'https://app.example.com')).toBe('/admin/forms/x');
  });
});

describe('dcb-dapta-handoff', () => {
  it('reads the title and the prompt, a URL inside the prompt included', () => {
    const text = [
      'Eso lo hace Dapti en Dapta.',
      '',
      '```dcb-dapta-handoff',
      'title: Llamar a quienes respondan Leads Q1',
      'prompt: Crea un agente de voz que llame a quienes respondan mi form Leads Q1 (https://forms.example.com/f/leads-q1)',
      '```',
    ].join('\n');
    const blocks = splitDaptiSegments(text).flatMap((s) => (s.kind === 'block' ? [s.block] : []));
    expect(blocks).toEqual([
      {
        type: 'dcb-dapta-handoff',
        title: 'Llamar a quienes respondan Leads Q1',
        prompt: 'Crea un agente de voz que llame a quienes respondan mi form Leads Q1 (https://forms.example.com/f/leads-q1)',
      },
    ]);
  });

  it('reads a quoted prompt without its quotes', () => {
    expect(toDaptiBlock('dcb-dapta-handoff', parseDcbYaml('title: "Build it in Dapta"\nprompt: "Create a voice agent: call every lead"'))).toEqual({
      type: 'dcb-dapta-handoff',
      title: 'Build it in Dapta',
      prompt: 'Create a voice agent: call every lead',
    });
  });

  it('reads a block without its prompt or its title as text, never as a dead card', () => {
    expect(toDaptiBlock('dcb-dapta-handoff', parseDcbYaml('title: Build it in Dapta'))).toBeNull();
    expect(toDaptiBlock('dcb-dapta-handoff', parseDcbYaml('prompt: Create a voice agent'))).toBeNull();
    expect(toDaptiBlock('dcb-dapta-handoff', parseDcbYaml('title: T\nprompt: "  "'))).toBeNull();
    const segments = splitDaptiSegments('```dcb-dapta-handoff\ntitle: Build it in Dapta\n```');
    expect(segments).toEqual([{ kind: 'text', type: 'dcb-dapta-handoff', text: 'title: Build it in Dapta' }]);
  });

  it('is not one of the Dapta-only blocks of Dapti in Dapta', () => {
    expect(isSupportedDcbType('dcb-dapta-handoff')).toBe(true);
    expect(DAPTA_HANDOFF_DCB_TYPES).not.toContain('dcb-dapta-handoff');
  });
});

describe('dcb-confirm tone', () => {
  const confirmOf = (extra: string) =>
    splitDaptiSegments(`\`\`\`dcb-confirm\ntitle: Borrar Leads Q1\nconfirm: Borrar form\ncancel: Cancelar\n${extra}\`\`\``).flatMap((s) =>
      s.kind === 'block' ? [s.block] : [],
    )[0];

  it('reads tone: danger, quoted or not, in any case', () => {
    expect(confirmOf('tone: danger\n')).toMatchObject({ type: 'dcb-confirm', tone: 'danger' });
    expect(confirmOf('tone: "danger"\n')).toMatchObject({ tone: 'danger' });
    expect(confirmOf('tone: Danger\n')).toMatchObject({ tone: 'danger' });
  });

  it('ignores any other tone, and draws the plain card without one', () => {
    expect(confirmOf('tone: warning\n')).not.toHaveProperty('tone');
    expect(confirmOf('')).not.toHaveProperty('tone');
  });
});

describe('waitingBlock', () => {
  const SELECT = '```dcb-select\nquestion: "¿Publicamos el cambio?"\noptions:\n  - label: Publicar ahora\n  - label: Dejar en borrador\n```';
  const TEMPLATE = '```dcb-template-select\nquestion: ¿Con qué plantilla?\noptions:\n  - label: Contacto\n```';
  const CONFIRM = '```dcb-confirm\ntitle: Crear QA Uno\nconfirm: Crear formulario\ncancel: Cancelar\n```';
  const CARD = '```dcb-card\ntitle: Leads\nlink: /admin/forms/frm_1/edit\n```';

  it('lists the three blocks that wait for an answer', () => {
    expect([...WAITING_BLOCK_TYPES]).toEqual(['dcb-select', 'dcb-template-select', 'dcb-confirm']);
  });

  it('finds a select, a template pick and a confirm at the end of an answer', () => {
    expect(waitingBlock(`Agregué la pregunta.\n\n${SELECT}`)).toMatchObject({ type: 'dcb-select', question: '¿Publicamos el cambio?' });
    expect(waitingBlock(TEMPLATE)).toMatchObject({ type: 'dcb-template-select' });
    expect(waitingBlock(`Listo.\n\n${CONFIRM}`)).toMatchObject({ type: 'dcb-confirm', confirm: 'Crear formulario' });
  });

  it('still counts the last block when markdown follows it', () => {
    expect(waitingBlock(`${SELECT}\n\nElige una opción.`)).toMatchObject({ type: 'dcb-select' });
  });

  it('does not wait on a card, on plain text, or on a waiting block followed by a card', () => {
    expect(waitingBlock(`Listo.\n\n${CARD}`)).toBeNull();
    expect(waitingBlock('Listo, ya está publicado.')).toBeNull();
    expect(waitingBlock(`${SELECT}\n\n${CARD}`)).toBeNull();
  });

  it('never waits on a block still streaming in', () => {
    expect(waitingBlock('Listo.\n\n```dcb-confirm\ntitle: Crear')).toBeNull();
    expect(waitingBlock(`${SELECT}\n\n\`\`\`dcb-card\ntitle: Le`)).toBeNull();
  });
});

describe('dcb-select with multiple: true', () => {
  const card = (extra: string) =>
    splitDaptiSegments(
      `\`\`\`dcb-select\nquestion: ¿Qué extras agregamos?\n${extra}options:\n  - label: Portada\n  - label: Logo\n  - label: "Fondo, con foto"\n  - label: Ninguno\n\`\`\``,
    )[0];

  it('reads the flag, quoted or not', () => {
    for (const flagLine of ['multiple: true\n', 'multiple: "true"\n']) {
      const seg = card(flagLine);
      expect(seg?.kind === 'block' && seg.block.type === 'dcb-select' && seg.block.multiple).toBe(true);
    }
  });

  it('leaves a card without it exactly as before', () => {
    for (const flagLine of ['', 'multiple: false\n', 'multiple: maybe\n']) {
      const seg = card(flagLine);
      expect(seg?.kind).toBe('block');
      if (seg?.kind === 'block') expect(seg.block).not.toHaveProperty('multiple');
    }
  });

  it('tells a "none" option from the others, in both languages', () => {
    for (const label of ['Ninguno', 'Ninguna 🙅', 'No extras', 'Sin extras', 'Nada', 'None', 'None of the above', 'No, gracias', 'No, thanks']) {
      expect(isNoneOption(label)).toBe(true);
    }
    for (const label of ['Notificaciones', 'Nadar', 'Logo', 'Nonetheless', 'No-code', 'Noticias']) expect(isNoneOption(label)).toBe(false);
  });

  it('reads a reply as the labels it names, in the card order, a label with a comma included', () => {
    const options = [{ label: 'Portada' }, { label: 'Logo' }, { label: 'Fondo, con foto' }, { label: 'Ninguno' }].map((o) => ({ ...o, description: '' }));
    expect(multiSelectLabels(options, 'Logo, Portada')).toEqual(['Portada', 'Logo']);
    expect(multiSelectLabels(options, 'Fondo, con foto, Logo')).toEqual(['Logo', 'Fondo, con foto']);
    expect(multiSelectLabels(options, 'Ninguno')).toEqual(['Ninguno']);
    expect(multiSelectLabels(options, 'Logo, algo que escribí')).toBeNull();
    expect(multiSelectLabels(options, '')).toBeNull();
    expect(DCB_MULTI_SEPARATOR).toBe(', ');
  });
});
