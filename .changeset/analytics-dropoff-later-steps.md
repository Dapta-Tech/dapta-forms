---
'@quill/mcp': patch
---

`get_form_analytics` describes the corrected drop-off: a step's drop is the sessions that reached it minus the sessions that reached any later step or completed the form. An optional question most people skip on a one page form, or a step that logic skips for some people in slides, no longer reads as people leaving at the step before it. The API computes the funnel this way for the Analytics page and the MCP tool alike, cover row included.
