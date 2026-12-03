# snow_idira — ServiceNow → CyberArk Idira just-in-time access

An approved ServiceNow catalog request creates a time-boxed **CyberArk Idira access policy**; the policy is removed when access expires, the request is cancelled, the requester ends it early, or the user is deactivated. ServiceNow calls Idira's REST APIs directly — no middleware.

| Policy type | Idira service | Status |
|---|---|---|
| **VM** — SSH / RDP to on-prem FQDN/IP targets (cloud-hosted AWS / Azure / GCP VMs on the unified API) | Secure Infrastructure Access | Verified live (RDP) |
| **DB** — local DB roles (all auth methods on the unified API) | Secure Infrastructure Access | Verified live (Postgres) |
| **Cloud console** — AWS, Azure (subscription and Entra ID directory), GCP | Secure Cloud Access | Verified live (Azure subscription) |

Exactly what has been verified on which API path is in [docs/TENANT_COMPATIBILITY.md](docs/TENANT_COMPATIBILITY.md).

## How it works

```
Requester ──► Privileged Access page ──► catalog item (VM / DB / Cloud console)
                                              │ targets, role, start/end, justification
                                              ▼
                                   Flow "Idira - Access Request"
                                              │ approval (manager or group)
                          rejected ◄──────────┤
                    (Closed Incomplete)       ▼ approved
                                   IdiraProvisioner.provision(ritm)
                                     1. requester → Idira identity
                                     2. variables → request        (IdiraRequestMapper)
                                     3. request → policy JSON      (Idira*PolicyBuilder)
                                     4. POST to Idira; record in the ledger table
                                              ▼
                                   RITM open (Work in Progress) == access is live
                                              │
     ┌──────────────────┬─────────────────────┼───────────────────────┬────────────────────┐
     ▼                  ▼                     ▼                       ▼                    ▼
 end time passes    RITM cancelled      requester clicks        admin clicks         user deactivated
 (Idira enforces)                       "End access now"        "Revoke Idira        (BR revokes all
 sweep deletes +                         (closes the RITM)       Access"              their policies)
 closes Complete         └──── async BR: DELETE policy, ledger → revoked ────┘
```

Idira enforces each policy's end time itself, so access ends on time even if ServiceNow is down. Optionally, users launch ServiceNow from Idira with SAML SSO and are provisioned just in time.

## Get started

1. **[docs/INSTALL.md](docs/INSTALL.md)** — Idira service identity, scoped app, properties, Script Includes, catalog, flow, automation, portal pages (60–90 minutes).
2. **[docs/PORTAL.md](docs/PORTAL.md)** — Privileged Access landing page, self-service End access, Employee Center.
3. **[docs/SSO_JIT.md](docs/SSO_JIT.md)** — optional: launch from Idira with SAML SSO and just-in-time user provisioning.

Everything runs in **dry-run mode** until you set `<scope>.dry_run = false`: payloads are built and stored on the ledger record, but nothing is sent to Idira.

### Placeholders

The docs use these placeholders; replace them with your own values.

| Placeholder | Meaning | Example |
|---|---|---|
| `<instance>` | ServiceNow instance name | `dev12345` → `https://dev12345.service-now.com` |
| `<scope>` | Scope of the ServiceNow app you create (INSTALL step 3) | `x_1234567_idira` |
| `<subdomain>` | Idira tenant name, from `https://<subdomain>.cyberark.cloud` | `acme` |
| `<identity-tenant>` | Identity tenant ID, from `https://<identity-tenant>.id.cyberark.cloud` | `abc1234` |

## Documentation

| Doc | Contents |
|---|---|
| [INSTALL.md](docs/INSTALL.md) | Step-by-step installation |
| [CONFIGURATION.md](docs/CONFIGURATION.md) | Every system property and installer setting |
| [PORTAL.md](docs/PORTAL.md) | Landing page, End access, Employee Center |
| [SSO_JIT.md](docs/SSO_JIT.md) | SAML SSO from Idira, JIT provisioning, SCIM findings |
| [TENANT_COMPATIBILITY.md](docs/TENANT_COMPATIBILITY.md) | Unified policy API vs SIA API, what's verified |
| [CATALOG_ITEMS.md](docs/CATALOG_ITEMS.md) | Catalog items, variables, UI policies |
| [API_NOTES.md](docs/API_NOTES.md) | Wire formats and where they come from |
| [TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Symptoms and fixes |

## Repository layout

```
servicenow/
  script_includes/        paste into the scoped app (INSTALL step 7)
    IdiraConfig             system properties, service URLs
    IdiraClient             OAuth token + HTTP
    IdiraIdentityResolver   sys_user / role → Idira principal
    IdiraRequestMapper      catalog variables → normalized request (pure)
    IdiraPolicyBuilder      builder base + registry
    IdiraVMPolicyBuilder, IdiraSiaVMPolicyBuilder     VM payloads (unified API / SIA API)
    IdiraDBPolicyBuilder, IdiraSiaDBPolicyBuilder     DB payloads (unified API / SIA API)
    IdiraCloudPolicyBuilder                           cloud console payload
    IdiraConnectInfo        "Connect" links for the approval comment (pure)
    IdiraProvisioner        orchestration + ledger: provision, revoke, offboarding, sweep
  background_scripts/     installers, run from global — GENERATED by `npm run build`
    05_build_app.js         app role, ledger table + columns, properties, Script Includes
    10_build_catalog.js     variable set, catalog items, variables, choices, UI policies
    20_build_automation.js  revoke business rules, Revoke button, expiry sweep job
    30_build_portal.js      Privileged Access + End access portal pages
  diagnostics/            test_connection, provision_ritm, diagnose_uap_auth
  flow_actions/           script steps for the two Flow Designer actions (manual)
  business_rules/, ui_actions/, scheduled_jobs/   sources embedded into 20_build_automation.js
tools/
  build.js                generates background_scripts/ from templates/ + lib/
  templates/              installer templates (the catalog and portal specs live here)
  lib/builder_base.js     shared record helpers embedded into every installer
tests/                    node tests (no ServiceNow needed)
docs/
```

## Development

```bash
npm test          # node --test: builders, mapper, catalog/portal/automation installers, generated-file freshness
npm run build     # regenerate servicenow/background_scripts/ after editing templates, lib or embedded sources
```

Requires Node 18+. Code pasted into ServiceNow must be **ES5**. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Design choices

- **Policy name is `SNOW-<RITM>-<TYPE>`** (prefix configurable). Unique per request; if a create fails because the name exists, the provisioner adopts the existing policy, so retries never create duplicates.
- **Pure builders.** Payload builders and the mapper use no Glide APIs, so the JSON contract is unit-tested locally against the SDK's serializers.
- **The catalog and portal are code.** Variables, choices, UI policies and portal pages are specs; installers are idempotent and support dry runs. `npm test` fails if the catalog spec and the variables the code reads drift apart.
- **Dry run by default**, and **no secrets in code**: the client secret lives in the OAuth Application Registry (or a Credential record) and is never logged.

## Security

See [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). Not affiliated with or endorsed by CyberArk or ServiceNow; product names are trademarks of their respective owners.
