# SSO from Idira with just-in-time user provisioning

**Goal:**
1. A user opens ServiceNow from the **Idira application access page** and is signed in by SAML SSO.
2. Their ServiceNow account is **created at first login** from the SAML assertion (just-in-time, JIT).
3. They land on the **Privileged Access** page ([PORTAL.md](PORTAL.md)) and request access.

```
Idira application access page
        │ user clicks ServiceNow tile
        ▼
   SAML assertion (NameID = Idira username, + email / first / last name)
        │
        ▼
ServiceNow Multi-Provider SSO ── first login: create sys_user (user_name = NameID)
        │                         later logins: refresh name / email
        ▼
Privileged Access tiles ──► catalog item ──► RITM ──► approval ──► Idira policy
```

**Prerequisites:** [INSTALL.md](INSTALL.md) steps 1–12 work end to end.

**Order:** A SSO → B JIT provisioning → C integration adjustments → D test. Troubleshooting is in [TROUBLESHOOTING.md](TROUBLESHOOTING.md#sso-and-jit).

> **Why JIT and not SCIM:** see the appendix. Idira's built-in ServiceNow connector needs a CyberArk companion app in ServiceNow, and a generic SCIM app may not be available in your Idira tenant. JIT needs neither. **Limitation:** JIT creates and updates users but never **deactivates** them — see C3.

---

## A. SSO: launch ServiceNow from Idira (SAML)

### A1. ServiceNow: enable Multi-Provider SSO

1. Activate **Integration - Multiple Provider Single Sign-On Installer** (`com.snc.integration.sso.multi.installer`). Older releases: **All → System Definition → Plugins** (`v_plugin_list.do`). Recent releases (seen on Brazil) list plugins that aren't installed only in **Application Manager** (`$allappsmgmt.do`), and a new PDI may not have it. The plugin also brings Account Recovery (`acr_user`). `servicenow/diagnostics/diagnose_sso_setup.js` (read-only, from global) shows which SSO/ACR tables, menus and properties your release has.
2. **Set up Account Recovery (ACR) first.** Newer releases refuse to enable SSO (*"ACR property (glide.sso.acr.enabled) must be enabled and at least one account must be opted for ACR"*) until:
   - `glide.sso.acr.enabled = true`
   - at least one admin is enrolled as an ACR user (`acr_user` list; MFA is required for that user)

   ACR **replaces `side_door.do`**, which no longer resolves on these releases.
3. **Know how admins sign in once SSO is on.** A local login by the ACR user opens a **restricted break-glass session** with no role elevation — for fixing SSO settings only (e.g. `glide.authenticate.multisso.enabled = false`). For normal administration, **give the `admin` role to the ServiceNow user that matches your Idira identity** (User ID = Idira username) *before* enabling SSO, and sign in through Idira.
4. **Test Connection replaces your session.** A successful test signs the browser in as the tested Idira user. Expect to sign in again afterwards, and run end-user tests in a separate private window.

### A2. Idira: add the ServiceNow web app

1. **Identity Administration → Apps & Widgets → Web Apps → Add Web Apps → search "ServiceNow"**. Pick the **ServiceNow** SAML template. Use it for SSO only; ignore its Provisioning tab (see the appendix).
2. **Trust** (or *Settings*):
   - **Entity ID / Issuer:** `https://<instance>.service-now.com`
   - **ServiceNow homepage:** `https://<instance>.service-now.com/navpage.do`. In ServiceNow SAML the "homepage" **is** the Assertion Consumer Service (ACS) URL and must equal *ServiceNow Homepage* in A3. **Don't** put the landing page here.
   - **NameID format:** unspecified or emailAddress.
   - **NameID value:** the user's **login name** (Idira username). JIT creates the ServiceNow user with this as `user_name`.
   - Copy the **IdP metadata URL** (or download the XML) for A3.
3. **SAML Response / attributes:** add the attributes in B2.
4. **Permissions:** assign the app to an Idira role, e.g. `ServiceNow Users`. Members see the tile on their application access page, and only they can trigger account creation.

### A3. ServiceNow: add Idira as identity provider

Create this record from **global** scope (see the troubleshooting entry on `Function changes is not allowed in scope`).

1. **Multi-Provider SSO → Identity Providers → New → SAML**. Import the Idira metadata URL (or XML).
2. Check and set:
   - **Name:** `CyberArk Idira`
   - **ServiceNow Homepage:** `https://<instance>.service-now.com/navpage.do` (the ACS URL; must match A2)
   - **Entity ID / Issuer:** `https://<instance>.service-now.com`
   - **NameID policy:** matching A2
   - **User Field:** `user_name`. The NameID is matched against — and for new users written to — this sys_user field.
   - **Identity Provider's SingleLogoutRequest:** clear it unless you configure single logout in the Idira app (otherwise Test Connection's logout check fails).
3. Turn on JIT (B1) **before** testing, otherwise the test fails for users who don't exist yet.
4. **Test Connection** while signed in to Idira as a user in the `ServiceNow Users` role. When it succeeds, click **Activate**.
5. **Multi-Provider SSO → Administration → Properties:** enable multiple provider SSO. Make *CyberArk Idira* the default provider if every non-admin login should go to Idira.

### A4. Where users land after login

See [PORTAL.md](PORTAL.md) section C: Service Portal homepage, relay state, or Employee Center.

---

## B. Just-in-time user provisioning

### B1. ServiceNow: enable auto-provisioning

Identity provider record from A3 → **User Provisioning** tab:

- **Auto Provisioning User:** checked (creates the user on first SSO login).
- Some releases also have a global switch: set the system property `glide.authenticate.multisso.user.autoprovision = true` (it was `false` on a new Brazil PDI).
- **Update User Record Upon Each Login:** checked (keeps name and email in step with Idira).

