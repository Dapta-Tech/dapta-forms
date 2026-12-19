/**
 * The server side of the onboarding script's brand steps: reading a site
 * saves nothing, a kit the workspace already had comes back with it, and what
 * the person confirmed is saved over the whole kit. None of them throws.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ websiteBranding: vi.fn(), getBranding: vi.fn(), saveBranding: vi.fn(), linkPage: vi.fn(), listForms: vi.fn() }));
vi.mock('@/lib/admin-api', () => ({ adminApi: api }));
vi.mock('next/navigation', () => ({ unstable_rethrow: vi.fn() }));

import { findOnboardingFormAction, readOnboardingBrandAction, readWorkspaceBrandAction, saveOnboardingBrandAction } from './dapti-onboarding-actions';

const WS = { workspace: 'acc_1' };

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  api.getBranding.mockResolvedValue({ config: null });
  api.linkPage.mockResolvedValue({ live: false });
  api.saveBranding.mockResolvedValue({ ok: true });
});

describe('readOnboardingBrandAction', () => {
  it('reads the site and the kit of the tab’s workspace, and saves nothing', async () => {
    api.websiteBranding.mockResolvedValue({
      siteName: 'Acme',
      suggested: { logo: 'https://acme.co/logo.png', primaryColor: '#0B7285', fontFamily: 'poppins' },
      fonts: { detected: ['Poppins'] },
    });
    api.getBranding.mockResolvedValue({ config: { primaryColor: '#111111' } });
    api.linkPage.mockResolvedValue({ live: true });
    await expect(readOnboardingBrandAction('acme.co', 'acc_1')).resolves.toEqual({
      ok: true,
      brand: { siteName: 'Acme', logo: 'https://acme.co/logo.png', primaryColor: '#0B7285', fontFamily: 'poppins', fontName: 'Poppins' },
      kit: { primaryColor: '#111111' },
      pageLive: true,
    });
    expect(api.websiteBranding).toHaveBeenCalledWith('https://acme.co', WS);
    expect(api.getBranding).toHaveBeenCalledWith(WS);
    expect(api.saveBranding).not.toHaveBeenCalled();
  });

  it('a site with no logo, color nor name is as good as unread; a font alone does not count', async () => {
    api.websiteBranding.mockResolvedValue({ suggested: { fontFamily: 'poppins' } });
    await expect(readOnboardingBrandAction('acme.co', 'acc_1')).resolves.toEqual({ ok: true, brand: null, kit: null, pageLive: false });
  });

  it('a site that cannot be read still gives the kit', async () => {
    api.websiteBranding.mockRejectedValue(new Error('timeout'));
    api.getBranding.mockResolvedValue({ config: { primaryColor: '#111111' } });
    await expect(readOnboardingBrandAction('acme.co', 'acc_1')).resolves.toEqual({ ok: false, kit: { primaryColor: '#111111' }, pageLive: false });
  });

  it.each([
    ['not a site', 'acc_1'],
    ['acme.co', '../other'],
  ])('asks nothing for %s in %s', async (site, workspace) => {
    await expect(readOnboardingBrandAction(site, workspace)).resolves.toMatchObject({ ok: false });
    expect(api.websiteBranding).not.toHaveBeenCalled();
  });
});

describe('readWorkspaceBrandAction', () => {
  it('a kit with nothing in it is no kit, and a read that fails says none', async () => {
    api.getBranding.mockResolvedValue({ config: { logo: null } });
    await expect(readWorkspaceBrandAction('acc_1')).resolves.toEqual({ kit: null, pageLive: false });
    api.getBranding.mockRejectedValue(new Error('down'));
    api.linkPage.mockRejectedValue(new Error('down'));
    await expect(readWorkspaceBrandAction('acc_1')).resolves.toEqual({ kit: null, pageLive: false });
  });
});

describe('saveOnboardingBrandAction', () => {
  it('saves what was confirmed over the kit there was, and keeps the rest of it', async () => {
    api.getBranding.mockResolvedValue({ config: { logo: 'https://acme.co/old.png', primaryColor: '#111111', foreground: '#222222', background: '#FFFFFF' } });
    const choice = { logo: 'https://acme.co/logo.png', primaryColor: '#0B7285', background: '#FFFFFF' };
    await expect(saveOnboardingBrandAction(choice, 'acc_1')).resolves.toEqual({ ok: true });
    expect(api.saveBranding).toHaveBeenCalledWith(expect.objectContaining({ ...choice, foreground: '#222222' }), WS);
  });

  it('a new background drops the text color picked for the old one', async () => {
    api.getBranding.mockResolvedValue({ config: { foreground: '#111111', background: '#FFFFFF' } });
    await saveOnboardingBrandAction({ background: '#101010' }, 'acc_1');
    expect(api.saveBranding.mock.calls[0]![0]).toMatchObject({ background: '#101010', foreground: null });
  });

  it('a save that is refused says so, and throws nothing', async () => {
    api.saveBranding.mockRejectedValue(new Error('forbidden'));
    await expect(saveOnboardingBrandAction({ primaryColor: '#0B7285' }, 'acc_1')).resolves.toEqual({ ok: false });
    await expect(saveOnboardingBrandAction({ primaryColor: 'javascript:x' }, 'acc_1')).resolves.toEqual({ ok: false });
  });
});

describe('findOnboardingFormAction', () => {
  const made = (id: string, ago: number) => ({ id, createdAt: Date.now() - ago });

  it('the one form made since the build was sent, in the tab’s workspace', async () => {
    api.listForms.mockResolvedValue([made('old', 60_000), made('new', 5_000)]);
    await expect(findOnboardingFormAction(30_000, 'acc_1')).resolves.toBe('new');
    expect(api.listForms).toHaveBeenCalledWith(WS);
  });

  it('of a build that was stopped, only the one made by then: never one the person made after it', async () => {
    api.listForms.mockResolvedValue([made('theirs', 5_000)]);
    await expect(findOnboardingFormAction(300_000, 'acc_1', 120_000)).resolves.toBeNull();
    // Dapti may save it a moment after the stop.
    api.listForms.mockResolvedValue([made('theirs', 5_000), made('build', 115_000)]);
    await expect(findOnboardingFormAction(300_000, 'acc_1', 120_000)).resolves.toBe('build');
    await expect(findOnboardingFormAction(300_000, 'acc_1', Number.NaN)).resolves.toBeNull();
  });

  it('never guesses: none, two, a bad time or a failed read', async () => {
    api.listForms.mockResolvedValue([made('old', 60_000)]);
    await expect(findOnboardingFormAction(30_000, 'acc_1')).resolves.toBeNull();
    api.listForms.mockResolvedValue([made('a', 1_000), made('b', 2_000)]);
    await expect(findOnboardingFormAction(30_000, 'acc_1')).resolves.toBeNull();
    await expect(findOnboardingFormAction(Number.NaN, 'acc_1')).resolves.toBeNull();
    api.listForms.mockRejectedValue(new Error('down'));
    await expect(findOnboardingFormAction(30_000, 'acc_1')).resolves.toBeNull();
  });
});
