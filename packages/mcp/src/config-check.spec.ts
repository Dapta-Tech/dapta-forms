import { describe, expect, it } from 'vitest';
import { configWarnings, reviewConfig, unknownFieldIssues } from './config-check';

const config = (destinations: unknown[]) => ({
  version: 1,
  steps: [{ key: 'email', type: 'email', question: 'Email?' }],
  destinations,
});

describe('a destination key sent inside settings', () => {
  it('is MISPLACED_FIELD with where it goes, not an unknown field to remove', () => {
    const issues = unknownFieldIssues(
      config([{ type: 'hubspot', enabled: true, settings: { note: true, fieldMappings: { email: 'email' }, bogus: 1 } }]),
    );
    expect(issues).toEqual([
      {
        path: 'config.destinations.0.settings.fieldMappings',
        code: 'MISPLACED_FIELD',
        message: 'fieldMappings goes at the top level of the hubspot destination, next to settings, not inside it.',
      },
      // A key the destination does not take anywhere stays an unknown field.
      { path: 'config.destinations.0.settings.bogus', code: 'unrecognized_keys', message: '"bogus" is not a field dForms knows here.' },
    ]);
  });

  it('leaves a well placed HubSpot entry alone', () => {
    expect(
      unknownFieldIssues(config([{ type: 'hubspot', enabled: true, fieldMappings: { email: 'email' }, settings: { note: true } }])),
    ).toEqual([]);
  });
});

describe('a background image', () => {
  const withBranding = (branding: Record<string, unknown>) => ({
    version: 1,
    steps: [{ key: 'email', type: 'email', question: 'Email?' }],
    branding,
  });

  it('is accepted as a form field with no refusal and no warning when it is complete', () => {
    const config = withBranding({ backgroundStyle: 'image', backgroundImage: 'https://example.com/bg.jpg', backgroundOverlay: 40 });
    expect(reviewConfig(config)).toEqual({ issues: [], warnings: [] });
  });

  it('warns when the image is set but the style would not show it, and the other way round', () => {
    expect(configWarnings(withBranding({ backgroundImage: 'https://example.com/bg.jpg' }))[0]).toMatch(/backgroundStyle is not "image"/);
    expect(configWarnings(withBranding({ backgroundStyle: 'solid', backgroundImage: 'https://example.com/bg.jpg' }))).toHaveLength(1);
    expect(configWarnings(withBranding({ backgroundStyle: 'image' }))[0]).toMatch(/backgroundImage is empty/);
  });

  it('warns about an http image, which the https form page blocks', () => {
    const w = configWarnings(withBranding({ backgroundStyle: 'image', backgroundImage: 'http://example.com/bg.jpg', logo: 'http://example.com/l.png' }));
    expect(w).toEqual([expect.stringMatching(/backgroundImage is an http URL/), expect.stringMatching(/logo is an http URL/)]);
    // The background image is upgraded on save, not blocked; the logo is not.
    expect(w[0]).toMatch(/saves and shows it as https/);
    expect(w[1]).toMatch(/browsers block the image/);
    // `http:` without slashes is upgraded on save too, so it gets the same warning.
    expect(configWarnings(withBranding({ backgroundStyle: 'image', backgroundImage: 'http:cdn.example.com/bg.jpg' }))).toEqual([
      expect.stringMatching(/saves and shows it as https/),
    ]);
    expect(configWarnings(withBranding({ backgroundStyle: 'image', backgroundImage: 'office.jpg' }))).toEqual([
      expect.stringMatching(/backgroundImage is not a full https URL/),
    ]);
    expect(configWarnings(withBranding({ backgroundStyle: 'image', backgroundImage: '//cdn.example/bg.jpg' }))).toEqual([]);
  });
});
