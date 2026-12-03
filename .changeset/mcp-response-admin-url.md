---
'@quill/mcp': minor
---

Responses carry a link to themselves in the dashboard.

- `get_response`, every `list_responses` row and `get_response_file` return `admin_url`: the form's Submissions page on the deployment's public address with that response open (`/admin/forms/<form id>/submissions?response=<response id>`). The page opens the response wherever it sits in the list: one that is not among the rows shown is read by id and opened on its own. Null when the deployment has no public address, like `editor_url`.
- `get_response_file` says its download links expire within minutes and, in its text result, where the response is in the dashboard.
- The agent guide and the tool descriptions point agents to `admin_url` as the link to give a person for a response.
