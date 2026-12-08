---
'@quill/mcp': minor
'@quill/types': minor
---

Clearer tool text for dCal, notification emails, responses and the member page, and link pages that tell their name from their title.

- `list_event_types` with provider `dcal` says that dCal event types are picked in the form editor's scheduler step (the form's `editor_url`), with no claim about the person's sign-in, and its description says never to tell the user they are signed out.
- `reset_notification`, `list_notifications` and the `enabled` and `recipients` inputs say that the default of `enabled` is on and that a null recipients list brings back the default recipients, so a full reset to the default also turns the email back on. No behavior change.
- Link pages: the top level `name` is described as the page's name in the dForms list and `page.name` as the title visitors see. `list_link_pages` rows and every page view carry `title` (the trimmed `page.name`, null when blank). `duplicate_link_page` without `name` names the copy "<original> (copy)", cut to 80 characters; a blank name stays blank.
- `@quill/types` adds `LINK_PAGE_NAME_MAX`, `linkPageCopyName` and `title` on `LinkPageSummary`.
- `list_responses` points to `get_response` for one response in full, `get_response` back to `list_responses` for the id, and `get_my_profile` to `whoami` for who the member is. The `set_form_slug` slug input asks for every word kept, hyphenated. The agent guide says `multiple_choice` is for up to 8 options and `dropdown` for 9 or more, or a list the person will search.
