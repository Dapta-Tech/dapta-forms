/**
 * Pagination that survives the last row on the page being deleted.
 *
 * `?offset=` is user-controlled and outlives the rows it pointed at. Delete the
 * only submission on page 2 (total 26 → 25) and the browser is still sitting on
 * `offset=25`: the API answers with an empty `items` and an authoritative
 * `total` of 25, which is NOT the empty-state the page checks for. The table
 * then rendered a header with no rows under the count "26–25 of 25" — a range
 * that cannot exist — with Next disabled because `offset + limit >= total` and
 * Prev the only way out. The same happens on any stale or hand-typed offset.
 *
 * The fix reads `total` (authoritative, computed before pagination) and sends
 * the browser to the last page that still has rows, so the filter survives the
 * hop. These tests pin the redirect target, the preserved status filter, and —
 * just as importantly — that a valid offset is left completely alone.
 *
 * Two oracles carry the weight. Every case asserts the exact query the page
 * asked the API (form, status, limit, offset), because the right answer to the
 * wrong question is not a passing page. And every redirect is re-entered, so
 * the target is proven to be a place that renders rather than one that
 * redirects again.
 */
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { Suspense, type ReactElement } from 'react';
import type { SubmissionsPage as SubmissionsPageData } from '@quill/types';

const getForm = vi.fn();
const listSubmissions = vi.fn();
const getSubmission = vi.fn();
const me = vi.fn();
const getSubmissionFacets = vi.fn(async () => ({ total: 0, completed: 0, partial: 0, choices: {} }));

