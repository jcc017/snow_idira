/**
 * Background Script: build the revocation automation (docs/INSTALL.md step 11)
 *
 *   ##GENERATED## from tools/templates/20_build_automation.template.js by `npm run build`.
 *   Do not edit the generated copy (servicenow/background_scripts/20_build_automation.js);
 *   edit the template or the source files below and rebuild.
 *
 * Creates (or updates), owned by the Idira app:
 *   - Business Rule  "Idira - Revoke on RITM cancel"          (sc_req_item, async)
 *   - Business Rule  "Idira - Revoke on user deactivation"    (sys_user, async)
 *   - UI Action      "Revoke Idira Access"                     (sc_req_item form button)
 *   - Scheduled Job  "Idira - Expiry sweep"                    (every 15 minutes)
 * Script bodies are embedded from:
 *   servicenow/business_rules/ritm_revoke_on_cancel.js
 *   servicenow/business_rules/user_revoke_on_deactivate.js
 *   servicenow/ui_actions/revoke_idira_access.js
 *   servicenow/scheduled_jobs/idira_expiry_sweep.js
 *
 * Run in: System Definition > Scripts - Background with "in scope" = global.
 *         Scoped apps are refused writes to sys_script / sys_ui_action / sysauto_script, so
 *         the script runs from global and ASSIGNS each record to the Idira app (sys_scope +
 *         sys_package). The records then belong to — and execute in — the app scope, so their
 *         code can call IdiraProvisioner directly. DRY_RUN first, then live. Idempotent.
 *         (Running inside the app scope also works on instances that allow those writes.)
 *
 * Step 10 (the Flow Designer flow + custom actions) is NOT scripted — build it by hand.
 */
var DRY_RUN = true;

// Role allowed to use the "Revoke Idira Access" button. Blank = "<scope>.admin" if that role
// exists, otherwise "admin".
var REVOKE_ROLE = '';

// Idira app scope that will own the records. Blank = auto-detect from the scope that owns
// the IdiraProvisioner Script Include (or the current scope, when run inside the app).
var TARGET_SCOPE = '';

var IDIRA_BODIES = __BODIES__;

function idiraAutomationSpec(scope, revokeRole) {
    return [
        {
            table: 'sys_script',
            key: { collection: 'sc_req_item', name: 'Idira - Revoke on RITM cancel' },
            fields: {
                when: 'async', action_insert: false, action_update: true, action_delete: false, action_query: false,
                advanced: true, active: true, order: 100,
                filter_condition: 'stateCHANGESTO4^ORstateCHANGESTO7^EQ', // Closed Incomplete OR Closed Skipped
                condition: '',
                description: 'Revokes the Idira policy when its request is cancelled or closed incomplete. Built by 20_build_automation.js.',
                script: IDIRA_BODIES.ritmRevokeOnCancel
            }
        },
        {
            table: 'sys_script',
            key: { collection: 'sys_user', name: 'Idira - Revoke on user deactivation' },
            fields: {
                when: 'async', action_insert: false, action_update: true, action_delete: false, action_query: false,
                advanced: true, active: true, order: 100,
                filter_condition: 'activeCHANGESTOfalse^EQ',
                condition: '',
                description: 'Revokes all of a user\'s active Idira policies when the user is deactivated (e.g. by SCIM). Built by 20_build_automation.js.',
                script: IDIRA_BODIES.userRevokeOnDeactivate
            }
        },
        {
            table: 'sys_ui_action',
            key: { table: 'sc_req_item', action_name: 'idira_revoke_access' },
            fields: {
                name: 'Revoke Idira Access',
                form_button: true, form_context_menu: false, list_button: false, client: false,
                show_insert: false, show_update: true, active: true, order: 900,
                hint: 'Delete the Idira policy for this request now and close it',
                condition: "current.active == true && gs.hasRole('" + revokeRole + "') && String(current.variables.idira_policy_type || '') != ''",
                comments: 'Built by 20_build_automation.js.',
                script: IDIRA_BODIES.revokeUiAction
            }
        },
        {
            table: 'sysauto_script',
            key: { name: 'Idira - Expiry sweep' },
            fields: {
                run_type: 'periodically',
                run_period: '1970-01-01 00:15:00', // glide_duration: 15 minutes
                active: true,
                script: IDIRA_BODIES.expirySweep
            }
        }
    ];
}

// Field used to prove each table accepts writes from this scope before anything is saved.
var IDIRA_PROBE_FIELD = { sys_script: 'name', sys_ui_action: 'name', sysauto_script: 'name' };

// =====================================================================================

__BUILDER_BASE__

