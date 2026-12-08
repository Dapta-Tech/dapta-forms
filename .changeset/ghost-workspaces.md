---
'@quill/db': patch
'@quill/shared': patch
---

Staff search never offers a workspace the identity service no longer has. `searchProjectedAccounts` leaves out accounts whose id is not an upstream workspace (`local:`, `dev:`, or a parked `legacy:` one), and `projectMemberships` takes `gone` on an inactive membership: the workspace itself no longer exists upstream, so the person's staff access grant there is disabled too, only on an account the projection confirmed (`synced_at`). The catalogs gain the switcher's estate entry errors (`enterErrorNotFound`, `enterErrorMembershipNotActive`, `enterErrorForbidden`, `enterErrorFailed`), `manageErrorWorkspaceGone`, and Dapti's `unavailableWorkspace` ("Dapti is not available in this workspace").
