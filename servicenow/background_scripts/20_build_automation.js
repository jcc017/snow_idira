/**
 * Background Script: build the revocation automation (docs/INSTALL.md step 11)
 *
 *   GENERATED from tools/templates/20_build_automation.template.js by `npm run build`.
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

var IDIRA_BODIES = {
    "ritmRevokeOnCancel": "/**\n * Business Rule: \"Idira - Revoke on RITM cancel\"   (sc_req_item, async, State changes to\n * Closed Incomplete or Closed Skipped)\n *\n * Model: an open RITM == access is live. Cancelling or closing it incomplete (including the\n * self-service End access page) pulls the Idira policy at once. Normal expiry closes the RITM\n * Closed Complete via the sweep, which does NOT trigger this rule.\n *\n * Created by servicenow/background_scripts/20_build_automation.js, which also sets the\n * table, trigger and condition. Edit this file, then run `npm run build`.\n */\n(function executeRule(current, previous /*null when async*/) {\n    var r = new IdiraProvisioner().revokeForRitm(current.getUniqueValue(),\n        'Request ' + current.getValue('number') + ' closed as ' + current.state.getDisplayValue());\n    if (!r.success) gs.error('[Idira] Revoke on cancel failed for ' + current.getValue('number') + ': ' + r.message);\n})(current, previous);\n",
    "userRevokeOnDeactivate": "/**\n * Business Rule: \"Idira - Revoke on user deactivation\"   (sys_user, async, Active changes to false)\n *\n * Offboarding safety net: when a user is deactivated (by hand, or by a provisioning process\n * such as SCIM), every active Idira policy ServiceNow created for them is deleted at once and\n * their open access requests are closed. Without it, access would only end at each policy's\n * end time.\n *\n * Created by servicenow/background_scripts/20_build_automation.js, which also sets the\n * table, trigger and condition. Edit this file, then run `npm run build`.\n */\n(function executeRule(current, previous /*null when async*/) {\n    var r = new IdiraProvisioner().revokeAllForUser(current.getUniqueValue(),\n        'User ' + current.getDisplayValue() + ' was deactivated');\n    if (r.revoked || r.failed) {\n        gs.info('[Idira] Deactivated user ' + current.getDisplayValue() + ': ' + r.revoked + ' policies revoked, ' + r.failed + ' failed');\n    }\n    if (r.failed) {\n        gs.error('[Idira] Could not revoke all policies for deactivated user ' + current.getDisplayValue() + ': ' + r.messages.join('; '));\n    }\n})(current, previous);\n",
    "revokeUiAction": "/**\n * UI Action: \"Revoke Idira Access\"   (sc_req_item form button, server side, limited to the\n * REVOKE_ROLE chosen in 20_build_automation.js — default <scope>.admin)\n *\n * Revokes the policy now and closes the request as Closed Incomplete. Closing the RITM also\n * fires the cancel BR, which is a harmless no-op because the ledger record is no longer active.\n *\n * Created by servicenow/background_scripts/20_build_automation.js, which also sets the\n * table, trigger and condition. Edit this file, then run `npm run build`.\n */\nvar r = new IdiraProvisioner().revokeForRitm(current.getUniqueValue(),\n    'Revoked manually by ' + gs.getUserDisplayName());\n\nif (r.success) {\n    current.setValue('state', 4); // Closed Incomplete\n    current.work_notes = '[Idira] Access revoked by ' + gs.getUserDisplayName();\n    current.update();\n    gs.addInfoMessage('Idira access revoked: ' + r.message);\n} else {\n    gs.addErrorMessage('Idira revoke failed: ' + r.message);\n}\naction.setRedirectURL(current);\n",
    "expirySweep": "/**\n * Scheduled Script Execution: \"Idira - Expiry sweep\"   (every 15 minutes, Idira app scope)\n *\n * Marks grants whose end time has passed as expired, deletes the expired policy in Idira\n * (if <scope>.delete_on_expiry = true) and closes the RITM Closed Complete. Access itself\n * already ended on time — Idira enforces the policy time frame.\n *\n * Created by servicenow/background_scripts/20_build_automation.js, which also sets the\n * table, trigger and condition. Edit this file, then run `npm run build`.\n */\nnew IdiraProvisioner().sweep();\n"
};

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

