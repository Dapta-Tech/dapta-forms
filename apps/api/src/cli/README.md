# API command-line tools

Run them from the repo root with `pnpm --filter @quill/api <script>`.

## Ghost workspaces (`ghosts:workspaces`)

Lists the projected accounts whose upstream workspace the identity service
does not know (it answers 404), and with `--apply` parks them. A ghost appears
when a deployment is pointed at a different identity service: every account
projected from the previous one is unknown to the new one, yet the staff
search still offers it and entering it (or chatting with Dapti there) fails.

Parking reuses what the code already does to an account that is not a live
workspace: `external_id` becomes `legacy:ghost:<workspace id>`, its member rows
are set `disabled` and their API keys are revoked. Nothing is deleted, and
forms and responses are never touched. Accounts with no upstream workspace
(local-only, or a pre-0015 row still waiting for its owner's login) are never
candidates.

Environment:

| Variable | What |
| --- | --- |
| `DATABASE_URL` | The dForms database to scan. |
| `IAM_BASE_URL` | The identity service the deployment points to, as in its config. |
| `IAM_API_KEY` | Service key, sent as `x-api-key`. |
| `IAM_BEARER` | Alternatively (or as well), a staff person's session token, sent as a bearer. Use it if the service key is not accepted on `GET /workspace/{id}`. |

Dry run (the default; reads only, prints the ghosts as CSV on stdout and a
summary on stderr):

```bash
DATABASE_URL="<the dev database URL>" \
IAM_BASE_URL=https://iam.example.dev/iam \
IAM_API_KEY=... \
pnpm --filter @quill/api ghosts:workspaces > ghosts.csv
```

Apply (development only):

```bash
pnpm --filter @quill/api ghosts:workspaces -- --apply --env dev
```

`--apply` refuses to run unless `--env dev` is passed, `IAM_BASE_URL` is a
development host (a `.dev` domain or a local one), `DATABASE_URL` is a
development database (a local one, or a URL that names `dev`) and does not name
production (`prd`, `prod`, `production`), and at least one account answered 200
(so a wrong URL, which would make every account look like a ghost, parks
nothing). A 401 or 403 from the identity service stops the run; a 5xx or a
timeout leaves that account alone and lists it on stderr, and so does an
account that cannot be parked. A name that a spreadsheet would read as a
formula is written with a leading `'` in the CSV.

To undo one park: set `external_id` back to the workspace id (drop the
`legacy:ghost:` prefix). The members come back the next time each of them
signs in, if the identity service names them there; revoked API keys stay
revoked.
