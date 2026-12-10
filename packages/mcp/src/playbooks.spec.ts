/**
 * The playbook tools: only published guides, in gallery order, by language
 * and by tab; one guide's body cleaned and capped; NOT_FOUND for a slug that
 * does not exist or is not published yet; and nothing written.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { PLAYBOOK_CATALOG, isPlaybookPublished, type Playbook, type PlaybookCatalog } from '@quill/shared/playbooks';
import type { FormsBackend, McpCaller, PlaybookReaderState } from './backend';
import { CATALOG } from './catalog';
import { bootHarness, errorText, structured, type Harness } from './__tests__/harness';
import { PLAYBOOK_BODY_MAX_CHARS, capBody, playbookMarkdown, playbookTools } from './playbooks';
import { ToolFailure } from './support';
import type { ToolContext, ToolDef } from './tools';

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const DAY = 86_400_000;
const APP = 'https://app.example.test/';

function playbook(over: Partial<Playbook>): Playbook {
  return {
    slug: 'guia',
    locale: 'es',
    category: 'ventas',
    title: 'Guía',
    summary: 'Resumen.',
    publishedAt: NOW - DAY,
    promisedBy: [],
    template: 'Un formulario de leads',
    thumbnailVideo: null,
    thumbnailPoster: null,
    thumbnailMotif: null,
    preview: 'Intro.',
    rest: '## Paso 1\n\nHazlo.',
    ...over,
  };
}

const ES = [
  playbook({ slug: 'nueva', title: 'Nueva', category: 'ads', publishedAt: NOW - DAY }),
  playbook({ slug: 'vieja', title: 'Vieja', category: 'ventas', publishedAt: NOW - 10 * DAY }),
  playbook({ slug: 'solo-es', title: 'Solo español', category: 'ventas', publishedAt: NOW - 5 * DAY }),
  playbook({ slug: 'futura', title: 'Futura', category: 'marketing', publishedAt: NOW + DAY }),
  playbook({
    slug: 'larga',
    title: 'Larga',
    category: 'agentes',
    publishedAt: NOW - 20 * DAY,
    preview: 'Intro​ con <!-- anim: larga/x | alt --> marcador.',
    rest: `${'Una línea de texto de la guía.\n'.repeat(1000)}`,
  }),
];
const EN = [
  playbook({ slug: 'nueva', locale: 'en', title: 'New', category: 'ads', publishedAt: NOW - DAY, template: 'A lead form' }),
  playbook({ slug: 'vieja', locale: 'en', title: 'Old', category: 'ventas', publishedAt: NOW - 10 * DAY }),
  playbook({ slug: 'futura', locale: 'en', title: 'Future', category: 'marketing', publishedAt: NOW + DAY }),
  playbook({ slug: 'larga', locale: 'en', title: 'Long', category: 'agentes', publishedAt: NOW - 20 * DAY }),
];
const catalog: PlaybookCatalog = { es: ES, en: EN };

const [listPlaybooks, getPlaybook] = playbookTools({ now: () => NOW, catalog });

const caller: McpCaller = {
  accountId: 'acc-1',
  workspaceName: 'Acme',
  memberId: 'mem-1',
  role: 'member',
  credentialId: 'mem-1',
  label: 'oauth:person',
  context: null,
};

function ctx(state: PlaybookReaderState | null = { locale: null, opened: [] }, withCaller = true): ToolContext & { calls: number } {
  const out = {
    calls: 0,
    credential: caller,
    caller: withCaller ? caller : null,
    appUrl: APP,
    backend: {} as FormsBackend,
  };
  if (state)
    out.backend = {
      playbookState: async () => {
        out.calls++;
        return state;
      },
    } as unknown as FormsBackend;
  return out;
}

async function run(tool: ToolDef, args: Record<string, unknown>, c: ToolContext = ctx()) {
  return tool.run(tool.input.parse(args) as never, c);
}

type Item = { slug: string; title: string; locale: string; fallback: boolean; url: string | null; read?: boolean; category: string; template: string };

describe('list_playbooks', () => {
  it('lists only the published guides, newest first, with their link in the language asked for', async () => {
    const { data } = await run(listPlaybooks, { locale: 'en' });
    const items = data.playbooks as Item[];
    expect(items.map((p) => p.slug)).toEqual(['nueva', 'solo-es', 'vieja', 'larga']);
    expect(items[0]).toMatchObject({ title: 'New', locale: 'en', fallback: false, template: 'A lead form', url: 'https://app.example.test/admin/playbooks/nueva?lang=en' });
    // Not translated yet: the Spanish one, said so.
    expect(items[1]).toMatchObject({ title: 'Solo español', locale: 'es', fallback: true });
    expect(data.categories).toEqual(['ventas', 'ads', 'agentes']);
  });

  it('defaults to the member language, else Spanish', async () => {
    const en = await run(listPlaybooks, {}, ctx({ locale: 'en', opened: [] }));
    expect(en.data.locale).toBe('en');
    const none = await run(listPlaybooks, {}, ctx({ locale: null, opened: [] }));
    expect(none.data.locale).toBe('es');
    expect((none.data.playbooks as Item[])[0]!.title).toBe('Nueva');
    const noCaller = await run(listPlaybooks, {}, ctx({ locale: 'en', opened: [] }, false));
    expect(noCaller.data.locale).toBe('es');
  });

  it('narrows to one tab, and still reports every tab with a guide', async () => {
    const { data, summary } = await run(listPlaybooks, { category: 'ventas' });
    expect((data.playbooks as Item[]).map((p) => p.slug)).toEqual(['solo-es', 'vieja']);
    expect(data.category).toBe('ventas');
    expect(data.categories).toEqual(['ventas', 'ads', 'agentes']);
    expect(summary).toContain('in ventas');
    const empty = await run(listPlaybooks, { category: 'marketing' });
    expect(empty.data.playbooks).toEqual([]);
  });

  it('says which guides the person read, and says nothing when the host does not know', async () => {
    const { data, summary } = await run(listPlaybooks, {}, ctx({ locale: null, opened: ['vieja', 'futura'] }));
    const read = Object.fromEntries((data.playbooks as Item[]).map((p) => [p.slug, p.read]));
    expect(read).toEqual({ nueva: false, 'solo-es': false, vieja: true, larga: false });
    expect(summary).toContain('3 not read yet');
    const unknown = await run(listPlaybooks, {}, ctx(null));
    for (const p of unknown.data.playbooks as Item[]) expect(p).not.toHaveProperty('read');
  });

  it('refuses a language or tab that does not exist', () => {
    expect(listPlaybooks.input.safeParse({ locale: 'fr' }).success).toBe(false);
    expect(listPlaybooks.input.safeParse({ category: 'otros' }).success).toBe(false);
  });

  it('gives no link without a public address', async () => {
    const { data } = await run(listPlaybooks, {}, { ...ctx(), appUrl: undefined });
    for (const p of data.playbooks as Item[]) expect(p.url).toBeNull();
  });
});

describe('get_playbook', () => {
  it('returns the guide with its body, link and PDF in the language asked for', async () => {
    const { data } = await run(getPlaybook, { slug: 'nueva', locale: 'en' }, ctx({ locale: 'es', opened: ['nueva'] }));
    expect(data).toMatchObject({
      slug: 'nueva',
      title: 'New',
      locale: 'en',
      fallback: false,
      category: 'ads',
      template: 'A lead form',
      read: true,
      url: 'https://app.example.test/admin/playbooks/nueva?lang=en',
      pdf_url: 'https://app.example.test/api/playbooks/nueva/pdf?lang=en',
      body: 'Intro.\n\n## Paso 1\n\nHazlo.',
      truncated: false,
    });
  });

  it('serves the Spanish body and PDF for a guide not translated yet', async () => {
    const { data } = await run(getPlaybook, { slug: 'solo-es', locale: 'en' });
    expect(data).toMatchObject({ locale: 'es', fallback: true, pdf_url: 'https://app.example.test/api/playbooks/solo-es/pdf?lang=es' });
  });

  it('cleans the body and caps it at a line break, saying so', async () => {
    const { data } = await run(getPlaybook, { slug: 'larga', locale: 'es' });
    const body = data.body as string;
    expect(data.truncated).toBe(true);
    expect(body.length).toBeLessThanOrEqual(PLAYBOOK_BODY_MAX_CHARS + 10);
    expect(body.endsWith('[...]')).toBe(true);
    expect(body).not.toContain('<!--');
    expect(body).not.toContain('​');
    expect(body.startsWith('Intro con')).toBe(true);
  });

  it('answers NOT_FOUND for an unknown slug and for one not published yet', async () => {
    for (const slug of ['no-existe', 'futura']) {
      const failure = await run(getPlaybook, { slug }).catch((e: unknown) => e);
      expect(failure, slug).toBeInstanceOf(ToolFailure);
      expect((failure as ToolFailure).code).toBe('NOT_FOUND');
    }
  });

  it('accepts the slug with spaces or capitals', async () => {
    const { data } = await run(getPlaybook, { slug: '  Vieja ' });
    expect(data.slug).toBe('vieja');
  });
});

describe('helpers', () => {
  it('keeps markdown lines and tables while dropping comments and invisible characters', () => {
    expect(playbookMarkdown('| a | b |\r\n|---|---|\n\n\n\nx‮ <!-- img: s/n | alt -->y')).toBe('| a | b |\n|---|---|\n\nx  y');
  });

  it('caps at the limit when there is no line break near it', () => {
    expect(capBody('abc', 10)).toEqual({ body: 'abc', truncated: false });
    expect(capBody('x'.repeat(20), 10)).toEqual({ body: `${'x'.repeat(10)}\n\n[...]`, truncated: true });
  });
});

describe('the catalog', () => {
  const byName = new Map(CATALOG.map((t) => [t.name, t]));

  it('registers both tools as read only, any member, no writes, workspace optional', () => {
    for (const name of ['list_playbooks', 'get_playbook']) {
      const t = byName.get(name)!;
      expect(t, name).toBeDefined();
      expect(t.write).toBe(false);
      expect(t.workspace).toBe('optional');
      expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
      expect(t.description).not.toMatch(/Owners and admins only/);
      expect(Object.keys(t.input.shape)).toContain('workspace_id');
    }
  });
});

describe('over MCP, on the real catalog', () => {
  const open: Harness[] = [];
  afterAll(async () => {
    await Promise.all(open.map((h) => h.close()));
  });

  it('lists the published guides of the gallery and reads one, as any member, without writing', async () => {
    const h = await bootHarness({ appUrl: 'https://app.example.test', backend: { playbookState: async () => ({ locale: 'en', opened: [] }) } });
    open.push(h);
    const c = await h.connect(h.key('member'));
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['list_playbooks', 'get_playbook']));

    const published = PLAYBOOK_CATALOG.es.filter((p) => isPlaybookPublished(p, Date.now()));
    const list = structured<{ locale: string; playbooks: Item[] }>(await c.callTool({ name: 'list_playbooks', arguments: {} }));
    expect(list.locale).toBe('en');
    expect(list.playbooks.map((p) => p.slug)).toEqual(published.map((p) => p.slug));

    const first = published[0]!;
    const one = structured<{ slug: string; body: string }>(await c.callTool({ name: 'get_playbook', arguments: { slug: first.slug } }));
    expect(one.slug).toBe(first.slug);
    expect(one.body.length).toBeGreaterThan(100);

    expect(errorText(await c.callTool({ name: 'get_playbook', arguments: { slug: 'no-such-guide' } }))).toMatch(/^NOT_FOUND:/);
    expect(h.calls.map((x) => x.method).filter((m) => m !== 'playbookState')).toEqual([]);
  });
});
