import { afterEach, describe, expect, it } from 'vitest';
import { NOW, bootHarness, structured, type Harness, type HarnessOptions } from '../__tests__/harness';
import { GUIDE_RULES } from '../guide/guide';

/**
 * The link to a response in the dashboard: `admin_url` is its form's
 * Submissions with `?response=`. A file link from get_response_file dies
 * within minutes; this one is not signed, but the page opens the panel only
 * for a response on its first page (the 25 newest, unfiltered) and drops the
 * parameter for any other. So the text the model reads never promises that
 * the link opens the response for good.
 */

const APP = 'https://forms.example.test';
const LINK = `${APP}/admin/forms/form-1/submissions?response=resp-1`;

let h: Harness | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

async function connect(appUrl?: string, backend: HarnessOptions['backend'] = {}) {
  h = await bootHarness({ ...(appUrl !== undefined ? { appUrl } : {}), backend });
  return h.connect(h.key('member'));
}

const listed = {
  listResponses: async () => ({
    items: [
      { id: 'resp-1', completedAt: NOW, startedAt: NOW - 60_000, partialAt: null, score: 3, answers: [] },
      { id: 'resp 2/b?c', completedAt: null, startedAt: NOW, partialAt: NOW, score: null, answers: [] },
    ],
    total: 2,
    limit: 20,
    offset: 0,
  }),
};

describe('admin_url on a response', () => {
  it('get_response carries the Submissions link with the response open, on the trimmed public address', async () => {
    const c = await connect(`${APP}/`);
    const r = structured<{ admin_url: string | null }>(
      await c.callTool({ name: 'get_response', arguments: { form_id: 'form-1', response_id: 'resp-1' } }),
    );
    expect(r.admin_url).toBe(LINK);
  });

  it('list_responses gives every row its own link, each id encoded', async () => {
    const c = await connect(APP, listed);
    const out = structured<{ responses: Array<{ id: string; admin_url: string | null }> }>(
      await c.callTool({ name: 'list_responses', arguments: { form_id: 'form-1' } }),
    );
    expect(out.responses.map((r) => r.admin_url)).toEqual([LINK, `${APP}/admin/forms/form-1/submissions?response=resp%202%2Fb%3Fc`]);
  });

  it('get_response_file adds the dashboard link next to the short-lived one, and says which is which', async () => {
    const c = await connect(APP);
    const result = await c.callTool({
      name: 'get_response_file',
      arguments: { form_id: 'form-1', response_id: 'resp-1', step_key: 'cv' },
    });
    const out = structured<{ url: string; admin_url: string | null; name: string }>(result);
    expect(out.url).toBe('https://files.example.test/cv.pdf?sig=x');
    expect(out.admin_url).toBe(LINK);
    const summary = (result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(summary).toContain('"cv.pdf" (1200 bytes)');
    expect(summary).toContain('expires within minutes');
    expect(summary).toContain(`The response is in the dashboard at ${LINK}`);
  });

  it('is null on a deployment with no public address, rather than a guessed link', async () => {
    const c = await connect(undefined, listed);
    const one = structured<{ admin_url: string | null }>(
      await c.callTool({ name: 'get_response', arguments: { form_id: 'form-1', response_id: 'resp-1' } }),
    );
    expect(one.admin_url).toBeNull();
    const page = structured<{ responses: Array<{ admin_url: string | null }> }>(
      await c.callTool({ name: 'list_responses', arguments: { form_id: 'form-1' } }),
    );
    expect(page.responses.every((r) => r.admin_url === null)).toBe(true);
    const file = await c.callTool({ name: 'get_response_file', arguments: { form_id: 'form-1', response_id: 'resp-1', step_key: 'cv' } });
    expect(structured<{ admin_url: string | null }>(file).admin_url).toBeNull();
    expect((file as { content: Array<{ text: string }> }).content[0]!.text).not.toContain('in the dashboard at');
  });

  it('is declared in the output schema of the three tools and explained to the model', async () => {
    const c = await connect(APP);
    const { tools } = await c.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const name of ['get_response', 'list_responses', 'get_response_file']) {
      expect(JSON.stringify(byName.get(name)!.outputSchema), name).toContain('admin_url');
    }
    expect(byName.get('get_response_file')!.description).toMatch(/admin_url/);
    expect(GUIDE_RULES.join(' ')).toMatch(/admin_url .*opens that response/);
  });

  it('never promises the link opens the response for good: only while it is among the 25 newest', async () => {
    const c = await connect(APP);
    const { tools } = await c.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    const texts = [
      ...['get_response', 'list_responses', 'get_response_file'].map((name) => {
        const t = byName.get(name)!;
        return `${t.description} ${JSON.stringify(t.outputSchema)}`;
      }),
      GUIDE_RULES.join(' '),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(/does not expire|keeps working|lasting|for good/i);
    }
    // The field itself, and the guide, say where it stops opening the response.
    for (const name of ['get_response', 'list_responses', 'get_response_file']) {
      expect(JSON.stringify(byName.get(name)!.outputSchema), name).toMatch(/25 newest/);
    }
    expect(GUIDE_RULES.join(' ')).toMatch(/admin_url[^.]*25 newest/);
  });
});
