/**
 * The value-rule rows (#200): a row keeps its OWN current target listed even
 * where the form would not offer it (a question inside a screen, not its
 * first), and only its own, so one stale target never spreads to the other
 * rows; and a new rule starts on a target the form actually offers.
 *
 * Asserted on the element tree LogicRules returns, like the dialog specs.
 */
import { describe, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { normalizeConfig, type FormConfig, type FormStep, type GotoRule } from '@quill/engine';
import { formConfigSchema } from '@quill/types';
import { LogicRules } from './logic-rules';
import { getBuilderMessages } from './builder-messages';

type AnyProps = Record<string, unknown> & { children?: ReactNode };
const m = getBuilderMessages('en');

function collect(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  out.push(node);
  collect((node.props as AnyProps).children, out);
  return out;
}

const field = (key: string, screenGroup?: string): FormStep =>
  ({ key, type: 'text', question: key, ...(screenGroup ? { screenGroup } : {}) }) as FormStep;
const pick: FormStep = {
  key: 'pick',
  type: 'multiple_choice',
  question: 'Pick',
  options: [
    { label: 'A', value: 'a' },
    { label: 'B', value: 'b' },
  ],
  // The first rule still points inside the next screen, past its start.
  goto: [
    { values: ['a'], target: 'zip' },
    { values: ['b'], target: 'last' },
  ],
};
const steps = [pick, field('city', 's'), field('zip', 's'), field('last')];

function render(onUpdate = vi.fn()) {
  return {
    onUpdate,
    els: collect(LogicRules({ step: pick, index: 0, steps, layout: 'slides', onUpdate, m })),
  };
}

/** Each row's target select, as its option values. */
function targetLists(els: ReactElement[]): string[][] {
  return els
    .filter((el) => (el.props as AnyProps)['aria-label'] === m.rules.then)
    .map((select) =>
      collect((select.props as AnyProps).children)
        .filter((el) => el.type === 'option')
        .map((el) => String((el.props as AnyProps).value)),
    );
}

describe('LogicRules targets on a form with screens', () => {
  it('lists a stale target only in the row that holds it', () => {
    const [first, second] = targetLists(render().els);
    expect(first).toEqual(['__end__', 'city', 'zip', 'last']);
    expect(second).toEqual(['__end__', 'city', 'last']);
  });

  it('starts a new rule on a target the form offers', () => {
    const { els, onUpdate } = render();
    // The "Add rule" button: the one control that is not inside a row.
    const add = els.find((el) => String((el.props as AnyProps).className ?? '').includes('self-start'))!;
    ((add.props as AnyProps).onClick as () => void)();
    const goto = (onUpdate.mock.calls[0]![0] as { goto: { target: string | null }[] }).goto;
    expect(goto[2]!.target).toBe('city');
  });
});

/*
 * #232: a yes/no question built as "No ends the form" ran inverted on the
 * public form. A new rule was pre-filled with the FIRST option, so an author
 * who added the rule for "No" and only changed its target saved "Yes ends".
 */
const YES_NO = [
  { label: 'Yes', value: 'yes' },
  { label: 'No', value: 'no' },
];
const yesNo = (goto?: GotoRule[], options = YES_NO): FormStep => ({
  key: 'agree',
  type: 'multiple_choice',
  question: 'Do you agree?',
  options,
  ...(goto ? { goto } : {}),
});
const next: FormStep = { key: 'why', type: 'text', question: 'Tell us why' } as FormStep;

function renderStep(step: FormStep, messages = m) {
  const onUpdate = vi.fn();
  const els = collect(
    LogicRules({ step, index: 0, steps: [step, next], layout: 'slides', onUpdate, m: messages }),
  );
  return { els, onUpdate };
}

/** Press "Add rule" and return the rules it writes. */
function addRule(step: FormStep): GotoRule[] {
  const { els, onUpdate } = renderStep(step);
  const add = els.find((el) => String((el.props as AnyProps).className ?? '').includes('self-start'))!;
  ((add.props as AnyProps).onClick as () => void)();
  return (onUpdate.mock.calls[0]![0] as { goto: GotoRule[] }).goto;
}

/** The text of every element carrying this test id, in row order. */
function textsOf(els: ReactElement[], testId: string): string[] {
  return els
    .filter((el) => (el.props as AnyProps)['data-testid'] === testId)
    .map((el) => {
      const kids = (el.props as AnyProps).children;
      return (Array.isArray(kids) ? kids : [kids]).filter((k) => typeof k === 'string').join('');
    });
}

describe('LogicRules pre-fills a new rule (#232)', () => {
  it('starts the second rule of a yes/no question on "No" when "Yes" already has one', () => {
    const goto = addRule(yesNo([{ values: ['yes'], target: 'why' }]));
    expect(goto).toHaveLength(2);
    expect(goto[1]!.values).toEqual(['no']);
  });

  it('still starts the first rule on the first option', () => {
    expect(addRule(yesNo())[0]!.values).toEqual(['yes']);
  });

  it('skips every answer another rule already routes, wherever it sits in the list', () => {
    const step = yesNo(
      [
        { values: ['a'], target: 'why' },
        { values: ['c'], target: null },
      ],
      [
        { label: 'A', value: 'a' },
        { label: 'B', value: 'b' },
        { label: 'C', value: 'c' },
      ],
    );
    expect(addRule(step)[2]!.values).toEqual(['b']);
  });

  it('counts every value of a rule that matches several answers as routed', () => {
    const goto = addRule(yesNo([{ values: ['yes', 'no'], target: 'why' }]));
    expect(goto[1]!.values).toEqual([]);
  });

  it('pre-fills nothing once every answer has a rule, and that config cannot save', () => {
    const step = yesNo([
      { values: ['yes'], target: 'why' },
      { values: ['no'], target: null },
    ]);
    const goto = addRule(step);
    expect(goto[2]!.values).toEqual([]);
    // The editor's autosave gate: an unchosen rule blocks the save until the
    // author picks an answer, rather than being stored as a silent duplicate.
    const config = { version: 1, steps: [{ ...step, goto }, next] } as FormConfig;
    const parsed = formConfigSchema.safeParse(normalizeConfig(config));
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.path.join('.')).toBe('steps.0.goto.2.values');
  });
});

