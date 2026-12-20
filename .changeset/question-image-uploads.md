---
'@quill/config': minor
---

Form authors can upload an image into a question from the builder, and
respondents see it through a permanent public link.

The builder asks the API for a signed upload URL
(`POST /v1/forms/:formId/images`, PNG, JPEG, WebP or GIF; SVG is never
accepted), the browser sends the bytes straight to the deployment's bucket, and
`POST /v1/forms/:formId/images/:uploadId/complete` checks the object (its real
size, and that its bytes are the image type it claims) before it becomes
permanent. The link it returns, `/img/<id>` on `PUBLIC_APP_URL`, never
expires: the web host resolves it on each load to a short-lived signed URL
through `GET /v1/public/images/:name`, which is rate limited like the rest of
the public API. The bucket stays private. Both admin routes are scoped to the
caller's workspace and take a signed-in session only (an API key answers 403
`KEY_NOT_ALLOWED`). With no bucket configured nothing changes: the routes
answer 404 `IMAGE_UPLOADS_DISABLED` and the builder keeps taking image URLs.

`GET /v1/me` now reports `uploads.imageMaxMb`, the per-image ceiling, next to
`uploads.enabled`, which also covers image uploads.

- `@quill/config`: `IMAGE_UPLOAD_MAX_MB` (default 10, at most 50), the
  per-image ceiling, enforced on the claimed size and again on the stored one.
