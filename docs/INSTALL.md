# Install guide — ServiceNow + CyberArk Idira

Allow about 60–90 minutes (less with `05_build_app.js`). Steps 1–2 are on the Idira side; steps 3–12 are in ServiceNow. Placeholders (`<instance>`, `<scope>`, `<subdomain>`, `<identity-tenant>`) are explained in the [README](../README.md#placeholders).

> **Before every ServiceNow step:** check that the **application picker** (globe icon in the header, or **Settings ⚙ → Developer → Application**) shows the right application: your Idira app, or *Global* where a step says so. Records take the application that's current when you create them, and you can't change the Application field afterwards. If you don't see the picker, enable **Settings ⚙ → Developer → Show application picker in header**.
>
> The *Where* lines use classic URLs (`https://<instance>.service-now.com/<path>`). In the Next Experience UI you can also type the table name plus `.list` (e.g. `sys_properties.list`) in **All → filter** and press Enter.

| Step | Where | Scripted? |
|---|---|---|
| 1–2 Idira service identity, SIA prerequisites | Idira | — |
| 3 Scoped app | ServiceNow (Studio) | manual |
| 4, 5, 7 Ledger table, system properties, Script Includes | **global** | `05_build_app.js` (manual steps below are the fallback) |
| 6 OAuth credential | app scope | manual (the client secret is typed on the form) |
| 8 Smoke test | app scope | `diagnostics/test_connection.js` |
| 9 Catalog | **global** | `10_build_catalog.js` |
| 10 Flow | app scope | manual (Flow Designer) |
| 11 Revocation automation | **global** | `20_build_automation.js` |
| 12 Portal pages | **global** | `30_build_portal.js` |

---

## 1. Idira: service identity (OAuth confidential client)

You can reuse an existing automation identity.

1. **Identity Administration → Core Services → Users → Add User**
   - Login name: for example `snow-idira-svc@<your-suffix>`
   - Check **"Is OAuth confidential client"**
   - Set a strong password. This becomes the **client secret**, and the login name is the **client ID**.
2. Grant permissions by adding the user to these roles:
   - **SIA admin role** (often named *Secure Infrastructure Access Admin* / `DpaAdmin`). Needed for VM and DB policies.
   - **SCA admin role.** Needed only for cloud console policies.
   - A role with the **Read Only System Administration** admin right (or *User Management*). The resolver needs this for user and directory lookups (`Redrock/query`, `Core/GetDirectoryServices`).
   - Role names differ by tenant. Use the least privilege that lets the user create and delete policies.
3. Note two values:
   - **Subdomain** (`<subdomain>`): the `<name>` in `https://<name>.cyberark.cloud`. Not the Identity tenant ID.
   - **Identity URL**: `https://<identity-tenant>.id.cyberark.cloud`

Test from a laptop:
```bash
curl -s -X POST "https://<identity-tenant>.id.cyberark.cloud/oauth2/platformtoken" \
  -d grant_type=client_credentials -d client_id='<login>' --data-urlencode client_secret='<secret>' | jq .token_type
# "Bearer"
```

## 2. Idira: prerequisites

- **VM:** at least one SIA connector covers the target network, and targets are reachable by FQDN or IP from it. For SSH, SIA's CA is trusted on the targets (or use your normal SIA onboarding).
- **DB:** databases are onboarded in SIA.
- **Cloud console:** the AWS accounts / Azure directories or subscriptions / GCP organizations are onboarded in SCA.
- **Requesters** exist as Idira identities. By default their Idira **username must equal their ServiceNow `email`**. With SSO + JIT provisioning use `user_name` instead (`user_identity_field`, see [CONFIGURATION.md](CONFIGURATION.md)).
- Some tenants refuse VM/DB creates on the unified policy API. Check [TENANT_COMPATIBILITY.md](TENANT_COMPATIBILITY.md) before step 5.

---

## 3. ServiceNow: create the scoped application

**App Engine Studio** (or **System Applications → Studio**) → **Create application**

- Name: e.g. `Idira Access`
- Scope: auto-generated, e.g. `x_1234567_idira`. **Note it down** — this is `<scope>`. Every property and the ledger table name derive from it.
- Create a role `<scope>.admin` (Studio usually does this).

Create every record in steps 4–8 and 10 **inside this application**.

### Scripted path for steps 4, 5 and 7: `05_build_app.js`

1. Open `servicenow/background_scripts/05_build_app.js`. At the top, set `TARGET_SCOPE` to the scope from step 3. Fill in `IDIRA_PROPERTIES` (step 5 explains each one). Blank values aren't created.
2. **System Definition → Scripts - Background**, **in scope = global**. Paste the whole file and run it with `DRY_RUN = true`. Read the log, then set `DRY_RUN = false` and run it again.
3. It creates, owned by your app:
   - the `<scope>.admin` role
   - the ledger table with its columns and choices, and ACLs for that role
   - the *Idira Policy → Request item* related list on the RITM form
   - the properties
   - all 12 Script Includes

   Warnings say what to finish by hand.
4. Continue with **step 6** (OAuth), then **step 8** (smoke test).

**Optional: keep your values out of the repo.** Put your settings in the git-ignored `local/install.json`, keyed by script name. Then `npm run build:local` writes filled-in copies to `local/scripts/`. See the header of `tools/build_local.js`. Example: `{"05_build_app": {"TARGET_SCOPE": "x_1234567_idira", "IDIRA_PROPERTIES": {"subdomain": "acme"}}}`. Re-run it after every `npm run build`.

The script is idempotent. Re-run it after pulling a new version of this repo: it updates only the Script Includes that changed. Existing properties are left alone, so `dry_run = false` survives a re-run; `OVERWRITE_PROPERTIES = true` replaces them. Use the manual steps 4, 5 and 7 below only if the script reports a problem.

## 4. Ledger table

**Studio → Create Application File → Table**

- Label: `Idira Policy`
- Name: `<scope>_policy`. Studio pre-fills `<scope>_`, so type `policy`. If you end up with a different name, set the `ledger_table` property (step 5) — table names can't be changed later.
- Uncheck "Create module" if you want. Allow access only to `<scope>.admin`.
- Keep **Application Access → Can read** ticked (the default): the End access page (step 12) reads the ledger from global.

| Column label | Column name | Type | Notes |
|---|---|---|---|
| Request item | `request_item` | Reference → `sc_req_item` | |
| Requested for | `requested_for` | Reference → `sys_user` | |
| Policy type | `policy_type` | Choice | `vm`, `db`, `cloud` |
| Policy name | `policy_name` | String (200) | Display = true |
| Policy ID | `policy_id` | String (100) | Idira policy id |
| State | `state` | Choice | `pending`, `dry_run`, `active`, `revoked`, `expired`, `failed` |
| Valid from | `valid_from` | Date/Time | |
| Valid to | `valid_to` | Date/Time | |
| Revoked at | `revoked_at` | Date/Time | |
| Attempts | `attempts` | Integer | |
| Request payload | `request_payload` | String (65000) | Shows the exact JSON sent |
| Last response | `last_response` | String (65000) | |
| Last error | `last_error` | String (4000) | |

**Show the ledger on the RITM form**, so approvers and fulfillers see the payload and state:

1. Open any Requested Item: `sc_req_item_list.do` → open a RITM. If there are none, order any item from `/sp` first.
2. Open the form menu: **⋯ (More actions)** in the form header, or right-click the grey header bar. Choose **Configure → Related Lists**.
   - Shortcut: `slushbucket.do?sysparm_form=related_list&sysparm_list=sc_req_item`
3. Move **Idira Policy → Request item** to **Selected** and click **Save**.

`sc_req_item` belongs to Global. If ServiceNow refuses the change while your app is selected, switch the picker to **Global** for this one change, then switch back.

## 5. System properties

*Where:* `sys_properties_list.do` → **New** (with your app selected), or Studio → Create Application File → System Property.

- **Suffix:** only the suffix from the table below. ServiceNow saves the full name as `<scope>.<suffix>`, which is what the code reads.
- **Type:** `string`, except `dry_run` (`true | false`).
- **Read/Write roles:** blank on a PDI. On shared instances, set Write roles to `admin` so only admins can switch off dry run.

After saving, the list should show **Name** = `<scope>.<suffix>` and **Application** = your app.

Minimum set:

| Suffix | Example | Purpose |
|---|---|---|
| `subdomain` | `acme` | Idira tenant → `https://acme.uap.cyberark.cloud` |
| `identity_url` | `https://abc1234.id.cyberark.cloud` | Token and identity lookups |
| `auth_mode` | `oauth_registry` | or `credential` (step 6) |
| `oauth_profile_name` | `Idira` | Application Registry name |
| `dry_run` | `true` | **Leave `true` until the end-to-end test passes** |

Often needed: `vm_api` / `db_api` (`sia` on tenants that need it — [TENANT_COMPATIBILITY.md](TENANT_COMPATIBILITY.md)), `user_identity_field`, `vm_default_ssh_username`, `vm_default_network_id`, `ledger_table`. Every property, its default and when to change it: **[CONFIGURATION.md](CONFIGURATION.md)**.

## 6. OAuth credential

**Option A (recommended): Application Registry**

**System OAuth → Application Registry → New → "Connect to a third party OAuth Provider"**

- Name: `Idira` (must equal `oauth_profile_name`)
- Client ID / Client Secret: from step 1
- Default Grant type: **Client Credentials**
- Token URL: `https://<identity-tenant>.id.cyberark.cloud/oauth2/platformtoken`
- Send Credentials: **In Request Body**
- Save. A default OAuth Entity Profile is created automatically.

**Option B: Credential record** (if Option A gives you trouble)

**Connections & Credentials → Credentials → New → Basic Auth Credentials**

- User name = client ID, Password = client secret
- Copy its sys_id into `credential_sys_id` and set `auth_mode = credential`.

## 7. Script Includes

*Where:* `sys_script_include_list.do` → **New**, with your app selected (the form's **Application** field is read-only and follows the picker).

Create one record per file in `servicenow/script_includes/`:

- Name: the file name without `.js`. Accessible from: **This application scope only**. Client callable: off.
- Script: select all, delete the template, and paste the **whole** file. Make sure the first code line, `var <Name> = Class.create();`, made it in — a missing first line shows up later as *"<Name> is not defined"*.
- Creation order doesn't matter. After pulling a new version of this repo, re-paste every file that changed.

| Script Include | Role |
|---|---|
| `IdiraConfig` | System properties (scope-relative), service URLs |
| `IdiraClient` | OAuth token + HTTP for the Idira APIs |
| `IdiraIdentityResolver` | `sys_user` / role name → Idira principal |
| `IdiraRequestMapper` | Catalog variables → normalized request (pure) |
| `IdiraPolicyBuilder` | Builder base class + registry (`forType`) |
| `IdiraVMPolicyBuilder` | SIA VM payload, unified policy API (`vm_api = uap`) |
| `IdiraSiaVMPolicyBuilder` | SIA VM payload, SIA access-policies API (`vm_api = sia`) |
| `IdiraDBPolicyBuilder` | SIA DB payload, unified policy API (`db_api = uap`) |
| `IdiraSiaDBPolicyBuilder` | SIA DB payload, SIA access-policies API (`db_api = sia`) |
| `IdiraCloudPolicyBuilder` | SCA cloud console payload (AWS / Azure / GCP) |
| `IdiraConnectInfo` | "Connect" links + SSH commands for the approval comment (pure) |
| `IdiraProvisioner` | Orchestration + ledger: provision, revoke, offboarding, expiry sweep |

## 8. Smoke test

*Where:* `sys.scripts.do` (System Definition → Scripts - Background)

1. Select your app scope in the **in scope** picker.
2. Paste `servicenow/diagnostics/test_connection.js`, set `TEST_USERNAME`, and run.

You should see a token, a policy list and a resolved principal. Fix any failure here before continuing ([TROUBLESHOOTING.md](TROUBLESHOOTING.md)).

> **Cross-scope access:** if you get *"Security restricted: … from scope x_… denied"*, open **System Applications → Application Cross-Scope Access** and allow the operation. PDIs default to *Runtime access tracking = Tracking*, which logs and allows.

## 9. Catalog items (scripted)

`servicenow/background_scripts/10_build_catalog.js` creates, in Global:

- the **Idira Common** variable set: `start_time`, `end_time`, `max_session_hours`, `justification`
- the catalog items **SIA VM Access**, **SIA DB Access** and **Cloud Console Access**, in category *Privileged Access* with quantity hidden
- all their variables, select-box choices and UI policies

What it builds is documented in [CATALOG_ITEMS.md](CATALOG_ITEMS.md). It also attaches the flow from step 10 if that exists.

1. Open `sys.scripts.do`, set **in scope** to **global**, and paste the whole script. ServiceNow refuses catalog writes from scoped apps, so the script won't do a live run anywhere else.
2. Leave `DRY_RUN = true` and run. Read the `[Idira catalog]` log: every record it would create or update, plus warnings:
   - *Field … does not exist on this instance — skipped*: harmless; that option isn't on your release.
   - *Extra variable on item: …*: a variable created by hand earlier. Re-run with `PRUNE_EXTRA_VARIABLES = true` to delete it.
   - *Flow … not found yet*: expected until step 10.
3. Set `DRY_RUN = false` and run again.
4. Check at `/sp`: open **SIA VM Access**, switch Protocol to RDP and pick **Custom...** under RDP local groups. A required text field should appear.

Re-running is safe: it only applies changes. To change the catalog, edit the `IDIRA_CATALOG` spec in `tools/templates/10_build_catalog.template.js`, run `npm run build && npm test`, and re-run the generated script.

## 10. Flow Designer (manual)

*Where:* Workflow Studio, `/now/workflow-studio/home` (older releases: `$flow-designer.do`), with your app selected.

**Custom actions**: New → Action.

| Action | Input | Script step | Outputs |
|---|---|---|---|
| `Idira - Provision Policy` | `requested_item` (Record: sc_req_item) | `flow_actions/idira_provision_policy.js`; script input `ritm_sys_id` = the `requested_item` pill (the action editor can't expand it to Sys ID; dropping the record pill in gives the sys_id, and the script accepts a record too) | `success` (True/False), `state`, `policy_id`, `policy_name`, `message` |
| `Idira - Revoke Policy` | `requested_item`, `reason` | `flow_actions/idira_revoke_policy.js` | `success`, `state`, `message` |

**Flow**: `Idira - Access Request` — one flow serves all three catalog items (the provision action picks the policy type from the item's `idira_policy_type`).

- Trigger: **Service Catalog**.
- After saving and activating it, **re-run `10_build_catalog.js`** (`DRY_RUN = false`) to attach the flow to all three items, or set each item's **Flow** field by hand.

1. **Ask for Approval** on the Requested Item
   - Approve when: anyone approves
   - Approvers: *Requested for → Manager*, or an approval **group** (required for users without a manager, e.g. JIT-provisioned users — [SSO_JIT.md](SSO_JIT.md) D2).
2. **If** approval = Approved
   1. **Idira - Provision Policy** (requested_item = trigger record)
   2. **If** `success` is true → **Update Record** on the RITM: State = *Work in Progress*. Leave the RITM open; the sweep closes it when access ends.
   3. **Else** → **Update Record**: Assignment group = your PAM fulfillment group, Work notes = `message`.
3. **Else** (rejected) → **Update Record**: State = *Closed Incomplete*.

> **Dry run:** the action returns `success = true, state = dry_run`, and nothing is created in Idira. The sweep ignores dry-run records, so close those test RITMs by hand.

## 11. Revocation automation (scripted)

`servicenow/background_scripts/20_build_automation.js` creates four records and assigns them to your Idira app:

| Record | Source | Settings |
|---|---|---|
| Business Rule `Idira - Revoke on RITM cancel` | `business_rules/ritm_revoke_on_cancel.js` | sc_req_item, **async**, update; State changes to Closed Incomplete OR Closed Skipped |
| Business Rule `Idira - Revoke on user deactivation` | `business_rules/user_revoke_on_deactivate.js` | sys_user, **async**, update; Active changes to false |
| UI Action `Revoke Idira Access` | `ui_actions/revoke_idira_access.js` | sc_req_item form button, server side, role `<scope>.admin` (or `REVOKE_ROLE`) |
| Scheduled Job `Idira - Expiry sweep` | `scheduled_jobs/idira_expiry_sweep.js` | every 15 minutes |

1. Open `sys.scripts.do`, set **in scope** to **global**. Scoped apps are refused writes to business rules, UI actions and scheduled jobs, so the script runs from global and **assigns each record to your Idira app**; the records still run in the app scope.
2. Paste the whole script and run it with `DRY_RUN = true`. Expect `target app: … (<scope>)`, `ledger table: …`, `created=4` and no warnings.
   - *ABORT: could not determine the Idira app scope*: set `TARGET_SCOPE` at the top of the script.
   - *Role … .admin does not exist*: the Revoke button falls back to `admin`. Fine on a PDI, or set `REVOKE_ROLE`.
   - *ABORT: … cannot write to …*: the instance refuses those writes even from global. Nothing was saved; create the records by hand from the table above.
   - *… ended up in application …* (after a live run): a record didn't take the app assignment, so its code can't find `IdiraProvisioner`. Open an issue.
3. Set `DRY_RUN = false` and run again.
4. Confirm: `sys_script_list.do?sysparm_query=nameSTARTSWITHIdira`, the button on an Idira RITM, and the job at `sysauto_script_list.do`. The **Application** column should show your Idira app.

To change one of the source files, edit it, run `npm run build`, and re-run the generated script. `npm test` fails if a generated script is out of date.

## 12. Portal pages (scripted)

`servicenow/background_scripts/30_build_portal.js` builds the **Privileged Access** landing page (`/sp?id=idira_access`) and the self-service **End access** page (`/sp?id=idira_end_access`). Run it from **global**, dry run first. Details, Employee Center setup and checks: **[PORTAL.md](PORTAL.md)**.

---

## End-to-end test

If your flow uses manager approval, set **Manager** on your own `sys_user` record first (you can be your own manager for testing).

1. Keep `dry_run = true`. Order **SIA VM Access** for yourself: Target location *On-Prem*, one host, SSH, a 1-hour window. Approve it (`sysapproval_approver_list.do`).
2. Open the RITM → **Idira Policy** related list. Check that `state = dry_run` and review `request_payload`.
3. Set `dry_run = false`. Order again and approve.
   - The ledger shows `state = active` with a `policy_id`.
   - The policy `SNOW-RITMxxxxxxx-VM` appears in Idira's access policies.
   - Connecting through SIA as the requester works.
4. Click **Revoke Idira Access**. The policy disappears from Idira, the ledger shows `revoked`, and the RITM is Closed Incomplete.
5. Order once more with a short window and let it pass. Within 15 minutes of the end time, the ledger shows `expired` and the RITM is Closed Complete.
6. Optional, in dry run: order once with Protocol *RDP* + **Custom...** groups, and once with Target location *Cloud - AWS* (an account ID plus `region=us-east-1`). Check `request_payload`.

`servicenow/diagnostics/provision_ritm.js` runs the provisioning path for an existing RITM without the flow — useful while iterating.

## Next

- [PORTAL.md](PORTAL.md) — landing page, End access, Employee Center
- [SSO_JIT.md](SSO_JIT.md) — launch ServiceNow from Idira (SAML) with just-in-time user provisioning
