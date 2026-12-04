/**
 * The builder's sharing controls on a form that was never published: the link
 * works, but only says the form is not published, so every way of sharing it
 * says so too. Static markup only (no DOM in this vitest), like qr-modal.spec.
 */
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { qrSvg } from '@/lib/qr-code';
import { getBuilderMessages } from './_components/builder-messages';
import { QrModalView } from './qr-modal';

vi.mock('@/app/admin/actions', () => ({ renameFormSlugAction: async () => ({ ok: true }) }));

import { LinkActions } from './link-actions';

const shell = getBuilderMessages('en').shell;
const labels = {
  copyLink: shell.copyLink,
  copied: shell.copied,
  openForm: shell.openForm,
  embed: shell.embed,
  embedTitle: shell.embedTitle,
  embedIntro: shell.embedIntro,
  embedCopy: shell.embedCopy,
  embedCopied: shell.embedCopied,
  qr: shell.qr,
  qrTitle: shell.qrTitle,
  qrIntro: shell.qrIntro,
  qrAlt: shell.qrAlt,
  qrDownloadPng: shell.qrDownloadPng,
  qrDownloadSvg: shell.qrDownloadSvg,
  qrPngFailed: shell.qrPngFailed,
  notLive: shell.notLive,
  renameLink: shell.renameLink,
  renameTitle: shell.renameTitle,
  renameIntro: shell.renameIntro,
  renameLabel: shell.renameLabel,
  renameSave: shell.renameSave,
  renameSaving: shell.renameSaving,
  renameCancel: shell.renameCancel,
  renameTaken: shell.renameTaken,
  renameInvalid: shell.renameInvalid,
  renameTooLong: shell.renameTooLong,
  renameFailed: shell.renameFailed,
};

const render = (live?: boolean) =>
  renderToStaticMarkup(
    <LinkActions
      publicPath="/acme/f/encuesta"
      formId="f1"
      formName="Encuesta"
      onRenamed={() => {}}
      {...(live === undefined ? {} : { live })}
      labels={labels}
    />,
  );

describe('LinkActions on a form never published', () => {
  it('marks the controls and says it on copy, embed, QR and open', () => {
    const html = render(false);
    expect(html).toContain('data-live="false"');
    expect(html).toContain('data-testid="editor-not-live"');
    const notice = shell.notLive.replace(/'/g, '&#x27;');
    for (const label of [shell.copyLink, shell.embed, shell.qr, shell.openForm]) {
      expect(html).toContain(`title="${label}. ${notice}"`);
    }
  });

  it('is unchanged on a live form, and when the prop is left out', () => {
    for (const html of [render(true), render()]) {
      expect(html).not.toContain('data-live');
      expect(html).not.toContain('editor-not-live');
      expect(html).toContain(`title="${shell.copyLink}"`);
    }
  });
});

describe('QrModalView notice', () => {
  const view = (notice?: string) =>
    renderToStaticMarkup(
      <QrModalView
        svg={qrSvg('http://localhost/acme/f/encuesta')}
        url="http://localhost/acme/f/encuesta"
        copied={false}
        busy={false}
        failed={false}
        notice={notice}
        labels={{
          qrTitle: shell.qrTitle,
          qrIntro: shell.qrIntro,
          qrAlt: shell.qrAlt,
          qrDownloadPng: shell.qrDownloadPng,
          qrDownloadSvg: shell.qrDownloadSvg,
          qrPngFailed: shell.qrPngFailed,
          copyLink: shell.copyLink,
          copied: shell.copied,
        }}
        onCopy={() => {}}
        onDownloadPng={() => {}}
        onDownloadSvg={() => {}}
      />,
    );

  it('says the form is not published above the code, only when told to', () => {
    expect(view(shell.notLive)).toContain('data-testid="qr-not-live"');
    expect(view()).not.toContain('qr-not-live');
  });
});
