/**
 * A file answer's button shows the respondent's own filename, in its text and
 * in its `title`. It carries the privacy mark itself, so it stays hidden in
 * recordings wherever it is drawn, not only inside a marked table cell.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getMessages } from '@quill/shared';
import { PRIVATE } from '@/lib/replay-privacy';

vi.mock('./actions', () => ({ submissionFileUrlAction: vi.fn() }));

import { SubmissionFileButton } from './submission-file-button';

const m = getMessages('en').admin.submissions;

describe('SubmissionFileButton', () => {
  it('marks the filename private on the button itself', () => {
    const html = renderToStaticMarkup(
      <SubmissionFileButton
        formId="f"
        submissionId="s"
        stepKey="cv"
        name="Ada Lovelace CV.pdf"
        labels={{
          loading: m.previewLoading,
          failed: m.previewFailed,
          reload: m.previewReload,
          unavailable: m.previewUnavailable,
          approx: m.previewApprox,
          close: m.previewClose,
          download: m.download,
          downloadFailed: m.downloadFailed,
        }}
      />,
    );
    const button = html.match(/<button[^>]*>/)![0];
    expect(button).toContain('Ada Lovelace CV.pdf');
    expect(button).toMatch(new RegExp(`class="${PRIVATE}[ "]`));
  });
});
