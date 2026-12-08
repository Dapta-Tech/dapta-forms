import { describe, expect, it } from 'vitest';
import Ajv from 'ajv';
import { createEmptyStep, normalizeConfig, type FormConfig as EngineConfig } from '@quill/engine';
import { formConfigSchema } from '@quill/types';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
  EDITOR_DEFAULT_FIELDS,
  EVENTS_WITHOUT_CONTROL,
  FIELD_DESCRIPTIONS,
  HIDDEN_DESTINATION_TYPES,
  formConfigJsonSchema,
  KEPT_AS_READ_FIELDS,
  UNSUPPORTED_CONFIG_FIELDS,
} from './config-schema';
import { EXAMPLE_CONFIGS, QUIZ_CONFIG } from './examples';

/** Does `path` (dot segments, `[]` for array items) resolve to a property anywhere in `schema`? */
function hasField(schema: unknown, path: string): boolean {
  const segments = path.split('.');
  const walk = (node: unknown, i: number): boolean => {
    if (!node || typeof node !== 'object') return false;
    const n = node as Record<string, unknown>;
    for (const key of ['anyOf', 'oneOf', 'allOf']) {
      if (Array.isArray(n[key]) && (n[key] as unknown[]).some((m) => walk(m, i))) return true;
    }
    const segment = segments[i]!;
    if (segment === '[]') return walk(n.items, i + 1);
    const props = n.properties as Record<string, unknown> | undefined;
    if (!props || !(segment in props)) return false;
    return i === segments.length - 1 ? true : walk(props[segment], i + 1);
  };
  return walk(schema, 0);
}

/** The `description` of every node `path` resolves to (one per union variant). */
function fieldDescriptions(schema: unknown, path: string): unknown[] {
  const segments = path.split('.');
  const out: unknown[] = [];
  const walk = (node: unknown, i: number): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    for (const key of ['anyOf', 'oneOf', 'allOf']) {
      if (Array.isArray(n[key])) for (const m of n[key] as unknown[]) walk(m, i);
    }
    const segment = segments[i]!;
    if (segment === '[]') return walk(n.items, i + 1);
    const props = n.properties as Record<string, unknown> | undefined;
    if (!props || !(segment in props)) return;
    if (i === segments.length - 1) out.push((props[segment] as Record<string, unknown>).description);
    else walk(props[segment], i + 1);
  };
  walk(schema, 0);
  return out;
}

const ajv = new Ajv({ allErrors: true, strict: false });

