# Staff enter any workspace on the internal tool routes, judged on the verified email in the call's scope

The internal tool routes (`POST /internal/dapti/tools/:name`, `apps/api/src/dapti-tools.controller.ts`) let an in-app assistant run the MCP tools server to server, as the person its own side verified, in the workspace it pinned. They acted only as an ACTIVE membership of the person's own there: a staff access grant (`access_grant = 'staff'`) did not count. So staff of the deployment, who reach any workspace in the web app (ADR 0002) and over an MCP sign-in (ADR 0004), could open the assistant in a customer's workspace and every tool answered 403. The assistant's backend already signs a scope for each turn from the person's verified identity token; it can sign the verified email into it, and its engine can forward it on every tool call.

## Decision

- **Staff is judged on the email in the call's scope.** The body takes an optional `scope.iam_user_email`: the verified email the assistant's backend took from the identity token and signed into the turn's scope, forwarded by the engine. It never comes from `args`. A call is staff when that email passes `isStaffEmail(email, IAM_STAFF_DOMAINS)`, the rule every other surface applies (exact domain, one `@`). Any boolean in the scope or the arguments (`staff`, `is_staff`, `is_dapta_team`) is dropped by the schema and never read. The email is judged again on every call, so a person who stops being staff loses access on the next one.
- **An active membership of the person's own always wins**, staff or not: the call acts as that member, with no staff audit.
- **Entry is the MCP door's own.** Otherwise staff enter through the same code as `staffAccessFor(...).enter` (`enterThroughStaffGrant` in `mcp.backend.ts`): only a workspace the identity service owns and the projection confirmed at least once (`grantableAccount`), else 404; a membership of the person's own that is not active (disabled, removed, an invitation) is never replaced, 403; otherwise the `admin` grant row is reused or minted by `grantStaffAccess`, with the person's id from `scope.iam_user_id`. As on the MCP door, the grant is entered only when a tool that acts in a workspace runs, after its arguments parsed: the staff connection carries a `staff` access scoped to the pinned workspace, so `get_form_guide`, `list_my_workspaces` or a call with invalid arguments writes no row and logs no entry, while the 404 and 403 above are still checked up front. `whoami` and `list_my_workspaces` say `staff: true`, and a staff search finds the pinned workspace only. This route never projects a new account.
- **Audited as staff, with the channel.** The connection says `access: 'staff'` and `channel: 'dapti'`, so every tool line carries `via: 'staff_grant'` and `channel: 'dapti'`, product analytics marks the call as staff, and a form created here records `created_via = 'chat'`. Each entry logs `mcp.staff_access` with `channel: 'dapti'`; the MCP door's line keeps `channel: 'mcp'`.
- **Unchanged**: the service key (401), the gateway off on a fork (404), the tool (404), the body (400), the unknown or local-only workspace (404), anyone else (403 `NOT_A_MEMBER`). The write limiter stays per member; for staff the member is the grant row.

## Consequences

- The trust boundary is the service key plus the assistant's own verification: forms-api cannot check the email itself, exactly as it cannot check `iam_user_id`. A caller holding the key could already act as any member; it can now also act as staff in any projected workspace. The key stays in-cluster only, and the routes refuse anything that did not come from inside the cluster.
- Grant rows are never revoked, but a grant is only reached while the call's email is staff, as on the other surfaces.
- dForms keeps auditing staff entry and every staff tool call on this route, even where the hosting product's own web app does not.

## Considered options

- Accept a staff grant row the web stamped within the last day, as ADR 0003 did for MCP sign-ins: staff would have to open the workspace in the web app first, and a row would outlive the person's staff status for up to a day.
- Read a `staff` boolean from the scope: a flag is a claim, not a proof, and the email is already available and verified on the caller's side.
