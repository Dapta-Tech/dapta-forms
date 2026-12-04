---
'@quill/db': minor
'@quill/types': minor
'@quill/mcp': minor
'@quill/shared': minor
---

Create a form without publishing it: `POST /v1/forms` and the `create_form` MCP tool take an optional `publish` (default `true`, so every existing caller keeps getting a live form).

With `publish: false` the config, after every check a live create runs, is stored as the form's draft, and the live config is an empty shell (its language, layout, look and destinations, no steps; the public read serves only its language). Nobody can answer the form until `POST /v1/forms/{id}/publish` (or `publish_form`) makes the draft live, so an agent can show the user the form first and publish it only once they agree.

- **Public link of a form never published**: it now says the form is not published yet, in the form's language, instead of drawing an empty form, and loads none of its tracking. The draft is never read there.
- **Status everywhere**: the forms list, the header of a form's screens, the builder's link, embed and QR controls, the preview's address bar and the chat preview say "Not published" for a form whose live version has no steps. `GET /v1/forms` reports `liveStepCount` for that.
- **Nothing reaches a form never published**: its public link refuses answers, funnel events and booking callbacks (404 `NOT_PUBLISHED`), so nothing is stored, delivered or counted; its metadata and share card name nothing of it; the member profile page and the public link page leave it out until it goes live (the link page editor still lists it). The public read of it serves only its language: no name, no look.
- **Legacy forms**: any form whose live version has no step (a blank form never filled, or one published empty) is treated the same way: its link shows the notice, takes no answers and stays off the profile and link pages. It had nothing to answer before either; the notice replaces an empty form.
- **First publish** of a form never published keeps no previous version, so there is nothing to revert it back to (a revert used to empty it again).
- **Duplicate** of a form never published is unpublished too and keeps its draft (it used to copy an empty form).
- **Discard on a form never published** leaves it empty and still unpublished (there is no live version to go back to); `discard_draft` says so and points at `delete_form`.
- `@quill/db`: `createForm` takes `draftConfig`; `unpublishedShell`; `FormSummary.liveStepCount`; `listLinkPageForms(db, accountId, { liveOnly })`.
- i18n: `admin.forms.statusNotPublished*`, `admin.editor.preview.notLive*`, `renderer.notPublished*`, `home.daptiHome.notPublished`, `admin.apiDocs.params.formPublish` (EN + ES).
