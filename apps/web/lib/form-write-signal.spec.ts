import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  announceFormWrite,
  createDaptiWriteMark,
  DAPTI_WRITE_WINDOW_MS,
  FORM_WRITE_CHANNEL,
  parseFormWriteSignal,
  subscribeFormWrites,
} from './form-write-signal';

/** Node has a real `BroadcastChannel`: messages cross instances in one process. */
const tick = () => new Promise((r) => setTimeout(r, 20));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('parseFormWriteSignal', () => {
  it('reads a well formed signal', () => {
    expect(parseFormWriteSignal({ v: 1, formId: 'frm_1', via: 'dapti', at: 5 })).toEqual({
      v: 1,
      formId: 'frm_1',
      via: 'dapti',
      at: 5,
    });
  });

  it.each([
    ['null', null],
    ['a string', 'frm_1'],
    ['another version', { v: 2, formId: 'frm_1', via: 'dapti', at: 5 }],
    ['another writer', { v: 1, formId: 'frm_1', via: 'mcp', at: 5 }],
    ['no form id', { v: 1, via: 'dapti', at: 5 }],
    ['a form id that is not one', { v: 1, formId: '../frm 1', via: 'dapti', at: 5 }],
    ['no time', { v: 1, formId: 'frm_1', via: 'dapti' }],
  ])('drops %s', (_name, data) => {
    expect(parseFormWriteSignal(data)).toBeNull();
  });
});

describe('announceFormWrite and subscribeFormWrites', () => {
  it('a write announced in one page reaches a builder listening for that form, with the form id only', async () => {
    const raw: unknown[] = [];
    const spy = new BroadcastChannel(FORM_WRITE_CHANNEL);
    spy.onmessage = (e) => raw.push(e.data);
    const heard = vi.fn();
    const stop = subscribeFormWrites('frm_1', heard);
    try {
      announceFormWrite('frm_1', 1234);
      await tick();
      expect(heard).toHaveBeenCalledTimes(1);
      expect(heard).toHaveBeenCalledWith({ v: 1, formId: 'frm_1', via: 'dapti', at: 1234 });
      // Nothing beyond the form id goes out: no content, no respondent data.
      expect(raw).toEqual([{ v: 1, formId: 'frm_1', via: 'dapti', at: 1234 }]);
    } finally {
      stop();
      spy.close();
    }
  });

  it('a builder hears only its own form', async () => {
    const heard = vi.fn();
    const stop = subscribeFormWrites('frm_1', heard);
    try {
      announceFormWrite('frm_2');
      await tick();
      expect(heard).not.toHaveBeenCalled();
    } finally {
      stop();
    }
  });

  it('ignores a malformed message on the channel', async () => {
    const heard = vi.fn();
    const stop = subscribeFormWrites('frm_1', heard);
    const other = new BroadcastChannel(FORM_WRITE_CHANNEL);
    try {
      other.postMessage({ formId: 'frm_1' });
      other.postMessage({ v: 1, formId: 'frm_1', via: 'someone', at: 1 });
      await tick();
      expect(heard).not.toHaveBeenCalled();
    } finally {
      other.close();
      stop();
    }
  });

  it('stops listening once unsubscribed', async () => {
    const heard = vi.fn();
    const stop = subscribeFormWrites('frm_1', heard);
    stop();
    announceFormWrite('frm_1');
    await tick();
    expect(heard).not.toHaveBeenCalled();
  });

  it('never announces an id that is not a form id', async () => {
    const raw: unknown[] = [];
    const spy = new BroadcastChannel(FORM_WRITE_CHANNEL);
    spy.onmessage = (e) => raw.push(e.data);
    try {
      announceFormWrite('');
      announceFormWrite('a b');
      await tick();
      expect(raw).toEqual([]);
    } finally {
      spy.close();
    }
  });

  it('does nothing where the browser has no BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    expect(() => announceFormWrite('frm_1')).not.toThrow();
    const stop = subscribeFormWrites('frm_1', vi.fn());
    expect(() => stop()).not.toThrow();
  });
});

describe('createDaptiWriteMark', () => {
  it('is off until Dapti writes', () => {
    const mark = createDaptiWriteMark();
    expect(mark.active(0)).toBe(false);
  });

  it('a signal seen on a visible tab lasts two minutes', () => {
    const mark = createDaptiWriteMark();
    mark.note(1_000, true);
    expect(mark.active(1_000 + DAPTI_WRITE_WINDOW_MS - 1)).toBe(true);
    expect(mark.active(1_000 + DAPTI_WRITE_WINDOW_MS)).toBe(false);
  });

  it('a signal that reached a hidden tab waits for the person to come back, then lasts two minutes', () => {
    const mark = createDaptiWriteMark();
    mark.note(1_000, false);
    // Long after: the tab never showed, so the change is still Dapti's to name.
    expect(mark.active(1_000 + 10 * DAPTI_WRITE_WINDOW_MS)).toBe(true);
    const back = 1_000 + 10 * DAPTI_WRITE_WINDOW_MS;
    mark.seen(back);
    expect(mark.active(back + DAPTI_WRITE_WINDOW_MS - 1)).toBe(true);
    expect(mark.active(back + DAPTI_WRITE_WINDOW_MS)).toBe(false);
  });

  it('coming back with no signal pending starts no window', () => {
    const mark = createDaptiWriteMark();
    mark.seen(5_000);
    expect(mark.active(5_000)).toBe(false);
  });

  it('a later signal extends the window', () => {
    const mark = createDaptiWriteMark();
    mark.note(0, true);
    mark.note(60_000, true);
    expect(mark.active(60_000 + DAPTI_WRITE_WINDOW_MS - 1)).toBe(true);
  });
});
