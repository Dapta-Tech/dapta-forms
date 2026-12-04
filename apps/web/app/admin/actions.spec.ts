import { beforeEach, describe, expect, it, vi } from 'vitest';

const setFormSlug = vi.fn();
const me = vi.fn();
const getForm = vi.fn();
vi.mock('@/lib/admin-api', () => ({
  adminApi: {
    setFormSlug: (...a: unknown[]) => setFormSlug(...a),
    getForm: (...a: unknown[]) => getForm(...a),
    me: () => me(),
  },
  ApiError: class ApiError extends Error {},
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { loadFormVersionAction, renameFormSlugAction } from './actions';

describe('renameFormSlugAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('hands the editor the neutral link, not one naming whoever renamed it', async () => {
    setFormSlug.mockResolvedValue({ id: 'form-1', slug: 'spring-launch' });
    me.mockResolvedValue({ accountCode: 'acme', handle: 'alex-rivera' });

    await expect(renameFormSlugAction('form-1', 'spring-launch')).resolves.toEqual({
      ok: true,
      slug: 'spring-launch',
      publicPath: '/acme/f/spring-launch',
    });
    expect(setFormSlug).toHaveBeenCalledWith('form-1', 'spring-launch');
  });
});

describe('loadFormVersionAction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const liveConfig = {
    version: 1,
    steps: [{ key: 'size', type: 'single_choice', question: 'Size?', options: [{ label: 'S', value: 's' }] }],
  };
  const draftConfig = { version: 1, steps: [] };

  it('returns what the editor page would load: the pending draft, its stamp and the live locks', async () => {
    getForm.mockResolvedValue({
      id: 'form-1',
      name: 'Saved elsewhere',
      slug: 'spring',
      config: liveConfig,
      draftConfig,
      updatedAt: 1700,
      previousPublishedAt: 1500,
    });

    await expect(loadFormVersionAction('form-1', 'spring')).resolves.toEqual({
      ok: true,
      updatedAt: 1700,
      saved: { name: 'Saved elsewhere', config: draftConfig },
      hasDraft: true,
      previousPublishedAt: 1500,
      live: true,
      locks: { size: ['s'] },
    });
    expect(getForm).toHaveBeenCalledWith('form-1');
    // Same slug: no second read for a path that did not move.
    expect(me).not.toHaveBeenCalled();
  });

  it('without a draft it returns the live config, and a moved slug brings the new path', async () => {
    getForm.mockResolvedValue({
      id: 'form-1',
      name: 'Live',
      slug: 'autumn',
      config: liveConfig,
      draftConfig: null,
      updatedAt: 1800,
    });
    me.mockResolvedValue({ accountCode: 'acme' });

    const res = await loadFormVersionAction('form-1', 'spring');
    expect(res).toMatchObject({
      ok: true,
      saved: { name: 'Live', config: liveConfig },
      hasDraft: false,
      previousPublishedAt: null,
      publicPath: '/acme/f/autumn',
    });
  });

  it('a form never published reads as not live, with its draft as the saved config', async () => {
    getForm.mockResolvedValue({
      id: 'form-1',
      name: 'Born a draft',
      slug: 'spring',
      config: { version: 1, steps: [] },
      draftConfig: liveConfig,
      updatedAt: 1900,
    });
    const res = await loadFormVersionAction('form-1', 'spring');
    expect(res).toMatchObject({ ok: true, live: false, hasDraft: true, saved: { config: liveConfig } });
  });

  it('a failed read is ok: false, never an empty form', async () => {
    getForm.mockRejectedValue(new Error('network'));
    await expect(loadFormVersionAction('form-1', 'spring')).resolves.toEqual({ ok: false });
  });
});
