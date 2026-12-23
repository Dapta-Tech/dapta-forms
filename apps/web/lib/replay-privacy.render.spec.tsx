// @vitest-environment happy-dom
/**
 * The screens that show answers and credentials, drawn for real and read back
 * the way the recorder reads them: every text and every attribute through the
 * masks of `replay-privacy.ts`. A planted value must not come out of any.
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@quill/shared';
import type { QuestionSummary } from '@quill/engine';

const pingWebhookAction = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/app/admin/forms/[id]/submissions/actions', () => ({
  deleteSubmissionAction: vi.fn(),
  deleteSubmissionsAction: vi.fn(),
  deleteSubmissionQuietAction: vi.fn(),
  submissionFileUrlAction: vi.fn(),
}));
vi.mock('@/app/admin/forms/[id]/integrations/actions', () => ({
  pingWebhookAction,
  saveIntegrationsAction: vi.fn(),
  hubspotPropertiesAction: vi.fn(),
  loadDeliveryHistoryAction: vi.fn(async () => []),
}));
vi.mock('@/app/admin/integrations/actions', () => ({}));

import { DaptiBlockView } from '@/app/admin/_components/dapti/dapti-blocks';
import { DaptiAttachments } from '@/app/admin/_components/dapti/dapti-files';
import { DaptiHistory } from '@/app/admin/_components/dapti/dapti-history';
import { DaptiRecent } from '@/app/admin/_components/dapti/dapti-recent';
import { WebhookCard } from '@/app/admin/forms/[id]/integrations/integrations-editor';
import { FilterBar, FilterHost, FilterTh } from '@/app/admin/forms/[id]/submissions/column-filter';
import { FilePreviewModal } from '@/app/admin/forms/[id]/submissions/file-preview-modal';
import { EMPTY_FILTER } from '@/app/admin/forms/[id]/submissions/filters';
import { PanelHeader, ResponseDetailView } from '@/app/admin/forms/[id]/submissions/response-panel';
import { ChoiceBody } from '@/app/admin/forms/[id]/submissions/summary/summary-cards';
import { ToastProvider } from '@/components/toast';
import { splitDaptiSegments } from '@/lib/dapti/dcb';
import { REPLAY_PRIVACY_JS, REPLAY_READABLE } from './replay-privacy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const privacy = new Function(`return ${REPLAY_PRIVACY_JS}`)() as {
  text(s: string, e: Element | null): string;
  input(s: string, e: Element): string;
  attr(n: string, v: string, e: Element): string;
};

/** The page as the recording keeps it, one line per text and attribute. */
function recorded(): string {
  const lines: string[] = [];
  const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (nodes.nextNode()) lines.push(privacy.text(nodes.currentNode.nodeValue ?? '', nodes.currentNode.parentElement));
  for (const e of document.body.querySelectorAll('*')) {
    const field = e.matches('input, textarea');
    if (field) lines.push(`value=${privacy.input((e as HTMLInputElement).value, e)}`);
    for (const a of e.attributes) if (!(field && a.name === 'value')) lines.push(`${a.name}=${privacy.attr(a.name, a.value, e)}`);
  }
  return lines.join('\n');
}

const en = getMessages('en').admin;
const sub = en.submissions;
/** One word, so a mask that only knows addresses and keys cannot hide it by luck. */
const ANSWER = 'Zebra';

let root: Root;
let host: HTMLElement;
async function draw(node: ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(node));
}
const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());