vi.mock('@/lib/admin-api', () => ({
  adminApi: {
    getForm: (...a: unknown[]) => getForm(...a),
    listSubmissions: (...a: unknown[]) => listSubmissions(...a),
    getSubmission: (...a: unknown[]) => getSubmission(...a),
    me: (...a: unknown[]) => me(...a),
    getSubmissionFacets: (...a: unknown[]) => getSubmissionFacets(...(a as [])),
  },
  isAdminRole: (role: string) => role === 'owner' || role === 'admin',
  // Declared in the factory: `vi.mock` is hoisted above every top-level binding,
  // and the page imports this one eagerly.
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

vi.mock('@/lib/locale', () => ({ getLocale: async () => 'en' }));

/** Next's `redirect` throws to abort the render; the mock keeps that contract. */
const REDIRECT = 'NEXT_REDIRECT';
const redirect = vi.fn((url: string) => {
  const e = new Error(REDIRECT) as Error & { url: string };
  e.url = url;
  throw e;
});

vi.mock('next/navigation', () => ({
  redirect: (url: string) => redirect(url),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  // Imported by the client-side status filter that this page renders.
  useRouter: () => ({ push: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));

import SubmissionsRoute from './page';
import { PRIVATE } from '@/lib/replay-privacy';

const FORM_ID = 'form_1';
const PAGE_SIZE = 25;

type AnyElement = ReactElement<{ children?: unknown }>;

const isElement = (v: unknown): v is AnyElement =>
  typeof v === 'object' && v !== null && 'type' in v && 'props' in v;

/** First element in the tree that satisfies `match`, depth-first. */
function find(node: unknown, match: (el: AnyElement) => boolean): AnyElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = find(child, match);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isElement(node)) return undefined;
  if (match(node)) return node;
  // The children, then the slots the page hands elements down through: the
  // header's actions (the export) and the view switch given to the table.
  const p = (node.props ?? {}) as { children?: unknown; actions?: unknown; viewTabs?: unknown };
  return find(p.children, match) ?? find(p.actions, match) ?? find(p.viewTabs, match);
}

/** Every string/number leaf in the tree, joined — what a reader would see. */
function textOf(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  // The pager rides into the viewer as a prop (it moves into the full-screen
  // sheet with the table), and a column heading takes its question as `text`,
  // so both are read alongside the children.
  if (isElement(node)) {
    const p = node.props as { children?: unknown; pager?: unknown; text?: unknown };
    return [textOf(p.children), textOf(p.pager), textOf(p.text)].join(' ');
  }
  return '';
}

const submission = (id: string) => ({
  id,
  score: 0,
  data: {},
  startedAt: '2024-05-01T10:00:00.000Z',
  partialAt: null,
  completedAt: '2024-05-01T10:05:00.000Z',
});

/** One submissions query as the page actually issued it. No status is every response. */
type Query = { formId: string; status: string | undefined; limit: number; offset: number };

/**
 * Every submissions query issued so far in the current test, in order.
 *
 * Asserting the ANSWER alone cannot see a page that asks the wrong question —
 * a dropped filter, a different page size, or an offset the clamp invented
 * rather than derived. Mocks are cleared per test, so across a redirect and the
 * visit that follows it this list is the whole conversation with the API.
 */
function queriesSoFar(): Query[] {
  return listSubmissions.mock.calls.map(([formId, q]) => ({
    formId,
    status: q?.status,
    limit: q?.limit,
    offset: q?.offset,
  }));
}

/** The form ids the page looked up, in order — one per visit. */
const formLookupsSoFar = (): unknown[] => getForm.mock.calls.map(([id]) => id);

const query = (over: Partial<Query> = {}): Query => ({
  formId: FORM_ID,
  status: undefined,
  limit: PAGE_SIZE,
  offset: 0,
  ...over,
});

/**
 * Run the page for one URL and one API answer, and report what the reader gets:
 * either a redirect target, or the text the table rendered.
 *
 * The data fetch lives in the page's suspended child so the shell can stream, so
 * that child is what has to be invoked — it is the component that learns `total`
 * and therefore the only one that can react to it.
 */
async function visit(opts: {
  status?: 'completed' | 'partial';
  offset: number;
  total: number;
  items?: number;
  /** `?size=` as typed in the address bar. */
  size?: string;
}): Promise<{
  tree?: unknown;
  redirectedTo: string | null;
  text: string;
  queries: Query[];
  formLookups: unknown[];
}> {
  const limit = [25, 50, 100].includes(Number(opts.size)) ? Number(opts.size) : PAGE_SIZE;
  const items = opts.items ?? Math.max(0, Math.min(limit, opts.total - opts.offset));
  const page: SubmissionsPageData = {
    items: Array.from({ length: items }, (_, i) => submission(`s${opts.offset + i}`)),
    total: opts.total,
    limit,
    offset: opts.offset,
  } as unknown as SubmissionsPageData;

  getForm.mockResolvedValue({ id: FORM_ID, config: { version: 1, steps: [] } });
  listSubmissions.mockResolvedValue(page);
  me.mockResolvedValue({ accountId: 'acc-1', role: 'owner', timezone: 'America/Bogota' });

  const shell = await SubmissionsRoute({
    params: Promise.resolve({ id: FORM_ID }),
    searchParams: Promise.resolve({
      ...(opts.status ? { status: opts.status } : {}),
      ...(opts.size ? { size: opts.size } : {}),
      offset: String(opts.offset),
    }),
  });

  const boundary = find(shell, (el) => el.type === Suspense);
  const data = boundary?.props?.children as AnyElement | undefined;
  if (!data || typeof data.type !== 'function') throw new Error('suspended data child not found');

  try {
    const tree = await (data.type as (p: unknown) => Promise<unknown>)(data.props);
    return {
      tree,
      redirectedTo: null,
      text: textOf(tree),
      queries: queriesSoFar(),
      formLookups: formLookupsSoFar(),
    };
  } catch (e) {
    if (e instanceof Error && e.message === REDIRECT) {
      return {
        redirectedTo: (e as Error & { url: string }).url,
        text: '',
        queries: queriesSoFar(),
        formLookups: formLookupsSoFar(),
      };
    }
    throw e;
  }
}

/**
 * Follow a redirect the way a browser would: read the target's own query string
 * and ask for exactly that, against the same unchanged data.
 *
 * A redirect target is only correct if it is somewhere to LAND. Asserting the
 * URL string proves the page computed one; re-entering it proves the page
 * accepts it — that the clamp did not hand back another offset past the end and
 * start a loop, and that the filter it wrote survives being read back.
 */
async function reenter(url: string, total: number) {
  const target = new URL(url, 'https://forms.example.test');
  expect(target.pathname).toBe(`/admin/forms/${FORM_ID}/submissions`);

  const status = target.searchParams.get('status');
  if (status !== null && status !== 'completed' && status !== 'partial') {
    throw new Error(`redirect wrote an unusable status: ${status}`);
  }
  const size = target.searchParams.get('size');
  return visit({
    ...(status ? { status } : {}),
    ...(size ? { size } : {}),
    offset: Number(target.searchParams.get('offset') ?? 0),
    total,
  });
}

describe('submissions pagination — offset past the last row', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sends the browser to the last page with rows after the only row on page 2 is deleted', async () => {
    // 26 → 25 with the browser still on `offset=25`: page 2 no longer exists.
    const { redirectedTo, text, queries, formLookups } = await visit({ offset: 25, total: 25 });

    // Nothing renders on the way out, so "26–25 of 25" never reaches a reader.
    expect(text).toBe('');
    expect(redirectedTo).toBe(`/admin/forms/${FORM_ID}/submissions`);
    // The clamp reacted to the answer to THIS question, asked for THIS form.
    expect(queries).toEqual([query({ offset: 25 })]);
    expect(formLookups).toEqual([FORM_ID]);

    const back = await reenter(redirectedTo!, 25);
    expect(back.redirectedTo).toBeNull();
    expect(back.text).toContain('1–25 of 25');
    expect(back.queries).toEqual([query({ offset: 25 }), query({ offset: 0 })]);
    expect(back.formLookups).toEqual([FORM_ID, FORM_ID]);
  });

  it('keeps the status filter across the clamp', async () => {
    const { redirectedTo, queries } = await visit({ status: 'completed', offset: 25, total: 25 });

    expect(redirectedTo).toBe(`/admin/forms/${FORM_ID}/submissions?status=completed`);
    expect(queries).toEqual([query({ status: 'completed', offset: 25 })]);

    // The filter has to survive the hop in the QUERY, not just in the URL.
    const back = await reenter(redirectedTo!, 25);
    expect(back.redirectedTo).toBeNull();
    expect(back.text).toContain('1–25 of 25');
    expect(back.queries).toEqual([
      query({ status: 'completed', offset: 25 }),
      query({ status: 'completed', offset: 0 }),
    ]);
  });

  it('clamps to the last page that still has rows, not to the first', async () => {
    // 80 rows, offset 200: the last page holding rows starts at 75.
    const { redirectedTo, queries } = await visit({
      status: 'partial',
      offset: 200,
      total: 80,
      items: 0,
    });

    expect(redirectedTo).toBe(`/admin/forms/${FORM_ID}/submissions?status=partial&offset=75`);
    expect(queries).toEqual([query({ status: 'partial', offset: 200 })]);

    const back = await reenter(redirectedTo!, 80);
    expect(back.redirectedTo).toBeNull();
    expect(back.text).toContain('76–80 of 80');
    expect(back.queries).toEqual([
      query({ status: 'partial', offset: 200 }),
      query({ status: 'partial', offset: 75 }),
    ]);
  });

  it('leaves a valid last-page offset alone', async () => {
    // The control: 26 rows, offset 25 — page 2 legitimately holds the 26th.
    const { redirectedTo, text, queries, formLookups } = await visit({ offset: 25, total: 26 });

    expect(redirectedTo).toBeNull();
    expect(text).toContain('26–26 of 26');
    expect(queries).toEqual([query({ offset: 25 })]);
    expect(formLookups).toEqual([FORM_ID]);
  });

  it('leaves the first page alone', async () => {
    const { redirectedTo, text, queries } = await visit({ offset: 0, total: 25 });

    expect(redirectedTo).toBeNull();
    expect(text).toContain('1–25 of 25');
    expect(queries).toEqual([query({ offset: 0 })]);
  });

  it('keeps the table, with a way out, when the filter matches nothing', async () => {
    // total 0 has no last page to clamp to. With a filter on it is the filter
    // that matched nothing: the headings stay so it can be changed, and the
    // one row says so.
    const { redirectedTo, text, queries } = await visit({
      status: 'completed',
      offset: 25,
      total: 0,
    });

    expect(redirectedTo).toBeNull();
    expect(text).toContain('No responses match these filters');
    expect(text).not.toContain('No submissions yet');
    // Still the filtered question: the empty state is not a fallback to every response.
    expect(queries).toEqual([query({ status: 'completed', offset: 25 })]);
  });

  it('shows the empty state for a form with no responses at all', async () => {
    const { redirectedTo, text } = await visit({ offset: 0, total: 0 });
    expect(redirectedTo).toBeNull();
    expect(text).toContain('No submissions yet');
  });
});

/** Every element of the tree that satisfies `match`, depth-first, props included. */
function findAll(node: unknown, match: (el: AnyElement) => boolean, out: AnyElement[] = []): AnyElement[] {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, match, out);
    return out;
  }
  if (!isElement(node)) return out;
  if (match(node)) out.push(node);
  const p = node.props as { children?: unknown; pager?: unknown };
  findAll(p.children, match, out);
  findAll(p.pager, match, out);
  return out;
}

