/**
 * Upload one image into a form from the builder and get back the permanent,
 * absolute public link to put in the question (as markdown `![alt](url)`).
 *
 * Browser-only. Three steps, in order: a server action asks the API for a
 * presigned PUT, the browser PUTs the bytes straight to the bucket (they never
 * pass through the web or API servers), and a second server action has the
 * API check the object and promote it. Nothing about the form changes here;
 * the caller writes the link into the config.
 *
 * Never throws: every failure is a code the caller maps to translated copy
 * (see `FormImageUploadError`).
 */
import { completeFormImageAction, presignFormImageAction } from './form-image-actions';
import { FORM_IMAGE_CONTENT_TYPES, type FormImageUploadError } from './form-image-errors';

export type { FormImageUploadError } from './form-image-errors';
export { FORM_IMAGE_CONTENT_TYPES } from './form-image-errors';

export type FormImageUploadResult = { url: string } | { error: FormImageUploadError };

export interface FormImageUploadOptions {
  /**
   * The deployment's ceiling in MB (`me.uploads.imageMaxMb`). When given, a
   * file over it fails at once instead of after a round trip. The API enforces
   * it either way.
   */
  maxMb?: number;
  /** Cancels the PUT (for example when the editor unmounts). */
  signal?: AbortSignal;
}

export async function uploadFormImage(
  formId: string,
  file: File,
  opts: FormImageUploadOptions = {},
): Promise<FormImageUploadResult> {
  const contentType = file.type.toLowerCase();
  if (!FORM_IMAGE_CONTENT_TYPES.includes(contentType)) return { error: 'type' };
  if (opts.maxMb !== undefined && file.size > opts.maxMb * 1_000_000) return { error: 'too_large' };
  if (file.size === 0) return { error: 'failed' };

  const ticket = await presignFormImageAction(formId, {
    contentType,
    size: file.size,
  });
  if (!ticket.ok) return { error: ticket.error };

  try {
    const put = await fetch(ticket.uploadUrl, {
      method: 'PUT',
      // Signed into the URL: anything but this exact value is refused by the bucket.
      headers: { 'Content-Type': ticket.contentType },
      body: file,
      signal: opts.signal,
    });
    if (!put.ok) return { error: 'failed' };
  } catch {
    return { error: 'failed' };
  }

  const done = await completeFormImageAction(formId, ticket.uploadId);
  return done.ok ? { url: done.url } : { error: done.error };
}
