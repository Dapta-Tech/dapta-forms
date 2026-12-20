---
'@quill/shared': minor
---

Playbooks: a card that invites to try the Dapta product a section presents.

- A line of its own, `<!-- dapta: <product> | <text> -->`, places the card.
  `product` is `whatsapp`, `voice`, `notetaker` or `flows`.
  `parsePlaybookDaptaMarker` and `PLAYBOOK_DAPTA_PRODUCTS` come from the
  package root, and the catalog build refuses a malformed marker or one that
  is missing in a language. `GET /v1/public/playbooks` keeps the markers in
  `teaser` and `rest` as written, for the landing to draw.
- The reader draws it only on a deployment with `NEXT_PUBLIC_PLATFORM_URL`,
  and each click is `forms_playbook_dapta_clicked`. The PDFs carry it too.
- "The secret to selling on autopilot with AI": the WhatsApp, voice, meeting
  notes and flows sections say what they do in the title, present Dapta as an
  example in the text, and close with the card. The old anchors still work.
