/**
 * Images a form author pastes into a question's description in the builder.
 *
 * Same shape as the `file` question type (see `upload.service.ts`): the bytes
 * never pass through this process. `presign` checks the CLAIM (a content type
 * from a short allowlist, a size under the ceiling) and hands the browser a URL
 * that can write one staging key for a few minutes. `complete` checks the
 * OBJECT (it exists, its real size, its magic bytes agree with its extension)
 * and only then copies it to its permanent key.
 *
 * What differs is who reads it. A file answer is private to the account; an
 * image in a question is shown to every anonymous respondent, on the form's own
 * page and on any site that embeds it. So the permanent key is nothing but a
 * random uuid and an extension, `images/<uuid>.<ext>`, the public link is
 * `/img/<uuid>.<ext>` on the web host, and `publicImage` signs a GET for any
 * name of that exact shape without a lookup: the name is unguessable, holds no
 * account data, and the object behind it never changes.
 *
 * SVG is refused on purpose and will stay refused: it is a document that runs
 * script, and these URLs open in the browser inline.
 *
 * Fails closed: with no bucket configured every entry point says so, and the
 * builder falls back to image URLs typed by hand.
 */
import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { fileTypeFromBuffer } from 'file-type';
import { z } from 'zod';
import type { Db } from '@quill/db';
import { getFormById } from '@quill/db';
import type { ServerEnv } from '@quill/config/env';
import { INCOMING_PREFIX, SourceChangedError, canonicalExt, type ObjectStorage } from './storage';
import type { ServiceError } from './http';
import { DB, ENV, STORAGE } from './tokens';

/** Where verified images live. Written by this service only, never deleted by a submission. */
export const IMAGES_PREFIX = 'images';

/** The path segment on the web host (`/img/<name>`). Reserved as an account code for this reason. */
export const IMAGE_PATH_SEGMENT = 'img';

/** The only types accepted, each with the one extension it is stored under. No SVG, ever. */
export const FORM_IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
} as const;

export type FormImageContentType = keyof typeof FORM_IMAGE_TYPES;
export type FormImageExt = (typeof FORM_IMAGE_TYPES)[FormImageContentType];

/** The content type an image is SERVED as, from its extension (never the stored type). */
const TYPE_OF_EXT: Record<FormImageExt, FormImageContentType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

/**
 * An upload id, and the public name of the image it becomes: a lowercase v4-shaped
 * uuid and one allowed extension. Nothing else reaches a storage key.
 */
export const FORM_IMAGE_NAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|gif)$/;

/** Body of `POST /v1/forms/:formId/images`. Claims only; `complete` checks the object. */
export const formImagePresignSchema = z
  .object({
    contentType: z.string().trim().toLowerCase().max(100),
    size: z.number().int().positive(),
  })
  .strict();

export type FormImagePresignInput = z.infer<typeof formImagePresignSchema>;

export interface FormImagePresignResult {
  /** Pass back to `complete`. Also the image's public name once it is verified. */
  uploadId: string;
  /** A presigned PUT. The browser must send exactly `contentType` as its Content-Type. */
  uploadUrl: string;
  contentType: FormImageContentType;
  expiresInSec: number;
}

export interface FormImageCompleteResult {
  /** `<uuid>.<ext>`, the public name. */
  name: string;
  /** The web path of the permanent link, `/img/<name>`. */
  path: string;
  /** The absolute permanent link on PUBLIC_APP_URL, or null when the deployment does not set it. */
  url: string | null;
}

export interface PublicImageResult {
  /** A presigned GET, inline, with the type derived from the extension. */
  url: string;
  /** How long a redirect to `url` may be cached: half the signature's life. */
  maxAgeSec: number;
}

const MAGIC_BYTES_SAMPLE = 4100;

/** Every miss on the public route, whatever the reason: one body, so it reveals nothing. */
export const IMAGE_NOT_FOUND: ServiceError = {
  error: 'NOT_FOUND',
  message: 'Image not found.',
  status: 404,
};

const DISABLED: ServiceError = {
  error: 'IMAGE_UPLOADS_DISABLED',
  message: 'Image uploads are not enabled on this deployment.',
  status: 404,
};

