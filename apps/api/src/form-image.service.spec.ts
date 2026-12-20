/**
 * Images pasted into a question in the builder, server side.
 *
 * Three boundaries: `presign` (claims only, from a signed-in author),
 * `complete` (the object itself, before it becomes public) and `publicImage`
 * (anonymous, by name only). The storage adapter is a fake, so these pin our
 * rules rather than the SDK's.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createDb, createForm, migrate, seed, sql, type Db } from '@quill/db';
import type { ServerEnv } from '@quill/config/env';
import {
  FORM_IMAGE_NAME_RE,
  FormImageService,
  formImagePresignSchema,
  formImageUrl,
} from './form-image.service';
import { SourceChangedError, type InlineDisposition, type ObjectStorage, type StoredObject } from './storage';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const GIF = new TextEncoder().encode('GIF89a\u0001\u0000\u0001\u0000');
const WEBP = new Uint8Array([
  ...new TextEncoder().encode('RIFF'),
  0x24,
  0,
  0,
  0,
  ...new TextEncoder().encode('WEBPVP8 '),
  0x18,
  0,
  0,
  0,
]);
const HTML = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');
const PDF = new TextEncoder().encode('%PDF-1.7\n');

class FakeStorage implements ObjectStorage {
  objects = new Map<string, { size: number; head: Uint8Array }>();
  copies: Array<{ from: string; to: string }> = [];
  signed: Array<{ key: string; contentType: string }> = [];
  reads: Array<{
    key: string;
    filename: string;
    inline: InlineDisposition | undefined;
  }> = [];

  constructor(readonly enabled = true) {}

  async presignPut(key: string, contentType: string): Promise<string> {
    this.signed.push({ key, contentType });
    return `https://bucket.example/${key}?sig=put`;
  }
  async presignGet(key: string, filename: string, inline?: InlineDisposition): Promise<string> {
    this.reads.push({ key, filename, inline });
    return `https://bucket.example/${key}?sig=get`;
  }
  /** One etag per stored object, as S3 gives each PUT its own. */
  private etags = new WeakMap<object, string>();
  private nextEtag = 0;
  etagOf(o: object): string {
    let tag = this.etags.get(o);
    if (!tag) this.etags.set(o, (tag = `"v${++this.nextEtag}"`));
    return tag;
  }
  private pinned(key: string, ifMatch: string | null | undefined) {
    const o = this.objects.get(key);
    if (o && ifMatch && this.etagOf(o) !== ifMatch) throw new SourceChangedError();
    return o;
  }

  async head(key: string): Promise<StoredObject | null> {
    const o = this.objects.get(key);
    return o ? { size: o.size, contentType: 'text/html', etag: this.etagOf(o) } : null;
  }
  async readHead(
    key: string,
    bytes: number,
    opts: { ifMatch?: string | null } = {},
  ): Promise<Uint8Array | null> {
    return this.pinned(key, opts.ifMatch)?.head.slice(0, bytes) ?? null;
  }
  async copy(from: string, to: string, opts: { ifMatch?: string | null } = {}): Promise<void> {
    const o = this.pinned(from, opts.ifMatch);
    this.copies.push({ from, to });
    if (o) this.objects.set(to, o);
  }
  async deletePrefix(): Promise<number> {
    return 0;
  }
}

class UnsignableStorage extends FakeStorage {
  override async presignPut(): Promise<string> {
    throw new Error('Could not load credentials from any providers');
  }
  override async presignGet(): Promise<string> {
    throw new Error('Could not load credentials from any providers');
  }
}

const ENV = {
  IMAGE_UPLOAD_MAX_MB: 5,
  UPLOAD_PRESIGN_TTL_SEC: 600,
  UPLOAD_DOWNLOAD_TTL_SEC: 300,
  PUBLIC_APP_URL: 'https://forms.example.com/',
} as unknown as ServerEnv;