describe('submissions page size (`?size=`)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const pagerHrefs = (tree: unknown) =>
    findAll(tree, (el) => typeof (el.props as { href?: unknown }).href === 'string' && 'className' in el.props).map(
      (el) => (el.props as { href: string }).href,
    );

  it('asks the API for the chosen size and keeps it on every page link', async () => {
    const { tree, text, queries } = await visit({ size: '50', offset: 50, total: 160 });
    expect(queries).toEqual([query({ limit: 50, offset: 50 })]);
    expect(text).toContain('51–100 of 160');
    expect(pagerHrefs(tree)).toEqual(['?size=50&offset=0', '?size=50&offset=100']);
    const [select] = findAll(tree, (el) => (el.props as { label?: unknown }).label === 'Rows per page');
    expect((select?.props as { value?: unknown } | undefined)?.value).toBe(50);
  });

  it('reads an unknown size as the default, and leaves the default out of the links', async () => {
    const { tree, queries } = await visit({ size: '37', offset: 25, total: 80 });
    expect(queries).toEqual([query({ offset: 25 })]);
    expect(pagerHrefs(tree)).toEqual(['?offset=0', '?offset=50']);
  });

  it('keeps the size across the clamp past the last row', async () => {
    const { redirectedTo } = await visit({ size: '100', offset: 300, total: 150, items: 0 });
    expect(redirectedTo).toBe(`/admin/forms/${FORM_ID}/submissions?size=100&offset=100`);
    const back = await reenter(redirectedTo!, 150);
    expect(back.redirectedTo).toBeNull();
    expect(back.text).toContain('101–150 of 150');
  });
});

