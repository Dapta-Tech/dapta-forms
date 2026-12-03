// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  INFLIGHT_MAX_AGE_MS,
  claimOnboardingStart,
  forgetConversation,
  forgetOtherWorkspaces,
  readInflight,
  readStoredConversation,
  storeConversation,
  storeInflight,
} from './conversation-store';

beforeEach(() => sessionStorage.clear());

describe('the chat kept in the tab', () => {
  it('keeps the open conversation per workspace', () => {
    storeConversation('acme', 'conv-1');
    expect(readStoredConversation('acme')).toBe('conv-1');
    expect(readStoredConversation('otra')).toBeNull();
    storeConversation('acme', null);
    expect(readStoredConversation('acme')).toBeNull();
  });

  it('ignores an id that is not one of Dapti\'s', () => {
    sessionStorage.setItem('dapti:conv:acme', '../../x');
    expect(readStoredConversation('acme')).toBeNull();
  });

  it('keeps the marker of a turn in flight, and drops a stale or broken one', () => {
    const now = Date.parse('2026-12-02T15:00:00Z');
    storeInflight('acme', { conversationId: null, question: 'Crea un form', sentAt: now });
    expect(readInflight('acme', now + 1_000)).toEqual({ conversationId: null, question: 'Crea un form', sentAt: now });
    expect(readInflight('acme', now + INFLIGHT_MAX_AGE_MS + 1)).toBeNull();
    expect(sessionStorage.getItem('dapti:inflight:acme')).toBeNull();

    sessionStorage.setItem('dapti:inflight:acme', '{not json');
    expect(readInflight('acme', now)).toBeNull();
  });

  it('forgets both on "New conversation"', () => {
    storeConversation('acme', 'conv-1');
    storeInflight('acme', { conversationId: 'conv-1', question: 'Hola', sentAt: Date.now() });
    forgetConversation('acme');
    expect(readStoredConversation('acme')).toBeNull();
    expect(readInflight('acme')).toBeNull();
  });

  it('drops what other workspaces left in the tab, and nothing else', () => {
    storeConversation('acme', 'conv-1');
    storeConversation('otra', 'conv-2');
    storeInflight('otra', { conversationId: 'conv-2', question: 'Hola', sentAt: Date.now() });
    sessionStorage.setItem('unrelated', 'keep');
    forgetOtherWorkspaces('acme');
    expect(readStoredConversation('acme')).toBe('conv-1');
    expect(sessionStorage.getItem('dapti:conv:otra')).toBeNull();
    expect(sessionStorage.getItem('dapti:inflight:otra')).toBeNull();
    expect(sessionStorage.getItem('unrelated')).toBe('keep');
  });

  it('lets the onboarding arrival clear the chat once per workspace and tab', () => {
    expect(claimOnboardingStart('acme')).toBe(true);
    // A reload or a back navigation that still carries the arrival is not a new one.
    expect(claimOnboardingStart('acme')).toBe(false);
    expect(claimOnboardingStart('otra')).toBe(true);
    // Switching workspace keeps it: coming back is not a new arrival either.
    forgetOtherWorkspaces('otra');
    expect(claimOnboardingStart('acme')).toBe(false);
  });
});
