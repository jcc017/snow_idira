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
