# CLAUDE.md — snow_idira

ServiceNow → CyberArk Idira integration. An approved catalog request (RITM) creates an Idira access policy; the policy is revoked on expiry, cancellation, self-service End access, or user deactivation. ServiceNow calls the Idira REST APIs directly. There is no CI/CD or Terraform in this project.

Read `README.md` for the architecture, `CONTRIBUTING.md` for the rules below in more detail, `docs/API_NOTES.md` for wire formats and `docs/TENANT_COMPATIBILITY.md` for what is verified. Machine-specific notes (instance, tenant, live status) may be in `CLAUDE.local.md`, which is git-ignored.

## Rules

- Code in `servicenow/`, `tools/templates/` and `tools/lib/` is pasted into ServiceNow. Write **ES5 only**: `var`, `function`; no arrow functions, `let`/`const`, template literals or spread. Use `Class.create()` / `Object.extendsObject()` for Script Includes.
- **Builders, `IdiraRequestMapper` and `IdiraConnectInfo` stay pure** (no Glide APIs); `tests/load.js` loads them into Node. Glide code belongs in `IdiraProvisioner`, `IdiraClient`, `IdiraIdentityResolver` and `IdiraConfig`.
- Unified-API payloads must match **`idsec-sdk-golang` v0.13.0 `Serialize()` output**, not the SDK's example request JSONs (CLI input format). Don't guess field names: `git clone --branch v0.13.0 https://github.com/cyberark/idsec-sdk-golang`, then `pkg/services/policy/{vm,db,cloudaccess,common}`.
  - Exception: `IdiraSiaVMPolicyBuilder` (`vm_api = sia`) and `IdiraSiaDBPolicyBuilder` (`db_api = sia`) target the SIA access-policies API, which the SDK doesn't cover. Their reference is the Idira portal's own requests in `docs/API_NOTES.md`; change them only from a new portal capture.
- Never hard-code an app scope, instance, tenant, user or real ID. Use `IdiraConfig` (`gs.getCurrentScopeName()`) and properties. Docs and tests use placeholders (`<instance>`, `<scope>`, `acme`, `example.com`, `x_1234567_idira`, dummy GUIDs).
- Never log tokens or secrets.
- `servicenow/background_scripts/*.js` are **generated** by `npm run build` from `tools/templates/*.template.js`, with `tools/lib/builder_base.js` embedded in each (and, for `05_build_app`, every file in `script_includes/`; for `20_build_automation`, the sources in `business_rules/`, `ui_actions/`, `scheduled_jobs/`). Never edit the generated files. `tests/automation.test.js` fails if they're stale.
  - The catalog spec (`IDIRA_CATALOG`) lives in `tools/templates/10_build_catalog.template.js`; keep `docs/CATALOG_ITEMS.md` in step. The portal spec (`IDIRA_PORTAL`) lives in `tools/templates/30_build_portal.template.js`; its tile item names must match the catalog (tested).
- Run `npm test` after any change. `tests/catalog.test.js` fails if a variable the code reads is missing from the spec, or a select box's choices don't match what the code accepts.

## Design facts worth knowing

- Installers run from **global**: ServiceNow refuses scoped writes to `sc_*`, `catalog_ui_policy*`, `sp_*`, `sys_script`, `sys_ui_action`, `sysauto_script`. `20_build_automation.js` assigns its records to the Idira app (`sys_scope` + `sys_package`) so they run in the app scope; the app is auto-detected from the scope owning `IdiraProvisioner`, or `TARGET_SCOPE`.
- Installers must stay idempotent and find records by stable keys. ServiceNow renames `sp_container` on insert (`<page title> - Container 1`), so the portal installer finds layouts through the widget instance and removes duplicate copies (oldest kept).
- End access: the global widget only closes the requester's own RITM (Closed Incomplete); the async BR `Idira - Revoke on RITM cancel` does the revoke. Widget server scripts bypass ACLs, so its ownership check (active ledger row with `requested_for` = signed-in user) is the security boundary — keep it.
- Some tenants answer UAP VM/DB creates with HTTP 401 (empty body); they need `vm_api` / `db_api = sia`. Cloud console always uses UAP. `servicenow/diagnostics/diagnose_uap_auth.js` checks without creating anything.
- Azure directory (Entra ID) targets: `workspaceId = orgId = directory id` (from the SDK's SCA e2e test data); Entra role IDs stay bare GUIDs; role names resolve via `IdiraRequestMapper.ENTRA_ROLES` + the `entra_role_map` property. The built-in role IDs were written from memory — spot-check before relying on them. GCP organization / AWS org targets still require the workspace ID.
- AWS SCA (IAM federation, not Identity Center) roles are per account, so there is no built-in table: `IdiraRequestMapper._awsRoleArn` resolves `aws_role_map` friendly names, then ARNs, then bare role names, building `arn:aws:iam::<workspaceId>:role/<name>`. An ARN must match the request's account.
- The Flow Designer flow and custom actions are deliberately manual (they can't be authored reliably by script). Employee Center quick links are manual too.
- With JIT provisioning there is no automatic deactivation (offboarding = deactivate the `sys_user`, which fires the revoke BR) and no manager (use group approval).
- Tests use `tests/mock_glide.js`, an in-memory GlideRecord, to run installers and Glide-side Script Includes under Node.
