import { describe, expect, it } from 'vitest';
import { inAppPath, parseDcbYaml, splitDaptiSegments, toDaptiBlock } from './dcb';
import { SUPPORTED_DCB_TYPES, isSupportedDcbType } from './dcb-types';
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