### B2. Idira: send the user's details in the assertion

Idira ServiceNow app → **SAML Response** (attributes):

| Attribute name | Attribute value |
|---|---|
| `email` | `LoginUser.Email` |
| `first_name` | `LoginUser.FirstName` |
| `last_name` | `LoginUser.LastName` |

The attribute **names** match the `sys_user` column names; auto-provisioning fills fields with matching names. If your release's *User Provisioning* tab has an explicit attribute-to-field mapping, map the three there instead. `user_name` comes from the NameID (A2) via *User Field* (A3).

### B3. What new users get

- **No roles** — correct: they're portal users who browse the landing page and order the catalog items.
- **No manager** — the assertion can't populate it, so plan approvals as in C2.

### B4. Check it

1. In Idira, create a test user with first name, last name and email, and add them to `ServiceNow Users`.
2. Sign in to Idira as that user and click **ServiceNow** on the application access page.
3. As admin, open `sys_user_list.do?sysparm_query=ORDERBYDESCsys_created_on`: the new user has `user_name` = their Idira username, and email and names filled in.

---

## C. Adjust the integration

### C1. Match requesters on `user_name`

With JIT, ServiceNow `user_name` *is* the Idira username (exact; email can differ, e.g. aliases). Create the property in your Idira app scope: suffix `user_identity_field`, type string, value `user_name`. Check by running `servicenow/diagnostics/test_connection.js` with `TEST_USERNAME` = a JIT user's `user_name`.

### C2. Approvals for JIT users

JIT users have no manager, so manager approval has nobody to go to. Choose one:

- **Group approval (recommended):** create an `Idira Access Approvers` group (`sys_user_group_list.do`) with the approvers. In the flow, change **Ask For Approval → Approval rules** to **Groups → Idira Access Approvers**, save and re-activate.
- **Manager approval:** set **Manager** on each JIT user by hand after first login (fine for a demo with a few users).

### C3. Offboarding with JIT

JIT never deactivates users. Disabling someone in Idira, or removing them from `ServiceNow Users`:

- **stops them signing in** via SSO, so they can't make new requests
- **doesn't** deactivate their ServiceNow account, so the *Revoke on user deactivation* business rule **doesn't** fire on its own
- **leaves existing policies running until their end time** (Idira enforces it; `max_duration_hours`, default 72, caps the length)

To pull access immediately, an admin **deactivates the ServiceNow user** (Active = false); the business rule revokes all their active policies and closes their requests. **Revoke Idira Access** on a single RITM, or the user's own **End access** page, also works.

Possible improvements: SCIM (appendix) for automatic deactivation, or a scheduled job that deactivates ServiceNow users who are disabled in Idira (the integration can already query Idira identities).

---

## D. End-to-end test

1. **First login creates the user:** B4 with a test user.
2. **Landing:** the login lands on Privileged Access (or Employee Center with quick links).
3. **Request:** order **SIA VM Access** and submit. Approve it as the group (or manager) from C2.
   - With `dry_run = true`, the RITM's **Idira Policy** related list shows the payload; its principal is the test user's Idira username.
   - With `dry_run = false`, the policy appears in Idira and the user can connect through SIA.
4. **Repeat login:** change the test user's last name in Idira and sign in again; the ServiceNow record updates.
5. **End access:** from `/sp?id=idira_end_access`, end the grant; the policy disappears from Idira.
6. **Offboarding:** disable the user in Idira (they can no longer open ServiceNow), then set the ServiceNow user to Active = false. Within a minute any remaining policy is gone, the ledger shows `revoked`, and the RITM is Closed Incomplete.

---

## Appendix: SCIM provisioning (not used)

Findings from trying SCIM on a PDI with an Idira tenant, for when automatic deactivation is wanted.

**Option A: Idira's built-in ServiceNow connector** (Provisioning tab on the ServiceNow template: *Account name / Admin name / Admin password*).
- **Account name** is the bare instance name (`<instance>`). The connector adds `.service-now.com` itself; the full host fails with a DNS error.
- It talks to ServiceNow over **SOAP**. The service account needs `user_admin`, plus `soap_query`, `soap_create` and `soap_update` (or `soap`) under High Security Settings.
- **It requires a CyberArk companion app in ServiceNow.** Its first call after login goes to `/x_idap_is_idaptive_user.do?SOAP`, a table from CyberArk's (formerly Idaptive's) ServiceNow app. Without that app, Verify fails with *"Authentication to provisioning endpoint failed … Error completing SOAP request"* even with valid credentials. Look for the app on the ServiceNow Store or in CyberArk's ServiceNow provisioning docs.

**Option B: standard SCIM 2.0.**
- **ServiceNow side** (works): plugin **SCIM** (not *SCIM Client*); base URL `https://<instance>.service-now.com/api/now/scim`; protected by a REST ACL ("Failed API level ACL Validation" until the account has the required role — `sys_security_acl_list.do?sysparm_query=type=rest_endpoint^nameLIKEscim`); HTTP **Basic** auth.
- **Idira side:** username/password apps have no Provisioning tab, and no generic SCIM app was found in the tested tenant. Ask CyberArk whether outbound/generic SCIM provisioning can be enabled for yours.

**Mapping, if SCIM is set up later:**

| Idira | ServiceNow | Why |
|---|---|---|
| userName | `user_name` | Must match the NameID |
| emails | `email` | |
| name.givenName / familyName | `first_name` / `last_name` | |
| active | `active` | Lets *Revoke on user deactivation* fire automatically |
| manager | `manager` | If resolvable; enables manager approval |

Deprovisioning should **disable**, not delete.
