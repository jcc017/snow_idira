# Configuration reference

## System properties

All settings are system properties in the Idira app scope. The real name is `<scope>.<key>` (e.g. `x_1234567_idira.subdomain`); `IdiraConfig` adds the prefix at runtime, so nothing in the code hard-codes a scope. A property you don't create uses the default from `IdiraConfig.DEFAULTS`.

Create them at `sys_properties_list.do` → **New** with your app selected (suffix only; see [INSTALL.md](INSTALL.md) step 5).

### Tenant and authentication

| Key | Default | Purpose / when to change |
|---|---|---|
| `subdomain` | — **required** | Idira tenant name: the `<name>` in `https://<name>.cyberark.cloud`. Not the Identity tenant ID. |
| `identity_url` | — **required** | `https://<identity-tenant>.id.cyberark.cloud` — token and identity lookups. |
| `auth_mode` | `oauth_registry` | `oauth_registry` (Application Registry entry) or `credential` (Basic Auth credential record). |
| `oauth_profile_name` | `Idira` | Application Registry entry name (`auth_mode = oauth_registry`). |
| `credential_sys_id` | blank | sys_id of the Basic Auth credential (`auth_mode = credential`). |
| `vm_api` | `uap` | `uap` = unified policy API. `sia` = SIA access-policies API, for tenants where UAP answers VM creates with HTTP 401 — see [TENANT_COMPATIBILITY.md](TENANT_COMPATIBILITY.md). |
| `db_api` | `uap` | Same choice for DB policies. |
| `mid_server` | blank | MID Server name, if the instance can't reach Idira directly. |
| `http_timeout_ms` | `30000` | HTTP timeout. |
| `ledger_table` | blank | Ledger table name. Blank = `<scope>_policy`. Set it if your table has a different name. |

### Behaviour

| Key | Default | Purpose / when to change |
|---|---|---|
| `dry_run` | `true` | Build and record payloads but never call Idira. Set `false` once the end-to-end test passes. |
| `policy_name_prefix` | `SNOW` | Policies are named `<prefix>-<RITM>-<TYPE>`. |
| `time_zone` | `GMT` | Time zone sent with time frames (all times are UTC). |
| `default_duration_hours` | `8` | Used when the requester leaves the end time blank. |
| `max_duration_hours` | `72` | Hard limit on a single grant. |
| `default_max_session_hours` | `2` | Max session length when the request doesn't set one. |
| `default_idle_minutes` | `10` | Idle timeout for VM/DB sessions. |
| `user_identity_field` | `email` | `sys_user` field that equals the Idira username. Use `user_name` with SSO + JIT ([SSO_JIT.md](SSO_JIT.md) C1). |
| `delete_on_expiry` | `true` | The expiry sweep deletes policies Idira has already expired (housekeeping). SIA-API policies are always deleted at their end time (they run in whole days). |

### SIA VM

| Key | Default | Purpose / when to change |
|---|---|---|
| `vm_ip_logical_name` | `defaultNetwork` | Network logical name for IP rules; must match the name SIA expects. |
| `vm_default_network_id` | blank | SIA network UUID for the **Connect** links in the approval comment. Blank = links without a network (Idira asks). To find it: Idira portal → *Infrastructure* → *Add target* with browser DevTools → Network open; pick the network and read the id from the network list response or the `…/add-target?…&networkId=` URL. |
| `vm_default_ssh_username` | blank | SSH connect-as user when the request doesn't set one. Required for SSH requests if requesters leave it blank. |
| `vm_default_rdp_groups` | `Remote Desktop Users` | Local groups for the RDP ephemeral user (comma separated). |

### SCA cloud

| Key | Default | Purpose / when to change |
|---|---|---|
| `entra_role_map` | blank | JSON `{"Role name": "<role id>"}`. Azure **directory** (Entra ID) requests accept a role *name*; common built-in roles are known (`IdiraRequestMapper.ENTRA_ROLES`). Add custom roles here, or correct a built-in entry (this property wins). Find an ID in the Entra admin center: *Roles and administrators* → role → *Description* → Template ID. |
| `azure_role_map` | blank | JSON `{"Role name": "<role definition id>"}`; a value may also be a `…/providers/Microsoft.Authorization/roleDefinitions/<guid>` path (optionally subscription-scoped, as custom roles are). Azure **subscription / resource group / resource / management group** requests accept a role *name*; common built-in roles are known (`IdiraRequestMapper.AZURE_ROLES`). Add custom roles here, or correct a built-in entry (this property wins). Find an ID in the Azure portal: *Access control (IAM)* → *Roles* → role → *JSON* (`name`), or `az role definition list --name "<role>" --query [].name`. |
| `aws_role_map` | blank | JSON `{"Friendly name": "RoleName"}`; a value may also be `path/RoleName` or a full role ARN. AWS requests accept these friendly names (matched ignoring case and extra spaces). Without a map, requesters type the IAM role name or ARN. Role names are built into `arn:aws:iam::<account id>:role/<name>` using the request's account ID, so one entry serves every account that has a role of that name. A full ARN pins the entry to one account (other accounts fail). IAM roles are per account, so unlike Entra there is no built-in table. |

## Installer script settings

Variables at the top of each generated background script:

| Script | Variable | Default | Meaning |
|---|---|---|---|
| all | `DRY_RUN` | `true` | Log what would change; write nothing. |
| `05_build_app.js` | `TARGET_SCOPE` | blank | **Set it on a first install** (the scope from Studio). Blank = the scope that owns `IdiraProvisioner`. |
| `05_build_app.js` | `LEDGER_TABLE` | blank | Blank = `<scope>_policy`. Another name also sets the `ledger_table` property. |
| `05_build_app.js` | `IDIRA_PROPERTIES` | minimum set | Property suffix → value; blank = not created. |
| `05_build_app.js` | `OVERWRITE_PROPERTIES` | `false` | `true` = replace properties that already exist. |
| `10_build_catalog.js` | `PRUNE_EXTRA_VARIABLES` | `false` | Delete item variables that aren't in the spec (otherwise only listed). |
| `20_build_automation.js` | `REVOKE_ROLE` | blank | Role for the Revoke button. Blank = `<scope>.admin` if it exists, else `admin`. |
| `20_build_automation.js`, `30_build_portal.js` | `TARGET_SCOPE` | blank | Idira app scope. Blank = the scope that owns `IdiraProvisioner`. |
| `30_build_portal.js` | `LEDGER_TABLE` | blank | Ledger table. Blank = `ledger_table` property, else `<scope>_policy`. |
| `30_build_portal.js` | `BUILD_END_ACCESS` | `true` | `false` = landing page only. |

The catalog (`IDIRA_CATALOG`) and the portal pages (`IDIRA_PORTAL`) are specs inside the templates in `tools/templates/`. Edit the template, run `npm run build && npm test`, and re-run the generated script.
