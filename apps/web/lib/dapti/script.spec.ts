// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  advanceScript,
  endScript,
  hasRunningScript,
  markFirstTurn,
  nameScriptConversation,
  NO_CONVERSATION,
  readScript,
  SCRIPT_MAX_AGE_MS,
  scriptKey,
  scriptOwns,
  scriptTurn,
  startScript,
  storeScript,
  type DaptiScriptDefinition,
} from './script';
import { DAPTI_SCRIPTS, GENERAL_SCRIPT } from './script-general';
import { RECURSOS_SCRIPT } from './script-recursos';

afterEach(() => window.localStorage.clear());

const start = () => startScript(GENERAL_SCRIPT, { start: 'leads' }, 1000);

describe('the general script', () => {
  it('is one of the two scripts the home runs', () => {
    expect(DAPTI_SCRIPTS.general).toBe(GENERAL_SCRIPT);
    expect(DAPTI_SCRIPTS.recursos).toBe(RECURSOS_SCRIPT);
  });

  it('starts at the website step', () => {
    expect(start()).toMatchObject({ flow: 'general', status: 'running', step: 'website', trail: ['website'] });
  });

  it('with a website reads the brand, then builds, then shows the next steps', () => {
    let s = advanceScript(GENERAL_SCRIPT, start(), 'website', { website: 'https://acme.co' });
    expect(s.step).toBe('brand');
    s = advanceScript(GENERAL_SCRIPT, s, 'brand', { brand: null, brandApplied: false });
    expect(s.step).toBe('build');
    s = advanceScript(GENERAL_SCRIPT, s, 'build', { formId: 'f1' });
    expect(s).toMatchObject({ step: 'next', trail: ['website', 'brand', 'build', 'next'], status: 'running' });
    s = advanceScript(GENERAL_SCRIPT, s, 'next');
    expect(s).toMatchObject({ status: 'done', endedBy: 'finished' });
  });

  it('without a website goes straight to the build', () => {
    const s = advanceScript(GENERAL_SCRIPT, start(), 'website', { website: null, noWebsite: 'skipped' });
    expect(s).toMatchObject({ step: 'build', trail: ['website', 'build'] });
  });

  it('a build with no form ends the script', () => {
    const s = advanceScript(GENERAL_SCRIPT, advanceScript(GENERAL_SCRIPT, start(), 'website', { website: null }), 'build');
    expect(s).toMatchObject({ status: 'done', endedBy: 'finished' });
  });

  it('ignores an answer to a step that is not the current one', () => {
    const s = start();
    expect(advanceScript(GENERAL_SCRIPT, s, 'brand', { brand: null })).toBe(s);
    const done = endScript(s, 'cut');
    expect(advanceScript(GENERAL_SCRIPT, done, 'website', { website: null })).toBe(done);
  });

  it('keeps how it ended first', () => {
    expect(endScript(endScript(start(), 'cut'), 'left').endedBy).toBe('cut');
  });
});

describe('a generic script', () => {
  it('runs any definition of steps', () => {
    const def: DaptiScriptDefinition = {
      flow: 'recursos',
      steps: [
        { id: 'spend', block: 'ad-spend', place: 'before', next: (d) => (d.adSpend ? 'build' : null) },
        { id: 'build', block: 'build-progress', place: 'turn', next: () => null },
      ],
    };
    const s = advanceScript(def, startScript(def, { start: 'leads', guide: 'g' }), 'spend', { adSpend: '1k' });
    expect(s.step).toBe('build');
    expect(scriptTurn(s, 'first')).toEqual({ flow: 'recursos', start: 'leads', guide: 'g', adSpend: '1k' });
  });
});

describe('what a turn tells Dapti', () => {
  it('the first turn carries onboarding_start, the website and the brand', () => {
    const s = advanceScript(GENERAL_SCRIPT, start(), 'website', { website: 'https://acme.co' });
    const b = advanceScript(GENERAL_SCRIPT, s, 'brand', { brandApplied: true });
    expect(scriptTurn(b, 'first')).toEqual({ flow: 'general', start: 'leads', website: 'https://acme.co', brand: 'applied' });
  });

  it('a brand read but not applied says nothing of it', () => {
    const s = advanceScript(GENERAL_SCRIPT, start(), 'website', { website: 'https://acme.co' });
    expect(scriptTurn(advanceScript(GENERAL_SCRIPT, s, 'brand', { brandApplied: false }), 'first')).toEqual({
      flow: 'general',
      start: 'leads',
      website: 'https://acme.co',
    });
  });

  it('a turn that cuts the script carries the use case, not onboarding_start', () => {
    expect(scriptTurn(start(), 'cut')).toEqual({ flow: 'general', useCase: 'leads' });
  });
});

describe('which conversation the script belongs to', () => {
  it('runs on the empty chat before its first turn', () => {
    expect(scriptOwns(start(), null)).toBe(true);
    expect(scriptOwns(start(), 'c1')).toBe(false);
  });

  it('belongs to the conversation its first turn started', () => {
    const s = nameScriptConversation(markFirstTurn(start()), 'c1');
    expect(scriptOwns(s, 'c1')).toBe(true);
    expect(scriptOwns(s, 'c2')).toBe(false);
    expect(nameScriptConversation(s, 'c2').conversationId).toBe('c1');
  });

  it('a script left with no conversation shows nowhere', () => {
    const s = { ...endScript(start(), 'left'), conversationId: NO_CONVERSATION };
    expect(scriptOwns(s, null)).toBe(false);
  });

  it('marks the first turn once', () => {
    const s = markFirstTurn(start(), 5);
    expect(markFirstTurn(s, 9).firstTurnAt).toBe(5);
  });
});

describe('kept per workspace', () => {
  it('comes back as it was stored', () => {
    const s = advanceScript(GENERAL_SCRIPT, start(), 'website', { website: 'https://acme.co' });
    storeScript('acc1', s);
    expect(readScript('acc1')).toEqual(s);
    expect(readScript('acc2')).toBeNull();
  });

  it('ignores what it cannot read', () => {
    window.localStorage.setItem(scriptKey('acc1'), '{"v":2}');
    expect(readScript('acc1')).toBeNull();
    window.localStorage.setItem(scriptKey('acc1'), 'nope');
    expect(readScript('acc1')).toBeNull();
  });

  it('says a script runs before its first conversation, and not once it is old or done', () => {
    storeScript('acc1', startScript(GENERAL_SCRIPT, { start: 'leads' }));
    expect(hasRunningScript('acc1')).toBe(true);
    storeScript('acc1', startScript(GENERAL_SCRIPT, { start: 'leads' }, Date.now() - SCRIPT_MAX_AGE_MS - 1));
    expect(hasRunningScript('acc1')).toBe(false);
    storeScript('acc1', endScript(startScript(GENERAL_SCRIPT, { start: 'leads' }), 'cut'));
    expect(hasRunningScript('acc1')).toBe(false);
  });
});
