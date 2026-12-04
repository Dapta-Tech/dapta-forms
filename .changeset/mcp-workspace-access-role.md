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
- `McpConnection.isStaff`: a host that pins a staff person to one workspace
  (no `staff` access to other workspaces) can still report them as staff. It
  is reported only; it opens nothing.
- `@quill/shared`: `admin.chrome.workspaces.current`, the phone top bar's
  workspace chip (EN + ES).
