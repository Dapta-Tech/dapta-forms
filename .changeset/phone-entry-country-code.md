---
'@quill/shared': patch
---

Add `parsePhoneEntry`, which reads a phone entry against the selected country: separators never count, and an entry that names its own country code (`+57 314 544 3322`, `0057 ...`) is split at the code instead of being read as national digits. A bare code with no `+` is dropped only from a whole new number (typed into an empty box, pasted or autofilled over the old one), never from a keystroke added to the number on screen, so a full Brazilian number whose area code is 55 survives a stray digit. Also adds `PHONE_NSN_MAX` and the `phoneMinDigitsCapped` editor string.
