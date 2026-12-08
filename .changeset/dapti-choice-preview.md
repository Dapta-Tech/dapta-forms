---
'@quill/shared': minor
---

Dapti's choice cards show what each option sets before the person picks it.

A `dcb-select` that offers fonts, colors or logos is drawn as a grid of
previews instead of plain rows (`apps/web/lib/dapti/choice-preview.ts`,
`dapti-choice.tsx`):

- **Fonts**: each option set in its own face, with a sample line (the form's
  first question, or "Aa Bb Cc 123"), and the font in use marked "Current".
- **Colors**: a swatch, the hex, and a sample button in that color whose text
  reads on it; the color in use marked "Current".
- **Logos**: each image on a checkerboard, picked in the grid and sent with
  "Use this logo"; "Another logo" asks Dapti for a different one. Images are
  drawn only in an `<img>` (https or `data:image`), an http one is named by
  its site, and one that fails to load shows its site instead.
- On a desktop or tablet, pointing at a font (or a color of a card Dapti named
  a color card) draws it on the live preview beside the chat, labelled
  "Preview only, not saved"; nothing is written.

The card says what it offers with new optional fields (`kind: font | color |
logo` on the card; `font`, `color`, `image`, `hint`, `current` on each
option). A card without them still gets a preview when two or more labels are
exactly dForms fonts or a label carries a six digit hex; any other card is the
plain list it was.

- i18n: `admin.home.dapti.choice.*` and `admin.home.daptiHome.choicePreviewing`
  (EN + ES).
