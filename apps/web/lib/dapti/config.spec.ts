import { describe, expect, it } from 'vitest';
import { daptiChatConfig, daptiChatEnabled } from './config';

const ON = { DAPTI_CHAT_ENABLED: 'true', DAPTI_API_URL: 'https://dapti.example.com/', DFORMS_SURFACE_KEY: 'surface-key' };

describe('daptiChatConfig', () => {
  it('is on with the flag, the URL and the key', () => {
    expect(daptiChatConfig(ON)).toEqual({ apiUrl: 'https://dapti.example.com', surfaceKey: 'surface-key' });
    expect(daptiChatEnabled(ON)).toBe(true);
  });

  it('is off on a fork with nothing set', () => {
    expect(daptiChatConfig({})).toBeNull();
    expect(daptiChatEnabled({})).toBe(false);
  });

  it.each([
    ['the flag is anything but true', { ...ON, DAPTI_CHAT_ENABLED: '1' }],
    ['the flag is off', { ...ON, DAPTI_CHAT_ENABLED: 'false' }],
    ['the key is missing', { ...ON, DFORMS_SURFACE_KEY: '' }],
    ['the URL is missing', { ...ON, DAPTI_API_URL: undefined }],
    ['the URL is not http', { ...ON, DAPTI_API_URL: 'ftp://dapti.example.com' }],
    ['the URL does not parse', { ...ON, DAPTI_API_URL: 'not a url' }],
  ])('is off when %s', (_name, env) => {
    expect(daptiChatConfig(env)).toBeNull();
  });
});