const FORM_NOT_FOUND: ServiceError = {
  error: 'NOT_FOUND',
  message: 'Form not found.',
  status: 404,
};

const UNAVAILABLE: ServiceError = {
  error: 'UPLOAD_UNAVAILABLE',
  message: 'Image uploads are temporarily unavailable.',
  status: 503,
};

/** The absolute public link for an image name, or null without a public web origin. */
export function formImageUrl(publicAppUrl: string | undefined, name: string): string | null {
  const base = publicAppUrl?.trim().replace(/\/+$/, '');
  return base ? `${base}${formImagePath(name)}` : null;
}

export function formImagePath(name: string): string {
  return `/${IMAGE_PATH_SEGMENT}/${name}`;
}

/** The permanent key behind a public name. Callers have already matched FORM_IMAGE_NAME_RE. */
function imageKey(name: string): string {
  return `${IMAGES_PREFIX}/${name}`;
}

/**
 * The staging key for one upload. The account and the form are in the path so
 * `complete` can only ever find an upload minted for the same form of the same
 * account: an upload id from another workspace resolves to a key that does not
 * exist.
 */
function stagingKey(accountId: string, formId: string, uploadId: string): string {
  return [
    INCOMING_PREFIX,
    IMAGES_PREFIX,
    safeSegment(accountId),
    safeSegment(formId),
    uploadId,
  ].join('/');
}

function safeSegment(v: string): string {
  return v.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64) || '_';
}

function extOfName(name: string): FormImageExt {
  return name.slice(name.lastIndexOf('.') + 1) as FormImageExt;
}

@Injectable()
export class FormImageService {
  private readonly log = new Logger('FormImageService');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: ServerEnv,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** False on a deployment with no bucket: the builder only takes image URLs. */
  get enabled(): boolean {
    return this.storage.enabled;
  }

  /** The deployment's per-image ceiling, in MB. */
  get maxMb(): number {
    return this.env.IMAGE_UPLOAD_MAX_MB;
  }

  private get maxBytes(): number {
    return this.env.IMAGE_UPLOAD_MAX_MB * 1_000_000;
  }

  /** Authorize one image upload into one form of the caller's account. */
  async presign(
    accountId: string,
    formId: string,
    input: FormImagePresignInput,
  ): Promise<FormImagePresignResult | ServiceError> {
    if (!this.storage.enabled) return DISABLED;
    if (!(await getFormById(this.db, accountId, formId))) return FORM_NOT_FOUND;

    const ext = (FORM_IMAGE_TYPES as Record<string, FormImageExt | undefined>)[input.contentType];
    if (!ext) {
      return {
        error: 'IMAGE_TYPE_NOT_ALLOWED',
        message: 'Only PNG, JPEG, WebP and GIF images are accepted.',
        status: 400,
      };
    }
    if (input.size > this.maxBytes) return this.tooLarge();

    const uploadId = `${randomUUID()}.${ext}`;
    const contentType = input.contentType as FormImageContentType;
    let uploadUrl: string;
    try {
      uploadUrl = await this.storage.presignPut(
        stagingKey(accountId, formId, uploadId),
        contentType,
      );
    } catch (err) {
      // Signing reaches the credential chain: a failure here is the
      // deployment's, never the author's, and must not read as a bad file.
      this.log.error(`failed to sign an image upload for form ${formId}: ${String(err)}`);
      return UNAVAILABLE;
    }
    return {
      uploadId,
      uploadUrl,
      contentType,
      expiresInSec: this.env.UPLOAD_PRESIGN_TTL_SEC,
    };
  }

