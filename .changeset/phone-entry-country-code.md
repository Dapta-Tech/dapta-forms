---
'@quill/shared': patch
---

Add `parsePhoneEntry`, which reads a phone entry against the selected country: separators never count, and an entry that names its own country code (`+57 314 544 3322`, `0057 ...`) is split at the code instead of being read as national digits. The public phone field uses it, so a pasted or autofilled international number is stored as the right E.164 value.
