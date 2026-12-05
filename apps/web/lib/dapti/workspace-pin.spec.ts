import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DAPTI_NOT_IN_WORKSPACE,
  daptiFetch,
  daptiTabWorkspace,
  isNotInWorkspace,
  pinDaptiWorkspace,
  readCurrentWorkspace,
  readWorkspaceChanged,
  readWorkspacePin,
} from './workspace-pin';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the workspace a tab pins', () => {
  it('accepts an id and nothing else', () => {
    expect(readWorkspacePin('acc_1-x')).toBe('acc_1-x');
    expect(readWorkspacePin('a b')).toBeNull();
    expect(readWorkspacePin('')).toBeNull();
    expect(readWorkspacePin(null)).toBeNull();
    expect(readWorkspacePin('x'.repeat(101))).toBeNull();
  });

  it('adds the pin to every chat call while a home holds it, and keeps the call\'s own headers', async () => {
    const fetchMock = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    const release = pinDaptiWorkspace('acc-1');
    await daptiFetch('/api/dapti/usage', { headers: { accept: 'application/json' } });
    const headers = new Headers((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers);
    expect(headers.get('x-dapti-workspace')).toBe('acc-1');
    expect(headers.get('accept')).toBe('application/json');
    release();
    expect(daptiTabWorkspace()).toBeNull();
    await daptiFetch('/api/dapti/usage');
    expect(new Headers((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers).has('x-dapti-workspace')).toBe(false);
  });

  it('lets an older home go without dropping the pin of the newer one', () => {
    const releaseOld = pinDaptiWorkspace('acc-1');
    const releaseNew = pinDaptiWorkspace('acc-2');
    releaseOld();
    expect(daptiTabWorkspace()).toBe('acc-2');
    releaseNew();
    expect(daptiTabWorkspace()).toBeNull();
  });

  it('reads a 409 and the current workspace, and nothing that is not one', () => {
    expect(readWorkspaceChanged({ error: 'WORKSPACE_CHANGED', current: { accountId: 'acc-2', name: 'Acme' } })).toEqual({ accountId: 'acc-2', name: 'Acme' });
    expect(readWorkspaceChanged({ error: 'DAPTI_UNAVAILABLE' })).toBeNull();
    expect(readWorkspaceChanged({ error: 'WORKSPACE_CHANGED', current: { accountId: '<x>' } })).toBeNull();
    expect(readWorkspaceChanged(null)).toBeNull();
    expect(readCurrentWorkspace({ accountId: 'acc-2', name: 'Acme' })).toEqual({ accountId: 'acc-2', name: 'Acme' });
    expect(readCurrentWorkspace({ name: 'Acme' })).toBeNull();
  });
});

describe('isNotInWorkspace', () => {
  it('reads only the stream route’s own code for a workspace with no Dapta workspace behind it', () => {
    expect(isNotInWorkspace({ error: DAPTI_NOT_IN_WORKSPACE })).toBe(true);
    expect(isNotInWorkspace({ error: 'DAPTI_UNAVAILABLE' })).toBe(false);
    expect(isNotInWorkspace(null)).toBe(false);
    expect(isNotInWorkspace('DAPTI_NOT_IN_WORKSPACE')).toBe(false);
  });
});
