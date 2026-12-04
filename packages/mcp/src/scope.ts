import * as z from 'zod4';
import type { BackendIssue } from './backend';
import { validationFailure } from './support';

/**
 * Which forms a several-forms read covers. get_form_analytics and
 * get_form_summary take either one `form_id` (the one-form answer, unchanged),
 * or `form_ids`, or a `folder_id`, or none of them for the whole workspace.
 */

/** The most form ids one call may name (the API's own cap). */
export const MAX_FORM_IDS = 100;

const oneId = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^,]+$/, 'An id never holds a comma.');

export const scopeShape = {
  form_ids: z
    .array(oneId)
    .min(1)
    .max(MAX_FORM_IDS)
    .optional()
    .describe(
      `Several forms at once, 1 to ${MAX_FORM_IDS} ids from list_forms: one row per form plus the group's totals. Not together with form_id or folder_id.`,
    ),
  folder_id: oneId
    .optional()
    .describe('Every form filed in this folder (an id from list_folders): one row per form plus the totals. Not together with form_id or form_ids.'),
};

export type ScopeArgs = { form_id?: string; form_ids?: string[]; folder_id?: string };

export type Scope =
  | { kind: 'form'; formId: string }
  | { kind: 'forms'; formIds: string[] }
  | { kind: 'folder'; folderId: string }
  | { kind: 'workspace' };

/**
 * The scope the arguments name, or a validation failure when they name more
 * than one. No form_id, form_ids or folder_id is the whole workspace.
 */
export function scopeOf(args: ScopeArgs): Scope {
  const named = (['form_id', 'form_ids', 'folder_id'] as const).filter((k) => args[k] !== undefined);
  if (named.length > 1) {
    const issues: BackendIssue[] = named.slice(1).map((k) => ({
      path: k,
      code: 'CONFLICTING_SCOPE',
      message: `Send only one of form_id, form_ids or folder_id (this call sent ${named.join(' and ')}).`,
    }));
    throw validationFailure(issues, 'Nothing was read: pick one scope and call again.');
  }
  if (args.form_id !== undefined) return { kind: 'form', formId: args.form_id };
  if (args.form_ids !== undefined) return { kind: 'forms', formIds: [...new Set(args.form_ids)] };
  if (args.folder_id !== undefined) return { kind: 'folder', folderId: args.folder_id };
  return { kind: 'workspace' };
}

/** The scope as the output echoes it. */
export const scopeOutput = z
  .object({
    kind: z.enum(['forms', 'folder', 'workspace']),
    folder_id: z.string().optional(),
    form_ids: z.array(z.string()).optional(),
  })
  .describe('Which forms these rows cover: the ids asked for, one folder, or the whole workspace.');

export function scopeEcho(scope: Exclude<Scope, { kind: 'form' }>): z.infer<typeof scopeOutput> {
  if (scope.kind === 'forms') return { kind: 'forms', form_ids: scope.formIds };
  if (scope.kind === 'folder') return { kind: 'folder', folder_id: scope.folderId };
  return { kind: 'workspace' };
}

/** The several-forms backend query of a scope that is not one form. */
export function scopeQuery(scope: Exclude<Scope, { kind: 'form' }>, limit: number, offset: number) {
  return {
    ...(scope.kind === 'forms' ? { formIds: scope.formIds } : {}),
    ...(scope.kind === 'folder' ? { folderId: scope.folderId } : {}),
    limit,
    offset,
  };
}

/** A refusal for an argument that only one form can take. */
export function oneFormOnly(arg: string, help: string): never {
  throw validationFailure(
    [{ path: arg, code: 'ONE_FORM_ONLY', message: `${arg} works with form_id only, not with form_ids, folder_id or the whole workspace.` }],
    help,
  );
}
