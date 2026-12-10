---
'@quill/shared': minor
---

The first-run wizard ends on one button. Its last screen (`admin.onboarding.templates`)
no longer lists templates or a separate Dapti card: `question` and `helper`
now promise a sample form ("We'll build you a sample form" / "Te armamos un
form de ejemplo") and `cta` reads "Create my form" / "Crear mi form". The keys
only the old screen read are removed: `recommended`, `chatTitle`,
`chatDescription`, `chatCta` and `orTemplate`. `options` stays, since the API
names the created form from it.
