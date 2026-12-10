---
'@quill/db': minor
---

Onboarding demo templates. `buildOnboardingDemo` returns the draft form dForms builds when a person finishes the first-run wizard choosing Dapti: one template per use case (leads, feedback, event, applications; `other` gets leads), in Spanish and English, with no redirect. Its images and the "Your logo" sample are absolute URLs on the app's public origin, read at runtime; without one the demo is built without images. Also exports `onboardingDemoTemplateFor`, `onboardingDemoAssetBase`, `ONBOARDING_DEMO_TEMPLATE_IDS` and `ONBOARDING_DEMO_VERSION`.