describe('workspace timezone', () => {
  it('prints every timestamp in the workspace zone, not the server clock', async () => {
    // completedAt 2024-05-01T10:05Z reads as 5:05 AM in Bogota (UTC-5).
    const { text } = await visit({ total: 1, offset: 0, items: 1 });
    expect(text.replace(/\u202f/g, ' ')).toContain('May 1, 2024, 5:05 AM');
    expect(text).not.toContain('10:05');
  });
});

/**
 * A `name` step stores its answer as flat `firstname`/`lastname` entries and
 * never under its own key, so a table cell that reads `data[step.key]` was
 * always "n/a" for it — from the first release, on every form with a name
 * question, regardless of what the step's key happens to be.
 */
describe('name step column', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function renderWith(steps: unknown[], data: Record<string, unknown>) {
    getForm.mockResolvedValue({ id: FORM_ID, config: { version: 1, steps } });
    listSubmissions.mockResolvedValue({
      items: [{ ...submission('s1'), data }],
      total: 1,
      limit: PAGE_SIZE,
      offset: 0,
    });
    me.mockResolvedValue({ accountId: 'acc-1', role: 'owner', timezone: 'America/Bogota' });
    const shell = await SubmissionsRoute({
      params: Promise.resolve({ id: FORM_ID }),
      searchParams: Promise.resolve({}),
    });
    const boundary = find(shell, (el) => el.type === Suspense);
    const child = boundary?.props?.children as AnyElement;
    return textOf(await (child.type as (p: unknown) => Promise<unknown>)(child.props));
  }

  it('prints first and last name from the flat sub-fields, whatever the step key is', async () => {
    const text = await renderWith(
      [
        { key: 'name_4', type: 'name', question: 'Nombre Completo' },
        { key: 'email', type: 'email', question: 'Correo' },
      ],
      { firstname: 'Ada', lastname: 'Lovelace', email: 'ada@example.com' },
    );
    expect(text).toContain('Ada Lovelace');
    expect(text).toContain('ada@example.com');
  });

  it('does not invent a name when nobody answered the step', async () => {
    const text = await renderWith([{ key: 'name', type: 'name', question: 'Nombre' }], { name: 'stray' });
    // Neither the sub-fields nor a stray value under the step key can show.
    expect(text).not.toContain('stray');
  });
});

