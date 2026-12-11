import { describe, expect, it } from 'vitest';
import type { FormConfig } from '@quill/engine';
import { DEMO_COVER_KEY, DEMO_TOUR_MAX_STOPS, demoBuildScreen, demoBuildTiming, demoFromConfig, readDemo } from './demo-tour';
import { DEMO_FEEDBACK_CONFIG, DEMO_LEADS_CONFIG } from './fixtures';

const leads = DEMO_LEADS_CONFIG as unknown as FormConfig;
const feedback = DEMO_FEEDBACK_CONFIG as unknown as FormConfig;

describe('demoFromConfig', () => {
  it('names what the leads demo has, read from its config, in the order the form shows it', () => {
    const demo = demoFromConfig('frm_demo', leads);
    expect(demo.formId).toBe('frm_demo');
    expect(demo.capabilities).toEqual(['cover', 'logo', 'background', 'emoji_options', 'slider', 'contact', 'reveal', 'scoring']);
    // One screen per capability, on the first step that shows it: the cover, then the steps.
    expect(demo.stops).toEqual([
      { key: DEMO_COVER_KEY, capability: 'cover' },
      { key: 'servicio', capability: 'emoji_options' },
      { key: 'presupuesto', capability: 'slider' },
      { key: 'nombre', capability: 'contact' },
      { key: 'analizando', capability: 'reveal' },
    ]);
  });

  it('tells pictures from emoji, and names a long answer without walking to it', () => {
    const demo = demoFromConfig('frm_fb', feedback);
    expect(demo.capabilities).toEqual(['cover', 'image_options', 'long_text', 'contact']);
    expect(demo.stops.map((s) => s.capability)).toEqual(['cover', 'image_options', 'contact']);
  });

  it('a demo built without the image bank (no origin) has no logo, no background and plain cards', () => {
    const bare = {
      ...leads,
      branding: {},
      cover: { enabled: true, headline: 'x' },
      steps: leads.steps.map((s) => (s.type === 'multiple_choice' ? { ...s, showIcons: false } : s)),
    } as FormConfig;
    expect(demoFromConfig('f', bare).capabilities).toEqual(['cover', 'slider', 'contact', 'reveal', 'scoring']);
  });

  it('a form with no cover and nothing special has nothing to walk through', () => {
    const plain = { version: 1, steps: [{ key: 'a', type: 'text', question: 'Hola' }] } as unknown as FormConfig;
    expect(demoFromConfig('f', plain)).toEqual({ formId: 'f', capabilities: [], stops: [] });
  });

  it('keeps the walk short: the screens in between are cut, the last one stays', () => {
    const many = {
      version: 1,
      cover: { enabled: true },
      steps: [
        { key: 's', type: 'slider', question: 'a' },
        { key: 'd', type: 'dropdown', question: 'b', options: [] },
        { key: 'f', type: 'file', question: 'c' },
        { key: 'e', type: 'email', question: 'd' },
        { key: 'm', type: 'multiple_choice', question: 'e', showIcons: true, options: [{ icon: '🙂', label: 'x', value: 'x' }] },
        { key: 'p', type: 'multiple_choice', question: 'f', showIcons: true, options: [{ icon: '/onboarding-demo/a.jpg', label: 'y', value: 'y' }] },
        { key: 'r', type: 'reveal' },
      ],
    } as unknown as FormConfig;
    const demo = demoFromConfig('f', many);
    expect(demo.stops).toHaveLength(DEMO_TOUR_MAX_STOPS);
    expect(demo.stops[0]!.key).toBe(DEMO_COVER_KEY);
    expect(demo.stops[demo.stops.length - 1]!.key).toBe('r');
  });
});

describe('demoBuildTiming', () => {
  it('builds a list of any length in 6 to 10 seconds, about a second per capability', () => {
    for (const n of [1, 4, 6, 8, 10, 12]) {
      const { typingMs, itemMs, settleMs, totalMs } = demoBuildTiming(n);
      const listMs = n * itemMs;
      expect(listMs).toBeGreaterThanOrEqual(5990);
      expect(listMs).toBeLessThanOrEqual(10_010);
      expect(totalMs).toBe(typingMs + listMs + settleMs);
      expect(typingMs).toBeGreaterThan(0);
    }
    expect(demoBuildTiming(8).itemMs).toBe(1000);
    expect(demoBuildTiming(4).itemMs).toBe(1500);
    expect(demoBuildTiming(12).itemMs).toBe(833);
  });
});

describe('demoBuildScreen', () => {
  const demo = demoFromConfig('frm_demo', leads);

  it('opens the screen each capability shows on once it is built', () => {
    expect(demoBuildScreen(demo, 'cover')).toBe(DEMO_COVER_KEY);
    expect(demoBuildScreen(demo, 'emoji_options')).toBe('servicio');
    expect(demoBuildScreen(demo, 'slider')).toBe('presupuesto');
    expect(demoBuildScreen(demo, 'reveal')).toBe('analizando');
  });

  it('shows the logo and the background on the cover, and the score on the reveal', () => {
    expect(demoBuildScreen(demo, 'logo')).toBe(DEMO_COVER_KEY);
    expect(demoBuildScreen(demo, 'background')).toBe(DEMO_COVER_KEY);
    expect(demoBuildScreen(demo, 'scoring')).toBe('analizando');
  });

  it('keeps the screen before it for what has no screen of its own', () => {
    expect(demoBuildScreen(demoFromConfig('f', feedback), 'long_text')).toBeNull();
    expect(demoBuildScreen({ formId: 'f', capabilities: ['logo'], stops: [] }, 'logo')).toBeNull();
  });
});

describe('readDemo', () => {
  it('reads back a kept demo and drops what is not one', () => {
    const demo = demoFromConfig('frm_demo', leads);
    expect(readDemo(JSON.parse(JSON.stringify(demo)))).toEqual(demo);
    expect(readDemo(null)).toBeNull();
    expect(readDemo({ formId: 'a b' })).toBeNull();
    expect(readDemo({ formId: 'ok', capabilities: ['cover', 'nope'], stops: [{ key: 'x', capability: 'nope' }] })).toEqual({
      formId: 'ok',
      capabilities: ['cover'],
      stops: [],
    });
  });
});
