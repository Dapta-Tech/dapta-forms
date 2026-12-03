/**
 * A same origin signal that Dapti just wrote a form, so an open builder of
 * that form can check it at once and name Dapti in what it shows.
 *
 * The Dapti home posts one message per dForms write a turn made to a form
 * (the form the live preview already reads out of the tool result,
 * `previewChangeFor`). The builder listens for its own form id. The message
 * carries the form id and nothing else: no form content, no respondent data.
 *
 * `BroadcastChannel` only reaches pages of the same origin in the same
 * browser profile. A write from another device, from Dapti in another app,
 * from the MCP, the public API or a teammate sends no signal, and the builder
 * still finds the change with its focus and 30 s check, with generic copy.
 * Where the browser has no `BroadcastChannel`, this module does nothing.
 */

export const FORM_WRITE_CHANNEL = 'dforms:form-writes';

/** How long after Dapti wrote a change found in the builder is called Dapti's. */
export const DAPTI_WRITE_WINDOW_MS = 120_000;

export interface FormWriteSignal {
  v: 1;
  formId: string;
  via: 'dapti';
  /** When the chat saw the write (epoch ms). */
  at: number;
}

/** The ids dForms gives forms. */
const FORM_ID = /^[A-Za-z0-9_-]{1,100}$/;

function channelCtor(): typeof BroadcastChannel | null {
  const ctor = (globalThis as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel;
  return typeof ctor === 'function' ? ctor : null;
}

/** A message from the channel, or null when it is not a signal this version knows. */
export function parseFormWriteSignal(data: unknown): FormWriteSignal | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  if (d.v !== 1 || d.via !== 'dapti') return null;
  if (typeof d.formId !== 'string' || !FORM_ID.test(d.formId)) return null;
  if (typeof d.at !== 'number' || !Number.isFinite(d.at)) return null;
  return { v: 1, formId: d.formId, via: 'dapti', at: d.at };
}

/** Tell the open builders of this form that Dapti just wrote it. */
export function announceFormWrite(formId: string, now: number = Date.now()): void {
  if (!FORM_ID.test(formId)) return;
  const Ctor = channelCtor();
  if (!Ctor) return;
  try {
    const channel = new Ctor(FORM_WRITE_CHANNEL);
    const signal: FormWriteSignal = { v: 1, formId, via: 'dapti', at: now };
    channel.postMessage(signal);
    // A message already posted still reaches every listener.
    channel.close();
  } catch {
    /* best effort: the builder's own check still finds the change */
  }
}

/** Listen for Dapti's writes to one form. Returns the unsubscribe. */
export function subscribeFormWrites(formId: string, onSignal: (signal: FormWriteSignal) => void): () => void {
  const Ctor = channelCtor();
  if (!Ctor) return () => {};
  let channel: BroadcastChannel;
  try {
    channel = new Ctor(FORM_WRITE_CHANNEL);
  } catch {
    return () => {};
  }
  channel.onmessage = (event: MessageEvent) => {
    const signal = parseFormWriteSignal(event.data);
    if (signal && signal.formId === formId) onSignal(signal);
  };
  return () => {
    channel.onmessage = null;
    channel.close();
  };
}

/**
 * "Dapti wrote this form recently", as the builder knows it.
 *
 * A signal that reaches a visible builder lasts `DAPTI_WRITE_WINDOW_MS`. One
 * that reaches a hidden tab (the person is in the chat tab) holds until the
 * tab shows again, then lasts the window from that moment: the builder only
 * checks while visible, so the change is found after the person comes back,
 * however long the chat took.
 */
export interface DaptiWriteMark {
  /** A signal arrived. */
  note(now: number, visible: boolean): void;
  /** The tab became visible. */
  seen(now: number): void;
  /** Whether a change found now is Dapti's. */
  active(now: number): boolean;
}

export function createDaptiWriteMark(windowMs: number = DAPTI_WRITE_WINDOW_MS): DaptiWriteMark {
  let until = 0;
  let unseen = false;
  return {
    note(now, visible) {
      if (visible) until = Math.max(until, now + windowMs);
      else unseen = true;
    },
    seen(now) {
      if (!unseen) return;
      unseen = false;
      until = Math.max(until, now + windowMs);
    },
    active(now) {
      return unseen || now < until;
    },
  };
}
