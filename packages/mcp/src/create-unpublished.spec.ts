/**
 * create_form with `publish: false`: the form is born unpublished, so an agent
 * can show it to the user before anyone can answer it, then publish_form it.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { bootHarness, form, structured, type Harness, type HarnessOptions } from './__tests__/harness';
import { TOOLS } from './tools';

const open: Harness[] = [];
afterAll(async () => {
  await Promise.all(open.map((h) => h.close()));
});

async function client(opts: HarnessOptions = {}) {
  const h = await bootHarness(opts);
  open.push(h);
  return { h, c: await h.connect(h.key('owner')) };
}

const text = (result: unknown): string => (result as { content: Array<{ text: string }> }).content[0]!.text;
const step = (key: string) => ({ key, type: 'text', question: `${key}?` });
const config = (steps: unknown[]) => ({ version: 1, steps });
const byName = Object.fromEntries(TOOLS.map((t) => [t.name, t]));

/** What the host answers for a form created unpublished: an empty live config and the draft. */
const unpublished = form({
  id: 'form-new',
  name: 'Encuesta',
  config: config([]),
  hasDraft: true,
  draftConfig: config([step('a'), step('b')]),
});

describe('create_form publish: false', () => {
  it('passes publish: false to the host and says the form is not live', async () => {
    const { h, c } = await client({ backend: { createForm: async () => unpublished } });
    const result = await c.callTool({
      name: 'create_form',
      arguments: { name: 'Encuesta', config: config([step('a'), step('b')]), publish: false },
    });
    const call = h.calls.find((x) => x.method === 'createForm')!;
    expect(call.args[0]).toMatchObject({ name: 'Encuesta', publish: false });
    const out = structured<{ form: { is_live: boolean; has_unpublished_draft: boolean; live_step_count: number } }>(result);
    expect(out.form).toMatchObject({ is_live: false, has_unpublished_draft: true, live_step_count: 0 });
    expect(text(result)).toContain('unpublished');
    expect(text(result)).toContain('publish_form');
    expect(text(result)).not.toContain('It is live now');
    expect(text(result)).not.toContain('Public link');
  });

  it('leaves publish out for the host when the agent leaves it out, or sends true', async () => {
    for (const publish of [undefined, true]) {
      const { h, c } = await client({ backend: { createForm: async () => form({ config: config([step('a')]) }) } });
      const result = await c.callTool({
        name: 'create_form',
        arguments: { name: 'Live', config: config([step('a')]), ...(publish === undefined ? {} : { publish }) },
      });
      const call = h.calls.find((x) => x.method === 'createForm')!;
      expect(call.args[0]).not.toHaveProperty('publish');
      expect(text(result)).toContain('It is live now');
    }
  });

  it('reports filled branding from the draft, where the config went', async () => {
    const withBrand = form({
      ...unpublished,
      draftConfig: { ...config([step('a')]), branding: { primaryColor: '#3DDC84' } },
    });
    const { c } = await client({ backend: { createForm: async () => withBrand } });
    const result = await c.callTool({
      name: 'create_form',
      arguments: { name: 'Encuesta', config: config([step('a')]), publish: false },
    });
    expect(text(result)).toContain('dForms filled config.branding');
  });

  it('documents the review flow in its description and input', () => {
    const tool = byName.create_form!;
    expect(tool.description).toContain('publish: false');
    expect(tool.description).toContain('publish_form');
  });
});

describe('discard_draft on a form never published', () => {
  it('says the form is left empty and unpublished, and that delete_form removes it', async () => {
    const empty = form({ ...unpublished, hasDraft: false, draftConfig: null });
    const { c } = await client({ backend: { getForm: async () => unpublished, discardDraft: async () => empty } });
    const result = await c.callTool({ name: 'discard_draft', arguments: { form_id: 'form-new' } });
    expect(structured<{ discarded: boolean }>(result).discarded).toBe(true);
    expect(text(result)).toContain('never published');
    expect(text(result)).toContain('delete_form');
    expect(text(result)).not.toContain('back to its live version');
  });
});
