import type { FormsMessages } from '@quill/shared';
import type { DaptiChatMessage, DaptiTool, DaptiToolStatus } from './chat-state';
import { bareDformsTool } from './write-tools';

/**
 * The steps under an answer, as a person reads them. Dapti streams raw tool
 * names (`dforms_list_forms`, `workbench_read_file_paginated`); the chat shows
 * only the ones that mean something to the person, each under a plain phrase
 * of its group ("Looking at your forms", "Created the form"), with repeats of
 * a group merged into one step.
 *
 * Plain data so the browser never imports `@quill/mcp` (the server package).
 * `tool-labels.spec.ts` holds the map to the server's `CATALOG`: a new tool
 * fails the spec until it gets a group here (or `null`, hidden on purpose).
 * Only what is drawn changes: the chat's state, the live preview and the
 * analytics still see every tool event.
 */

/** A group of steps, named by its phrases in `admin.home.dapti.steps.groups`. */
export type DaptiStepGroup = keyof FormsMessages['admin']['home']['dapti']['steps']['groups'];

/** Every dForms tool by its bare name: its group, or `null` for a helper the person never needs to see. */
export const DFORMS_TOOL_GROUPS = {
  // Forms
  list_forms: 'readForms',
  get_form: 'readForms',
  create_form: 'createForm',
  update_form: 'updateForm',
  set_form_slug: 'updateForm',
  publish_form: 'publishForm',
  revert_form: 'revertForm',
  discard_draft: 'revertForm',
  duplicate_form: 'duplicateForm',
  delete_form: 'deleteForm',
  // Responses and numbers
  list_responses: 'readResponses',
  get_response: 'readResponses',
  get_response_file: 'readResponses',
  get_response_facets: 'readResponses',
  get_form_summary: 'readResponses',
  search_answers: 'readResponses',
  get_form_analytics: 'readAnalytics',
  delete_response: 'deleteResponses',
  delete_responses: 'deleteResponses',
  export_responses_csv: 'exportResponses',
  // Folders
  list_folders: 'readFolders',
  create_folder: 'changeFolders',
  rename_folder: 'changeFolders',
  delete_folder: 'changeFolders',
  move_form: 'changeFolders',
  // Brand kit
  get_brand_kit: 'readBrandKit',
  update_brand_kit: 'changeBrandKit',
  apply_brand_kit: 'changeBrandKit',
  revert_brand_kit: 'changeBrandKit',
  get_website_branding: 'readWebsite',
  // Notifications
  list_notifications: 'readNotifications',
  list_form_notifications: 'readNotifications',
  update_notification: 'changeNotifications',
  reset_notification: 'changeNotifications',
  update_form_notification: 'changeNotifications',
  reset_form_notification: 'changeNotifications',
  // Where responses go
  list_webhooks: 'readDestinations',
  list_deliveries: 'readDestinations',
  set_destinations: 'changeDestinations',
  ping_webhook: 'testWebhook',
  // Link pages
  list_link_pages: 'readLinkPages',
  get_link_page: 'readLinkPages',
  create_link_page: 'createLinkPage',
  duplicate_link_page: 'createLinkPage',
  update_link_page: 'updateLinkPage',
  delete_link_page: 'deleteLinkPage',
  // Integrations
  list_integrations: 'readIntegrations',
  list_hubspot_properties: 'readIntegrations',
  list_gohighlevel_fields: 'readIntegrations',
  list_event_types: 'readIntegrations',
  list_calendly_event_types: 'readIntegrations',
  // Workspace and account
  list_my_workspaces: 'readWorkspace',
  get_my_profile: 'readWorkspace',
  get_workspace_link_code: 'readWorkspace',
  // The dForms guides (playbooks)
  list_playbooks: 'readPlaybooks',
  get_playbook: 'readPlaybooks',
  // Read only helpers Dapti uses for itself
  whoami: null,
  get_form_guide: null,
} as const satisfies Record<string, DaptiStepGroup | null>;

/** Tools that are not dForms' but still mean something to the person, by their stream name. */
const OTHER_TOOL_GROUPS: Readonly<Record<string, DaptiStepGroup>> = {
  generate_csv: 'csvFile',
};

