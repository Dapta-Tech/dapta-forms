import 'server-only';
import type { DaptiChatConfig } from './config';

/**
 * The REST calls about a person's Dapti allowance, as the dForms server sends
 * them (never the browser): the same auth as the stream, the person's IAM
 * token and the surface key.
 *
 *   GET  /dapti/workspaces/{ws}/usage?surface=dforms   the counter
 *   POST /dapti/workspaces/{ws}/credits-consent        yes to credits, once
 *   POST /dapti/workspaces/{ws}/usage/what-is-dapta    2 extra turns, once a day
 */
export type DaptiUsageCall = 'usage' | 'credits-consent' | 'what-is-dapta';

const PATHS: Record<DaptiUsageCall, { method: 'GET' | 'POST'; path: string }> = {
  usage: { method: 'GET', path: 'usage?surface=dforms' },
  'credits-consent': { method: 'POST', path: 'credits-consent' },
  'what-is-dapta': { method: 'POST', path: 'usage/what-is-dapta' },
};

export interface DaptiUsageRequest {
  url: string;
  init: { method: 'GET' | 'POST'; headers: Record<string, string> };
}

export function buildDaptiUsageRequest(p: {
  config: DaptiChatConfig;
  accessToken: string | null;
  workspaceId: string;
  call: DaptiUsageCall;
}): DaptiUsageRequest {
  const { method, path } = PATHS[p.call];
  const headers: Record<string, string> = {
    accept: 'application/json',
    'x-dforms-surface-key': p.config.surfaceKey,
    'x-client-platform': 'dforms',
  };
  if (p.accessToken) headers.authorization = `Bearer ${p.accessToken}`;
  return {
    url: `${p.config.apiUrl}/dapti/workspaces/${encodeURIComponent(p.workspaceId)}/${path}`,
    init: { method, headers },
  };
}
