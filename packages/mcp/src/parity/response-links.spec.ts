import { afterEach, describe, expect, it } from 'vitest';
import { NOW, bootHarness, structured, type Harness, type HarnessOptions } from '../__tests__/harness';
import { GUIDE_RULES } from '../guide/guide';

/**
 * The lasting link to a response: `admin_url` opens it in the dashboard's
 * Submissions, with the response open in the panel. A file link from
 * get_response_file dies within minutes; this one does not, so an agent can
 * hand it to a person and it still opens the response later.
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

  it('get_response_file adds the lasting link next to the short-lived one, and says which is which', async () => {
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
    expect(summary).toContain(`The response stays at ${LINK}`);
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
    expect((file as { content: Array<{ text: string }> }).content[0]!.text).not.toContain('stays at');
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
});
