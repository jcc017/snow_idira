# Troubleshooting

Where to look first: the RITM's **Idira Policy** related list (`state`, `last_error`, `request_payload`, `last_response`), the RITM work notes, and **System Logs → All** filtered on `[Idira]`. Tokens and secrets are never logged.

## Install and smoke test

| Symptom | Likely cause / fix |
|---|---|
| *"<Name> is not defined"* | A Script Include was pasted without its first line `var <Name> = Class.create();`, or is missing. Re-paste the whole file ([INSTALL.md](INSTALL.md) step 7). |
| *"Security restricted: … from scope x_… denied"* | Cross-scope access. Allow it under **System Applications → Application Cross-Scope Access**. |
| Smoke test can't get a token | Wrong `identity_url`, client ID/secret, or Application Registry name ≠ `oauth_profile_name`. Test the token with `curl` (INSTALL step 1). |
| *"No Idira identity found"* | The requester's `user_identity_field` value (default `email`) doesn't equal their Idira username. With SSO/JIT use `user_name`. |
| Records created in the wrong application | The application picker showed another app (or Global) when the record was created. Recreate it with the right app selected. |

## Installer scripts (`10_`, `20_`, `30_`)

| Symptom | Likely cause / fix |
|---|---|
| *ABORT: Scope is "x_…"* | Run from **global** ("in scope" picker). Catalog, automation and portal records are refused from scoped apps. |
| Wall of *"Access to api 'setValue(…)' … refused due to the api's cross-scope access policy"* | Same: the script was run in the app scope. |
| *Field … does not exist on this instance — skipped* | Harmless; that option isn't on your release. |
| *Extra variable on item: …* | A variable created by hand earlier. Re-run `10_build_catalog.js` with `PRUNE_EXTRA_VARIABLES = true`. |
| *Flow … not found yet* | Expected until the flow exists (INSTALL step 10); re-run afterwards. |
| *ABORT: could not determine the Idira app scope* | Set `TARGET_SCOPE` at the top of the script. |
| *ABORT: ledger table … not found* | The ledger table has a different name. Set the `ledger_table` property (and `LEDGER_TABLE` in `30_build_portal.js`). |
| *ABORT: … cannot write to sys_script, …* | The instance refuses those writes even from global. Create the four automation records by hand (INSTALL step 11 table). |
| *… ended up in application …* | A record didn't take the app assignment; its code can't find `IdiraProvisioner`. Open an issue. |
| `npm test` says a generated script is stale | Run `npm run build` after editing a template, `tools/lib/builder_base.js` or an embedded source. |

## Provisioning

| Symptom | Likely cause / fix |
|---|---|
| VM or DB create fails with **HTTP 401, empty body**; cloud console works | The tenant needs the SIA API: set `vm_api = sia` / `db_api = sia`. See [TENANT_COMPATIBILITY.md](TENANT_COMPATIBILITY.md). |
| `UAP1000` "The policy name must be unique" | Handled: the provisioner adopts the existing policy with that name. |
| *SSH requires a connect-as username* | The request left the SSH user blank and `vm_default_ssh_username` isn't set. |
| *Unknown Entra ID role "…"* | Use the built-in role name exactly as shown in Entra, or the role ID; add custom roles to `entra_role_map`. |
| *Unknown Azure role "…"* | Subscription, resource group, resource or management group request: use the built-in Azure role name exactly as shown in the portal (e.g. `Reader`), or the role definition ID; add custom roles to `azure_role_map`. |
| *"…" is an Entra ID role, not an Azure resource role* | An Entra ID role was requested with an Azure subscription (etc.) workspace type. Choose workspace type *Azure: Directory (Entra ID)*. |
| *Unknown AWS role "…"* | The value has characters an IAM role name can't have (e.g. a space). Type the IAM role name or ARN, or add the friendly name to `aws_role_map`. |
| *ARN … is in account X, but the request is for account Y* | The role ARN (typed or from `aws_role_map`) belongs to another account. Map the role *name* instead so the ARN follows the account ID. |
| Azure directory policy shows an empty role in Idira | The role was sent as a name instead of an ID. Use a current `IdiraRequestMapper` (it resolves names) and check the ledger payload's `roleId` is a GUID. |
| Policy created but the requester can't connect (VM) | Target not reachable from a SIA connector, or for IP rules `vm_ip_logical_name` doesn't match SIA's network name. |
| Nothing happens after approval | The flow isn't attached to the item (re-run `10_build_catalog.js` after creating the flow), or `dry_run = true` (ledger shows `dry_run`). |
| Approval never arrives | The requester has no manager (e.g. JIT users). Use group approval ([SSO_JIT.md](SSO_JIT.md) C2). |

