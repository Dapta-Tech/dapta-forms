/**
 * The browser half of "Do it with Dapti" (`app/api/dapti/handoff/route.ts`):
 * ask this app's own route for the Dapta link that carries the request. The
 * browser holds no credential; it only ever sees the link.
 */

/** The same-origin route that turns a request into a Dapta link. */
export const DAPTI_HANDOFF_PATH = '/api/dapti/handoff';

export interface DaptaHandoffLink {
  /** Where to send the new tab, or null when Dapta cannot be opened now. */
  url: string | null;
  /** The link opens Dapta without the request: the person pastes it. */
  fallback: boolean;
}

/** An http(s) URL to open, or null: nothing else is ever put in a tab. */
export function externalHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

/** The link for one request. Any failure reads as "cannot open now", never a throw. */
export async function requestDaptaHandoff(prompt: string): Promise<DaptaHandoffLink> {
  try {
    const res = await fetch(DAPTI_HANDOFF_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ prompt }),
    });
    if (!res.ok) return { url: null, fallback: true };
    const body = (await res.json().catch(() => null)) as { url?: unknown; fallback?: unknown } | null;
    const url = externalHttpUrl(body?.url);
    return url ? { url, fallback: body?.fallback === true } : { url: null, fallback: true };
  } catch {
    return { url: null, fallback: true };
  }
}

/** Copy the request for the person to paste; false when the browser refused. */
export async function copyHandoffPrompt(prompt: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(prompt);
    return true;
  } catch {
    return false;
  }
}
