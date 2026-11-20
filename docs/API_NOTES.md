# Idira API notes

The source of truth is **`cyberark/idsec-sdk-golang` v0.13.0**, the same version as the `idsec` CLI installed via Homebrew. Field names and shapes below come from the SDK's `Serialize()` methods, which produce the actual request body.

> Don't copy shapes from `examples/policy/requests/*.json` in the SDK repo. Those files are **CLI input**, not wire format: for example `fqdnipResource`, `sshProfile`, `mongoAuthProfile`. The serializers rewrite those fields before sending.

## Endpoints

| Purpose | Request | SDK source |
|---|---|---|
| Token | `POST https://<tenant-id>.id.cyberark.cloud/oauth2/platformtoken` form: `grant_type=client_credentials, client_id, client_secret` | CyberArk ISPSS docs |
| Create policy | `POST https://<subdomain>.uap.cyberark.cloud/api/policies` | `services/policy/common/idsec_policy_base_service.go` |
| Get / update / delete | `GET / PUT / DELETE …/api/policies/{policyId}` | same |
| List / search | `GET …/api/policies?limit=50&q=<text>&nextToken=…` → `{results, nextToken, total}` | same |
| User lookup | `POST <identity>/Redrock/query` `{"Script":"Select ID, Username, DirectoryServiceUuid from User WHERE Username='…'"}` | `services/identity/users` |
| Directories | `GET <identity>/Core/GetDirectoryServices` → `Result.Results[].Row.{DirectoryServiceUuid, DisplayName, Service}` | `services/identity/directories` |

The service host is `<subdomain>.uap.<platform-domain>` (service name `uap`, separator `.`).

## VM via SIA access-policies (`vm_api = sia`)

On some tenants (seen November 2026) UAP refuses **any** `targetCategory: "VM"` create with **HTTP 401 and an empty body**, before validation, even for a service user that can read policies and create Cloud console ones (`diagnostics/diagnose_uap_auth.js` V1–V3; see TENANT_COMPATIBILITY.md). The Idira portal on those tenants creates VM policies through the SIA API instead, and the same platform token works there (V5/V6).

The SDK v0.13.0 has no client for this API. The wire format below is what the **portal** sent; `IdiraSiaVMPolicyBuilder` produces it.

| Purpose | Request | Status |
|---|---|---|
| Create | `POST https://<subdomain>-jit.cyberark.cloud/api/access-policies` → 201 | Captured from the portal |
| List | `GET …/api/access-policies?limit=100&offset=0&sort=updatedOn%20desc` → `{items:[{policyId, policyName, status, …}], totalCount}` | Captured; used for name lookup |
| Delete | `DELETE …/api/access-policies/{policyId}` | Verified live (revoke, 2026-11-18) |

```json
{ "policyName": "SNOW-RITM0010004-VM", "description": "…",
  "startDate": "2026-11-18", "endDate": "2026-11-18",
  "providersData": { "OnPrem": {
      "fqdnRules": [ { "computernamePattern": "wint-tgt-1", "domain": "corp.example.com", "operator": "EXACTLY" } ],
      "ipRules": [], "fqdnRulesConjunction": "OR" } },
  "userAccessRules": [ { "ruleName": "…",
      "userData": { "users": [ { "name": "jane.doe@example.com", "source": "Idira Cloud Directory" } ], "groups": [], "roles": [] },
      "connectionInformation": {
        "connectAs": { "OnPrem": { "rdp": { "domainEphemeralUser": null,
            "localEphemeralUser": { "assignGroups": ["Remote Desktop Users"], "enableEphemeralUserReconnect": false } } } },
        "idleTime": 10, "grantAccess": 2, "fullDays": false,
        "daysOfWeek": ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"],
        "hoursFrom": "08:00", "hoursTo": "18:00", "timeZone": "America/New_York" } } ],
  "status": "Enabled" }
```

- **Dates are whole days** (`yyyy-MM-dd`); `hoursFrom`/`hoursTo` apply to every day in the range. A window inside one UTC day is sent exactly. A longer window becomes `00:00`–`23:59` on each day, so access can start before the requested time on day one; the expiry sweep **always** deletes SIA policies at `valid_to`, whatever `delete_on_expiry` says.
- The portal sends host and domain separately; the builder splits an `EXACTLY` FQDN at the first dot.
- `grantAccess` is taken to be the max session length in hours (portal default 2).
- **Verified live (RDP):** create, `timeZone: "GMT"`, delete.
- **Not yet verified:** SSH `connectAs` (sent as `"ssh": "<username>"`), `ipRules` shape, `groups`/`roles` entries in `userData`.
- Only on-prem (FQDN/IP) targets are supported in this mode.