let db: Db;
let storage: FakeStorage;
let svc: FormImageService;
let form: { id: string; accountId: string };

beforeEach(async () => {
  db = await createDb('file::memory:');
  await migrate(db);
  await seed(db); // account "acme" + form "lead-qualifier"
  const row = await db.get<{ id: string; account_id: string }>(
    sql`SELECT id, account_id FROM form WHERE slug = 'lead-qualifier' LIMIT 1`,
  );
  form = { id: row!.id, accountId: row!.account_id };
  storage = new FakeStorage();
  svc = new FormImageService(db, ENV, storage);
});

/** Presign, then plant the object the browser would have PUT. */
async function upload(contentType: string, bytes: Uint8Array, size = bytes.length) {
  const r = await svc.presign(form.accountId, form.id, { contentType, size });
  if ('error' in r) throw new Error(`presign failed: ${r.error}`);
  const key = storage.signed.at(-1)!.key;
  storage.objects.set(key, { size, head: bytes });
  return { ...r, key };
}

describe('presign', () => {
  it('signs a staging key scoped to the account and form, under incoming/', async () => {
    const r = await svc.presign(form.accountId, form.id, {
      contentType: 'image/png',
      size: 1000,
    });
    expect(r).toMatchObject({
      contentType: 'image/png',
      expiresInSec: 600,
      uploadUrl: expect.stringMatching(/^https:/),
    });
    const ok = r as { uploadId: string };
    expect(ok.uploadId).toMatch(FORM_IMAGE_NAME_RE);
    expect(ok.uploadId.endsWith('.png')).toBe(true);
    expect(storage.signed).toEqual([
      {
        key: `incoming/images/${form.accountId}/${form.id}/${ok.uploadId}`,
        contentType: 'image/png',
      },
    ]);
  });

  it('maps each allowed type to its one extension', async () => {
    for (const [type, ext] of [
      ['image/png', 'png'],
      ['image/jpeg', 'jpg'],
      ['image/webp', 'webp'],
      ['image/gif', 'gif'],
    ] as const) {
      const r = (await svc.presign(form.accountId, form.id, {
        contentType: type,
        size: 10,
      })) as { uploadId: string };
      expect(r.uploadId.endsWith(`.${ext}`), type).toBe(true);
    }
  });

  it('refuses SVG and every other type, signing nothing', async () => {
    for (const contentType of [
      'image/svg+xml',
      'text/html',
      'application/pdf',
      'image/heic',
      'image/png; x=1',
      '',
    ]) {
      expect(
        await svc.presign(form.accountId, form.id, { contentType, size: 10 }),
        contentType,
      ).toMatchObject({
        error: 'IMAGE_TYPE_NOT_ALLOWED',
        status: 400,
      });
    }
    expect(storage.signed).toEqual([]);
  });

  it('refuses a claimed size over the ceiling, and takes one exactly at it', async () => {
    expect(
      await svc.presign(form.accountId, form.id, {
        contentType: 'image/png',
        size: 5_000_001,
      }),
    ).toMatchObject({
      error: 'IMAGE_TOO_LARGE',
      status: 400,
    });
    expect(
      await svc.presign(form.accountId, form.id, {
        contentType: 'image/png',
        size: 5_000_000,
      }),
    ).not.toHaveProperty('error');
  });

  it('404s IMAGE_UPLOADS_DISABLED on a deployment with no bucket', async () => {
    const off = new FormImageService(db, ENV, new FakeStorage(false));
    expect(
      await off.presign(form.accountId, form.id, {
        contentType: 'image/png',
        size: 1,
      }),
    ).toMatchObject({
      error: 'IMAGE_UPLOADS_DISABLED',
      status: 404,
    });
  });

  it('404s a form of another account, or no form at all', async () => {
    expect(
      await svc.presign('another-account', form.id, {
        contentType: 'image/png',
        size: 1,
      }),
    ).toMatchObject({
      error: 'NOT_FOUND',
      status: 404,
    });
    expect(
      await svc.presign(form.accountId, 'no-such-form', {
        contentType: 'image/png',
        size: 1,
      }),
    ).toMatchObject({
      status: 404,
    });
    expect(storage.signed).toEqual([]);
  });

  it('reports a signing failure as a 503, not as a bad image', async () => {
    const broken = new FormImageService(db, ENV, new UnsignableStorage());
    expect(
      await broken.presign(form.accountId, form.id, {
        contentType: 'image/png',
        size: 1,
      }),
    ).toMatchObject({
      error: 'UPLOAD_UNAVAILABLE',
      status: 503,
    });
  });
});

