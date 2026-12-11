---
'@quill/engine': patch
---

Add `phoneMinDigitsFor`: a phone step's `phoneMinDigits` is never held above what the answer's country issues. A floor of 12 on a Colombian number (10 national digits) used to reject every real mobile with "Enter a valid phone number"; both validators, on Next and on submit, now cap it at the country's maximum.
