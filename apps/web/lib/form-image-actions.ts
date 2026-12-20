'use server';

/**
 * Server half of the builder's image uploads: the two admin API calls, made
 * with the session's identity. The bytes never come through here (a server
 * action body is capped at 1 MB); the browser PUTs them straight to the bucket
 * between these two calls. Use `uploadFormImage` from `./form-image-upload`,
 * which runs all three steps in order.
 */
import { unstable_rethrow } from 'next/navigation';
import { headers } from 'next/headers';
import { adminApi, ApiError } from './admin-api';
import { originFrom } from './request-origin';
import { formImageErrorCode, type FormImageUploadError } from './form-image-errors';

export type PresignFormImageResult =
  | { ok: true; uploadId: string; uploadUrl: string; contentType: string }
  | { ok: false; error: FormImageUploadError };

export type CompleteFormImageResult =
  { ok: true; url: string } | { ok: false; error: FormImageUploadError };

function failure(e: unknown): { ok: false; error: FormImageUploadError } {
  return {
    ok: false,
    error: e instanceof ApiError ? formImageErrorCode(e.code) : 'failed',
  };
}

/** Ask for a presigned PUT for one image of `contentType` and `size` bytes. */
export async function presignFormImageAction(
  formId: string,
  file: { contentType: string; size: number },
): Promise<PresignFormImageResult> {
  try {
    const r = await adminApi.presignFormImage(formId, {
      contentType: file.contentType,
      size: file.size,
    });
    return {
      ok: true,
      uploadId: r.uploadId,
      uploadUrl: r.uploadUrl,
      contentType: r.contentType,
    };
  } catch (e) {
    unstable_rethrow(e);
    return failure(e);
  }
}

/**
 * Verify the uploaded image and return its permanent, absolute public link.
 *
 * The API answers an absolute URL on PUBLIC_APP_URL; a deployment without one
 * (a bare self-host clone) gets the path alone, made absolute here with the
 * same trusted-origin order the auth redirects use, so the config always
 * carries a link that works where the form is embedded.
 */
export async function completeFormImageAction(
  formId: string,
  uploadId: string,
): Promise<CompleteFormImageResult> {
  try {
    const r = await adminApi.completeFormImage(formId, uploadId);
    if (r.url) return { ok: true, url: r.url };
    const h = await headers();
    const origin = originFrom((n) => h.get(n));
    return origin ? { ok: true, url: `${origin}${r.path}` } : { ok: false, error: 'failed' };
  } catch (e) {
    unstable_rethrow(e);
    return failure(e);
  }
}
