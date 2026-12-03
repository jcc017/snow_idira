# Changelog

## 0.1.0 — first public version (unreleased)

### Policy types
- SIA VM: on-prem FQDN/IP and cloud-hosted AWS / Azure / GCP targets on the unified policy API; on-prem targets on the SIA access-policies API (`vm_api = sia`). Create and revoke verified live on the SIA API (RDP).
- SIA DB: unified policy API (all auth methods) and SIA access-policies API (`db_api = sia`, local DB roles). Create and revoke verified live on the SIA API (Postgres).
- SCA cloud console: AWS, Azure, GCP. Azure subscription create and revoke verified live. Azure directory (Entra ID) targets: no workspace ID needed, Entra role names resolve to role IDs (`entra_role_map` for custom roles). AWS roles can be given as an IAM role name (ARN built from the account ID), an ARN, or a friendly name from `aws_role_map`.

### ServiceNow
- Three catalog items, one shared flow, ledger table with the exact payload sent.
- Revocation: on cancel, manual Revoke button, user deactivation, expiry sweep.
- Approval comment with Idira "Connect" links and SSH commands for on-prem VM requests.
- Portal: Privileged Access landing page and self-service End access page.
- SAML SSO from Idira with just-in-time user provisioning (documented).

### Tooling
- `05_build_app.js` installs the app's ledger table, properties and Script Includes (steps 4, 5, 7) into an app created in Studio.
- Installer background scripts generated from templates with one shared record-helper library (`npm run build`); idempotent, dry-run capable. Portal installer removes duplicate layout copies left by earlier versions.
- Node test suite with an in-memory GlideRecord.
