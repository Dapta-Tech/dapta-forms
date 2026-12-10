// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  advanceScript,
  demoTurn,
  dropDemo,
  endScript,
  hasRunningScript,
  markFirstTurn,
  nameScriptConversation,
  NO_CONVERSATION,
  readScript,
  SCRIPT_MAX_AGE_MS,
  SCRIPT_QUIET_CLASS,
  scriptContextOwns,
  scriptKey,
  scriptOwns,
  scriptArrival,
  scriptOnScreen,
  scriptProbeScript,
  scriptRunning,
  subscribeScripts,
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

describe('a script in progress, for the shell', () => {
  afterEach(() => document.documentElement.classList.remove(SCRIPT_QUIET_CLASS));
  const quiet = () => document.documentElement.classList.contains(SCRIPT_QUIET_CLASS);

  it('is a running script of that workspace, with or without its conversation, until it is old or done', () => {
    expect(scriptRunning('acc1')).toBe(false);
    storeScript('acc1', nameScriptConversation(markFirstTurn(start()), 'c1'));
    // `start()` began at 1000 ms after the epoch: long expired.
    expect(scriptRunning('acc1')).toBe(false);
    storeScript('acc1', nameScriptConversation(markFirstTurn(startScript(GENERAL_SCRIPT, { start: 'leads' })), 'c1'));
    expect(scriptRunning('acc1')).toBe(true);
    expect(hasRunningScript('acc1')).toBe(false);
    expect(scriptRunning('acc2')).toBe(false);
    storeScript('acc1', endScript(startScript(GENERAL_SCRIPT, { start: 'leads' }), 'finished'));
    expect(scriptRunning('acc1')).toBe(false);
  });

  it('tells its subscribers on every store, and on a change made in another tab', () => {
    let calls = 0;
    const off = subscribeScripts(() => (calls += 1));
    storeScript('acc1', startScript(GENERAL_SCRIPT, { start: 'leads' }));
    expect(calls).toBe(1);
    window.dispatchEvent(new StorageEvent('storage', { key: scriptKey('acc1') }));
    expect(calls).toBe(2);
    // Another key of the browser is none of its business.
    window.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }));
    expect(calls).toBe(2);
    off();
    storeScript('acc1', startScript(GENERAL_SCRIPT, { start: 'leads' }));
    expect(calls).toBe(2);
  });

  it('is on screen on the home only: on an arrival from the wizard, or while it runs', () => {
    expect(scriptArrival('?start=chat&use_case=leads')).toBe(true);
    expect(scriptArrival('start=chat&flow=recursos&guide=x')).toBe(true);
    expect(scriptArrival('?start=other')).toBe(false);
    expect(scriptArrival('')).toBe(false);
    expect(scriptOnScreen('acc1', '/admin', '?start=chat')).toBe(true);
    expect(scriptOnScreen('acc1', '/admin', '')).toBe(false);
    storeScript('acc1', startScript(GENERAL_SCRIPT, { start: 'leads' }));
    expect(scriptOnScreen('acc1', '/admin', '')).toBe(true);
    // Another page does not draw the script, even while it runs.
    expect(scriptOnScreen('acc1', '/admin/forms', '')).toBe(false);
    expect(scriptOnScreen('acc1', '/admin/forms', '?start=chat')).toBe(false);
    expect(scriptOnScreen('acc2', '/admin', '')).toBe(false);
  });

  it('storing a script leaves the class to the shell', () => {
    storeScript('acc1', startScript(GENERAL_SCRIPT, { start: 'leads' }));
    expect(quiet()).toBe(false);
  });

  it('the probe of a load of the home puts the class on for an arrival or a running script only', () => {
    const probe = (ws: string) => new Function(scriptProbeScript(ws))();
    const at = (url: string) => window.history.replaceState(null, '', url);
    try {
      at('/admin');
      window.localStorage.setItem(scriptKey('acc1'), JSON.stringify(startScript(GENERAL_SCRIPT, { start: 'leads' })));
      probe('acc2');
      expect(quiet()).toBe(false);
      probe('acc1');
      expect(quiet()).toBe(true);
      document.documentElement.classList.remove(SCRIPT_QUIET_CLASS);
      // Another page: the script is not on screen there.
      at('/admin/forms');
      probe('acc1');
      expect(quiet()).toBe(false);
      at('/admin');
      window.localStorage.setItem(scriptKey('acc1'), JSON.stringify(start()));
      probe('acc1');
      expect(quiet()).toBe(false);
      window.localStorage.setItem(scriptKey('acc1'), 'nope');
      probe('acc1');
      expect(quiet()).toBe(false);
      // An arrival from the wizard, nothing stored yet.
      window.localStorage.clear();
      at('/admin?start=chat&use_case=leads');
      probe('acc1');
      expect(quiet()).toBe(true);
    } finally {
      at('/');
    }
  });

  it('the probe escapes the workspace id', () => {
    expect(scriptProbeScript('</script><b>')).not.toContain('</script>');
  });
});

