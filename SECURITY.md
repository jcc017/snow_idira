# Security

## Reporting a vulnerability

Please don't open a public issue for security problems. Contact the maintainers privately (use GitHub's **Report a vulnerability** on this repository if it is enabled) with a description, the affected files and steps to reproduce.

## Security model

- **Secrets.** The Idira client secret is stored only in ServiceNow — the OAuth Application Registry entry or a Basic Auth credential record — never in code, properties or logs. Tokens are never logged. Diagnostics print status codes and bodies, not tokens.
- **Least privilege.** The Idira service identity needs only the rights to create and delete policies of the enabled types and to read users and directories ([docs/INSTALL.md](docs/INSTALL.md) step 1).
- **Dry run by default.** `<scope>.dry_run` defaults to `true`. On shared instances, set the property's Write roles to `admin`.
- **Who can revoke.** The **Revoke Idira Access** button is limited to `<scope>.admin` (or the role set in `20_build_automation.js`).
- **Self-service End access.** Service Portal widget server scripts bypass ACLs. The End access widget therefore checks on the server that an **active ledger row for the RITM has `requested_for` = the signed-in user** before closing anything, and accepts only a well-formed RITM sys_id from the browser. Keep this check if you change the widget. The widget never calls Idira; it closes the RITM, and the revoke runs in the app-scoped business rule.
- **Access always ends.** Every policy carries an end time that Idira enforces itself, capped by `max_duration_hours`. ServiceNow revocation (cancel, End access, deactivation, sweep) only ends it earlier or cleans up.
- **Offboarding with JIT.** JIT provisioning never deactivates ServiceNow users. Deactivate the user in ServiceNow to revoke everything at once ([docs/SSO_JIT.md](docs/SSO_JIT.md) C3).

## Before publishing a fork

Keep instance names, tenant names, user names, real directory/subscription/role IDs and captured tokens out of the repository. `.env` files and `CLAUDE.local.md` are git-ignored for local notes.
