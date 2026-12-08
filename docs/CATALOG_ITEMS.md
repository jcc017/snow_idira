# Catalog items

**Build them with `servicenow/background_scripts/10_build_catalog.js`** (see INSTALL step 9; the spec lives in `tools/templates/10_build_catalog.template.js`). This document describes what that script creates. If you change a variable, change it **in the `IDIRA_CATALOG` spec in the template**, then run `npm run build && npm test` and re-run the script. The test fails if the spec and the code that reads the variables drift apart.

Variable **names** and select-box choice **values** are what the code reads. Labels, order and help text are cosmetic.

Date/Time variables are stored in UTC and sent to Idira with `timeZone: GMT`. Requesters enter times in their own time zone; ServiceNow converts them.

---

## Variable set: `Idira Common` (internal name `idira_common`, single-row)

Attached to all three items at order 2000.

| Name | Type | Mandatory | Notes |
|---|---|---|---|
| `start_time` | Date/Time | no | Blank = now. A start in the past is treated as now. |
| `end_time` | Date/Time | no | Blank = start + `default_duration_hours`. Capped at `max_duration_hours`. |
| `max_session_hours` | Select Box: `1` `2` `4` `8` (with -- None --) | no | Blank = `default_max_session_hours`. |
| `justification` | Multi Line Text | yes | Copied into the policy description (truncated to 200 chars). |

## On every item

| Name | Type | Notes |
|---|---|---|
| `idira_policy_type` | Select Box: `vm` (SIA VM), `db` (SIA DB), `cloud` (Cloud console) | Default = the item's type. Read-only. A UI policy hides it on the order form; fulfillers still see it on the RITM. It tells the provisioner which builder to use. |

**Optional, not created by the script:** `idira_role`, a Single Line Text, hidden, defaulting to an Idira role name. If present, the policy is granted to that **role** instead of the requester. Add it by hand to team-based items.

The requester comes from the RITM's **Requested for**, matched to an Idira identity by `user_identity_field` (default `email`).

---

## SIA VM Access (`idira_policy_type = vm`)

| Order | Name | Type | Mandatory | Notes |
|---|---|---|---|---|
| 200 | `target_location` | Select Box | yes | `FQDN/IP` = On-Prem (FQDN/IP), the default. `AWS` / `Azure` / `GCP` = Cloud. The value **is** the SIA `locationType`. |
| 300 | `target_hosts` | Multi Line Text | yes | Format depends on `target_location`; see below. |
| 400 | `protocol` | Select Box: `ssh`, `rdp`, `both` | yes | Default `ssh`. |
| 500 | `ssh_username` | Single Line Text | no | Visible for ssh/both. Blank = `vm_default_ssh_username`. |
| 600 | `rdp_mode` | Select Box: `local`, `domain` | no | Visible for rdp/both. Default `local`. |
| 700 | `rdp_groups` | Select Box: `Remote Desktop Users`, `Administrators`, `Power Users`, `custom` (Custom...) | no | Visible for rdp/both. A normal choice's value is the group name. |
| 750 | `rdp_groups_custom` | Single Line Text | when shown | Visible and **mandatory** only when `rdp_groups = custom` (and rdp/both). Comma-separated groups. |
| 800 | `rdp_domain_groups` | Single Line Text | no | Visible when `rdp_mode = domain` (and rdp/both). |

### `target_hosts` format

**On-Prem (FQDN/IP).** One entry per line (commas also work):

```
web01.corp.example
*.db.corp.example        ← wildcard FQDN
10.0.0.5
10.1.*.*                 ← wildcard IP
```

FQDNs become `fqdnRules`. IPs become `ipRules`, using the network name from `vm_ip_logical_name`.

**Cloud (AWS / Azure / GCP).** One workspace ID per line, optionally narrowed with `key=value` lines:

```
123456789012             ← AWS account id  (Azure: subscription GUID, GCP: project id)
region=us-east-1,us-west-2
vpc=vpc-0abc123          ← AWS, GCP
rg=prod-rg               ← Azure resource group
vnet=/subscriptions/...  ← Azure VNet id
tag=Env:prod             ← AWS, Azure   (repeat a key to add values: tag=Env:stage)
label=env:prod           ← GCP
```

| Location | Workspace IDs | Allowed keys |
|---|---|---|
| AWS | 12-digit account IDs | `region`, `vpc`, `tag` |
| Azure | subscription GUIDs | `region`, `rg`, `vnet`, `tag` |
| GCP | project IDs | `region`, `vpc`, `label` |

Unknown keys, malformed IDs, or no workspace ID at all fail validation, and the RITM gets a work note explaining why. Omitted filters are sent as empty lists.

### UI policies

| Policy | Condition | Effect |
|---|---|---|
| Idira: hide policy type | always (order form only) | `idira_policy_type` hidden |
| Idira: SSH fields | protocol = ssh OR both | `ssh_username` visible |
| Idira: RDP fields | protocol = rdp OR both | `rdp_mode`, `rdp_groups` visible |
| Idira: RDP custom groups | rdp_groups = custom AND (protocol = rdp OR both) | `rdp_groups_custom` visible + mandatory |
| Idira: RDP domain groups | rdp_mode = domain AND (protocol = rdp OR both) | `rdp_domain_groups` visible |

Every policy reverses when its condition is false, so these fields stay hidden until they apply.