  /**
   * Verify an uploaded image and promote it to its permanent key. The upload
   * id is the public name too, so finishing the same upload twice lands on the
   * same key and returns the same link.
   */
  async complete(
    accountId: string,
    formId: string,
    uploadId: string,
  ): Promise<FormImageCompleteResult | ServiceError> {
    if (!this.storage.enabled) return DISABLED;
    if (!FORM_IMAGE_NAME_RE.test(uploadId)) {
      return {
        error: 'BAD_REQUEST',
        message: 'That upload id is malformed.',
        status: 400,
      };
    }
    if (!(await getFormById(this.db, accountId, formId))) return FORM_NOT_FOUND;

    const staged = stagingKey(accountId, formId, uploadId);
    const done = {
      name: uploadId,
      path: formImagePath(uploadId),
      url: formImageUrl(this.env.PUBLIC_APP_URL, uploadId),
    };
    try {
      // An image already promoted is never written again: a published form
      // may show it, and its link promises the bytes behind it never change.
      // Finishing the same upload twice returns the same link. Known gap: two
      // `complete` calls racing on the same upload, each with a re-PUT that
      // passes the checks, could both copy. Only the form's own editors hold
      // that upload URL (the staging key is per account and form), and both
      // copies are verified images, so it is left to a conditional write if
      // the store ever offers one.
      if (await this.storage.head(imageKey(uploadId))) return done;

      const head = await this.storage.head(staged);
      if (!head) {
        return {
          error: 'IMAGE_NOT_UPLOADED',
          message: 'That image was not uploaded, or the upload has expired.',
          status: 400,
        };
      }
      // `presign` believed a claimed size; this is the real one.
      if (head.size > this.maxBytes) return this.tooLarge();

      // Every read and the copy below are pinned to this one version. Without
      // an etag a re-PUT could swap an image in for the sniff and the original
      // back for the copy, so a store that reports none promotes nothing.
      if (!head.etag) {
        this.log.error(`image upload for form ${formId}: the store reported no etag for ${staged}`);
        return UNAVAILABLE;
      }

      const ext = extOfName(uploadId);
      const sample = await this.storage.readHead(staged, MAGIC_BYTES_SAMPLE, {
        ifMatch: head.etag,
      });
      const sniffed = sample ? await fileTypeFromBuffer(sample) : undefined;
      // An animated PNG is still a PNG to every browser.
      const actual = sniffed ? canonicalExt(sniffed.ext === 'apng' ? 'png' : sniffed.ext) : null;
      if (actual !== ext) {
        this.log.warn(
          `image rejected: ${staged} claims .${ext}, bytes say ${actual ? `.${actual}` : 'nothing known'}`,
        );
        return {
          error: 'IMAGE_TYPE_MISMATCH',
          message: 'That file does not look like the image type it was uploaded as.',
          status: 400,
        };
      }

      // Pinned to the version that was checked: a PUT that lands between the
      // checks and the copy fails the copy rather than slipping past them.
      await this.storage.copy(staged, imageKey(uploadId), { ifMatch: head.etag });
    } catch (err) {
      if (err instanceof SourceChangedError) {
        return {
          error: 'IMAGE_NOT_UPLOADED',
          message: 'The image changed while it was being checked. Upload it again.',
          status: 400,
        };
      }
      this.log.error(`failed to verify an image upload for form ${formId}: ${String(err)}`);
      return UNAVAILABLE;
    }
    return done;
  }

  /**
   * A short-lived inline GET for one public image, by name.
   *
   * Not account-scoped, by design: an image in a question is public content.
   * The name is a random uuid, so it cannot be enumerated, and it is checked
   * against FORM_IMAGE_NAME_RE before it touches a key, so no other object in
   * the bucket can be reached through here. The served type comes from the
   * extension, which `complete` matched against the bytes; the stored type is
   * never trusted. Every miss is the same 404.
   */
  async publicImage(name: string): Promise<PublicImageResult | ServiceError> {
    if (!this.storage.enabled || !FORM_IMAGE_NAME_RE.test(name)) return IMAGE_NOT_FOUND;
    try {
      const url = await this.storage.presignGet(imageKey(name), name, {
        contentType: TYPE_OF_EXT[extOfName(name)],
      });
      return {
        url,
        maxAgeSec: Math.max(0, Math.floor(this.env.UPLOAD_DOWNLOAD_TTL_SEC / 2)),
      };
    } catch (err) {
      this.log.error(`failed to sign an image read: ${String(err)}`);
      return UNAVAILABLE;
    }
  }

  private tooLarge(): ServiceError {
    return {
      error: 'IMAGE_TOO_LARGE',
      message: `That image is larger than the ${this.env.IMAGE_UPLOAD_MAX_MB} MB limit.`,
      status: 400,
    };
  }
}