describe('the presign body', () => {
  it('normalizes the type and refuses anything else in the body', () => {
    expect(formImagePresignSchema.parse({ contentType: ' Image/PNG ', size: 3 })).toEqual({
      contentType: 'image/png',
      size: 3,
    });
    expect(() => formImagePresignSchema.parse({ contentType: 'image/png', size: 0 })).toThrow();
    expect(() => formImagePresignSchema.parse({ contentType: 'image/png', size: 1.5 })).toThrow();
    expect(() =>
      formImagePresignSchema.parse({
        contentType: 'image/png',
        size: 1,
        key: 'x',
      }),
    ).toThrow();
  });
});

describe('complete', () => {
  it('verifies each type by its bytes and promotes it to images/<name>', async () => {
    for (const [type, bytes] of [
      ['image/png', PNG],
      ['image/jpeg', JPEG],
      ['image/gif', GIF],
      ['image/webp', WEBP],
    ] as const) {
      const up = await upload(type, bytes);
      const r = await svc.complete(form.accountId, form.id, up.uploadId);
      expect(r, type).toEqual({
        name: up.uploadId,
        path: `/img/${up.uploadId}`,
        url: `https://forms.example.com/img/${up.uploadId}`,
      });
      expect(storage.copies.at(-1)).toEqual({
        from: up.key,
        to: `images/${up.uploadId}`,
      });
    }
  });

  it('never writes an image twice: a second finish returns the same link', async () => {
    const up = await upload('image/png', PNG);
    const first = await svc.complete(form.accountId, form.id, up.uploadId);
    const copies = storage.copies.length;
    // The staged object is replaced after the first finish (a re-PUT on the
    // still-live upload URL); the promoted image must not follow it.
    storage.objects.set(up.key, { size: 50 * 1024 * 1024, head: HTML });
    const second = await svc.complete(form.accountId, form.id, up.uploadId);
    expect(second).toEqual(first);
    expect(storage.copies.length).toBe(copies);
  });

  it('refuses an upload that changed between its checks and its copy', async () => {
    class RacingStorage extends FakeStorage {
      override async copy(): Promise<void> {
        throw new SourceChangedError();
      }
    }
    const racing = new RacingStorage();
    const raced = new FormImageService(db, ENV, racing);
    const r = await raced.presign(form.accountId, form.id, { contentType: 'image/png', size: PNG.length });
    const id = (r as { uploadId: string }).uploadId;
    racing.objects.set(racing.signed.at(-1)!.key, { size: PNG.length, head: PNG });
    expect(await raced.complete(form.accountId, form.id, id)).toMatchObject({
      error: 'IMAGE_NOT_UPLOADED',
      status: 400,
    });
  });

  it('sniffs only the version it checked: an image swapped in for the read is refused', async () => {
    // A re-PUT on the live upload URL swaps a real image in after the HEAD,
    // so the sniff would pass, and could put the original back before the
    // copy, whose etag pin would then pass too. The pinned read refuses it.
    class SwappingStorage extends FakeStorage {
      override async readHead(
        key: string,
        bytes: number,
        opts: { ifMatch?: string | null } = {},
      ): Promise<Uint8Array | null> {
        const original = this.objects.get(key)!;
        this.objects.set(key, { size: PNG.length, head: PNG });
        try {
          return await super.readHead(key, bytes, opts);
        } finally {
          this.objects.set(key, original); // same object, same etag
        }
      }
    }
    const swapping = new SwappingStorage();
    const svc2 = new FormImageService(db, ENV, swapping);
    const r = await svc2.presign(form.accountId, form.id, { contentType: 'image/png', size: HTML.length });
    const id = (r as { uploadId: string }).uploadId;
    swapping.objects.set(swapping.signed.at(-1)!.key, { size: HTML.length, head: HTML });
    expect(await svc2.complete(form.accountId, form.id, id)).toMatchObject({
      error: 'IMAGE_NOT_UPLOADED',
      status: 400,
    });
    expect(swapping.copies).toEqual([]);
  });

  it('promotes nothing when the store reports no etag to pin the checks to', async () => {
    class UntaggedStorage extends FakeStorage {
      override async head(key: string): Promise<StoredObject | null> {
        const h = await super.head(key);
        return h ? { ...h, etag: null } : null;
      }
    }
    const untagged = new UntaggedStorage();
    const svc2 = new FormImageService(db, ENV, untagged);
    const r = await svc2.presign(form.accountId, form.id, { contentType: 'image/png', size: PNG.length });
    const id = (r as { uploadId: string }).uploadId;
    untagged.objects.set(untagged.signed.at(-1)!.key, { size: PNG.length, head: PNG });
    expect(await svc2.complete(form.accountId, form.id, id)).toMatchObject({ status: 503 });
    expect(untagged.copies).toEqual([]);
  });

  it('returns a null url, and the path, without PUBLIC_APP_URL', async () => {
    const bare = new FormImageService(db, { ...ENV, PUBLIC_APP_URL: '' } as ServerEnv, storage);
    const r = await bare.presign(form.accountId, form.id, {
      contentType: 'image/png',
      size: PNG.length,
    });
    const id = (r as { uploadId: string }).uploadId;
    storage.objects.set(storage.signed.at(-1)!.key, {
      size: PNG.length,
      head: PNG,
    });
    expect(await bare.complete(form.accountId, form.id, id)).toEqual({
      name: id,
      path: `/img/${id}`,
      url: null,
    });
  });

  it('refuses bytes that are not the type they were uploaded as, promoting nothing', async () => {
    for (const [type, bytes] of [
      ['image/png', HTML],
      ['image/png', JPEG],
      ['image/jpeg', PDF],
      ['image/gif', PNG],
      ['image/webp', new Uint8Array()],
    ] as const) {
      const up = await upload(type, bytes, Math.max(bytes.length, 1));
      expect(await svc.complete(form.accountId, form.id, up.uploadId), type).toMatchObject({
        error: 'IMAGE_TYPE_MISMATCH',
        status: 400,
      });
    }
    expect(storage.copies).toEqual([]);
  });

  it('refuses an object over the ceiling whatever size was claimed', async () => {
    const up = await upload('image/png', PNG, 100);
    storage.objects.set(up.key, { size: 5_000_001, head: PNG });
    expect(await svc.complete(form.accountId, form.id, up.uploadId)).toMatchObject({
      error: 'IMAGE_TOO_LARGE',
    });
    expect(storage.copies).toEqual([]);
  });

  it('400s IMAGE_NOT_UPLOADED when nothing landed, or it expired', async () => {
    const r = (await svc.presign(form.accountId, form.id, {
      contentType: 'image/png',
      size: 10,
    })) as {
      uploadId: string;
    };
    expect(await svc.complete(form.accountId, form.id, r.uploadId)).toMatchObject({
      error: 'IMAGE_NOT_UPLOADED',
      status: 400,
    });
  });

  it('cannot finish an upload minted for another form or account', async () => {
    const up = await upload('image/png', PNG);
    expect(await svc.complete('another-account', form.id, up.uploadId)).toMatchObject({
      status: 404,
    });
    const created = await createForm(db, form.accountId, { name: 'Other' });
    if (!created.ok) throw new Error('could not create a second form');
    expect(await svc.complete(form.accountId, created.value.id, up.uploadId)).toMatchObject({
      error: 'IMAGE_NOT_UPLOADED',
    });
    expect(storage.copies).toEqual([]);
  });

  it('refuses a malformed upload id before touching storage', async () => {
    for (const id of [
      '../uploads/x.png',
      'abc.png',
      '00000000-0000-0000-0000-000000000000.svg',
      '00000000-0000-0000-0000-000000000000.PNG',
      '00000000-0000-0000-0000-000000000000.png/../../x',
    ]) {
      expect(await svc.complete(form.accountId, form.id, id), id).toMatchObject({
        error: 'BAD_REQUEST',
        status: 400,
      });
    }
  });

  it('404s IMAGE_UPLOADS_DISABLED on a deployment with no bucket', async () => {
    const off = new FormImageService(db, ENV, new FakeStorage(false));
    expect(
      await off.complete(form.accountId, form.id, '00000000-0000-0000-0000-000000000000.png'),
    ).toMatchObject({
      error: 'IMAGE_UPLOADS_DISABLED',
      status: 404,
    });
  });
});

