---
'@quill/mcp': minor
'@quill/db': minor
'@quill/shared': minor
'@quill/types': minor
'@quill/engine': patch
---

Answer workspace-wide questions in one call. `list_forms` takes `counts`, a `from`/`to` window, `time_zone` and `sort: "responses"`, and then returns each form's responses (total, completed, partial, the latest one and the counts inside the window), counted in one grouped query, so a model ranks every form at once. `get_form_analytics` and `get_form_summary` also take `form_ids`, a `folder_id` or neither (the whole workspace) and return one row per form with the totals of the group, backed by the new `GET /v1/analytics/forms` and `GET /v1/analytics/forms/summary` routes. Without the new arguments every tool and `GET /v1/forms` answer exactly as before. With one `form_id`, `get_form_analytics` and `get_form_summary` return the same data as before, but their published output schemas now mark the one-form fields (`form_id`, `metrics`, `dropoff`, `total`, `questions`) optional, since a several-forms answer carries `forms` and `totals` instead. The answer summary now reads a question key or option value named like an object member (`toString`, `__proto__`) as plain data.