function IdiraAutomationBuilder(dryRun, revokeRole, targetScope) {
    idiraBuilderInit(this, dryRun, 'automation');
    this.revokeRoleSetting = revokeRole;
    this.targetScopeSetting = targetScope;
}

IdiraAutomationBuilder.prototype = {
    run: function () {
        var current = String(gs.getCurrentScopeName());
        var inGlobal = (current === 'global' || current === 'rhino.global');
        this.say((this.dryRun ? '*** DRY RUN — nothing will be written ***' : '*** LIVE RUN ***') + '  scope=' + current);

        var scope = this.resolveScope(this.targetScopeSetting);
        if (!scope) {
            return this.finish('ABORT: could not determine the Idira app scope. Set TARGET_SCOPE (e.g. x_1234567_idira) at the top of the script.');
        }
        if (!inGlobal && current !== scope) {
            return this.finish('ABORT: running in scope "' + current + '" but the target is "' + scope + '". Run in global (recommended) or in ' + scope + '.');
        }
        // When run from global, records are explicitly assigned to the app.
        var owner = {};
        if (inGlobal) {
            var app = new GlideRecord('sys_scope');
            if (!app.get('scope', scope)) return this.finish('ABORT: application with scope ' + scope + ' not found.');
            owner = { sys_scope: app.getUniqueValue(), sys_package: app.getUniqueValue() };
            this.say('target app: ' + app.getValue('name') + ' (' + scope + ') — records will be assigned to it');
        }

        var ledger = String(gs.getProperty(scope + '.ledger_table', '') || (scope + '_policy'));
        if (!new GlideRecord(ledger).isValid()) {
            return this.finish('ABORT: ledger table ' + ledger + ' not found. Find the real name of the "Idira Policy" table ' +
                '(sys_db_object list, name starts with ' + scope + ') and set system property ' + scope +
                '.ledger_table to it.');
        }
        this.say('ledger table: ' + ledger);
        if (!new GlideRecord('sys_script_include').get('api_name', scope + '.IdiraProvisioner')) {
            this.warn('Script Include ' + scope + '.IdiraProvisioner not found — the rules below will fail until it exists (docs/INSTALL.md step 7).');
        }

        var refused = this.probeWrites();
        if (refused.length) {
            return this.finish('ABORT: scope "' + current + '" cannot write to ' + refused.join(', ') +
                '. Nothing was saved.' + (inGlobal ? ' Create the step 11 records by hand (docs/INSTALL.md step 11 table).'
                                                   : ' Set "in scope" to global and run again.'));
        }

        var role = this.resolveRole(scope);
        var spec = idiraAutomationSpec(scope, role);
        for (var i = 0; i < spec.length; i++) {
            var fields = spec[i].fields;
            for (var o in owner) if (owner.hasOwnProperty(o)) fields[o] = owner[o];
            var id = this.upsert(spec[i].table, spec[i].key, fields);
            if (!this.dryRun && id && !this.isFake(id)) this.checkOwnership(spec[i].table, id, scope);
        }
        return this.finish('Done.');
    },

    /** setValue on an unsaved record and read it back: refused cross-scope writes don't stick. */
    probeWrites: function () {
        var refused = [];
        for (var t in IDIRA_PROBE_FIELD) {
            if (!IDIRA_PROBE_FIELD.hasOwnProperty(t)) continue;
            var gr = new GlideRecord(t);
            gr.initialize();
            gr.setValue(IDIRA_PROBE_FIELD[t], 'idira_write_probe');
            if (String(gr.getValue(IDIRA_PROBE_FIELD[t])) !== 'idira_write_probe') refused.push(t);
        }
        return refused;
    },

    resolveRole: function (scope) {
        if (this.revokeRoleSetting) return this.revokeRoleSetting;
        var appRole = scope + '.admin';
        if (new GlideRecord('sys_user_role').get('name', appRole)) return appRole;
        this.warn('Role ' + appRole + ' does not exist — the Revoke button will be limited to "admin". Set REVOKE_ROLE to change.');
        return 'admin';
    },

    checkOwnership: function (table, id, scope) {
        var gr = new GlideRecord(table);
        if (!gr.get(id) || !gr.isValidField('sys_scope')) return;
        var app = new GlideRecord('sys_scope');
        if (app.get(gr.getValue('sys_scope')) && app.getValue('scope') !== scope) {
            this.warn(table + ' record "' + (gr.getValue('name') || id) + '" ended up in application "' +
                app.getValue('scope') + '", not ' + scope + '. Its code will not find IdiraProvisioner — tell the maintainer.');
        }
    }

};

idiraBuilder(IdiraAutomationBuilder);

if (typeof GlideRecord !== 'undefined') {
    new IdiraAutomationBuilder(DRY_RUN, REVOKE_ROLE, TARGET_SCOPE).run();
}
