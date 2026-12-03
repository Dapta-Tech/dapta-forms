import type { FormConfig } from '@quill/engine';
import { daptiFetch } from './workspace-pin';

/** Where the chat reads the form it shows in its live preview. */
export const DAPTI_FORM_PATH = '/api/dapti/forms';

/** What the chat's live preview draws for one form (`GET /api/dapti/forms/<id>`). */
export interface DaptiPreviewForm {
  id: string;
  name: string;
  slug: string;
  /** The draft when one is pending, else the live config: what the builder opens. */
  config: FormConfig;
  hasDraft: boolean;
  /** The published config while a draft is pending (null otherwise), to tell what the draft changed. */
  liveConfig?: FormConfig | null;
  updatedAt: number;
}

/** The form's preview, `'gone'` when it no longer exists, or null when it could not be read. */
export async function fetchPreviewForm(id: string, signal?: AbortSignal): Promise<DaptiPreviewForm | 'gone' | null> {
  try {
    const res = await daptiFetch(`${DAPTI_FORM_PATH}/${encodeURIComponent(id)}`, { cache: 'no-store', signal });
    if (res.status === 404) return 'gone';
    if (!res.ok) return null;
    const body = (await res.json()) as DaptiPreviewForm;
    return body && body.id && body.config && Array.isArray(body.config.steps) ? body : null;
  } catch {
    return null;
  }
}
