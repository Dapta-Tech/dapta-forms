import { describe, expect, it } from 'vitest';
import { decideFreshness, type FreshnessLocal } from './form-freshness';

const config = {
  version: 1,
  steps: [{ key: 'email', type: 'email', question: 'Your email?' }],
};
const local = (over: Partial<FreshnessLocal> = {}): FreshnessLocal => ({
  stamp: 100,
  lastSaved: { name: 'Leads', config },
  dirty: false,
  ...over,
});

describe('decideFreshness', () => {
  it('same stamp: nothing to do', () => {
    expect(decideFreshness(local(), { updatedAt: 100, saved: { name: 'Other', config } })).toBe('none');
  });

  it('a failed read (null) changes nothing', () => {
    expect(decideFreshness(local(), null)).toBe('none');
    expect(decideFreshness(local({ dirty: true }), null)).toBe('none');
  });

  it('a stamp older than the one this editor holds changes nothing', () => {
    expect(decideFreshness(local(), { updatedAt: 90, saved: { name: 'Other', config } })).toBe('none');
  });

  it('stamp moved, same content: adopt the stamp only (own slug rename, a mapping save)', () => {
    expect(decideFreshness(local(), { updatedAt: 200, saved: { name: 'Leads', config } })).toBe(
      'adopt-stamp',
    );
    expect(
      decideFreshness(local({ dirty: true }), { updatedAt: 200, saved: { name: 'Leads', config } }),
    ).toBe('adopt-stamp');
  });

  it('a change to destinations alone only moves the stamp', () => {
    const withDestinations = { ...config, destinations: [{ type: 'webhook', url: 'https://example.com' }] };
    expect(
      decideFreshness(local(), { updatedAt: 200, saved: { name: 'Leads', config: withDestinations } }),
    ).toBe('adopt-stamp');
  });

  it('key order differences only move the stamp (jsonb reorders keys)', () => {
    const reordered = {
      steps: [{ question: 'Your email?', type: 'email', key: 'email' }],
      version: 1,
    };
    expect(decideFreshness(local(), { updatedAt: 200, saved: { name: 'Leads', config: reordered } })).toBe(
      'adopt-stamp',
    );
  });

  it('content changed and the editor is clean: load it', () => {
    expect(decideFreshness(local(), { updatedAt: 200, saved: { name: 'Renamed', config } })).toBe('load');
  });

  it('content changed and the editor has unsaved edits: conflict', () => {
    expect(
      decideFreshness(local({ dirty: true }), { updatedAt: 200, saved: { name: 'Renamed', config } }),
    ).toBe('conflict');
  });

  it('an editor that never learned a stamp treats any content change as moved', () => {
    expect(
      decideFreshness(local({ stamp: undefined }), { updatedAt: 200, saved: { name: 'Renamed', config } }),
    ).toBe('load');
    expect(
      decideFreshness(local({ stamp: undefined }), { updatedAt: 200, saved: { name: 'Leads', config } }),
    ).toBe('adopt-stamp');
  });
});