describe('formConfigJsonSchema', () => {
  const schema = formConfigJsonSchema();

  it('is a valid draft-07 JSON Schema that compiles', () => {
    expect(schema.$schema).toBe('http://json-schema.org/draft-07/schema#');
    expect(ajv.validateSchema(schema)).toBe(true);
    expect(() => ajv.compile(schema)).not.toThrow();
  });

  it('carries none of the fields the editor has no control for, but the defaults it writes itself', () => {
    const raw = zodToJsonSchema(formConfigSchema, { $refStrategy: 'none' });
    for (const path of UNSUPPORTED_CONFIG_FIELDS) {
      // Present in the source schema, so the test cannot pass by a typo.
      expect(hasField(raw, path), `${path} in formConfigSchema`).toBe(true);
      expect(hasField(schema, path), `${path} in the published schema`).toBe(
        path in EDITOR_DEFAULT_FIELDS || path in KEPT_AS_READ_FIELDS,
      );
    }
  });

  it('accepts a config as the API answers it: the editor defaults and untitled content steps', () => {
    // What the builder adds and the API returns after normalizing: a derived
    // `flowGroup` on every step, `buttonText` "Continue" on a message,
    // `reveal.enabled` and `scheduler.prefill`, and blank titles on the steps
    // that may go without one.
    const read = normalizeConfig({
      version: 1,
      steps: [
        { key: 'email', type: 'email', question: 'Email?' },
        createEmptyStep('message'),
        createEmptyStep('reveal'),
        createEmptyStep('scheduler'),
      ],
    } as EngineConfig);
    const validate = ajv.compile(schema);
    expect(validate(read), ajv.errorsText(validate.errors)).toBe(true);
  });

  it('accepts a config read from a form born from a template or the brand kit', () => {
    // The API sends back a slider's `sliderUnitLabel` and `branding.clientLogos`
    // when they equal what the form stores, and the skill tells the agent to
    // send them back as read, so the schema must not refuse them.
    const read = {
      ...QUIZ_CONFIG,
      steps: [
        ...QUIZ_CONFIG.steps,
        { key: 'team_size', type: 'slider', question: 'How big is your team?', min: 1, max: 50, sliderUnitLabel: 'people' },
      ],
      branding: { clientLogos: [{ name: 'Example' }] },
    };
    const validate = ajv.compile(schema);
    expect(validate(read), ajv.errorsText(validate.errors)).toBe(true);
    expect(formConfigSchema.safeParse(read).success).toBe(true);
  });

  it('still rejects any other value for those defaults', () => {
    const validate = ajv.compile(schema);
    const withStep = (over: Record<string, unknown>) => ({
      ...QUIZ_CONFIG,
      steps: QUIZ_CONFIG.steps.map((s, i) => (i === 0 ? { ...s, ...over } : s)),
    });
    expect(validate(withStep({ flowGroup: 'scoring' }))).toBe(false);
    expect(validate(withStep({ type: 'reveal', reveal: { enabled: false } }))).toBe(false);
    expect(validate(withStep({ type: 'scheduler', scheduler: { provider: 'calendly', prefill: false } }))).toBe(false);
  });

  it('keeps the controlled look-alikes the strip must not touch', () => {
    // `cover.clientLogos` has a control (the marquee); only `branding.clientLogos` does not.
    expect(hasField(schema, 'cover.clientLogos')).toBe(true);
    expect(hasField(schema, 'steps.[].reveal.headline')).toBe(true);
    expect(hasField(schema, 'destinations.[].settings.url')).toBe(true);
    expect(hasField(schema, 'outcomes.[].message')).toBe(true);
  });

  it('offers no destination the editor has no card for, and the CRM events the cards switch', () => {
    const raw = zodToJsonSchema(formConfigSchema, { $refStrategy: 'none' });
    const typesOf = (root: unknown) =>
      (((root as { properties: { destinations: { items: { anyOf: unknown[] } } } }).properties.destinations.items
        .anyOf ?? []) as { properties: Record<string, { const?: string }> }[]).map((v) => ({
        type: v.properties.type?.const,
        events: 'events' in v.properties,
      }));
    // In the source schema, so the test cannot pass by a typo...
    for (const type of HIDDEN_DESTINATION_TYPES) expect(typesOf(raw).map((v) => v.type)).toContain(type);
    for (const type of EVENTS_WITHOUT_CONTROL) expect(typesOf(raw).find((v) => v.type === type)?.events).toBe(true);
    // ...and nowhere in what the guide and the skill publish.
    for (const audience of ['rest', 'mcp'] as const) {
      const published = formConfigJsonSchema(audience);
      const variants = typesOf(published);
      for (const type of HIDDEN_DESTINATION_TYPES) expect(variants.map((v) => v.type)).not.toContain(type);
      // HighLevel has its cards now, its partials switch included: published whole.
      expect(variants.find((v) => v.type === 'gohighlevel')?.events).toBe(true);
      for (const type of EVENTS_WITHOUT_CONTROL) expect(variants.find((v) => v.type === type)?.events).toBe(false);
      // The webhook's trigger has its control and stays, and so does the CRM
      // cards' "send partial responses too" switch.
      for (const type of ['webhook', 'hubspot', 'salesforce']) {
        expect(variants.find((v) => v.type === type)?.events, `${audience} ${type}`).toBe(true);
      }
    }
  });

  it('inlines every sub-schema, so removing a field cannot leave a dangling $ref', () => {
    expect(JSON.stringify(schema)).not.toContain('"$ref"');
  });

  it('requires steps, which the API refuses to lose on a PUT', () => {
    expect(schema.required).toEqual(expect.arrayContaining(['version', 'steps']));
  });

  it('accepts every config the recipes show, and the API accepts them too', () => {
    const validate = ajv.compile(schema);
    for (const [name, config] of Object.entries(EXAMPLE_CONFIGS)) {
      expect(validate(config), `${name}: ${ajv.errorsText(validate.errors)}`).toBe(true);
      expect(formConfigSchema.safeParse(config).success, name).toBe(true);
    }
  });

  it('describes the one-page header and progress fields', () => {
    expect(hasField(schema, 'branding.showHeader')).toBe(true);
    const header = fieldDescriptions(schema, 'branding.showHeader');
    expect(header.length).toBeGreaterThan(0);
    for (const d of header) expect(d).toBe(FIELD_DESCRIPTIONS['branding.showHeader']);
    expect(FIELD_DESCRIPTIONS['branding.showHeader']).toBe(
      'Only read by layout "vertical". false hides the header above the form (the logo, or the form name when there is no logo) on the form and on the reveal and submitting screens. Absent or true shows it. Ignored by layout "slides".',
    );
    const progress = fieldDescriptions(schema, 'branding.progressStyle');
    expect(progress.length).toBeGreaterThan(0);
    for (const d of progress) {
      expect(d).toBe(
        'On layout "slides": bar, dots, steps or none. On layout "vertical" only two looks exist: none hides the bar and the "X of N answered" counter; any other value shows both.',
      );
    }
    const validate = ajv.compile(schema);
    expect(validate({ ...QUIZ_CONFIG, branding: { ...(QUIZ_CONFIG.branding ?? {}), showHeader: false } })).toBe(true);
  });

  it('describes the background image fields, so a model sees a form can take one', () => {
    for (const path of ['branding.backgroundStyle', 'branding.backgroundImage', 'branding.backgroundOverlay']) {
      expect(hasField(schema, path), path).toBe(true);
      const found = fieldDescriptions(schema, path);
      expect(found.length, path).toBeGreaterThan(0);
      for (const d of found) expect(d, path).toBe(FIELD_DESCRIPTIONS[path]);
    }
    expect(FIELD_DESCRIPTIONS['branding.backgroundImage']).toMatch(/backgroundStyle "image"/);
    expect(FIELD_DESCRIPTIONS['branding.backgroundImage']).toMatch(/brand kit has no background image/);
    expect(FIELD_DESCRIPTIONS['branding.backgroundImage']).toMatch(/https/);
    const validate = ajv.compile(schema);
    const branding = { ...(QUIZ_CONFIG.branding ?? {}), backgroundStyle: 'image', backgroundImage: 'https://example.com/bg.jpg', backgroundOverlay: 40 };
    expect(validate({ ...QUIZ_CONFIG, branding })).toBe(true);
    expect(formConfigSchema.safeParse({ ...QUIZ_CONFIG, branding }).success).toBe(true);
    expect(validate({ ...QUIZ_CONFIG, branding: { ...branding, backgroundOverlay: 140 } })).toBe(false);
  });

  it('documents dcal as a scheduler provider and as the default of a new scheduler step', () => {
    const found = fieldDescriptions(schema, 'steps.[].scheduler.provider');
    expect(found.length).toBeGreaterThan(0);
    for (const d of found) expect(d).toBe(FIELD_DESCRIPTIONS['steps.[].scheduler.provider']);
    expect(FIELD_DESCRIPTIONS['steps.[].scheduler.provider']).toMatch(/dcal/);
    expect(FIELD_DESCRIPTIONS['steps.[].scheduler.provider']).toMatch(/born with dcal; absent means calendly/);
    // What the description promises is what the editor really writes.
    expect(createEmptyStep('scheduler').scheduler?.provider).toBe('dcal');
  });

  it('describes the one-page row width, name labels and density fields', () => {
    for (const path of ['steps.[].width', 'steps.[].fieldLabels', 'branding.density']) {
      expect(hasField(schema, path)).toBe(true);
      const found = fieldDescriptions(schema, path);
      expect(found.length).toBeGreaterThan(0);
      for (const d of found) expect(d).toBe(FIELD_DESCRIPTIONS[path]);
    }
    const validate = ajv.compile(schema);
    expect(
      validate({
        ...QUIZ_CONFIG,
        layout: 'vertical',
        branding: { ...(QUIZ_CONFIG.branding ?? {}), density: 'compact' },
        steps: QUIZ_CONFIG.steps.map((s, i) => (i === 0 ? { ...s, width: 'half' } : s)),
      }),
    ).toBe(true);
    expect(
      validate({ ...QUIZ_CONFIG, branding: { ...(QUIZ_CONFIG.branding ?? {}), density: 'tight' } }),
    ).toBe(false);
  });

  it('rejects a config that uses an unsupported field', () => {
    const validate = ajv.compile(schema);
    const withButtonText = {
      ...QUIZ_CONFIG,
      steps: QUIZ_CONFIG.steps.map((s, i) => (i === 0 ? { ...s, buttonText: 'Go' } : s)),
    };
    expect(validate(withButtonText)).toBe(false);
    expect(validate({ ...QUIZ_CONFIG, revealAfterStep: 2 })).toBe(false);
    expect(validate({ version: 1 })).toBe(false);
  });
});
