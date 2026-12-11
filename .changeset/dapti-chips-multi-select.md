---
'@quill/shared': minor
---

Copy for the Dapti home's chips and for choice cards that take several options,
in both locales.

Each chip of the empty chat (`admin.home.dapti.suggestions`) is now an object
with an `id`, the short `label` the person reads and sends, and the full
`prompt` Dapti receives in the turn's context: a complete draft with a cover,
the brand, a background, options as cards with an emoji or an image, a slider
and a reveal where the case asks for them. The chips are a lead form, a
feedback form, a quiz that scores leads and the week's results.

Adds `admin.home.dapti.choice.multiHint`, `multiConfirm` and
`multiConfirmCount` for a `dcb-select` with `multiple: true`.
