import { afterAll, describe, expect, it } from 'vitest';
import { BackendError, type FormListItem } from './backend';
import { NOW, bootHarness, errorText, form, formsAnalytics, structured, type Harness, type HarnessOptions } from './__tests__/harness';

/**
 * Reading many forms in one call: list_forms with response counts and its
 * ranking sort, and get_form_analytics / get_form_summary over form_ids, a
 * folder or the whole workspace. The one-form answers stay exactly as they
 * were (tools.spec.ts and parity.spec.ts pin them).
 */

const open: Harness[] = [];
afterAll(async () => {
  await Promise.all(open.map((h) => h.close()));
});

async function client(opts: HarnessOptions = {}) {
  const h = await bootHarness(opts);
  open.push(h);
  return { h, c: await h.connect(h.key('owner')) };
}

const counted = (id: string, name: string, total: number, inRange: number | null): FormListItem => ({
  ...form({ id, name, slug: id }),
  responses: {
    total,
    completed: total,
    partial: 0,
    lastAt: total ? NOW : null,
    inRange: inRange == null ? null : { total: inRange, completed: inRange, partial: 0 },
  },
});

describe('list_forms with response counts', () => {
  it('asks for nothing more by default, and answers the forms exactly as before (no responses field)', async () => {
    const { c, h } = await client();
    const out = structured<{ forms: Array<Record<string, unknown>> }>(await c.callTool({ name: 'list_forms', arguments: {} }));
    expect(out.forms[0]).not.toHaveProperty('responses');
    const call = h.calls.find((x) => x.method === 'listForms')!;
    expect(call.args).toEqual([]);
  });

  it('passes the window and the ranking sort through, and returns the counts of every form', async () => {
    const listed = [counted('f-top', 'Top', 40, 12), counted('f-mid', 'Mid', 90, 3), counted('f-none', 'None', 0, 0)];
    const { c, h } = await client({ backend: { listForms: async () => listed } });
    const result = await c.callTool({
      name: 'list_forms',
      arguments: { sort: 'responses', from: '2026-10-12', to: '2026-10-18', time_zone: 'America/Bogota', limit: 2 },
    });
    const out = structured<{
      forms: Array<{ id: string; responses: { total: number; in_window: { total: number } | null; last_response_at: string | null } }>;
      total: number;
      next_offset: number | null;
    }>(result);
    expect(h.calls.find((x) => x.method === 'listForms')!.args).toEqual([
      { counts: true, from: '2026-10-12', to: '2026-10-18', timeZone: 'America/Bogota', sort: 'responses' },
    ]);
    // The backend's order is the ranking; the tool pages it.
    expect(out.forms.map((f) => f.id)).toEqual(['f-top', 'f-mid']);
    expect(out.forms[0]!.responses).toEqual({
      total: 40,
      completed: 40,
      partial: 0,
      last_response_at: new Date(NOW).toISOString(),
      in_window: { total: 12, completed: 12, partial: 0 },
    });
    expect(out.total).toBe(3);
    expect(out.next_offset).toBe(2);
    const text = (result.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('most responses in the window first');
    expect(text).toContain('15 responses in the window across these 3 forms; 2 of them have at least one');
  });

  it('turns counts on with counts: true alone, without a window', async () => {
    const { c, h } = await client({ backend: { listForms: async () => [counted('f-1', 'One', 2, null)] } });
    const out = structured<{ forms: Array<{ responses: { in_window: unknown } }> }>(
      await c.callTool({ name: 'list_forms', arguments: { counts: true } }),
    );
    expect(h.calls.find((x) => x.method === 'listForms')!.args).toEqual([{ counts: true }]);
    expect(out.forms[0]!.responses.in_window).toBeNull();
  });

  it('refuses a window it cannot read instead of counting everything', async () => {
    const { c, h } = await client();
    const text = errorText(await c.callTool({ name: 'list_forms', arguments: { sort: 'responses', from: 'last week' } }));
    expect(text).toContain('VALIDATION_FAILED');
    expect(h.calls.some((x) => x.method === 'listForms')).toBe(false);
  });

  it('ranks a big workspace: the first page is the top, the totals cover every form, and 200 lists them all', async () => {
    const many = Array.from({ length: 230 }, (_, i) => counted(`f-${i}`, `Form ${i}`, 230 - i, null));
    const { c } = await client({ backend: { listForms: async () => many } });
    const ranked = await c.callTool({ name: 'list_forms', arguments: { sort: 'responses', limit: 10 } });
    const top = structured<{ forms: Array<{ id: string }>; total: number; next_offset: number | null }>(ranked);
    expect(top.forms.map((f) => f.id)).toEqual(many.slice(0, 10).map((f) => f.id));
    expect(top.total).toBe(230);
    const text = (ranked.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain(`${(230 * 231) / 2} responses across these 230 forms`);
    expect(text).toContain('220 more not shown: call again with offset 10.');
    const all = structured<{ forms: unknown[]; next_offset: number | null }>(
      await c.callTool({ name: 'list_forms', arguments: { sort: 'responses', limit: 200 } }),
    );
    expect(all.forms).toHaveLength(200);
    // The default page is unchanged, and so is the plain summary text.
    const plainResult = await c.callTool({ name: 'list_forms', arguments: {} });
    expect(structured<{ forms: unknown[] }>(plainResult).forms).toHaveLength(50);
    expect((plainResult.content as Array<{ text: string }>)[0]!.text).not.toContain('more not shown');
  });

  it('echoes the window it counted in', async () => {
    const { c } = await client({ backend: { listForms: async () => [counted('f-1', 'One', 2, 1)] } });
    const out = structured<{ window?: unknown }>(await c.callTool({ name: 'list_forms', arguments: { from: '2026-10-12' } }));
    expect(out.window).toEqual({ from: '2026-10-12', to: null, time_zone: null });
    const none = structured<{ window?: unknown }>(await c.callTool({ name: 'list_forms', arguments: { counts: true } }));
    expect(none.window).toBeUndefined();
  });

  it('tells a model to rank in one call', async () => {
    const { c } = await client();
    const { tools } = await c.listTools();
    const list = tools.find((t) => t.name === 'list_forms')!;
    expect(list.description).toMatch(/sort: "responses" ranks every form of the workspace by responses in ONE call/);
    expect(Object.keys((list.inputSchema as { properties: object }).properties)).toEqual(
      expect.arrayContaining(['counts', 'from', 'to', 'time_zone', 'sort']),
    );
  });
});

describe('get_form_analytics over several forms', () => {
  it('keeps one form_id on the one-form backend call and output', async () => {
    const { c, h } = await client();
    const out = structured<Record<string, unknown>>(await c.callTool({ name: 'get_form_analytics', arguments: { form_id: 'form-1' } }));
    expect(out.form_id).toBe('form-1');
    expect(out).not.toHaveProperty('forms');
    expect(out).not.toHaveProperty('totals');
    expect(h.calls.map((x) => x.method)).toEqual(['formAnalytics']);
  });

  it('reads form_ids in one call, deduplicated, with a row per form and the totals', async () => {
    const { c, h } = await client();
    const result = await c.callTool({ name: 'get_form_analytics', arguments: { form_ids: ['form-1', 'form-2', 'form-1'], from: '2026-10-01' } });
    const out = structured<{
      scope: { kind: string; form_ids: string[] };
      forms: Array<{ form_id: string; completion_rate: number | null; submissions: number }>;
      totals: { forms: number; submissions: number; completion_rate: number | null };
      definitions: Record<string, string>;
      next_offset: number | null;
      warnings?: string[];
    }>(result);
    expect(h.calls.map((x) => x.method)).toEqual(['formsAnalytics']);
    expect(h.calls[0]!.args).toEqual([{ formIds: ['form-1', 'form-2'], limit: 100, offset: 0, from: '2026-10-01' }]);
    expect(out.scope).toEqual({ kind: 'forms', form_ids: ['form-1', 'form-2'] });
    expect(out.forms.map((f) => f.form_id)).toEqual(['form-1', 'form-2']);
    // Null stays null on a row: nobody started.
    expect(out.forms[1]!.completion_rate).toBeNull();
    expect(out.totals).toMatchObject({ forms: 2, submissions: 4, completion_rate: 80 });
    expect(out.definitions.totals).toMatch(/summed submissions \/ summed starts/);
    expect(out.next_offset).toBeNull();
    // More submissions than starts on a row is called out.
    expect(out.warnings?.join(' ')).toContain('"Quiz"');
    expect((result.content as Array<{ text: string }>)[0]!.text).toContain('2 forms: 14 views, 5 starts, 4 submissions, completion rate 80% in total');
  });

  it('reads a folder, and the whole workspace when no scope is named', async () => {
    const { c, h } = await client();
    structured(await c.callTool({ name: 'get_form_analytics', arguments: { folder_id: 'folder-1', limit: 1 } }));
    const whole = structured<{ scope: { kind: string }; next_offset: number | null }>(
      await c.callTool({ name: 'get_form_analytics', arguments: { limit: 1 } }),
    );
    expect(h.calls.map((x) => x.args[0])).toEqual([
      { folderId: 'folder-1', limit: 1, offset: 0 },
      { limit: 1, offset: 0 },
    ]);
    expect(whole.scope).toEqual({ kind: 'workspace' });
    expect(whole.next_offset).toBe(1);
  });

  it('says which ids are not forms of the workspace, without telling another workspace from none', async () => {
    const { c } = await client({ backend: { formsAnalytics: async (_c, q) => formsAnalytics(q.limit, q.offset, { missing: ['form-x'] }) } });
    const out = structured<{ missing_form_ids: string[]; warnings: string[] }>(
      await c.callTool({ name: 'get_form_analytics', arguments: { form_ids: ['form-1', 'form-x'] } }),
    );
    expect(out.missing_form_ids).toEqual(['form-x']);
    expect(out.warnings.join(' ')).toContain('not forms of this workspace');
  });

  it('answers NOT_FOUND for a folder outside the workspace', async () => {
    const { c } = await client({
      backend: {
        formsAnalytics: async () => {
          throw new BackendError(404, 'NOT_FOUND', 'Not found.');
        },
      },
    });
    const text = errorText(await c.callTool({ name: 'get_form_analytics', arguments: { folder_id: 'other' } }));
    expect(text).toContain('Folder not found in this workspace');
  });

  it('refuses two scopes at once, daily points across forms, and more than 100 ids', async () => {
    const { c, h } = await client();
    expect(errorText(await c.callTool({ name: 'get_form_analytics', arguments: { form_id: 'form-1', folder_id: 'folder-1' } }))).toContain(
      'Send only one of form_id, form_ids or folder_id',
    );
    expect(errorText(await c.callTool({ name: 'get_form_analytics', arguments: { form_ids: ['form-1'], include_daily: true } }))).toContain(
      'include_daily works with form_id only',
    );
    const ids = Array.from({ length: 101 }, (_, i) => `f-${i}`);
    expect((await c.callTool({ name: 'get_form_analytics', arguments: { form_ids: ids } })).isError).toBe(true);
    expect(h.calls).toEqual([]);
  });
});

describe('get_form_summary over several forms', () => {
  it('keeps one form_id exactly as before', async () => {
    const { c, h } = await client();
    const out = structured<Record<string, unknown>>(await c.callTool({ name: 'get_form_summary', arguments: { form_id: 'form-1' } }));
    expect(Object.keys(out).sort()).toEqual(['form_id', 'questions', 'total', 'workspace']);
    expect(h.calls.map((x) => x.method)).toEqual(['formSummary']);
  });

  it('answers per form, never merging questions, cut to max_questions and max_options and saying so', async () => {
    const { c, h } = await client();
    const result = await c.callTool({
      name: 'get_form_summary',
      arguments: { form_ids: ['form-1', 'form-2', 'form-zz'], status: 'completed', max_questions: 1, max_options: 2 },
    });
    const out = structured<{
      forms: Array<{
        form_id: string;
        questions: Array<{ step_key: string; options: unknown[]; options_cut: number }>;
        questions_cut: number;
        other_questions: number;
      }>;
      totals: { total: number };
      missing_form_ids: string[];
    }>(result);
    expect(h.calls[0]!.args).toEqual([{ formIds: ['form-1', 'form-2', 'form-zz'], limit: 10, offset: 0, status: 'completed' }]);
    expect(out.forms.map((f) => f.form_id)).toEqual(['form-1', 'form-2']);
    expect(out.forms[0]!.questions).toHaveLength(1);
    expect(out.forms[0]!.questions[0]!.options).toHaveLength(2);
    expect(out.forms[0]!.questions[0]!.options_cut).toBe(2);
    expect(out.forms[0]!.questions_cut).toBe(1);
    expect(out.forms[0]!.other_questions).toBe(2);
    // A form with no responses is still listed, at zero.
    expect(out.forms[1]).toMatchObject({ form_id: 'form-2', questions: [], questions_cut: 0 });
    expect(out.missing_form_ids).toEqual(['form-zz']);
    const text = (result.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('were cut to max_questions and max_options');
    expect(text).toContain('form-zz');
  });

  it('reads a folder or the whole workspace, and an empty folder is an empty list', async () => {
    const { c } = await client({
      backend: {
        formsSummary: async (_c, q) => ({
          forms: [],
          totals: { forms: 0, total: 0, completed: 0, partial: 0 },
          missing: [],
          total: 0,
          limit: q.limit,
          offset: q.offset,
        }),
      },
    });
    const empty = structured<{ forms: unknown[]; totals: { forms: number }; next_offset: number | null }>(
      await c.callTool({ name: 'get_form_summary', arguments: { folder_id: 'folder-empty' } }),
    );
    expect(empty).toMatchObject({ forms: [], totals: { forms: 0 }, next_offset: null });
  });

  it('answers NOT_FOUND for a folder outside the workspace', async () => {
    const { c } = await client();
    expect(errorText(await c.callTool({ name: 'get_form_summary', arguments: { folder_id: 'nope' } }))).toContain('Folder not found');
  });

  it('refuses a window it cannot read, and echoes the window it read', async () => {
    const { c, h } = await client();
    const text = errorText(await c.callTool({ name: 'get_form_summary', arguments: { folder_id: 'folder-1', from: 'last week' } }));
    expect(text).toContain('VALIDATION_FAILED');
    expect(h.calls).toEqual([]);
    const out = structured<{ range: unknown }>(
      await c.callTool({ name: 'get_form_summary', arguments: { folder_id: 'folder-1', from: '2026-10-12' } }),
    );
    expect(out.range).toEqual({ from: '2026-10-12', to: null });
  });

  it('refuses a blank folder_id instead of reading the whole workspace', async () => {
    const { c, h } = await client();
    for (const name of ['get_form_summary', 'get_form_analytics']) {
      expect(errorText(await c.callTool({ name, arguments: { folder_id: '   ' } }))).toMatch(/folder_id|VALIDATION|too_small|>=1/i);
      // A comma would split one id into two once it reaches the REST list.
      expect(errorText(await c.callTool({ name, arguments: { form_ids: ['a,b'] } }))).toMatch(/comma/i);
    }
    expect(h.calls).toEqual([]);
  });

  it('refuses the filters that need one form’s questions', async () => {
    const { c, h } = await client();
    for (const extra of [{ answers: { plan: ['a'] } }, { search: 'acme' }, { score_min: 3 }]) {
      const text = errorText(await c.callTool({ name: 'get_form_summary', arguments: { folder_id: 'folder-1', ...extra } }));
      expect(text).toContain('works with form_id only');
    }
    expect(h.calls).toEqual([]);
  });
});
