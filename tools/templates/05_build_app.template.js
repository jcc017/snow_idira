/**
 * Background Script: build the Idira app's records (docs/INSTALL.md steps 4, 5 and 7)
 *
 *   ##GENERATED## from tools/templates/05_build_app.template.js by `npm run build`.
 *   Do not edit the generated copy (servicenow/background_scripts/05_build_app.js);
 *   edit the template or the Script Include sources and rebuild.
 *
 * Prerequisite: the scoped application exists (step 3, Studio). Note its scope.
 *
 * Creates (or updates), owned by the Idira app:
 *   - Role           <scope>.admin                     (if Studio didn't create it)
 *   - Table          <scope>_policy "Idira Policy"     (the ledger) + 13 columns + choices
 *   - Related list   "Idira Policy -> Request item" on the Requested Item form (global record)
 *   - Properties     <scope>.<key> from IDIRA_PROPERTIES below (blank values are skipped)
 *   - Script Includes every file in servicenow/script_includes/, embedded at build time
 *
 * NOT done here:
 *   - Step 6 (OAuth credential): the client secret must be typed into a form — a secret in a
 *     background script would be kept in the instance's script execution history.
 *   - Step 8 (smoke test): run servicenow/diagnostics/test_connection.js afterwards.
 *
 * Run in: System Definition > Scripts - Background with "in scope" = global (ServiceNow refuses
 *         scoped writes to sys_db_object / sys_dictionary). Records are ASSIGNED to the app
 *         (sys_scope + sys_package). DRY_RUN first, then live. Idempotent: re-run after pulling
 *         a new version of the repo to update changed Script Includes.
 */
var DRY_RUN = true;

// Scope of the app created in Studio, e.g. x_1234567_idira. Blank = auto-detect from the app
// that owns IdiraProvisioner (only works on a re-run).
var TARGET_SCOPE = '';

// Ledger table name. Blank = <scope>_policy (recommended). Anything else also sets the
// <scope>.ledger_table property.
var LEDGER_TABLE = '';

// System properties (suffix -> value). Blank = not created (the code's default applies).
// See docs/CONFIGURATION.md. Existing properties are never overwritten unless
// OVERWRITE_PROPERTIES = true — so a later "dry_run = false" survives a re-run.
var IDIRA_PROPERTIES = {
    'subdomain': '',                // Idira tenant name: <name>.cyberark.cloud
    'identity_url': '',             // https://<identity-tenant>.id.cyberark.cloud
    'auth_mode': 'oauth_registry',  // oauth_registry | credential (step 6)
    'oauth_profile_name': 'Idira',  // Application Registry name (step 6)
    'dry_run': 'true',              // leave true until the end-to-end test passes
    'vm_api': '',                   // uap | sia
    'db_api': '',                   // uap | sia
    'user_identity_field': '',      // sys_user field = Idira username (default email)
    'vm_default_ssh_username': '',
    'vm_default_network_id': '',    // SIA network UUID for the Connect links
    'entra_role_map': '',           // JSON {"Role name": "<role id>"}
    'azure_role_map': '',           // JSON {"Role name": "<role definition id>"}
    'aws_role_map': ''              // JSON {"Friendly name": "RoleName | path/RoleName | ARN"}
};
var OVERWRITE_PROPERTIES = false;

var IDIRA_SCRIPT_INCLUDES = __SCRIPT_INCLUDES__;

/** Ledger columns (docs/INSTALL.md step 4). */
var IDIRA_LEDGER_COLUMNS = [
    { element: 'request_item', label: 'Request item', type: 'reference', reference: 'sc_req_item' },
    { element: 'requested_for', label: 'Requested for', type: 'reference', reference: 'sys_user' },
    { element: 'policy_type', label: 'Policy type', type: 'string', length: 40,
      choices: [['vm', 'VM'], ['db', 'DB'], ['cloud', 'Cloud console']] },
    { element: 'policy_name', label: 'Policy name', type: 'string', length: 200, display: true },
    { element: 'policy_id', label: 'Policy ID', type: 'string', length: 100 },
    { element: 'state', label: 'State', type: 'string', length: 40,
      choices: [['pending', 'Pending'], ['dry_run', 'Dry run'], ['active', 'Active'],
                ['revoked', 'Revoked'], ['expired', 'Expired'], ['failed', 'Failed']] },
    { element: 'valid_from', label: 'Valid from', type: 'glide_date_time' },
    { element: 'valid_to', label: 'Valid to', type: 'glide_date_time' },
    { element: 'revoked_at', label: 'Revoked at', type: 'glide_date_time' },
    { element: 'attempts', label: 'Attempts', type: 'integer' },
    { element: 'request_payload', label: 'Request payload', type: 'string', length: 65000 },
    { element: 'last_response', label: 'Last response', type: 'string', length: 65000 },
    { element: 'last_error', label: 'Last error', type: 'string', length: 4000 }
];

