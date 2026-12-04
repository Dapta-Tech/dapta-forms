---
'@quill/mcp': minor
'@quill/shared': patch
---

MCP results say the role a call acts with, and whether the person is staff of the deployment.

- `workspace.access` on every tool result, on `whoami` and on `list_my_workspaces`
  is now the member's own role (`owner`, `admin` or `member`), or `staff`
  through a staff access grant. It used to say `member` for every member, so
  an agent read a workspace owner as a plain member and refused brand kit and
  settings changes the person was allowed to make.
- Every tool result's `workspace` carries `staff: true` when the person is
  staff of the deployment, through a grant or as a member of their own. The
  summary line names the access too: `In workspace "Acme" (owner): ...`.
- `list_my_workspaces` adds `can_search` (this connection can search and
  enter any workspace), and its `staff` now says whether the person is staff,
  as `whoami` does: a staff person pinned to one workspace gets `staff: true`
  and `can_search: false`.
- `McpStaffAccess.pinned`: staff access that reaches one workspace only (the
  in-app assistant) reports `can_search: false` and never offers a search.
- `McpConnection.isStaff`: a host that pins a staff person to one workspace
  (no `staff` access to other workspaces) can still report them as staff. It
  is reported only; it opens nothing.
- `@quill/shared`: `admin.chrome.workspaces.current` and `currentStaff`, the
  phone top bar's workspace chip (EN + ES).
