---
'@quill/mcp': minor
'@quill/shared': minor
---

The dForms guides (playbooks) through the MCP and the in-app assistant.

- `@quill/mcp`: two read-only tools any member can use, `list_playbooks` (the published guides newest first, by language and gallery tab, each with its link in dForms and, when the host keeps it, whether the person already read it) and `get_playbook` (one guide in full as markdown, without the reader's media markers, cut at 12,000 characters with `truncated: true`, plus its link and PDF; an unknown slug or one not published yet answers `NOT_FOUND`). Their source is the gallery's own catalog, so a new playbook shows up with the release that publishes it. Neither writes anything: reading a guide does not mark it opened. A host may implement the optional `FormsBackend.playbookState` for the member's language and the guides they opened. The catalog now has 58 tools.
- `@quill/shared`: copy for the two tools on the Tools page (a new Guides group), Dapti's step label for them, and the message the resource hub's onboarding sends for the person when they ask for more guides ("Recommend me other guides").
