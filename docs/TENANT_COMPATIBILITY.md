# Tenant compatibility: unified policy API vs SIA API

Idira exposes two ways to create VM and DB access policies, and tenants don't all behave the same. This page explains the choice, how to tell which your tenant needs, and what has been verified on each path.

## The two paths

| | Unified policy API (UAP) | SIA access-policies API |
|---|---|---|
| Endpoint | `https://<subdomain>.uap.cyberark.cloud/api/policies` | VM: `https://<subdomain>-jit.cyberark.cloud/api/access-policies`<br>DB: `…-jit.cyberark.cloud/api/adb/access-policies` |
| Property | `vm_api = uap`, `db_api = uap` (default) | `vm_api = sia`, `db_api = sia` |
| Builders | `IdiraVMPolicyBuilder`, `IdiraDBPolicyBuilder` | `IdiraSiaVMPolicyBuilder`, `IdiraSiaDBPolicyBuilder` |
| Payload reference | `idsec-sdk-golang` v0.13.0 serializers | The Idira portal's own requests (captured; the SDK has no client) |
| VM targets | On-prem FQDN/IP and cloud-hosted AWS / Azure / GCP | On-prem FQDN/IP only |
| DB auth methods | All six (`db_auth`, `ldap_auth`, `oracle_auth`, …) | Local DB roles (`db_auth`) only |
| Time window | Exact `fromTime` / `toTime` | Whole days + daily hours; multi-day grants span `00:00–23:59` per day, and the sweep always deletes them at the end time |

**Cloud console (SCA) policies always use UAP**, on every tenant.

The same OAuth platform token works for both APIs. The switch is per policy type, so a tenant can run VM on SIA and cloud on UAP.

## Which one does my tenant need?

Symptom of a tenant that needs `sia`: UAP answers **every VM (or DB) create with HTTP 401 and an empty body**, before validating the payload — even for a service user that can list policies and create cloud console policies. Meanwhile the Idira portal creates VM policies fine (it uses the SIA API).

Check without creating anything:

1. Run `servicenow/diagnostics/diagnose_uap_auth.js` in the Idira app scope. It sends deliberately **invalid** payloads, so nothing can be created, and prints the status per case:
   - **V1** VM on UAP, **V2** cloud console on UAP, **V3** VM metadata only on UAP
   - **V5** list on the SIA API, **V6** invalid create on the SIA API
   - optional **V4**: replay a body captured from the portal (this one *can* create a policy)
2. Read the result:
   - V1/V3 = 400 → UAP accepts VM creates from your service user. Keep `vm_api = uap`.
   - V1/V3 = 401 while V2 = 400, and V6 = 400 → set `vm_api = sia` (and usually `db_api = sia`).
   - V6 = 401/403 → the service user lacks SIA permissions; fix roles first ([INSTALL.md](INSTALL.md) step 1).

## What has been verified

Verified live against a production Idira tenant (November 2026):

| Policy type | Path | Verified | Not yet verified |
|---|---|---|---|
| SIA VM on-prem | SIA API | Create, revoke, RDP connect links | SSH `connectAs` shape, `ipRules` shape, group/role principals |
| SIA VM on-prem / cloud-hosted | UAP | Payload unit-tested against the SDK | Live create (the tested tenant refused UAP VM creates) |
| SIA DB | SIA API | Create, revoke (Postgres, local roles) | Engines other than Postgres (`providersData` keys are guesses) |
| SIA DB | UAP | Payload unit-tested against the SDK | Live create |
| SCA cloud — Azure subscription | UAP | Create, revoke | — |
| SCA cloud — Azure directory (Entra ID) | UAP | Form and payload; shape from SDK test data | Live create |
| SCA cloud — AWS, GCP | UAP | Payload unit-tested against the SDK | Live create |

Other points to check on a first live run:

1. **`vm_ip_logical_name`** must match the network name SIA expects for IP rules (FQDN targets are unaffected).
2. **Create response:** the client accepts `policyId`, `policy_id` or `metadata.policyId`.
3. **`sourceDirectoryName`** comes from `Core/GetDirectoryServices` → `DisplayName` (e.g. `CyberArk Cloud Directory`).
4. **Cloud-hosted VM filters** you leave out (regions, VPCs, tags) are sent as empty lists, as the SDK does. Confirm SIA treats empty as "any".
5. **Entra built-in role IDs** in `IdiraRequestMapper.ENTRA_ROLES` and **Azure RBAC built-in role definition IDs** in `IdiraRequestMapper.AZURE_ROLES` were written from memory; spot-check the ones you use against Microsoft's lists before you rely on them (a wrong ID can be corrected in `entra_role_map` / `azure_role_map` without a code change).

Wire formats for both paths are in [API_NOTES.md](API_NOTES.md). If you verify something new, please update this table (see [CONTRIBUTING.md](../CONTRIBUTING.md)).
