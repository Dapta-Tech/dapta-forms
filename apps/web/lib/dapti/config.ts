import 'server-only';

/**
 * The Dapti chat adapter: whether this DEPLOYMENT shows a chat with Dapti on
 * the home, and where it reaches Dapti. Off unless all three settings are
 * there, so a fork (which has none of them) keeps today's home and never
 * makes a request anywhere.
 *
 *  - `DAPTI_CHAT_ENABLED`: exactly `true` shows the chat; anything else hides it.
 *  - `DAPTI_API_URL`: Dapti's backend base URL, read by the server only.
 *  - `DFORMS_SURFACE_KEY`: the key that tells Dapti a turn comes from dForms.
 *    Sent by the server only; the browser never sees it.
 *
 * Read at request time, so a deployment turns it on or off without a rebuild.
 */
export interface DaptiChatConfig {
  apiUrl: string;
  surfaceKey: string;
}

type Env = Record<string, string | undefined>;

export function daptiChatConfig(env: Env = process.env): DaptiChatConfig | null {
  if (env.DAPTI_CHAT_ENABLED?.trim() !== 'true') return null;
  const surfaceKey = env.DFORMS_SURFACE_KEY?.trim();
  const raw = env.DAPTI_API_URL?.trim();
  if (!surfaceKey || !raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return { apiUrl: url.toString().replace(/\/+$/, ''), surfaceKey };
  } catch {
    return null;
  }
}

/** Whether the home shows the chat. */
export function daptiChatEnabled(env: Env = process.env): boolean {
  return daptiChatConfig(env) !== null;
}
