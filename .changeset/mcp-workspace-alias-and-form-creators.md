---
'@quill/mcp': minor
'@quill/db': minor
---

Who created each form, and one workspace id per workspace for a host that knows a workspace by another id.

- `list_forms` items carry `created_by`: the member of the workspace who created the form (`member_id`, `name`, `email`, `is_you`, and `staff` when it was created through a staff access grant), or null when dForms does not know (forms older than the record, or a creator no longer in the workspace). A new optional input `created_by: "me"` keeps only the forms you created, and the summary then says how many forms have no known creator. The description says a workspace is shared and that `created_by` is the way to answer "my forms". The field is on `list_forms` only, not on `get_form` or the write tools.
- `FormListItem.createdBy` (optional) is how a host reports the creator; a host that leaves it out answers `created_by: null` on every form.
- `McpCaller.workspaceAlias` (optional): another id the same workspace answers to. A `workspace_id` naming it reaches that caller, and every result's `workspace.id`, `whoami` and `list_my_workspaces` show it, lower cased. forms-api sets it only on its in-app assistant's member connection (the identity service's workspace id), so that assistant sees one workspace under one id. Other MCP connections and API keys do not set it and keep the ids they had.
- `@quill/db` adds `listFormCreators`, the creator of each form of an account, read from `form.created_by` joined to a member of the same account.
