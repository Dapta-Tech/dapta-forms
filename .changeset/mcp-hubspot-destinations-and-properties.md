---
'@quill/mcp': minor
---

HubSpot destinations say where each key goes, and `list_hubspot_properties` answers small.

- `list_hubspot_properties` takes optional `search` (case and accent insensitive, over name and label), `names` (up to 50 exact names, in the order asked), `limit` (1 to 200, default 50), `offset` and `include_options` (default false). It answers `total`, `next_offset`, `missing` (names asked for that the portal does not have) and lean rows `{ name, label, type }`, with `options` only when asked. Labels are cleaned as the portal's own text. Visible change: with no arguments the answer is the first 50 lean rows instead of every property with its options. The REST route is unchanged.
- `set_destinations` describes the full HubSpot entry (`fieldMappings`, `utmMappings`, `scoreProperty`, `dateProperty`, `dayTimezone`, `staticProperties` next to `settings`) and the HubSpot meaning of `DESTINATION_INCOMPLETE`: an enabled entry that maps no answer to a contact property. Its summary says such an entry maps nothing yet.
- A destination key sent inside `settings` that belongs next to it (a HubSpot `fieldMappings`, a webhook `events`) is reported by the config check as `MISPLACED_FIELD` with where it goes, instead of an unknown field to remove.
