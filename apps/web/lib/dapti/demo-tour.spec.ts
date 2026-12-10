import { describe, expect, it } from 'vitest';
import type { FormConfig } from '@quill/engine';
import { DEMO_COVER_KEY, DEMO_TOUR_MAX_STOPS, demoBuildTiming, demoFromConfig, readDemo } from './demo-tour';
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
  it('names a list of any length in about 4 to 6 seconds', () => {
    for (const n of [1, 4, 8, 12]) {
      const { totalMs } = demoBuildTiming(n);
      expect(totalMs).toBeGreaterThanOrEqual(1000);
      expect(totalMs).toBeLessThanOrEqual(6100);
    }
    expect(demoBuildTiming(8).totalMs).toBeGreaterThanOrEqual(4000);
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