/**
 * The table reads answers through the same engine helpers as the CSV export,
 * so what the owner sees on screen is what the download says (BUGS-2310).
 */
describe('cells agree with the CSV export', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function renderWith(steps: unknown[], data: Record<string, unknown>, extra: Record<string, unknown> = {}) {
    getForm.mockResolvedValue({ id: FORM_ID, config: { version: 1, steps, ...extra } });
    listSubmissions.mockResolvedValue({
      items: [{ ...submission('s1'), data }],
      total: 1,
      limit: PAGE_SIZE,
      offset: 0,
    });
    me.mockResolvedValue({ accountId: 'acc-1', role: 'owner', timezone: 'America/Bogota' });
    const shell = await SubmissionsRoute({
      params: Promise.resolve({ id: FORM_ID }),
      searchParams: Promise.resolve({}),
    });
    const boundary = find(shell, (el) => el.type === Suspense);
    const child = boundary?.props?.children as AnyElement;
    return textOf(await (child.type as (p: unknown) => Promise<unknown>)(child.props));
  }

  const kind = {
    key: 'kind',
    type: 'multiple_choice',
    question: 'Tipo de sociedad',
    options: [
      { label: 'LLC de un solo miembro', value: 'single' },
      { label: 'LLC multimiembro', value: 'multi' },
    ],
  };

  it('shows the option label, not the stored value, and joins a multi-select with "; "', async () => {
    const text = await renderWith(
      [kind, { ...kind, key: 'kinds', question: 'Varias', selectionMode: 'multiple' }],
      { kind: 'multi', kinds: ['single', 'multi'] },
    );
    expect(text).toContain('LLC multimiembro');
    expect(text).toContain('LLC de un solo miembro; LLC multimiembro');
    expect(text).not.toMatch(/\bmulti\b(?!miembro)/);
  });

  it('has no column for message or reveal steps and heads the rest with the trimmed question', async () => {
    const text = await renderWith(
      [
        { key: 'intro', type: 'message', question: 'Bienvenido al formulario' },
        { key: 'city', type: 'text', question: '  City/Town  ' },
        { key: 'done', type: 'reveal', question: 'Listo el resultado' },
        { key: 'nolabel', type: 'text', question: '' },
      ],
      { city: '  Miami ' },
    );
    expect(text).not.toContain('Bienvenido al formulario');
    expect(text).not.toContain('Listo el resultado');
    expect(text).toContain('City/Town');
    expect(text).toContain('nolabel');
    expect(text).toContain('Miami');
  });

  it('hides Score when the form does not score, and shows it when it does', async () => {
    const steps = [{ key: 'city', type: 'text', question: 'City' }];
    expect(await renderWith(steps, { city: 'Miami' }, { scoring: { enabled: false } })).not.toContain(
      'Score',
    );
    expect(await renderWith(steps, { city: 'Miami' })).toContain('Score');
  });

  it('shows true as a check and false as nothing, and a booking in the workspace zone', async () => {
    const text = await renderWith(
      [
        { key: 'ok', type: 'text', question: 'Ok' },
        { key: 'no', type: 'text', question: 'No' },
        { key: 'call', type: 'scheduler', question: 'Agenda' },
      ],
      { ok: true, no: false, call: '2026-09-03T14:30:00.000Z' },
    );
    expect(text).toContain('✓');
    expect(text).not.toContain('false');
    expect(text).toContain('2026-09-03 09:30 GMT-5');
  });
});

