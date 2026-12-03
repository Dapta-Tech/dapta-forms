---
'@quill/mcp': minor
---

Responses carry a lasting link to themselves in the dashboard.

- `get_response`, every `list_responses` row and `get_response_file` return `admin_url`: the form's Submissions page on the deployment's public address with that response open (`/admin/forms/<form id>/submissions?response=<response id>`). Null when the deployment has no public address, like `editor_url`.
- `get_response_file` says its download links expire within minutes and, in its text result, where the response stays.
- The agent guide and the tool descriptions point agents to `admin_url` as the link to give a person for a response.
