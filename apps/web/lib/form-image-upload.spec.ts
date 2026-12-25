import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const presign = vi.fn();
const complete = vi.fn();
vi.mock('./form-image-actions', () => ({
  presignFormImageAction: (...a: unknown[]) => presign(...a),
  completeFormImageAction: (...a: unknown[]) => complete(...a),
}));

import { uploadFormImage } from './form-image-upload';
import { formImageErrorCode } from './form-image-errors';

const fetchMock = vi.fn();

function png(size = 10): File {
  return new File([new Uint8Array(size)], 'shot.png', { type: 'image/png' });
}

beforeEach(() => {
  presign.mockReset();
  complete.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('uploadFormImage', () => {
  it('presigns, PUTs the bytes with the signed type, completes, and returns the link', async () => {
    presign.mockResolvedValue({
      ok: true,
      uploadId: 'u.png',
      uploadUrl: 'https://bucket.example/put',
      contentType: 'image/png',
    });
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    complete.mockResolvedValue({
      ok: true,
      url: 'https://forms.example.com/img/u.png',
    });

    const file = png(42);
    expect(await uploadFormImage('form-1', file)).toEqual({
      url: 'https://forms.example.com/img/u.png',
    });
    expect(presign).toHaveBeenCalledWith('form-1', {
      contentType: 'image/png',
      size: 42,
    });
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('https://bucket.example/put');
    expect(init.method).toBe('PUT');
    expect(init.headers).toEqual({ 'Content-Type': 'image/png' });
    expect(init.body).toBe(file);
    expect(complete).toHaveBeenCalledWith('form-1', 'u.png');
  });

  it('refuses SVG and other types, and a file over the ceiling, before any call', async () => {
    const svg = new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' });
    expect(await uploadFormImage('f', svg)).toEqual({ error: 'type' });
    expect(await uploadFormImage('f', png(2_000_001), { maxMb: 2 })).toEqual({
      error: 'too_large',
    });
    expect(presign).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports the presign refusal, the PUT refusal and the completion refusal as codes', async () => {
    presign.mockResolvedValueOnce({ ok: false, error: 'disabled' });
    expect(await uploadFormImage('f', png())).toEqual({ error: 'disabled' });

    presign.mockResolvedValue({
      ok: true,
      uploadId: 'u.png',
      uploadUrl: 'https://b/put',
      contentType: 'image/png',
    });
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect(await uploadFormImage('f', png())).toEqual({ error: 'failed' });
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    expect(await uploadFormImage('f', png())).toEqual({ error: 'failed' });

    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    complete.mockResolvedValueOnce({ ok: false, error: 'mismatch' });
    expect(await uploadFormImage('f', png())).toEqual({ error: 'mismatch' });
  });
});

describe('formImageErrorCode', () => {
  it('maps the API codes and falls back to failed', () => {
    expect(formImageErrorCode('IMAGE_UPLOADS_DISABLED')).toBe('disabled');
    expect(formImageErrorCode('IMAGE_TYPE_NOT_ALLOWED')).toBe('type');
    expect(formImageErrorCode('IMAGE_TOO_LARGE')).toBe('too_large');
    expect(formImageErrorCode('IMAGE_TYPE_MISMATCH')).toBe('mismatch');
    expect(formImageErrorCode('IMAGE_NOT_UPLOADED')).toBe('not_uploaded');
    expect(formImageErrorCode('UPLOAD_UNAVAILABLE')).toBe('unavailable');
    expect(formImageErrorCode('NOT_FOUND')).toBe('failed');
    expect(formImageErrorCode(undefined)).toBe('failed');
  });
});
