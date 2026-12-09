---
'@quill/shared': minor
'@quill/api': minor
'@quill/web': minor
---

In-app announcements: Dapti's announcement runs from December 10 through January 10 (Bogota time), with its light and dark animation, and the integrations one now ends December 9. An announcement can set `completesOnVisit: false` for a route everyone lands on (the home): there a visit completes nothing, the pop-up shows on that route too, and its button files the follow itself. `GET /v1/me/announcement` carries `completesOnVisit`.

An announcement animation can carry words and come once per language (`visual.localized`): the files are `{src}-{locale}-{light|dark}`, and the dashboard loads the reader's language. Dapti's animation shows a real prompt and the form Dapti builds from it, in Spanish and in English.