describe('the demo (script-demo.ts)', () => {
  const demo = { formId: 'frm_demo', capabilities: ['cover' as const], stops: [{ key: '__cover__', capability: 'cover' as const }] };
  const withDemo = () => startScript(GENERAL_SCRIPT, { start: 'leads', demo, formId: 'frm_demo' }, 1000, 'demo');

  it('starts at its own step and walks demo, tour, then where the button leads', () => {
    const s = advanceScript(GENERAL_SCRIPT, withDemo(), 'demo');
    expect(s).toMatchObject({ step: 'tour', trail: ['demo', 'tour'] });
    expect(advanceScript(GENERAL_SCRIPT, s, 'tour', { demoAction: 'adapt' }).step).toBe('website');
    expect(advanceScript(GENERAL_SCRIPT, s, 'tour', { demoAction: 'change' }).step).toBe('build');
    expect(advanceScript(GENERAL_SCRIPT, s, 'tour', { demoAction: 'publish' }).step).toBe('next');
    // A website already known is not asked again; its brand is read when it never was.
    expect(advanceScript(GENERAL_SCRIPT, { ...s, data: { ...s.data, website: 'https://acme.co' } }, 'tour', { demoAction: 'adapt' }).step).toBe('brand');
    expect(
      advanceScript(GENERAL_SCRIPT, { ...s, data: { ...s.data, website: 'https://acme.co', brand: null } }, 'tour', { demoAction: 'adapt' }).step,
    ).toBe('build');
    expect(advanceScript(GENERAL_SCRIPT, { ...s, data: { ...s.data, website: null } }, 'tour', { demoAction: 'adapt' }).step).toBe('build');
  });

  it('adapting ends on the next steps; asking to change the questions ends the script after its turn', () => {
    const adapt = advanceScript(GENERAL_SCRIPT, { ...withDemo(), step: 'build', data: { ...withDemo().data, demoAction: 'adapt' } }, 'build');
    expect(adapt.step).toBe('next');
    const change = advanceScript(GENERAL_SCRIPT, { ...withDemo(), step: 'build', data: { ...withDemo().data, demoAction: 'change' } }, 'build');
    expect(change).toMatchObject({ status: 'done', endedBy: 'finished' });
  });

  it('every turn names the demo and never asks to build, the website once known', () => {
    expect(scriptTurn(withDemo(), 'first')).toEqual({ flow: 'general', demo: 'frm_demo' });
    expect(scriptTurn(withDemo(), 'cut')).toEqual({ flow: 'general', demo: 'frm_demo' });
    const known = { ...withDemo(), data: { ...withDemo().data, website: 'https://acme.co', brandApplied: true } };
    expect(demoTurn(known)).toEqual({ flow: 'general', demo: 'frm_demo', website: 'https://acme.co', brand: 'applied' });
    expect(demoTurn(start())).toBeNull();
  });

  it('owns the context in its conversation only: the empty chat before one is named, then that one', () => {
    const s = withDemo();
    expect(scriptContextOwns(s, null)).toBe(true);
    expect(scriptContextOwns(s, 'conv-x')).toBe(false);
    const named = nameScriptConversation(markFirstTurn(endScript(s, 'finished'), 2000), 'conv-1');
    expect(scriptContextOwns(named, 'conv-1')).toBe(true);
    expect(scriptContextOwns(named, null)).toBe(false);
    expect(scriptContextOwns({ ...endScript(s, 'left'), conversationId: NO_CONVERSATION }, null)).toBe(false);
    expect(scriptContextOwns(endScript(s, 'expired'), null)).toBe(false);
  });

  it('a deleted demo: before anything went out the script starts over at the website question', () => {
    const atTour = advanceScript(GENERAL_SCRIPT, withDemo(), 'demo');
    const dropped = dropDemo(atTour);
    expect(dropped).toMatchObject({ status: 'running', step: 'website', trail: ['website'] });
    expect(dropped.data.demo).toBeUndefined();
    expect(dropped.data.formId).toBeUndefined();
    // Then it builds like the general one: onboarding_start on its first turn.
    const build = advanceScript(GENERAL_SCRIPT, dropped, 'website', { website: null });
    expect(scriptTurn(build, 'first')).toEqual({ flow: 'general', start: 'leads', noWebsite: true });
  });

  it('a deleted demo after the website was asked keeps the step; after the first turn only the context goes', () => {
    const atWebsite = advanceScript(GENERAL_SCRIPT, advanceScript(GENERAL_SCRIPT, withDemo(), 'demo'), 'tour', { demoAction: 'adapt' });
    expect(dropDemo(atWebsite)).toMatchObject({ step: 'website', data: { start: 'leads' } });
    expect(dropDemo(atWebsite).data.demoAction).toBeUndefined();
    const sent = markFirstTurn({ ...atWebsite, step: 'build' }, 3000);
    const after = dropDemo(sent);
    expect(after.step).toBe('build');
    expect(after.data.demo).toBeUndefined();
    expect(demoTurn(after)).toBeNull();
    expect(dropDemo(start())).toEqual(start());
  });
});
