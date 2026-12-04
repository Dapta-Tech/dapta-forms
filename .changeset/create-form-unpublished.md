---
'@quill/db': minor
'@quill/types': minor
'@quill/mcp': minor
'@quill/shared': minor
---

Create a form without publishing it: `POST /v1/forms` and the `create_form` MCP tool take an optional `publish` (default `true`, so every existing caller keeps getting a live form).

With `publish: false` the config, after every check a live create runs, is stored as the form's draft, and the live config is an empty shell (its language, layout, look and destinations, no steps). Nobody can answer the form until `POST /v1/forms/{id}/publish` (or `publish_form`) makes the draft live, so an agent can show the user the form first and publish it only once they agree.

- **Public link of a form never published**: it now says the form is not published yet, in the form's language, instead of drawing an empty form, and loads none of its tracking. The draft is never read there.
- **Status everywhere**: the forms list, the header of a form's screens, the builder's link, embed and QR controls, the preview's address bar and the chat preview say "Not published" for a form whose live version has no steps. `GET /v1/forms` reports `liveStepCount` for that.
- **Discard on a form never published** leaves it empty and still unpublished (there is no live version to go back to); `discard_draft` says so and points at `delete_form`.
- `@quill/db`: `createForm` takes `draftConfig`; `unpublishedShell`; `FormSummary.liveStepCount`.
- i18n: `admin.forms.statusNotPublished*`, `admin.editor.preview.notLive*`, `renderer.notPublished*`, `admin.apiDocs.params.formPublish` (EN + ES).