describe('publicImage', () => {
  const NAME = '0f8fad5b-d9cb-469f-a165-70867728950e.webp';

  it('signs an inline GET under the type of the extension, cacheable for half its life', async () => {
    expect(await svc.publicImage(NAME)).toEqual({
      url: `https://bucket.example/images/${NAME}?sig=get`,
      maxAgeSec: 150,
    });
    expect(storage.reads).toEqual([
      {
        key: `images/${NAME}`,
        filename: NAME,
        inline: { contentType: 'image/webp' },
      },
    ]);
  });

  it('serves jpg as image/jpeg', async () => {
    await svc.publicImage('0f8fad5b-d9cb-469f-a165-70867728950e.jpg');
    expect(storage.reads[0]?.inline).toEqual({ contentType: 'image/jpeg' });
  });

  it('404s every name that is not exactly <uuid>.<allowed ext>, signing nothing', async () => {
    for (const name of [
      '',
      'x.png',
      '0f8fad5b-d9cb-469f-a165-70867728950e',
      '0f8fad5b-d9cb-469f-a165-70867728950e.svg',
      '0f8fad5b-d9cb-469f-a165-70867728950e.jpeg',
      '0F8FAD5B-D9CB-469F-A165-70867728950E.png',
      '../uploads/0f8fad5b-d9cb-469f-a165-70867728950e.png',
      '0f8fad5b-d9cb-469f-a165-70867728950e.png\n',
      '------------------------------------.png',
    ]) {
      expect(await svc.publicImage(name), JSON.stringify(name)).toEqual({
        error: 'NOT_FOUND',
        message: 'Image not found.',
        status: 404,
      });
    }
    expect(storage.reads).toEqual([]);
  });

  it('answers the same 404 with no bucket', async () => {
    const off = new FormImageService(db, ENV, new FakeStorage(false));
    expect(await off.publicImage(NAME)).toMatchObject({
      error: 'NOT_FOUND',
      status: 404,
    });
  });

  it('reports a signing failure as a 503', async () => {
    const broken = new FormImageService(db, ENV, new UnsignableStorage());
    expect(await broken.publicImage(NAME)).toMatchObject({
      error: 'UPLOAD_UNAVAILABLE',
      status: 503,
    });
  });
});

describe('formImageUrl', () => {
  it('builds the link on the public web origin, or nothing without one', () => {
    expect(formImageUrl('https://forms.example.com//', 'a.png')).toBe(
      'https://forms.example.com/img/a.png',
    );
    expect(formImageUrl('', 'a.png')).toBeNull();
    expect(formImageUrl(undefined, 'a.png')).toBeNull();
  });
});
