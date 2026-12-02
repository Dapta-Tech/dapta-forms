---
'@quill/mcp': minor
'@quill/config': minor
'@quill/db': minor
---

Internal tool routes: an assistant inside the app can run the MCP tools server to server.

With `DAPTI_SERVICE_KEY` set, the API answers `GET /internal/dapti/tools` (the catalog with each tool's description, input JSON Schema, annotations, class and whether its result carries respondent text) and `POST /internal/dapti/tools/<name>` (runs one tool as the active member a person holds in a workspace, both named by the identity service's ids, and answers the tool result unchanged). Both take the key in `x-dapta-service-token`. Unset, the default and every fork: both answer 404. They also answer 404 to any path not spelled exactly in lowercase and to any request a load balancer forwarded (`x-amzn-trace-id`), so they exist only for in-cluster callers whatever the ingress does. A `workspace_id` in the arguments is ignored; the workspace is the one the caller verified. Each call goes through the same `execute` as `/mcp`, so roles, the write bucket, the timeout and the audit line are the ones an MCP connection gets.

- `@quill/mcp`: `describeTools`, `toolInputSchema`, `findTool` and `parseToolArgs`, for a host that runs `execute` from a route of its own. `McpCall.channel` names where such a call came in; it reaches the audit line (`channel`) and `McpToolCallEvent.channel` (`mcp` when absent).
- `@quill/config`: `DAPTI_SERVICE_KEY` (optional, at least 32 characters).
- `@quill/db`: `FormCreatedVia` gains `chat`, recorded on a form created through the internal tool routes.
