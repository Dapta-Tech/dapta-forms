/**
 * The files Dapti makes in a turn (a CSV export) arrive inside the answer as
 * base64. The browser builds each download itself from these helpers: no
 * route serves them, and the base64 is never drawn as text. Pure, so the
 * same rules run in tests.
 */

/** The bytes of a file sent as base64 (standard or URL-safe), or null when it is not base64. */
export function daptiFileBytes(base64: string): Uint8Array | null {
  const clean = base64.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (!clean || clean.length % 4 === 1 || !/^[A-Za-z0-9+/]+$/.test(clean)) return null;
  try {
    const binary = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

const MIME_TYPES: Record<string, string> = {
  csv: 'text/csv;charset=utf-8',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  json: 'application/json',
  txt: 'text/plain;charset=utf-8',
  md: 'text/markdown;charset=utf-8',
};

/**
 * The type the download is saved with, by the file's extension. Anything not
 * listed is plain bytes, so a file Dapti names `.html` is saved, never shown.
 */
export function daptiFileMimeType(fileName: string): string {
  const ext = /\.([A-Za-z0-9]+)$/.exec(fileName)?.[1]?.toLowerCase();
  return (ext && MIME_TYPES[ext]) || 'application/octet-stream';
}

const MAX_NAME = 120;

/**
 * A file name the browser can save as it is: no folders, no characters a
 * system reserves, no control characters, never hidden or empty, bounded with
 * its extension kept.
 */
export function safeDaptiFileName(raw: string): string {
  const base = raw.split(/[/\\]/).pop() ?? '';
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"|?*]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  if (!cleaned || /^[._ ]*$/.test(cleaned)) return 'download';
  if (cleaned.length <= MAX_NAME) return cleaned;
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(cleaned)?.[0] ?? '';
  return cleaned.slice(0, MAX_NAME - ext.length) + ext;
}
