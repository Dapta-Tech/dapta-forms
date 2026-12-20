/**
 * Why an image upload from the builder failed, as a short code the editor
 * maps to translated copy. Kept apart from the server actions so client code
 * and tests can import it without pulling in the session.
 *
 * - `disabled`: this deployment has no file storage (no bucket configured).
 * - `type`: not PNG, JPEG, WebP or GIF (SVG is never accepted).
 * - `too_large`: over the deployment's per-image ceiling.
 * - `mismatch`: the bytes are not the image type the file claims to be.
 * - `not_uploaded`: the upload did not land, or took longer than its URL lived.
 * - `unavailable`: storage could not be reached; trying again later may work.
 * - `failed`: anything else (network, the bucket refused the PUT, no form).
 */
export type FormImageUploadError =
  'disabled' | 'type' | 'too_large' | 'mismatch' | 'not_uploaded' | 'unavailable' | 'failed';

/** The content types the API accepts, with nothing else to try. */
export const FORM_IMAGE_CONTENT_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
];

const BY_API_CODE: Record<string, FormImageUploadError> = {
  IMAGE_UPLOADS_DISABLED: 'disabled',
  IMAGE_TYPE_NOT_ALLOWED: 'type',
  IMAGE_TOO_LARGE: 'too_large',
  IMAGE_TYPE_MISMATCH: 'mismatch',
  IMAGE_NOT_UPLOADED: 'not_uploaded',
  UPLOAD_UNAVAILABLE: 'unavailable',
};

/** The editor's code for an API `error` code. */
export function formImageErrorCode(apiCode: string | undefined): FormImageUploadError {
  return (apiCode && BY_API_CODE[apiCode]) || 'failed';
}