describe('LogicRules reads each rule back in words (#232)', () => {
  it('says what each rule of a yes/no question does, with the option labels', () => {
    const { els } = renderStep(
      yesNo([
        { values: ['yes'], target: 'why' },
        { values: ['no'], target: null },
      ]),
    );
    expect(textsOf(els, 'rule-read-back')).toEqual([
      'If the answer is “Yes”, jump to “Tell us why”.',
      'If the answer is “No”, end the form.',
    ]);
    expect(textsOf(els, 'rule-unchosen')).toEqual([]);
  });

  it('reads the label the respondent sees, so a value relabelled after publish reads as it runs', () => {
    // Labels retyped to swap Yes and No on a published form, where the values
    // are locked: value `yes` now shows as "No". The rule ends the form for
    // whoever picks "No", and the row has to say exactly that.
    const swapped = [
      { label: 'No', value: 'yes' },
      { label: 'Yes', value: 'no' },
    ];
    const { els } = renderStep(yesNo([{ values: ['yes'], target: null }], swapped));
    expect(textsOf(els, 'rule-read-back')).toEqual(['If the answer is “No”, end the form.']);
  });

  it('joins a rule that matches several answers', () => {
    const { els } = renderStep(yesNo([{ values: ['yes', 'no'], target: null }]));
    expect(textsOf(els, 'rule-read-back')).toEqual(['If the answer is “Yes” or “No”, end the form.']);
  });

  it('falls back to the stored value when an option has no label', () => {
    const { els } = renderStep(yesNo([{ values: ['maybe'], target: null }], [{ label: '', value: 'maybe' }]));
    expect(textsOf(els, 'rule-read-back')).toEqual(['If the answer is “maybe”, end the form.']);
  });

  it('asks for an answer instead of reading back a rule that has none', () => {
    const { els } = renderStep(
      yesNo([
        { values: ['yes'], target: 'why' },
        { values: [], target: 'why' },
      ]),
    );
    expect(textsOf(els, 'rule-read-back')).toEqual(['If the answer is “Yes”, jump to “Tell us why”.']);
    expect(textsOf(els, 'rule-unchosen')).toEqual([m.rules.readUnchosen]);
  });

  it('reads back in Spanish with the Spanish quotes', () => {
    const { els } = renderStep(
      yesNo(
        [
          { values: ['si'], target: 'why' },
          { values: ['no'], target: null },
        ],
        [
          { label: 'Sí', value: 'si' },
          { label: 'No', value: 'no' },
        ],
      ),
      getBuilderMessages('es'),
    );
    expect(textsOf(els, 'rule-read-back')).toEqual([
      'Si la respuesta es «Sí», salta a «Tell us why».',
      'Si la respuesta es «No», termina el formulario.',
    ]);
  });
});