// =====================================================================================

__BUILDER_BASE__

function IdiraAppBuilder(dryRun, targetScope, ledgerTable, props, overwrite) {
    idiraBuilderInit(this, dryRun, 'app');
    this.targetScopeSetting = targetScope;
    this.ledgerSetting = ledgerTable;
    this.props = props || {};
    this.overwrite = !!overwrite;
}

IdiraAppBuilder.prototype = {
    run: function () {
        var abort = this.requireGlobal('Tables, columns and app records can only be written from global');
        if (abort) return abort;

        var scope = this.resolveScope(this.targetScopeSetting);
        if (!scope) {
            return this.finish('ABORT: set TARGET_SCOPE at the top of the script to the scope of the app you ' +
                'created in Studio (e.g. x_1234567_idira).');
        }
        var app = new GlideRecord('sys_scope');
        if (!app.get('scope', scope)) {
            return this.finish('ABORT: application with scope ' + scope + ' not found. Create it in Studio first (step 3).');
        }
        var owner = { sys_scope: app.getUniqueValue(), sys_package: app.getUniqueValue() };
        this.say('target app: ' + app.getValue('name') + ' (' + scope + ') — records will be assigned to it');

        var roleId = this.buildRole(scope, owner);
        var table = this.ledgerSetting || (scope + '_policy');
        if (table.indexOf(scope + '_') !== 0) {
            return this.finish('ABORT: LEDGER_TABLE "' + table + '" must start with "' + scope + '_".');
        }
        var tableOk = this.buildTable(scope, table, roleId, owner);
        if (tableOk) {
            this.buildColumns(table, owner);
            this.buildRelatedList(table);
        }
        var props = this.copy(this.props);
        if (this.ledgerSetting && this.ledgerSetting !== scope + '_policy') props.ledger_table = this.ledgerSetting;
        this.buildProperties(scope, props, owner);
        this.buildScriptIncludes(scope, owner);

        this.say('');
        this.say('Next: step 6 (OAuth credential — type the client secret on the form), then step 8 ' +
            '(servicenow/diagnostics/test_connection.js in scope ' + scope + ').');
        return this.finish('Done.');
    },

    buildRole: function (scope, owner) {
        var name = scope + '.admin';
        var existing = new GlideRecord('sys_user_role');
        if (existing.get('name', name)) { this.counts.unchanged++; return existing.getUniqueValue(); } // Studio made it
        return this.insert('sys_user_role', this.owned(owner, {
            name: name, description: 'Administers the Idira app and reads its ledger. Built by 05_build_app.js.'
        }), 'role ' + name);
    },

    buildTable: function (scope, table, roleId, owner) {
        var existing = new GlideRecord('sys_db_object');
        var isNew = !existing.get('name', table);
        var fields = this.owned(owner, {
            label: 'Idira Policy',
            // Application Access: other scopes may read (the End access page reads the ledger from global).
            access: 'public', read_access: true, create_access: false, update_access: false, delete_access: false
        });
        if (isNew) {
            // Only on insert: ask ServiceNow to generate ACLs for the app role, as the table form does.
            fields.user_role = roleId;
            fields.create_access_controls = true;
        }
        this.upsert('sys_db_object', { name: table }, fields, 'table ' + table);
        if (this.dryRun) return true;
        if (!new GlideRecord(table).isValid()) {
            this.warn('Table ' + table + ' was not created — columns skipped. Create it in Studio (step 4) and re-run.');
            return false;
        }
        if (isNew) {
            var acl = new GlideRecord('sys_security_acl');
            acl.addQuery('name', table);
            acl.setLimit(1);
            acl.query();
            if (!acl.next()) {
                this.warn('No ACLs were generated for ' + table + '. Admins and the integration still work; to let ' +
                    scope + '.admin users see it without admin, add read ACLs for that role (or recreate the table in Studio).');
            }
        }
        return true;
    },

    buildColumns: function (table, owner) {
        for (var i = 0; i < IDIRA_LEDGER_COLUMNS.length; i++) {
            var c = IDIRA_LEDGER_COLUMNS[i];
            var f = this.owned(owner, { column_label: c.label, internal_type: c.type, active: true });
            if (c.reference) f.reference = c.reference;
            if (c.length) f.max_length = c.length;
            if (c.choices) f.choice = 1; // drop-down with --None--
            if (c.display) f.display = true;
            this.upsert('sys_dictionary', { name: table, element: c.element }, f, 'column ' + table + '.' + c.element);
            for (var j = 0; c.choices && j < c.choices.length; j++) {
                this.upsert('sys_choice',
                    { name: table, element: c.element, value: c.choices[j][0], language: 'en' },
                    // No owner: choices belong to their column (sys_choice has no sys_scope on some releases).
                    { label: c.choices[j][1], sequence: (j + 1) * 10, inactive: false },
                    'choice ' + c.element + '=' + c.choices[j][0]);
            }
        }
    },

    /**
     * Adds "<table>.request_item" to the Requested Item form's default-view related lists.
     * sc_req_item is a global table, so this record stays in global (no owner).
     */
    buildRelatedList: function (table) {
        var entry = table + '.request_item';
        var list = new GlideRecord('sys_ui_related_list');
        list.addQuery('name', 'sc_req_item');
        list.addQuery('view', 'Default view');
        list.setLimit(1);
        list.query();
        if (!list.next()) {
            this.warn('No related-list layout found for the Requested Item default view — add "Idira Policy -> ' +
                'Request item" by hand (docs/INSTALL.md step 4, "Show the ledger on the RITM form").');
            return;
        }
        var listId = list.getUniqueValue();
        var found = new GlideRecord('sys_ui_related_list_entry');
        found.addQuery('list_id', listId);
        found.addQuery('related_list', entry);
        found.setLimit(1);
        found.query();
        if (found.next()) { this.counts.unchanged++; return; }
        var pos = 0;
        var all = new GlideRecord('sys_ui_related_list_entry');
        all.addQuery('list_id', listId);
        all.query();
        while (all.next()) pos = Math.max(pos, parseInt(all.getValue('position'), 10) + 1 || 0);
        this.insert('sys_ui_related_list_entry', { list_id: listId, related_list: entry, position: pos },
            'related list ' + entry + ' on the Requested Item form');
    },

    buildProperties: function (scope, props, owner) {
        for (var key in props) {
            if (!props.hasOwnProperty(key)) continue;
            var value = String(props[key] === null || props[key] === undefined ? '' : props[key]).trim();
            if (!value) continue;
            if (/_map$/.test(key)) {
                try { JSON.parse(value); } catch (e) { this.warn('Property ' + key + ' is not valid JSON — skipped'); continue; }
            }
            var name = scope + '.' + key;
            var gr = new GlideRecord('sys_properties');
            if (gr.get('name', name) && !this.overwrite) {
                if (String(gr.getValue('value') || '') !== value) {
                    this.say('keep ' + name + ' (already set to a different value; OVERWRITE_PROPERTIES = true replaces it)');
                }
                this.counts.unchanged++;
                continue;
            }
            this.upsert('sys_properties', { name: name }, this.owned(owner, {
                value: value,
                type: key === 'dry_run' ? 'boolean' : 'string',
                description: 'Idira integration — see docs/CONFIGURATION.md. Built by 05_build_app.js.'
            }), 'property ' + name);
        }
    },

    buildScriptIncludes: function (scope, owner) {
        for (var name in IDIRA_SCRIPT_INCLUDES) {
            if (!IDIRA_SCRIPT_INCLUDES.hasOwnProperty(name)) continue;
            this.upsert('sys_script_include', { api_name: scope + '.' + name }, this.owned(owner, {
                name: name,
                script: IDIRA_SCRIPT_INCLUDES[name],
                access: 'package_private', // "This application scope only"
                client_callable: false,
                active: true,
                description: 'Idira integration. Built by 05_build_app.js from servicenow/script_includes/' + name + '.js.'
            }), 'Script Include ' + scope + '.' + name);
        }
    },

    owned: function (owner, fields) {
        var out = this.copy(fields);
        for (var o in owner) if (owner.hasOwnProperty(o)) out[o] = owner[o];
        return out;
    },

    copy: function (obj) {
        var out = {};
        for (var k in obj) if (obj.hasOwnProperty(k)) out[k] = obj[k];
        return out;
    }
};

idiraBuilder(IdiraAppBuilder);

if (typeof GlideRecord !== 'undefined') {
    new IdiraAppBuilder(DRY_RUN, TARGET_SCOPE, LEDGER_TABLE, IDIRA_PROPERTIES, OVERWRITE_PROPERTIES).run();
}
