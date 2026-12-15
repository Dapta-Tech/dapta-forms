'use client';

import { t } from '@quill/shared';
import type { DaptiArtifact, DaptiDocument } from '@/lib/dapti/chat-state';
import { daptiFileBytes, daptiFileMimeType, safeDaptiFileName } from '@/lib/dapti/files';
import { useToast } from '@/components/toast';
import type { DaptiMessages } from './dapti-blocks';
import { daptiButton } from './dapti-buttons';
import { PRIVATE } from '@/lib/replay-privacy';

/**
 * The files and reports of one Dapti answer, drawn under its text: a card per
 * file (a CSV export) with a Download that builds the file in the browser from
 * the answer itself, and a card per report Dapti saved in Dapta, which dForms
 * cannot open yet and says so instead of drawing nothing.
 */

function countLine(count: number, one: string, many: string): string {
  return count === 1 ? one : t(many, { count: String(count) });
}

/** "CSV · 12 rows · 4 columns": what the file is, and its size when Dapti said it. */
function fileMeta(doc: DaptiDocument, m: DaptiMessages): string {
  const c = m.cards;
  const parts = [doc.kind === 'csv' ? c.fileKindCsv : c.fileKindFile];
  if (doc.rowCount !== null) parts.push(countLine(doc.rowCount, c.fileRowsOne, c.fileRows));
  if (doc.columnCount !== null) parts.push(countLine(doc.columnCount, c.fileColumnsOne, c.fileColumns));
  return parts.join(' · ');
}

/** Save one file: a Blob from its base64, handed to the browser as a download. False when it cannot be read. */
function downloadDocument(doc: DaptiDocument): boolean {
  const bytes = daptiFileBytes(doc.fileBase64);
  if (!bytes) return false;
  const name = safeDaptiFileName(doc.fileName);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: daptiFileMimeType(name) }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Some browsers start the download after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return true;
}

function FileCard({ doc, m }: { doc: DaptiDocument; m: DaptiMessages }) {
  const toast = useToast();
  const name = safeDaptiFileName(doc.fileName);
  return (
    <div
      data-testid="dapti-file"
      data-file-name={name}
      className={`${PRIVATE} flex w-full flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 sm:flex-nowrap sm:p-4`}
    >
      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-signal/15 text-foreground">
        <i className={`pi ${doc.kind === 'csv' ? 'pi-table' : 'pi-file'}`} style={{ fontSize: 16 }} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-foreground" title={name}>
          {name}
        </span>
        <span className="block text-sm text-muted-foreground">{fileMeta(doc, m)}</span>
      </span>
      <button
        type="button"
        onClick={() => {
          if (!downloadDocument(doc)) toast.error(m.cards.fileFailed);
        }}
        aria-label={t(m.cards.fileDownloadLabel, { name })}
        className={daptiButton('primary')}
      >
        <i aria-hidden className="pi pi-download" style={{ fontSize: 12 }} />
        {m.cards.fileDownload}
      </button>
    </div>
  );
}

function ArtifactCard({ artifact, m }: { artifact: DaptiArtifact; m: DaptiMessages }) {
  return (
    <div data-testid="dapti-artifact" className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card p-3 sm:p-4">
      <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-foreground">
        <i className="pi pi-chart-bar" style={{ fontSize: 16 }} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="sr-only">{m.cards.artifactLabel}: </span>
        <span className={`${PRIVATE} block break-words font-semibold text-foreground`}>{artifact.title}</span>
        <span className="block text-sm text-muted-foreground">{m.cards.artifactBody}</span>
      </span>
    </div>
  );
}

export function DaptiAttachments({
  documents,
  artifacts,
  m,
}: {
  documents?: DaptiDocument[];
  artifacts?: DaptiArtifact[];
  m: DaptiMessages;
}) {
  if (!documents?.length && !artifacts?.length) return null;
  return (
    <div className="flex w-full max-w-[720px] min-w-0 flex-col gap-2" data-testid="dapti-attachments">
      {documents?.map((doc, i) => <FileCard key={`${doc.fileName}-${i}`} doc={doc} m={m} />)}
      {artifacts?.map((a) => <ArtifactCard key={a.id} artifact={a} m={m} />)}
    </div>
  );
}
