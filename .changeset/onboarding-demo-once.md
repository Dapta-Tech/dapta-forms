---
'@quill/db': patch
'@quill/types': patch
---

The onboarding demo is recorded once per workspace, even when two tabs ask for it at the same time. `recordOnboardingFormId` now writes behind a guard in the statement itself and answers whether this call recorded the form (`true`) or another one already had (`false`); it takes `{ demo: true }` to mark the record as the onboarding demo draft. The onboarding blob gains `formIsDemo`, set when `formId` is that demo and absent on a template form's record.