---

## SIA DB Access (`idira_policy_type = db`)

| Order | Name | Type | Mandatory | Notes |
|---|---|---|---|---|
| 200 | `db_instance_name` | Single Line Text | yes | Database name as onboarded in SIA |
| 300 | `db_instance_id` | Single Line Text | no | SIA database target ID. Needed only with `db_api = uap`; unused with `db_api = sia` |
| 400 | `db_instance_type` | Single Line Text | yes | As shown in SIA, e.g. `Postgres`, `MySQL`, `MSSQL`, `Oracle`, `Mongo` |
| 500 | `db_auth_method` | Select Box | yes | `db_auth` (default), `ldap_auth`, `oracle_auth`, `mongo_auth`, `sqlserver_auth`, `rds_iam_user_auth` |
| 600 | `db_roles` | Single Line Text | no | Comma-separated roles or groups. For `rds_iam_user_auth`, enter the DB user. |

**Tip:** later, replace `db_instance_name` with a Lookup Select on a table that stores each database's ID, type and auth method, so requesters pick a database instead of typing IDs.

## Cloud Console Access (`idira_policy_type = cloud`)

| Order | Name | Type | Mandatory | Notes |
|---|---|---|---|---|
| 200 | `cloud_provider` | Select Box: `AWS`, `Azure`, `GCP` | yes | Default `AWS` |
| 300 | `cloud_workspace_type` | Select Box | Azure/GCP | Visible and mandatory for Azure and GCP. Azure: `directory` (Entra ID), `subscription`, `resource_group`, `resource`, `management_group`. GCP: `gcp_organization`, `folder`, `project`. |
| 400 | `cloud_org_id` | Single Line Text | Azure only | Azure directory ID (UI policy makes it mandatory). AWS org mgmt account / GCP org ID optional. |
| 410 | `azure_directory` | Select Box | Azure (when configured) | **Only with `AZURE_CHOICES.directories`** (see below). Replaces `cloud_org_id` for Azure: UI policy `Idira: Azure directory ID` shows and requires it and hides the text field. |
| 500 | `cloud_workspace_id` | Single Line Text | unless Azure directory | Account / subscription / project ID. UI policy `Idira: cloud workspace ID` shows and requires it unless provider = Azure **and** workspace type = `directory`. For a directory target, the mapper sends the directory ID as `workspaceId`. With `AZURE_CHOICES.subscriptions` it is also hidden for Azure `subscription` targets. |
| 510 | `azure_subscription` | Select Box | Azure subscription (when configured) | **Only with `AZURE_CHOICES.subscriptions`**. UI policy `Idira: Azure subscription` shows and requires it when provider = Azure and workspace type = `subscription`. |
| 600 | `cloud_role_id` | Single Line Text | yes | AWS: IAM role **name** (the ARN is built from the account ID), role ARN, or a friendly name from the `aws_role_map` property / Azure directory: Entra ID role **name** (e.g. `Global Reader`, matched ignoring case) or role ID, sent as a bare GUID with no ARM prefix / other Azure (subscription, resource group, resource, management group): Azure RBAC role **name** (e.g. `Reader`, matched ignoring case), role definition ID or `…/roleDefinitions/<guid>` path / GCP role. Unknown names fail the request with a message; custom roles go in the `entra_role_map` / `azure_role_map` property. |

**AWS request:** provider `AWS`, the 12-digit account ID, and the role. `ReadOnlyAccessRole` and `ops/ReadOnlyAccessRole` become `arn:aws:iam::<account>:role/...`; a full ARN is sent as is (its account must match). This is SCA with IAM roles federated to Idira, not IAM Identity Center.

**Entra ID directory request:** provider `Azure`, workspace type `Azure: Directory (Entra ID)`, the directory (tenant) ID, and the Entra role name or ID. The payload is `{ roleId: <Entra role id>, workspaceId: <directory id>, orgId: <directory id>, workspaceType: "directory" }`, matching the SDK's SCA test data.

**Azure dropdowns (optional):** set `AZURE_CHOICES` in `10_build_catalog.js` to offer fixed Entra tenants and subscriptions instead of typed IDs. Each list holds `[id, label]` pairs, shown on the form as `label (id)`; an empty list keeps the text field. Keep real IDs out of git: put them in `local/install.json` and run `npm run build:local`:

```json
"10_build_catalog": {
  "AZURE_CHOICES": {
    "directories":   [["<directory id>", "Contoso Entra ID"]],
    "subscriptions": [["<subscription id>", "Contoso Production"], ["<subscription id>", "Contoso Dev"]]
  }
}
```

The mapper prefers `azure_directory` over `cloud_org_id`, and `azure_subscription` over `cloud_workspace_id` (subscription targets only). Re-running the script after changing the lists updates the choices and the same-named UI policies in place. Resource group, resource and management group targets still use the typed workspace ID.

Cloud console policies have no idle timeout; the builder leaves `idleTime` out.

---

## Item settings the script applies

- **Catalog:** Service Catalog. **Category:** `Privileged Access`, created if it doesn't exist.
- **Hide quantity** (`no_quantity`): a quantity of 2 would create two RITMs and therefore two policies.
- **Hide Add to Cart** (`no_cart`), where the field exists.
- **Flow:** `Idira - Access Request`, attached automatically if that flow already exists. Re-run the script after building it.