// =====================================================================================
// Shared builder base — EMBEDDED by `npm run build` from tools/lib/builder_base.js.
// Every generated background script carries an identical copy; edit the source, not this.
// ES5 only (pasted into ServiceNow).
//
//   function MyBuilder(...) { idiraBuilderInit(this, dryRun, 'tag'); ... }
//   MyBuilder.prototype = { run: function () { ... } };
//   idiraBuilder(MyBuilder);   // adds the helpers below unless the prototype defines its own
// =====================================================================================

function idiraBuilderInit(self, dryRun, tag) {
    self.dryRun = !!dryRun;
    self.tag = tag;
    self.log = [];
    self.counts = { created: 0, updated: 0, unchanged: 0, deleted: 0, warnings: 0 };
    self._fake = 0;
    self._badFields = {};
    self._removed = {};
}

var IDIRA_BUILDER_BASE = {
    /** Global scope check: dry runs warn, live runs abort (caller returns the finish() result). */
    requireGlobal: function (why) {
        var scope = String(gs.getCurrentScopeName());
        this.say((this.dryRun ? '*** DRY RUN — nothing will be written ***' : '*** LIVE RUN ***') + '  scope=' + scope);
        if (this.isGlobal(scope)) return null;
        var msg = 'Scope is "' + scope + '". ' + why + ' — set "in scope" to global.';
        if (!this.dryRun) return this.finish('ABORT: ' + msg);
        this.warn(msg);
        return null;
    },

    isGlobal: function (scope) { return scope === 'global' || scope === 'rhino.global'; },

    /**
     * Idira app scope: the explicit setting, else the current scope when run inside an app,
     * else the (single) scope that owns the IdiraProvisioner Script Include.
     */
    resolveScope: function (setting) {
        if (setting) return setting;
        var current = String(gs.getCurrentScopeName());
        if (!this.isGlobal(current)) return current;
        var si = new GlideRecord('sys_script_include');
        si.addQuery('name', 'IdiraProvisioner');
        si.query();
        var found = [];
        while (si.next()) {
            var app = new GlideRecord('sys_scope');
            if (app.get(si.getValue('sys_scope')) && found.indexOf(app.getValue('scope')) < 0) found.push(app.getValue('scope'));
        }
        if (found.length === 1) { this.say('Idira app scope: ' + found[0]); return found[0]; }
        if (found.length > 1) this.warn('IdiraProvisioner exists in several apps (' + found.join(', ') + ') — set TARGET_SCOPE.');
        return '';
    },

    /**
     * Ledger table: explicit setting, else property <scope>.ledger_table, else <scope>_policy.
     * Returns { table, ok } — ok = the table exists.
     */
    resolveLedger: function (scope, setting) {
        var table = setting || String(gs.getProperty(scope + '.ledger_table', '') || (scope + '_policy'));
        var ok = new GlideRecord(table).isValid();
        if (ok) this.say('ledger table: ' + table);
        return { table: table, ok: ok };
    },

    upsert: function (table, key, fields, label) {
        label = label || this.describe(table, key);
        var gr = new GlideRecord(table);
        var keyIsFake = false;
        for (var f in key) {
            if (!key.hasOwnProperty(f)) continue;
            if (this.isFake(key[f])) keyIsFake = true;
            gr.addQuery(f, key[f]);
        }
        gr.setLimit(1);
        gr.query();
        if (!keyIsFake && gr.next()) {
            var changed = this.apply(gr, fields, true, this.dryRun);
            if (!changed.length) { this.counts.unchanged++; return gr.getUniqueValue(); }
            this.say('update ' + label + '  [' + changed.join(', ') + ']');
            this.counts.updated++;
            if (!this.dryRun) gr.update();
            return gr.getUniqueValue();
        }
        var all = {};
        for (var a in key) if (key.hasOwnProperty(a)) all[a] = key[a];
        for (var b in fields) if (fields.hasOwnProperty(b)) all[b] = fields[b];
        return this.insert(table, all, label);
    },

    insert: function (table, fields, label) {
        this.say('create ' + (label || table));
        this.counts.created++;
        var gr = new GlideRecord(table);
        gr.initialize();
        this.apply(gr, fields, false, this.dryRun); // dry run: only checks the fields exist
        if (this.dryRun) return 'DRYRUN-' + table + '-' + (++this._fake);
        var id = gr.insert();
        if (!id) this.warn('Insert failed on ' + table + (label ? ' (' + label + ')' : '') + ': ' + gr.getLastErrorMessage());
        return id;
    },

    apply: function (gr, fields, compare, validateOnly) {
        var changed = [];
        for (var f in fields) {
            if (!fields.hasOwnProperty(f)) continue;
            if (!gr.isValidField(f)) {
                var k = gr.getTableName() + '.' + f;
                if (!this._badFields[k]) { this._badFields[k] = true; this.warn('Field ' + k + ' does not exist on this instance — skipped'); }
                continue;
            }
            var val = fields[f];
            var str = (typeof val === 'boolean') ? (val ? '1' : '0') : String(val === null || val === undefined ? '' : val);
            if (compare) {
                var cur = String(gr.getValue(f) || '');
                if (typeof val === 'boolean') cur = (cur === '1' || cur === 'true') ? '1' : '0';
                if (cur === str) continue;
                changed.push(f);
            }
            if (!validateOnly) gr.setValue(f, typeof val === 'boolean' ? val : str);
        }
        return changed;
    },

    /** Delete a record already loaded in gr. */
    removeRecord: function (gr, label) {
        this._removed[gr.getUniqueValue()] = true;
        this.say('delete ' + label);
        this.counts.deleted++;
        if (!this.dryRun) gr.deleteRecord();
    },

    /** Delete a record by sys_id. */
    remove: function (table, id) {
        this._removed[id] = true;
        this.counts.deleted++;
        this.say('delete ' + table + ' ' + id);
        if (this.dryRun) return;
        var gr = new GlideRecord(table);
        if (gr.get(id)) gr.deleteRecord();
    },

    /** True when every child of parentId (in table, via parentField) is gone or marked removed. */
    childless: function (table, parentField, parentId) {
        var gr = new GlideRecord(table);
        gr.addQuery(parentField, parentId);
        gr.query();
        while (gr.next()) if (!this._removed[gr.getUniqueValue()]) return false;
        return true;
    },

    isFake: function (id) { return String(id || '').indexOf('DRYRUN-') === 0; },

    describe: function (table, key) {
        var parts = [];
        for (var f in key) {
            if (key.hasOwnProperty(f) && f !== 'order' && !/^[0-9a-f]{32}$/.test(String(key[f])) && !this.isFake(key[f])) parts.push(key[f]);
        }
        return table + (parts.length ? ' "' + parts.join(' / ') + '"' : '');
    },

    say: function (msg) { this.log.push(msg); },
    warn: function (msg) { this.counts.warnings++; this.log.push('WARNING: ' + msg); },

    finish: function (msg) {
        var c = this.counts;
        this.say(msg + '  created=' + c.created + ' updated=' + c.updated + ' unchanged=' + c.unchanged +
            ' deleted=' + c.deleted + ' warnings=' + c.warnings);
        gs.info('[Idira ' + this.tag + ']\n' + this.log.join('\n'));
        return c;
    }
};

function idiraBuilder(Ctor) {
    for (var k in IDIRA_BUILDER_BASE) {
        if (IDIRA_BUILDER_BASE.hasOwnProperty(k) && !Ctor.prototype.hasOwnProperty(k)) Ctor.prototype[k] = IDIRA_BUILDER_BASE[k];
    }
    return Ctor;
}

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