## Portal

| Symptom | Likely cause / fix |
|---|---|
| Tiles or links appear twice | An older portal script created a second layout copy. Re-run `30_build_portal.js` (dry run first): it keeps the oldest copy and deletes the rest. |
| Tile missing | Item inactive, or restricted by *Available for / Not available for*; or the tile's item name doesn't match the catalog item. |
| No *End access* link on the landing page | The landing instance predates the option, or `BUILD_END_ACCESS = false`. Re-run `30_build_portal.js`. |
| End access page empty for a user with live access | Ledger table not readable from global (table → Application Access → **Can read**), or the ledger row's `requested_for` isn't that user. |
| End access closes the RITM but the policy stays | The `Idira - Revoke on RITM cancel` business rule is missing or inactive, or the revoke failed — check the ledger's `last_error`. Access still ends at the policy end time. |
| *This page is not configured (ledger table)* | The widget instance has no `ledger_table` option. Re-run `30_build_portal.js`. |

## SSO and JIT

| Symptom | Likely cause / fix |
|---|---|
| SSO error "User not found" / "user does not exist" | *Auto Provisioning User* is off, or the NameID is empty ([SSO_JIT.md](SSO_JIT.md) B1). |
| User created but name or email blank | Attribute names don't exactly match `email`, `first_name`, `last_name`, or the Idira user has no value. |
| Duplicate users (one hand-made, one JIT) | The hand-made user's `user_name` ≠ the Idira username. Make them match or delete the hand-made one. |
| Login works but lands on the classic UI or `/sp` home | Landing not configured ([PORTAL.md](PORTAL.md) C). **Never** change *ServiceNow Homepage* for this; it's the ACS URL. |
| "Invalid assertion" / redirect loop after login | Idira *ServiceNow homepage* ≠ ServiceNow *ServiceNow Homepage*. Both must be `https://<instance>.service-now.com/navpage.do`. |
| User disabled in Idira still has access | Expected with JIT until the policy end time; deactivate the ServiceNow user ([SSO_JIT.md](SSO_JIT.md) C3). |
| Locked out after enabling SSO | Sign in locally as the ACR user (password + MFA). In that restricted session, set `glide.authenticate.multisso.enabled = false` or fix the IdP record. |
| Test Connection pop-up ends on `logout_success.do`, then shows your local admin | The SAML login **failed** and the pop-up fell back to your session. Usually *User Field* isn't `user_name`. The reason is in **System Logs → All**, filtered on *SAML* / *MultiSSO*. |
| Test Connection: Idira sign-in works, then you're asked to sign in again and land on the Idira portal | The login passed; the logout check failed because Idira doesn't return a LogoutResponse. Configure single logout in the Idira app, or clear *Identity Provider's SingleLogoutRequest* on the IdP record. |
| `Function changes is not allowed in scope x_…` from a `sys_transform_script` during SSO login | The IdP record and its auto-provisioning transform map were created while the Idira app was the current scope. Move the transform map and its scripts to **global** (or recreate the IdP from global). |
| Signed in but "not an admin" after Test Connection | The test switched your session to the Idira test user. Sign in again; give your Idira-mapped user the `admin` role. |