describe('response panel', () => {
  beforeEach(() => vi.clearAllMocks());

  /** Render the data child for one URL and return its element tree. */
  async function tree(searchParams: Record<string, string>, rows: Record<string, unknown> = {}): Promise<unknown> {
    getForm.mockResolvedValue({
      id: FORM_ID,
      config: {
        version: 1,
        steps: [
          { key: 'story', type: 'textarea', question: 'Tell us', required: false },
          ...(rows.items ? [{ key: 'email', type: 'email', question: 'Email', required: false }] : []),
        ],
      },
    });
    listSubmissions.mockResolvedValue({
      items: [
        { ...submission('s0'), data: { story: 'A long answer.\nWith a second line.' } },
        submission('s1'),
      ],
      total: 2,
      limit: PAGE_SIZE,
      offset: 0,
      ...rows,
    });
    me.mockResolvedValue({ accountId: 'acc-1', role: 'owner', timezone: 'UTC' });
    const shell = await SubmissionsRoute({
      params: Promise.resolve({ id: FORM_ID }),
      searchParams: Promise.resolve(searchParams),
    });
    const data = find(shell, (el) => el.type === Suspense)?.props?.children as AnyElement;
    return (data.type as (p: unknown) => Promise<unknown>)(data.props);
  }

  const viewer = (t: unknown) =>
    find(t, (el) => typeof el.props === 'object' && el.props !== null && 'items' in el.props) as
      | ReactElement<{ items: Array<{ id: string; answers: unknown[] }>; initialId?: string }>
      | undefined;

  it('hands the panel every response on the page, with the full answer', async () => {
    const v = viewer(await tree({}));
    expect(v?.props.items.map((i) => i.id)).toEqual(['s0', 's1']);
    expect(v?.props.items[0]!.answers).toEqual([
      { key: 'story', label: 'Tell us', kind: 'text', text: 'A long answer.\nWith a second line.', long: true },
    ]);
    expect(v?.props.initialId).toBeUndefined();
  });

  it('opens the response named in ?response=', async () => {
    expect(viewer(await tree({ response: 's1' }))?.props.initialId).toBe('s1');
  });

  // The MCP's admin_url is `/admin/forms/<id>/submissions?response=<id>` and
  // nothing else: the first page of the default size, unfiltered. A response
  // that is not on that page (an older one, past the 25 newest) is read by id
  // and handed to the viewer on its own, so the link opens it however far
  // down the table it sits.
  describe('a ?response= that is not on this page', () => {
    const older = { ...submission('s_older'), data: { story: 'An answer from long ago.' } };

    it('reads it by id and hands it to the panel, without adding it to the table', async () => {
      getSubmission.mockResolvedValue(older);
      const v = viewer(await tree({ response: 's_older' }));
      expect(getSubmission).toHaveBeenCalledTimes(1);
      expect(getSubmission).toHaveBeenCalledWith(FORM_ID, 's_older');
      expect(v?.props.items.map((i) => i.id)).toEqual(['s0', 's1']);
      expect(v?.props.initialId).toBe('s_older');
      const linked = (v?.props as { linked?: { id: string; answers: unknown[] } }).linked;
      expect(linked?.id).toBe('s_older');
      expect(linked?.answers).toEqual([
        { key: 'story', label: 'Tell us', kind: 'text', text: 'An answer from long ago.', long: true },
      ]);
    });

    it('opens nothing when the API does not find it (deleted, another form or workspace)', async () => {
      const { ApiError } = (await import('@/lib/admin-api')) as unknown as {
        ApiError: new (status: number, message: string) => Error;
      };
      getSubmission.mockRejectedValue(new ApiError(404, 'Not found.'));
      const v = viewer(await tree({ response: 's_gone' }));
      expect(v?.props.items.map((i) => i.id)).toEqual(['s0', 's1']);
      expect((v?.props as { linked?: unknown }).linked ?? null).toBeNull();
    });

    it('does not read anything by id when the response is on the page, or none is named', async () => {
      await tree({ response: 's1' });
      await tree({});
      expect(getSubmission).not.toHaveBeenCalled();
    });
  });

  it('opens the full-screen sheet from ?view=sheet, and only from that value', async () => {
    const sheet = (t: unknown) => (viewer(t)?.props as { initialSheet?: boolean }).initialSheet;
    expect(sheet(await tree({ view: 'sheet' }))).toBe(true);
    expect(sheet(await tree({}))).toBe(false);
    expect(sheet(await tree({ view: 'grid' }))).toBe(false);
  });

  it('names each answer cell after its question, so a click lands the panel on it', async () => {
    const t = await tree({});
    const keys: string[] = [];
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!isElement(n)) return;
      const p = n.props as Record<string, unknown>;
      if (n.type === 'td' && typeof p['data-answer-key'] === 'string') keys.push(p['data-answer-key']);
      walk(p.children);
    };
    walk(t);
    expect(keys).toEqual(['story', 'story']);
  });

  it('hides who answered and every answer from session recordings', async () => {
    const t = await tree({}, { items: [{ ...submission('s0'), data: { story: 'Zebra', email: 'zebra@example.com' } }] });
    const shown: string[] = [];
    const inClear: string[] = [];
    const walk = (n: unknown, hidden: boolean) => {
      if (Array.isArray(n)) return n.forEach((c) => walk(c, hidden));
      if (typeof n === 'string') return void (hidden ? shown : inClear).push(n);
      if (!isElement(n)) return;
      const p = n.props as { children?: unknown; className?: unknown; title?: unknown };
      const marked = hidden || String(p.className ?? '').split(' ').includes(PRIVATE);
      walk(p.title, marked);
      walk(p.children, marked);
    };
    walk(t, false);
    expect(shown.filter((s) => /zebra/i.test(s)).sort()).toEqual(expect.arrayContaining(['Zebra', 'zebra@example.com']));
    expect(inClear.filter((s) => /zebra/i.test(s))).toEqual([]);
  });

  it('marks every row with its response and gives it a keyboard way in', async () => {
    const t = await tree({});
    const rows: string[] = [];
    const buttons: string[] = [];
    const walk = (n: unknown) => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!isElement(n)) return;
      const p = n.props as Record<string, unknown>;
      if (n.type === 'tr' && typeof p['data-response-id'] === 'string') rows.push(p['data-response-id']);
      if (n.type === 'button' && typeof p['data-open-response'] === 'string') buttons.push(p['data-open-response']);
      walk(p.children);
    };
    walk(t);
    expect(rows).toEqual(['s0', 's1']);
    expect(buttons).toEqual(['s0', 's1']);
  });
});

