# Contributing

## Ground rules

- **ES5 only** in everything under `servicenow/` and in `tools/templates/` and `tools/lib/`: it's pasted into ServiceNow. Use `var` and `function`; no arrow functions, `let`/`const`, template literals or spread. Use the `Class.create()` / `Object.extendsObject()` patterns for Script Includes. (Tests and `tools/build.js` run under Node and may use modern JavaScript.)
- **Keep builders and `IdiraRequestMapper` pure** — no Glide APIs. `IdiraConnectInfo` is pure too. They are loaded into Node by `tests/load.js`. Glide code belongs in `IdiraProvisioner`, `IdiraClient`, `IdiraIdentityResolver` and `IdiraConfig`.
- **Don't guess payload shapes.** Unified-API payloads must match the `Serialize()` output of `idsec-sdk-golang` (currently v0.13.0 — `pkg/services/policy/{vm,db,cloudaccess,common}`), not the SDK's example request JSONs, which are CLI input format. The SIA-API builders (`IdiraSiaVMPolicyBuilder`, `IdiraSiaDBPolicyBuilder`) follow captures of the Idira portal's own requests, recorded in `docs/API_NOTES.md`; change those shapes only from a new capture.
- **Never hard-code an app scope, instance, tenant or user.** Use `IdiraConfig` (`gs.getCurrentScopeName()`) and system properties. Examples in docs and tests use the placeholders in the README (`acme`, `example.com`, `x_1234567_idira`, dummy GUIDs).
- **Never log tokens or secrets.**

## Generated files

`servicenow/background_scripts/*.js` are generated. Edit instead:

| To change | Edit |
|---|---|
| Ledger table, app properties, app install | `tools/templates/05_build_app.template.js` (Script Includes are embedded from `servicenow/script_includes/` automatically) |
| Catalog items, variables, choices, UI policies | `IDIRA_CATALOG` in `tools/templates/10_build_catalog.template.js` (keep `docs/CATALOG_ITEMS.md` in step) |
| Revoke business rules, Revoke button, sweep job | the sources in `servicenow/business_rules/`, `ui_actions/`, `scheduled_jobs/`, or `tools/templates/20_build_automation.template.js` |
| Portal pages and widgets | `tools/templates/30_build_portal.template.js` |
| Record helpers shared by all installers | `tools/lib/builder_base.js` |

Then run `npm run build`. `npm test` fails if a generated file is stale. Instance-specific values never go in tracked files: use the git-ignored `local/install.json` + `npm run build:local`.

Installers must stay **idempotent** (find-or-create, update only what changed, support `DRY_RUN`). ServiceNow renames some records on insert (e.g. portal containers), so look records up by stable keys, not display names.

## Tests

```bash
npm test
```

- `tests/load.js` loads the pure Script Includes; `tests/mock_glide.js` is an in-memory GlideRecord used to run installers and Glide-side classes.
- `tests/catalog.test.js` fails if a variable the code reads is missing from the catalog spec, or a select box's choices don't match what the code accepts.
- Add a test with every behaviour change, and a regression test with every bug fix.

## Adding a policy type or target

1. A builder subclass (pure) and a `forType` case in `IdiraPolicyBuilder`.
2. A `_map_<type>` in `IdiraRequestMapper`.
3. A catalog item in the `IDIRA_CATALOG` spec, and a tile in `IDIRA_PORTAL`.
4. Tests for the payload, mapping and catalog consistency.
5. Docs: `CATALOG_ITEMS.md`, `API_NOTES.md` (with the source of the shape), `TENANT_COMPATIBILITY.md`.

## Reporting what you verified

If you run something live that the docs list as unverified, update the table in `docs/TENANT_COMPATIBILITY.md` (what, which API path, which date) and add an entry to `CHANGELOG.md`.
