import { describe, expect, it } from 'vitest';
import { unknownFieldIssues } from './config-check';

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
