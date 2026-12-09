---
'@quill/types': minor
'@quill/shared': minor
'@quill/db': minor
'@quill/config': minor
---

Read back what a person told a campaign form before signing up, and let a
playbook say what it brings.

- `@quill/types`: the attribution blob carries `responseId`, read from `?resp=`
  on the sign-up link. Only a UUID is kept, it is lowercased, and it never
  rides an analytics event or the data layer (`attributionEventProps` skips it).
- `@quill/shared`: `websiteVerdict` and `realWebsite` tell a real website from
  a social profile or a "no tengo"; `normalizeAdSpend` maps the two ad spend
  vocabularies of the campaign forms onto one set of buckets. Playbooks gain
  `highlights`, three optional lines per language (front matter `highlight1`
  to `highlight3`), empty until they are written.
- `@quill/db`: the persona context reads (`personaResponseById`,
  `latestPersonaResponseByEmail`, `accountResponseIdHint`, `memberEmail`,
  `sameEmail`), fenced to a configured list of forms, an optional account code
  and a time window.
- `@quill/config`: `PERSONA_CONTEXT_SERVICE_KEY`, `PERSONA_CONTEXT_FORM_IDS`
  and `PERSONA_CONTEXT_ACCOUNT_CODE`. Unset, the new internal route does not
  exist.
