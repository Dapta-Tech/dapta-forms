// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  adoptKept,
  advanceScript,
  backToStep,
  beforeBuild,
  demoTurn,
  dropForm,
  endScript,
  endTurn,
  hasRunningScript,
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
  startTurn,
  storeScript,
  type DaptiScriptData,
  type DaptiScriptDefinition,
  type DaptiScriptState,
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

  /** The steps a person walks through with these answers, from the website to where the script stops. */
  const walk = (answers: Record<string, Partial<DaptiScriptData>>) => {
    let s = start();
    while (s.status === 'running' && answers[s.step]) s = advanceScript(GENERAL_SCRIPT, s, s.step, answers[s.step]);
    return s.trail;
  };
  const rest = { brand: {}, questions: { questions: [{ label: 'Your name?' }] }, build: { formId: 'f1' } };

  it('with a website: reads it, shows the brand, the questions, then builds', () => {
    expect(walk({ website: { website: 'https://acme.co' }, reading: { brand: { logo: 'https://acme.co/l.png' } }, ...rest })).toEqual([
      'website',
      'reading',
      'brand',
      'questions',
      'build',
      'next',
    ]);
  });

  it('with no website: the business and the logo come before the brand', () => {
    expect(walk({ website: { website: null }, business: {}, logo: { logo: null }, ...rest })).toEqual([
      'website',
      'business',
      'logo',
      'brand',
      'questions',
      'build',
      'next',
    ]);
  });

  it('a website that cannot be read asks the same as none, and a kit with a logo skips asking for one', () => {
    expect(walk({ website: { website: 'https://acme.co' }, reading: { brand: null, unread: true }, business: {}, logo: {}, ...rest })).toEqual([
      'website',
      'reading',
      'business',
      'logo',
      'brand',
      'questions',
      'build',
      'next',
    ]);
    expect(
      walk({ website: { website: null, kit: { logo: 'https://acme.co/l.png' } }, business: {}, ...rest }),
    ).toEqual(['website', 'business', 'brand', 'questions', 'build', 'next']);
  });

  it('questions of their own: pasted, then the same steps', () => {
    expect(walk({ website: { own: true }, paste: {}, business: {}, logo: {}, ...rest })).toEqual([
      'website',
      'paste',
      'business',
      'logo',
      'brand',
      'questions',
      'build',
      'next',
    ]);
  });

  it('keeps where in the conversation each step was answered, and going back drops what came after', () => {
    const s = advanceScript(GENERAL_SCRIPT, advanceScript(GENERAL_SCRIPT, start(), 'website', { website: null }, 2), 'business', {}, 4);
    expect(s.anchors).toEqual({ website: 2, business: 4 });
    expect(backToStep(s, 'website', { website: undefined })).toMatchObject({ step: 'website', trail: ['website'], anchors: { business: 4 } });
  });

  it('ignores an answer to a step that is not the current one', () => {
    const s = start();
    expect(advanceScript(GENERAL_SCRIPT, s, 'brand', {})).toBe(s);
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
        { id: 'spend', block: 'ad-spend', next: (d) => (d.adSpend ? 'build' : null) },
        { id: 'build', block: 'build-progress', next: () => null },
      ],
    };
    const s = advanceScript(def, startScript(def, { start: 'leads', guide: 'g' }), 'spend', { adSpend: '1k' });
    expect(s.step).toBe('build');
    expect(scriptTurn(s, 'build')).toEqual({ flow: 'recursos', start: 'leads', guide: 'g', adSpend: '1k' });
  });
});

describe('what a turn tells Dapti', () => {
  const at = (step: string, data: Partial<DaptiScriptData>): DaptiScriptState => ({ ...start(), step, data: { start: 'leads', ...data } });

  it('asking for the questions: the use case, the step and what is known, never onboarding_start', () => {
    const about = { purpose: 'book visits', business: 'Acme' };
    expect(scriptTurn(at('questions', { website: 'https://acme.co', brandApplied: true, about }), 'questions')).toEqual({
      flow: 'general',
      useCase: 'leads',
      step: 'questions',
      website: 'https://acme.co',
      brand: 'applied',
      about,
    });
  });

  it('the build: onboarding_start and how many questions the list has', () => {
    const questions = [{ label: 'a?' }, { label: 'b?' }];
    expect(scriptTurn(at('build', { website: null, brandApplied: true, questions }), 'build')).toEqual({
      flow: 'general',
      start: 'leads',
      questions: 2,
      noWebsite: true,
      brand: 'applied',
    });
  });

  it('a brand that was not saved says nothing of it', () => {
    expect(scriptTurn(at('questions', { website: 'https://acme.co', brandApplied: false }), 'questions').brand).toBeUndefined();
  });

  it('an unreadable site and a social profile say neither a website nor the lack of one', () => {
    for (const data of [{ website: 'https://acme.co', unread: true }, { website: null, noWebsite: 'social' as const }]) {
      const turn = scriptTurn(at('questions', data), 'questions');
      expect(turn.website).toBeUndefined();
      expect(turn.noWebsite).toBeUndefined();
    }
  });

  it('their own words: what is known so far, and the step only while the questions are on screen', () => {
    expect(scriptTurn(start(), 'typed')).toEqual({ flow: 'general', useCase: 'leads' });
    expect(scriptTurn(at('questions', {}), 'typed')).toEqual({ flow: 'general', useCase: 'leads', step: 'questions' });
  });
});

