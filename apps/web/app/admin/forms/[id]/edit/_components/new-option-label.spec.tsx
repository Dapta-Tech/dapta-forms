// @vitest-environment happy-dom
/**
 * A new option is what a respondent will read if nobody rewords it, so it
 * speaks the FORM's language, whatever the editor's. Every way to get one is
 * here: the gallery, Add on both canvases, Add in the settings panel and a
 * type change. The stored value is `option_N` in either language.
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isDerivedOptionValue, type FormConfig, type FormStep } from '@quill/engine';
import { getMessages } from '@quill/shared';
import { getBuilderMessages } from './builder-messages';
import { CanvasPage, CanvasQuestion } from './canvas-question';
import { OptionsEditor } from './options-editor';
import { QuestionSettings } from './question-settings';
import { GALLERY, stepFromGalleryItem } from './question-types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The editor itself is in English throughout: only the form's language moves.
const bm = getBuilderMessages('en');
const em = getMessages('en').admin.editor;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  document.cookie = 'quill_locale=; max-age=0';
});

async function mount(node: ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
}

const click = async (text: string) => {
  const button = [...document.querySelectorAll<HTMLElement>('button')].find(
    (b) => b.textContent?.trim() === text,
  )!;
  await act(async () => button.click());
};

const item = (type: string) => Object.values(GALLERY).flat().find((i) => i.type === type)!;

const choice: FormStep = {
  key: 'q',
  type: 'multiple_choice',
  question: 'Q',
  options: [{ label: 'Sí', value: 'si' }],
};
const config = (language: FormConfig['language'], extra: Partial<FormConfig> = {}): FormConfig => ({
  version: 1,
  language,
  steps: [choice],
  ...extra,
});
const last = (patch: Partial<FormStep>) => patch.options!.at(-1);

describe.each([
  ['es', 'Opción'],
  ['en', 'Option'],
] as const)('a new option on a form in %s', (language, word) => {
  it('from the gallery', () => {
    for (const type of ['multiple_choice', 'dropdown'] as const) {
      const step = stepFromGalleryItem(item(type), new Set(), language);
      expect(step.options).toEqual([{ label: `${word} 1`, value: 'option_1', points: 0 }]);
    }
    expect(stepFromGalleryItem(item('email'), new Set(), language).options).toBeUndefined();
  });

  it('from Add on the slides canvas', async () => {
    const onUpdate = vi.fn();
    await mount(
      <CanvasQuestion
        config={config(language)}
        step={choice}
        index={0}
        total={1}
        device="desktop"
        onUpdate={onUpdate}
        onOptionLabel={() => {}}
        m={bm}
      />,
    );
    await click(bm.canvas.addOption);
    expect(last(onUpdate.mock.calls[0]![0])).toEqual({ label: `${word} 2`, value: 'option_2', points: 0 });
  });

  it('from Add on the one-page canvas', async () => {
    const onUpdateStep = vi.fn();
    await mount(
      <CanvasPage
        config={config(language, { layout: 'vertical' })}
        selected={0}
        device="desktop"
        onSelect={() => {}}
        onUpdateStep={onUpdateStep}
        onOptionLabel={() => {}}
        m={bm}
      />,
    );
    await click(bm.canvas.addOption);
    expect(last(onUpdateStep.mock.calls[0]![1])).toEqual({ label: `${word} 2`, value: 'option_2', points: 0 });
  });

  const settings = (step: FormStep, onUpdate: (patch: Partial<FormStep>) => void) => (
    <QuestionSettings
      formId="f1"
      step={step}
      index={0}
      steps={[step]}
      language={language}
      scoringEnabled={false}
      onUpdate={onUpdate}
      onOptionLabel={() => {}}
      onOptionValue={() => {}}
      lockedValues={new Set()}
      onDelete={() => {}}
      bm={bm}
      em={em}
      locale="en"
      revealAfter={false}
      onRevealAfterChange={() => {}}
      onRenameKey={() => {}}
      onOpenConnect={() => {}}
    />
  );

  it('from Add in the settings panel', async () => {
    const onUpdate = vi.fn();
    await mount(settings(choice, onUpdate));
    await click(em.options.add);
    expect(last(onUpdate.mock.calls[0]![0])).toEqual({ label: `${word} 2`, value: 'option_2', points: 0 });
  });

  it('from changing a question into a choice', async () => {
    const onUpdate = vi.fn();
    await mount(settings({ key: 'q', type: 'text', question: 'Q' }, onUpdate));
    await click(bm.gallery.items.short.title);
    await click(bm.gallery.items.dropdown.title);
    expect(onUpdate.mock.calls[0]![0].options).toEqual([{ label: `${word} 1`, value: 'option_1', points: 0 }]);
  });
});

describe('a new option on a form with no language of its own (Auto)', () => {
  it.each([
    ['es', 'Opción 2'],
    ['en', 'Option 2'],
  ])('takes the editor language: %s', async (editor, label) => {
    document.cookie = `quill_locale=${editor}`;
    const onChange = vi.fn();
    await mount(
      <OptionsEditor
        options={choice.options!}
        onChange={onChange}
        onLabelChange={() => {}}
        onValueChange={() => {}}
        locked={new Set()}
        m={em.options}
      />,
    );
    await click(em.options.add);
    expect(onChange.mock.calls[0]![0].at(-1)).toMatchObject({ label, value: 'option_2' });
  });
});

it('the Spanish label does not make the value look hand-written', () => {
  expect(isDerivedOptionValue({ label: 'Opción 5', value: 'option_5' })).toBe(true);
});