## DB via SIA access-policies (`db_api = sia`)

Same situation as VM: the portal creates DB policies at `POST https://<subdomain>-jit.cyberark.cloud/api/adb/access-policies`. `IdiraSiaDBPolicyBuilder` produces the portal's shape:

```json
{ "policyName": "…", "description": "", "startDate": "2026-11-19", "endDate": "2026-12-15",
  "providersData": { "postgres": { "resources": ["orders-postgresql"] } },
  "userAccessRules": [ { "ruleName": "…",
      "userData": { "users": [ { "name": "jane.doe@example.com", "source": "Idira Cloud Directory" } ], "groups": [], "roles": [] },
      "connectionInformation": {
        "connectAs": { "dbAuth": [ { "roles": ["pg_read_all_data"],
                                     "appliedTo": [ { "name": "orders-postgresql", "type": "resource" } ] } ] },
        "idleTime": null, "grantAccess": 2, "fullDays": false,
        "daysOfWeek": ["Mon","Tue","Wed","Thu","Fri"], "hoursFrom": "08:00", "hoursTo": "18:00",
        "timeZone": "America/New_York" } } ],
  "status": "Enabled" }
```

- Databases are addressed by their **SIA name** (`resources`), not an instance ID, so `db_instance_id` is unused.
- `providersData` is keyed by engine. `Postgres`/`PostgreSQL` → `postgres` is confirmed; the other keys in `IdiraSiaDBPolicyBuilder.ENGINES` (`mysql`, `mariadb`, `mssql`, `oracle`, `mongo`) are guesses.
- Only the **local DB roles** method (`dbAuth`) is supported; it's the only `connectAs` shape captured. Time window, list, name lookup and expiry behave as for VM.
- Create and delete (`DELETE …/api/adb/access-policies/{id}`) verified live 2026-11-18 (Postgres).

## Common envelope (all types)

```json
{
  "metadata": {
    "name": "SNOW-RITM0010001-VM",
    "description": "...",
    "status": { "status": "Active" },
    "timeFrame": { "fromTime": "2026-11-04T16:00:00", "toTime": "2026-11-04T20:00:00" },
    "policyEntitlement": { "targetCategory": "VM|DB|Cloud console", "locationType": "FQDN/IP|AWS|Azure|GCP", "policyType": "Recurring" },
    "policyTags": ["servicenow", "RITM0010001"],
    "timeZone": "GMT"
  },
  "principals": [
    { "id": "<uuid>", "name": "user@corp", "type": "USER",
      "sourceDirectoryName": "CyberArk Cloud Directory", "sourceDirectoryId": "<dir uuid>" }
  ],
  "delegationClassification": "Unrestricted",
  "conditions": { ... },
  "targets": { ... }
}
```

- Principal `type` is `USER`, `ROLE` or `GROUP`. `sourceDirectory*` is required unless `ROLE`.
- Limits: name ≤ 200 chars, description ≤ 200, 20 tags max.

## VM (SIA)

```json
"conditions": { "accessWindow": { "daysOfTheWeek": [0,1,2,3,4,5,6], "fromHour": "HH:MM", "toHour": "HH:MM" },
                "maxSessionDuration": 2, "idleTime": 10 },
"targets": { "FQDN/IP": {
    "fqdnRules": [ { "operator": "EXACTLY|WILDCARD|PREFIX|SUFFIX|CONTAINS", "computernamePattern": "host.corp", "domain": "" } ],
    "ipRules":   [ { "operator": "EXACTLY|WILDCARD", "ipAddresses": ["10.0.0.5"], "logicalName": "<network>" } ] } },
"behavior": { "connectAs": {
    "ssh": { "username": "ec2-user" },
    "rdp": { "localEphemeralUser":  { "assignGroups": [], "enableEphemeralUserReconnect": false } }
       /* or { "domainEphemeralUser": { "assignGroups": [], "assignDomainGroups": [], "enableEphemeralUserReconnect": false } } */
} }
```

Cloud-hosted VM targets (`target_location` = AWS / Azure / GCP) replace `FQDN/IP` with a key equal to the `locationType`. Every field is always sent, with empty lists where unset, matching the SDK:

