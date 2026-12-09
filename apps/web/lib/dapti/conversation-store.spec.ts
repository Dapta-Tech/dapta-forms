// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  INFLIGHT_MAX_AGE_MS,
  claimOnboardingStart,
  forgetConversation,
  forgetOtherWorkspaces,
  hasConversationToRestore,
  nameInflight,
  readClosedForms,
  readInflight,
  RESTORING_CLASS,
  restoreProbeScript,
  readStoredConversation,
  storeClosedForms,
  storeConversation,
  storeInflight,
} from './conversation-store';

beforeEach(() => sessionStorage.clear());

describe('the forms closed in a conversation', () => {
  it('keeps them per conversation, and drops what is not an id', () => {
    storeClosedForms('conv-1', ['frm_1', 'frm_2']);
    expect(readClosedForms('conv-1')).toEqual(['frm_1', 'frm_2']);
    expect(readClosedForms('conv-2')).toEqual([]);
    expect(readClosedForms(null)).toEqual([]);
    sessionStorage.setItem('dapti:closed:conv-3', JSON.stringify(['ok', '../x', 4]));
    expect(readClosedForms('conv-3')).toEqual(['ok']);
    sessionStorage.setItem('dapti:closed:conv-4', '{');
    expect(readClosedForms('conv-4')).toEqual([]);
    storeClosedForms('conv-1', []);
    expect(sessionStorage.getItem('dapti:closed:conv-1')).toBeNull();
    storeClosedForms(null, ['frm_1']);
    expect(sessionStorage.length).toBe(2);
  });
});

describe('the chat kept in the tab', () => {
  it('names the conversation of a first turn on its marker, and never renames one', () => {
    storeInflight('acme', { conversationId: null, question: 'Hola', sentAt: Date.now() });
    nameInflight('acme', 'conv-9');
    expect(readInflight('acme')?.conversationId).toBe('conv-9');
    nameInflight('acme', 'conv-10');
    expect(readInflight('acme')?.conversationId).toBe('conv-9');
    nameInflight('otra', 'conv-1');
    expect(readInflight('otra')).toBeNull();
  });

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

describe('the restore probe of a reload', () => {
  const run = (workspace: string, path = '/admin', search = '') => {
    document.documentElement.className = '';
    window.history.replaceState(null, '', `${path}${search}`);
    new Function(restoreProbeScript(workspace))();
    return document.documentElement.classList.contains(RESTORING_CLASS);
  };

  it('hides the start page only on the home, with a conversation or a turn kept for this workspace', () => {
    expect(run('acme')).toBe(false);
    expect(hasConversationToRestore('acme')).toBe(false);
    storeConversation('acme', 'conv-1');
    expect(hasConversationToRestore('acme')).toBe(true);
    expect(run('acme')).toBe(true);
    expect(run('otra')).toBe(false);
    expect(run('acme', '/admin/forms')).toBe(false);
    // An arrival from the wizard starts empty.
    expect(run('acme', '/admin', '?start=chat')).toBe(false);
    storeConversation('acme', null);
    storeInflight('acme', { conversationId: null, question: 'Hola', sentAt: Date.now() });
    expect(run('acme')).toBe(true);
    window.history.replaceState(null, '', '/');
    document.documentElement.className = '';
  });

  it('puts the account id in the script as an escaped JSON string', () => {
    const script = restoreProbeScript('a"</script><b');
    expect(script).not.toContain('</script>');
    expect(script).toContain('\\u003c/script>');
  });
});
