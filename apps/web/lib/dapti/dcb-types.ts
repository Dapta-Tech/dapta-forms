/**
 * The Dapti block types (DCB) the dForms chat draws, one list for the whole
 * app. A daily check outside this repo compares it with the types Dapti
 * documents and asks for a renderer when Dapti gains one this list lacks, so
 * a type is added here only together with its renderer in
 * `app/admin/_components/dapti/dapti-blocks.tsx`.
 *
 * A block whose type is not here is drawn as plain text, never dropped.
 */
export const SUPPORTED_DCB_TYPES = [
  'dcb-select',
  'dcb-confirm',
  'dcb-card',
  'dcb-template-select',
  'dcb-phone-input',
  'dcb-context-panel',
  'dcb-upgrade',
  'dcb-web-call',
  'dcb-phone-call',
  'dcb-sequence-dates',
  'dcb-sequence-attempts',
  'dcb-sequence-schedule',
  'dcb-sequence-file-setup',
  'dcb-sequence-property-mapping',
  'dcb-sequence-webhook-config',
  'dcb-sequence-http-api-config',
  // dForms only (contract C9): a request only Dapta does, handed to Dapti
  // there through `POST /api/dapti/handoff`. Dapti in Dapta never sends it.
  'dcb-dapta-handoff',
  // dForms only: figures and a ranking, and a list of responses, from data
  // Dapti already read (`lib/dapti/dcb-data.ts`).
  'dcb-metrics',
  'dcb-responses',
] as const;

export type DcbType = (typeof SUPPORTED_DCB_TYPES)[number];

/**
 * The types whose job only the Dapta app can do (a live voice call, an
 * outbound campaign): dForms draws them as a card that sends the person there,
 * since the browser here holds no Dapta credential to run them with.
 */
export const DAPTA_HANDOFF_DCB_TYPES: readonly DcbType[] = [
  'dcb-web-call',
  'dcb-phone-call',
  'dcb-sequence-dates',
  'dcb-sequence-attempts',
  'dcb-sequence-schedule',
  'dcb-sequence-file-setup',
  'dcb-sequence-property-mapping',
  'dcb-sequence-webhook-config',
  'dcb-sequence-http-api-config',
];

export function isSupportedDcbType(type: string): type is DcbType {
  return (SUPPORTED_DCB_TYPES as readonly string[]).includes(type);
}