describe('the turns', () => {
  it('asking and building have marks of their own: one never stands for the other', () => {
    const asked = endTurn(startTurn(start(), 'questions', 'ask', 10));
    const built = startTurn(asked, 'build', 'build it', 20);
    expect(built).toMatchObject({ askTexts: ['ask'], buildTexts: ['build it'], firstTurnAt: 10, turn: { kind: 'build', at: 20 } });
    // Sent again, the same message is kept once.
    expect(startTurn(endTurn(built), 'build', 'build it', 30).buildTexts).toEqual(['build it']);
    expect(startTurn(start(), 'typed', 'hello')).not.toHaveProperty('askTexts');
  });

  it('a form that is gone takes the script back to the list, with everything else', () => {
    const next: DaptiScriptState = {
      ...start(),
      step: 'next',
      trail: ['website', 'questions', 'build', 'next'],
      data: { start: 'leads', formId: 'f1', ready: true, published: { formId: 'f1', url: 'u' }, questions: [{ label: 'a?' }], website: null },
    };
    expect(dropForm(next)).toMatchObject({ step: 'questions', trail: ['website', 'questions'], data: { questions: [{ label: 'a?' }], website: null } });
    expect(dropForm(next).data).not.toHaveProperty('formId');
    expect(dropForm(next).data).not.toHaveProperty('published');
    expect(beforeBuild(next)).toBe(false);
  });

  it('a script kept from the demo days is closed, and a build with no list goes back to the questions', () => {
    const old = (step: string, data: Partial<DaptiScriptData> = {}): DaptiScriptState => ({ ...start(), step, data: { start: 'leads', ...data } });
    expect(adoptKept(GENERAL_SCRIPT, old('tour'))).toMatchObject({ status: 'done', endedBy: 'expired' });
    expect(adoptKept(GENERAL_SCRIPT, old('build'))).toMatchObject({ step: 'questions', data: { askFailed: 'failed' } });
    const good = old('build', { formId: 'f1' });
    expect(adoptKept(GENERAL_SCRIPT, good)).toBe(good);
  });
});

describe('which conversation the script belongs to', () => {
  it('runs on the empty chat before its first turn', () => {
    expect(scriptOwns(start(), null)).toBe(true);
    expect(scriptOwns(start(), 'c1')).toBe(false);
  });

  it('belongs to the conversation its first turn started', () => {
    const s = nameScriptConversation(startTurn(start(), 'typed', 'hi'), 'c1');
    expect(scriptOwns(s, 'c1')).toBe(true);
    expect(scriptOwns(s, 'c2')).toBe(false);
    expect(nameScriptConversation(s, 'c2').conversationId).toBe('c1');
  });

  it('a script left with no conversation shows nowhere', () => {
    const s = { ...endScript(start(), 'left'), conversationId: NO_CONVERSATION };
    expect(scriptOwns(s, null)).toBe(false);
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
    storeScript('acc1', nameScriptConversation(startTurn(start(), 'typed', 'hi'), 'c1'));
    // `start()` began at 1000 ms after the epoch: long expired.
    expect(scriptRunning('acc1')).toBe(false);
    storeScript('acc1', nameScriptConversation(startTurn(startScript(GENERAL_SCRIPT, { start: 'leads' }), 'typed', 'hi'), 'c1'));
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

describe('a conversation kept from when the onboarding opened on a demo', () => {
  const kept = (): DaptiScriptState => ({ ...start(), data: { start: 'leads', demo: { formId: 'frm_demo' }, formId: 'frm_demo' } });

  it('still names the demo, with the website once known', () => {
    const known = { ...kept(), data: { ...kept().data, website: 'https://acme.co', brandApplied: true } };
    expect(demoTurn(known)).toEqual({ flow: 'general', demo: 'frm_demo', website: 'https://acme.co', brand: 'applied' });
    expect(demoTurn(start())).toBeNull();
  });

  it('owns the context in its conversation only: the empty chat before one is named, then that one', () => {
    const s = kept();
    expect(scriptContextOwns(s, null)).toBe(true);
    expect(scriptContextOwns(s, 'conv-x')).toBe(false);
    const named = nameScriptConversation(startTurn(endScript(s, 'finished'), 'typed', 'hi', 2000), 'conv-1');
    expect(scriptContextOwns(named, 'conv-1')).toBe(true);
    expect(scriptContextOwns(named, null)).toBe(false);
    expect(scriptContextOwns({ ...endScript(s, 'left'), conversationId: NO_CONVERSATION }, null)).toBe(false);
    expect(scriptContextOwns(endScript(s, 'expired'), null)).toBe(false);
  });

  it('stops naming it once it is gone', () => {
    expect(demoTurn(dropForm(kept()))).toBeNull();
  });
});