```json
"targets": { "AWS":   { "regions": [], "tags": [ { "key": "Env", "value": ["prod"] } ], "vpcIds": [], "accountIds": ["123456789012"] } }
"targets": { "Azure": { "regions": [], "tags": [], "resourceGroups": [], "vnetIds": [], "subscriptions": ["<guid>"] } }
"targets": { "GCP":   { "regions": [], "labels": [], "vpcIds": [], "projects": ["my-project"] } }
```

## DB (SIA)

```json
"targets": { "FQDN/IP": { "instances": [ {
    "instanceName": "orders-pg", "instanceType": "Postgres", "instanceId": "1234",
    "authenticationMethod": "db_auth", "profile": { "roles": ["app_rw"] } } ] } }
```

Profiles by method:

| Method | Profile |
|---|---|
| `ldap_auth` | `{assignGroups}` |
| `db_auth` | `{roles}` |
| `oracle_auth` | `{roles, dbaRole, sysdbaRole, sysoperRole}` |
| `mongo_auth` | `{globalBuiltinRoles, databaseBuiltinRoles, databaseCustomRoles}` |
| `sqlserver_auth` | `{globalBuiltinRoles, globalCustomRoles, databaseBuiltinRoles, databaseCustomRoles}` |
| `rds_iam_user_auth` | `{dbUser}` |

## Cloud console (SCA)

```json
"conditions": { "accessWindow": { "daysOfTheWeek": [...] }, "maxSessionDuration": 2 },
"targets": { "targets": [ { "roleId": "arn:aws:iam::123456789012:role/PowerUser", "workspaceId": "123456789012" } ] }
```

Azure adds `orgId` + `workspaceType`. GCP adds `workspaceType` (and optionally `orgId`). AWS Organization targets add `orgId`.

**Portal capture (Azure, 2026-11-18)**, and a live create + revoke through ServiceNow the same day, confirm the nested `targets: { targets: [...] }` shape. The public API docs show a flat array; the portal and SDK don't. Cloud console stays on UAP (`POST …uap.cyberark.cloud/api/policies`) even on tenants that need `vm_api`/`db_api = sia`.

```json
"targets": { "targets": [ {
  "roleId": "/providers/Microsoft.Authorization/roleDefinitions/cccccccc-…",
  "workspaceId": "subscriptions/aaaaaaaa-…",
  "orgId": "bbbbbbbb-…", "workspaceType": "subscription",
  "roleName": "…", "workspaceName": "…", "description": "…", "roleType": 0 } ] }
```

- Azure ids are ARM paths. The builder adds `/providers/Microsoft.Authorization/roleDefinitions/` to a bare role GUID, and `subscriptions/` to a bare subscription GUID when `workspaceType` is `subscription`.
- The portal also sends display fields (`roleName`, `workspaceName`, `description`, `roleType`), `conditions.accessWindow.timeZone`, `delegation_classification` (snake case) and `status: null`. The builder follows the SDK and omits or differs on these; revisit only if UAP rejects the request.

## Connect links in the approval comment (`IdiraConnectInfo`)

Not an API call: the requester-facing RITM comment links into the Idira portal. Formats copied from a working deployment (screen recording, 2026-11-18):

| What | Format |
|---|---|
| Portal "Add target" pre-filled | `https://<subdomain>.cyberark.cloud/userportal/infraaccess/add-target?address=<host>&platform=rdp\|ssh&networkId=<SIA network uuid>` (the recording also passed `&domain=<domain>` for an AWS instance id) |
| SSH from a terminal | `ssh <idira username>#<subdomain>@<host>@<subdomain>.ssh.cyberark.cloud` |

The link opens *Infrastructure → Add Windows/Linux target to the list* with the fields filled in; the user clicks **Add and connect**, and the target then stays in their Infrastructure list. `networkId` comes from `<scope>.vm_default_network_id` and is left out when blank. The comment is HTML inside `[code]…[/code]`, which needs `glide.ui.security.allow_codetag = true` (the default). Only on-prem (FQDN/IP) VM requests get links; wildcard rules get a hint instead.

## Error codes seen

- `UAP1000` "The policy name must be unique". The provisioner handles it by looking the policy up by name and adopting it.

## Cross-checking with the CLI

```bash
idsec exec policy vm list-policies                    # or db / cloud-access
idsec exec policy vm policy --policy-id <id>          # inspect what ServiceNow created
idsec exec policy vm delete-policy --policy-id <id>   # manual cleanup
```