beforeEach(() => {
  // No layout here: a menu whose anchor measures 0x0 closes itself.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 10, y: 10, width: 24, height: 20 }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** The value is on screen, and nowhere in the recording; `readable` is in both. */
function expectHidden(value: string, readable?: string) {
  expect(document.body.innerHTML).toContain(value);
  expect(recorded().split('\n').filter((line) => line.includes(value))).toEqual([]);
  if (readable) expect(recorded()).toContain(readable);
}

describe('answers', () => {
  it('in a column filter and its chip', async () => {
    await draw(
      <FilterHost
        columns={[{ id: 'q:role', key: 'role', kind: 'choice', label: 'Role', options: [{ value: ANSWER, label: ANSWER, count: 2, percent: 100 }] }]}
        filter={{ ...EMPTY_FILTER, answers: { role: [ANSWER] }, search: ANSWER }}
        statusCounts={{ completed: 2, partial: 0 }}
        total={2}
        labels={{ ...sub.filters, completed: sub.badgeCompleted, partial: sub.badgePartial }}
        locale="en"
      >
        <FilterBar shown={2} total={2} />
        <table>
          <thead>
            <tr>
              <FilterTh columnId="q:role" className="th">
                Role
              </FilterTh>
            </tr>
          </thead>
        </table>
      </FilterHost>,
    );
    await click('[data-filter-trigger="q:role"]');
    expect(document.querySelector('[data-testid="filter-option"]')!.textContent).toContain(ANSWER);
    expectHidden(ANSWER, 'Role');
  });

  it('in the response panel', async () => {
    const detail = {
      id: 'sub_1',
      completed: true,
      submittedAt: 'Sep 3, 2026',
      startedAt: 'Sep 3, 2026',
      score: null,
      answers: [
        { key: 'a', label: 'Your name?', kind: 'text', text: ANSWER, long: false },
        { key: 'b', label: 'Role?', kind: 'choices', choices: [ANSWER] },
        { key: 'c', label: 'Your CV', kind: 'file', name: `${ANSWER}.pdf` },
      ],
      utm: [],
      page: { href: `https://example.com/?who=${ANSWER}`, text: ANSWER, host: 'example.com' },
      hubspotCookie: false,
      respondent: { name: ANSWER, email: null, phone: '3005550100' },
    } as unknown as Parameters<typeof ResponseDetailView>[0]['detail'];
    const labels = { ...sub, answersTitle: 'Answers' } as unknown as Parameters<typeof ResponseDetailView>[0]['labels'];
    const fileLabels = {} as Parameters<typeof ResponseDetailView>[0]['fileLabels'];
    await draw(
      <>
        <PanelHeader {...({ detail, labels, index: 0, total: 1, onMove: vi.fn(), onClose: vi.fn() } as unknown as Parameters<typeof PanelHeader>[0])} />
        <ResponseDetailView {...({ formId: 'f', detail, labels, fileLabels, scoring: false } as unknown as Parameters<typeof ResponseDetailView>[0])} />
        <ResponseDetailView
          {...({ formId: 'f', detail: { ...detail, page: { href: null, text: ANSWER, host: null } }, labels, fileLabels, scoring: false } as unknown as Parameters<typeof ResponseDetailView>[0])}
        />
      </>,
    );
    expectHidden(ANSWER, 'Your name?');
    expectHidden('3005550100');
    // The initial in the circle.
    expect(document.querySelector('[data-testid="response-avatar"]')!.textContent).toBe('Z');
    expect(recorded().split('\n')).not.toContain('Z');
  });

  it('in a file preview', async () => {
    await draw(
      <FilePreviewModal
        {...({
          file: { name: `${ANSWER}.png`, size: '10', kind: 'image', url: 'https://files.example.com/a', previewUrl: `https://files.example.com/a?response-content-disposition=${ANSWER}` },
          labels: { download: 'Download', close: 'Close' },
          onClose: vi.fn(),
          onReload: vi.fn(),
          onDownload: vi.fn(),
        } as unknown as Parameters<typeof FilePreviewModal>[0])}
      />,
    );
    expectHidden(ANSWER, 'Download');
  });

  it('in the totals of a choice question', async () => {
    const question = { kind: 'choice', key: 'role', label: 'Role?', multiple: false, options: [{ value: ANSWER, label: ANSWER, count: 2, percent: 100 }] } as unknown as Extract<
      QuestionSummary,
      { kind: 'choice' }
    >;
    const labels = { showResponses: 'See the responses that chose {option}' } as Parameters<typeof ChoiceBody>[0]['labels'];
    await draw(
      <>
        <ChoiceBody question={question} labels={labels} hrefFor={(v) => `?f.role=${v}`} />
        <ChoiceBody question={question} labels={labels} />
      </>,
    );
    expectHidden(ANSWER);
  });

  it('in the chat: response cards and files', async () => {
    const m = getMessages('en').admin.home.dapti;
    const seg = splitDaptiSegments(
      ['```dcb-responses', 'form_id: "f1"', 'title: "Last responses"', 'rows:', '  - response_id: "r1"', `    name: "${ANSWER}"`, '    q1: "Company"', `    a1: "${ANSWER} Ltd"`, '```'].join('\n'),
    ).find((s) => s.kind === 'block');
    if (seg?.kind !== 'block') throw new Error('no block');
    // As the chat draws them: the mark wins over its readable wrapper.
    await draw(
      <div {...REPLAY_READABLE}>
        <DaptiBlockView block={seg.block} m={m} onSend={vi.fn()} answer={null} disabled={false} daptaUrl={null} confirmState="open" />
        <DaptiAttachments
          {...({
            documents: [{ kind: 'csv', fileName: `${ANSWER}.csv`, title: ANSWER, fileBase64: '', rowCount: 1, columnCount: 1 }],
            artifacts: [{ id: 'a1', title: ANSWER }],
            m,
          } as unknown as Parameters<typeof DaptiAttachments>[0])}
        />
      </div>,
    );
    expectHidden(ANSWER, 'Last responses');
  });
});

describe('what the member writes to Dapti', () => {
  it('reads in the titles of past conversations', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ conversations: [{ conversationId: 'c1', title: `Create a form for ${ANSWER}`, updatedAt: null }] })));
    await draw(
      <>
        <DaptiHistory m={en.home.daptiHome} locale="en" timeZone="UTC" currentId={null} onOpen={vi.fn()} />
        <DaptiRecent m={en.home.daptiHome} start={en.home.daptiStart} locale="en" timeZone="UTC" onOpen={vi.fn()} onViewAll={vi.fn()} />
      </>,
    );
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(recorded().split('\n').filter((line) => line === `Create a form for ${ANSWER}`)).toHaveLength(2);
  });
});

describe('credentials', () => {
  it('in what an endpoint replied to a failed webhook test', async () => {
    pingWebhookAction.mockResolvedValue({ ok: false, status: 404, reason: 'not_found', detail: `POST ${ANSWER}/lead is not registered` });
    const m = en.integrations;
    await draw(
      <ToastProvider>
        <WebhookCard
          {...({
            state: { enabled: true, url: 'https://hooks.example.com/x', secret: '', hasSecret: false, firePartial: true, fireComplete: true },
            onChange: vi.fn(),
            urlError: null,
            clearUrlError: vi.fn(),
            formId: 'f1',
            carriedCount: 0,
            locale: 'en',
            m,
          } as unknown as Parameters<typeof WebhookCard>[0])}
        />
      </ToastProvider>,
    );
    await click('[data-testid="webhook-ping"]');
    // The person reads the whole sentence; the recording keeps the diagnosis.
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(`It replied: POST ${ANSWER}/lead is not registered`);
    expectHidden(ANSWER, m.pingNotFound);
    expect(recorded()).toContain('It replied:');
  });
});