const GROUPS: Readonly<Record<string, DaptiStepGroup | null>> = DFORMS_TOOL_GROUPS;

/**
 * The group a streamed tool shows under, or null when it is hidden: a dForms
 * helper, the workbench, skills, reports and every tool that is not dForms'.
 * A dForms tool newer than this list still shows, under a plain label.
 */
export function daptiStepGroup(name: string): DaptiStepGroup | null {
  const bare = bareDformsTool(name);
  if (bare === null) return OTHER_TOOL_GROUPS[name] ?? null;
  return Object.prototype.hasOwnProperty.call(GROUPS, bare) ? GROUPS[bare]! : 'forms';
}

/** One step under an answer: every call of a group in the turn. */
export interface DaptiStep {
  group: DaptiStepGroup;
  status: DaptiToolStatus;
  /** How many calls of the group the turn made. */
  count: number;
  /** When the running call started, for the elapsed time of a long step. */
  startedAt?: number;
}

/**
 * The steps of a turn, in the order their groups first ran. A group runs
 * while any of its calls runs (and then counts from that call's start);
 * otherwise it ends as its last call ended.
 */
export function daptiSteps(tools: DaptiTool[]): DaptiStep[] {
  const steps: DaptiStep[] = [];
  const at = new Map<DaptiStepGroup, number>();
  for (const tool of tools) {
    const group = daptiStepGroup(tool.name);
    if (!group) continue;
    const i = at.get(group);
    if (i === undefined) {
      at.set(group, steps.length);
      steps.push({ group, status: tool.status, count: 1, ...(tool.status === 'running' && tool.startedAt !== undefined ? { startedAt: tool.startedAt } : {}) });
      continue;
    }
    const step = steps[i]!;
    step.count += 1;
    if (step.status === 'running') continue;
    step.status = tool.status;
    if (tool.status === 'running' && tool.startedAt !== undefined) step.startedAt = tool.startedAt;
    else delete step.startedAt;
  }
  return steps;
}

/**
 * The one step a folded list shows: the step that runs now, not the group
 * that first ran last (an earlier group may run again, as a re-read of the
 * form after publishing does). When several run, the one running longest, so
 * a slow step keeps its elapsed time in sight. Once nothing runs, the step of
 * the latest shown call.
 */
export function daptiFoldedStep(tools: DaptiTool[]): DaptiStep | undefined {
  const steps = daptiSteps(tools);
  let pick: DaptiStep | undefined;
  for (const step of steps) {
    if (step.status !== 'running') continue;
    if (!pick || (step.startedAt !== undefined && (pick.startedAt === undefined || step.startedAt < pick.startedAt))) pick = step;
  }
  if (pick) return pick;
  for (let i = tools.length - 1; i >= 0; i--) {
    const group = daptiStepGroup(tools[i]!.name);
    if (group) return steps.find((s) => s.group === group);
  }
  return undefined;
}

/** A running step older than this shows its elapsed time and that big forms take longer. */
export const DAPTI_SLOW_STEP_MS = 10_000;

/** The whole seconds a running step has taken, once it passed `DAPTI_SLOW_STEP_MS`; null before that. */
export function slowStepSeconds(step: DaptiStep, now: number): number | null {
  if (step.status !== 'running' || step.startedAt === undefined) return null;
  const elapsed = now - step.startedAt;
  return elapsed > DAPTI_SLOW_STEP_MS ? Math.floor(elapsed / 1000) : null;
}

/**
 * The line under the steps while no text has come yet: `writing` once every
 * step it shows is done and nothing else runs, `thinking` before any step (or
 * while a hidden helper runs), and null while a shown step runs, after the
 * first text, or once the turn ended.
 */
export function daptiProgressLine(message: DaptiChatMessage): 'thinking' | 'writing' | null {
  if (message.status !== 'streaming' || message.text.trim()) return null;
  const steps = daptiSteps(message.tools);
  if (steps.some((s) => s.status === 'running')) return null;
  if (steps.length && !message.tools.some((t) => t.status === 'running')) return 'writing';
  return 'thinking';
}