/**
 * The header filters: read from the URL, sent to the API as one filter, and
 * carried by everything that links out of the table (the CSV, the pager, the
 * Summary tab), so each describes the same responses.
 */
describe('header filters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const STEPS = [
    {
      key: 'kind',
      type: 'dropdown',
      question: 'Company type',
      options: [
        { value: 'llc', label: 'Multi-member LLC' },
        { value: 'corp', label: 'Corporation' },
      ],
    },
    { key: 'notes', type: 'text', question: 'Notes' },
  ];

  async function renderShell(sp: Record<string, string | string[]>, total = 60) {
    getForm.mockResolvedValue({ id: FORM_ID, config: { version: 1, steps: STEPS } });
    getSubmissionFacets.mockResolvedValue({
      total: 90,
      completed: 70,
      partial: 20,
      choices: { kind: [{ value: 'llc', label: 'Multi-member LLC', count: 40, percent: 44 }] },
    } as never);
    listSubmissions.mockResolvedValue({
      items: Array.from({ length: Math.min(PAGE_SIZE, total) }, (_, i) => submission(`s${i}`)),
      total,
      limit: PAGE_SIZE,
      offset: 0,
    });
    me.mockResolvedValue({ accountId: 'acc-1', role: 'owner', timezone: 'America/Bogota' });
    const shell = await SubmissionsRoute({ params: Promise.resolve({ id: FORM_ID }), searchParams: Promise.resolve(sp) });
    const boundary = find(shell, (el) => el.type === Suspense);
    const child = boundary?.props?.children as AnyElement;
    const tree = await (child.type as (p: unknown) => Promise<unknown>)(child.props);
    return { shell, boundary: boundary!, tree };
  }

  it('asks the API for the filtered rows, with answer keys it can check against the form', async () => {
    await renderShell({ 'f.kind': ['llc', 'corp'], 'f.notes': 'x', status: 'completed', sort: 'oldest' });
    expect(listSubmissions).toHaveBeenCalledWith(FORM_ID, {
      status: 'completed',
      from: undefined,
      to: undefined,
      scoreMin: undefined,
      scoreMax: undefined,
      // A text question is not a filter: it never reaches the API.
      answers: JSON.stringify({ kind: ['llc', 'corp'] }),
      sort: 'oldest',
      limit: PAGE_SIZE,
      offset: 0,
    });
  });

  it('exports exactly what is shown, and keeps the filter on the pager and the Summary tab', async () => {
    const { shell, tree } = await renderShell({ 'f.kind': 'llc', sort: 'oldest', offset: '0' });
    const exportLink = find(shell, (el) => typeof (el.props as { href?: string }).href === 'string' && String((el.props as { href: string }).href).includes('/export'));
    const href = new URL((exportLink!.props as { href: string }).href, 'https://x.test');
    expect(href.searchParams.get('answers')).toBe(JSON.stringify({ kind: ['llc'] }));
    expect(href.searchParams.get('sort')).toBe('oldest');

    const tabs = find(shell, (el) => (el.props as { active?: string }).active === 'responses');
    expect((tabs!.props as { query: string }).query).toBe('?f.kind=llc&sort=oldest');

    const viewer = find(tree, (el) => (el.props as { pager?: unknown }).pager !== undefined);
    const next = find((viewer!.props as { pager: unknown }).pager, (el) => typeof (el.props as { href?: string }).href === 'string');
    expect((next!.props as { href: string }).href).toBe('?f.kind=llc&sort=oldest&offset=25');
  });

  it('keys the table by the filter, so a new filter is a new table', async () => {
    const a = (await renderShell({ 'f.kind': 'llc' })).boundary.key;
    const b = (await renderShell({ 'f.kind': 'corp' })).boundary.key;
    expect(a).not.toBe(b);
  });

  it('hands the column menus the unfiltered counts and the filter they edit', async () => {
    const { shell } = await renderShell({ 'f.kind': 'llc', status: 'partial' });
    const host = find(shell, (el) => Array.isArray((el.props as { columns?: unknown }).columns));
    const props = host!.props as {
      columns: { id: string; kind: string; options?: unknown[] }[];
      filter: { statuses: string[]; answers: Record<string, string[]> };
      statusCounts: unknown;
      total: number;
    };
    expect(props.columns.map((c) => c.id)).toEqual(['date', 'status', 'score', 'q:kind']);
    expect(props.columns[3]!.options).toHaveLength(1);
    expect(props.filter).toMatchObject({ statuses: ['partial'], answers: { kind: ['llc'] } });
    expect(props.statusCounts).toEqual({ completed: 70, partial: 20 });
    expect(props.total).toBe(90);
  });
});
