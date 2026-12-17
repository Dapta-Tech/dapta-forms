---
"@quill/types": patch
"@quill/db": patch
---

After a guide, Dapti offers to build the form again for someone who left the guided onboarding with "I'll finish later". Only a "No, thanks" to that offer keeps it from coming back: the account's onboarding record now keeps it apart as `guideOfferDeclinedAt`, next to `guidedEndedAt`, and `/v1/me` reports it to the guided person as `guideOfferDeclined`.
