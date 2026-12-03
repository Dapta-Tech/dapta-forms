import { LINK_PAGE_NAME_MAX, linkPageCopyName } from '@quill/types';

/** The longest internal name a page takes (`linkPageNameSchema`). */
export const PAGE_NAME_MAX = LINK_PAGE_NAME_MAX;

/**
 * The internal name of a copy: the catalog's "{name} (copy)", with the
 * original's name cut so the whole fits the 80 characters a name takes. A
 * long name would otherwise make the duplicate fail on a name the person
 * never typed. The rule is the API's own default copy name, with the
 * dashboard's localized template.
 */
export function copyNameFor(template: string, name: string, max: number = PAGE_NAME_MAX): string {
  return linkPageCopyName(name, template, max);
}
