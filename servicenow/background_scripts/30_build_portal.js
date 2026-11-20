/**
 * Background Script: build the Service Portal pages
 *
 *   GENERATED from tools/templates/30_build_portal.template.js by `npm run build`.
 *   Edit the template, then rebuild.
 *
 * Creates (or updates) in Global:
 *   - "Privileged Access" landing page  /sp?id=idira_access      (widget idira-access-tiles)
 *       one icon tile per catalog item the signed-in user may order, plus
 *       "View my requests" and "End access" links
 *   - "End access" page                  /sp?id=idira_end_access  (widget idira-end-access)
 *       lists the signed-in user's live Idira grants (ledger state = active, RITM open) with an
 *       "End access now" button. Both pages also work under Employee Center (/esc?id=...).
 *
 * End access: the widget only closes the user's own RITM as Closed Incomplete. The async BR
 * "Idira - Revoke on RITM cancel" (20_build_automation.js) then calls revokeForRitm(), so the
 * global widget never calls scoped code. Widget server scripts bypass ACLs, so the server
 * script checks that the ledger row is active and requested_for = the signed-in user before
 * closing anything. Needs the ledger table readable from global (table > Application Access >
 * "Can read", the default for new tables).
 *
 * Re-runs are safe: each page's layout is found through its widget instance (ServiceNow renames
 * containers on insert, so names can't be used). Extra copies of a widget on its page are
 * removed, keeping the oldest.
 *
 * Run in: System Definition > Scripts - Background, "in scope" = global (portal tables refuse
 * writes from scoped apps). DRY_RUN first, then live.
 */
var DRY_RUN = true;

// Build the End access page (needs the Idira app's ledger table). false = landing page only,
// and the landing page hides its "End access" link.
var BUILD_END_ACCESS = true;
// Idira app scope. Blank = auto-detect from the scope that owns IdiraProvisioner.
var TARGET_SCOPE = '';
// Ledger table. Blank = system property <scope>.ledger_table, else "<scope>_policy".
var LEDGER_TABLE = '';

var IDIRA_PORTAL = {
    landing: {
        pageId: 'idira_access',
        pageTitle: 'Privileged Access',
        pageDescription: 'Request just-in-time privileged access through CyberArk Idira',
        widgetId: 'idira-access-tiles',
        widgetName: 'Idira Access Tiles',
        widgetDescription: 'Icon tiles for the CyberArk Idira access request catalog items',
        // Widget instance options (editable later on the instance record or via the page designer).
        options: {
            title: 'Privileged Access',
            subtitle: 'Request time-limited privileged access. Approved requests are enforced by CyberArk Idira.',
            // Tile order + icon (Font Awesome 4) + accent colour per catalog item name.
            // Item names must match the catalog spec in 10_build_catalog.js (checked by npm test).
            tiles: [
                { item: 'SIA VM Access', icon: 'fa-server', color: '#0b5cad' },
                { item: 'SIA DB Access', icon: 'fa-database', color: '#2e7d32' },
                { item: 'Cloud Console Access', icon: 'fa-cloud', color: '#6a1b9a' }
            ],
            requests_page: 'requests', // OOTB "My Requests" portal page
            end_access_page: 'idira_end_access' // blank hides the link
        }
    },
    endAccess: {
        pageId: 'idira_end_access',
        pageTitle: 'End access',
        pageDescription: 'End your CyberArk Idira privileged access before it expires',
        widgetId: 'idira-end-access',
        widgetName: 'Idira End Access',
        widgetDescription: 'Self-service early end of CyberArk Idira access (closes the RITM; the revoke BR deletes the policy)',
        // ledger_table is added at run time.
        options: {
            title: 'End access',
            subtitle: 'Finished early? End your privileged access now. It is removed from CyberArk Idira within a minute.',
            request_page: 'idira_access',
            icons: { vm: 'fa-server', db: 'fa-database', cloud: 'fa-cloud' }
        }
    }
};

// ------------------------------------------------------------------ widget sources

var LANDING_WIDGET_TEMPLATE = [
    '<div class="idira-access">',
    '  <h2 class="idira-title">{{::c.data.title}}</h2>',
    '  <p class="idira-subtitle text-muted">{{::c.data.subtitle}}</p>',
    '  <div class="row">',
    '    <div class="col-xs-12 col-sm-6 col-md-4" ng-repeat="t in c.data.tiles">',
    '      <a class="idira-tile panel panel-default" ng-href="?id=sc_cat_item&sys_id={{::t.sys_id}}"',
    '         aria-label="{{::t.name}}">',
    '        <div class="panel-body">',
    '          <span class="idira-icon" ng-style="{\'background-color\': t.color}">',
    '            <i class="fa {{::t.icon}} fa-2x" aria-hidden="true"></i>',
    '          </span>',
    '          <h3 class="idira-name">{{::t.name}}</h3>',
    '          <p class="idira-desc text-muted">{{::t.short_description}}</p>',
    '        </div>',
    '      </a>',
    '    </div>',
    '  </div>',
    '  <p ng-if="!c.data.tiles.length" class="text-muted">No access request types are currently available to you.</p>',
    '  <p class="idira-requests"><a ng-href="?id={{::c.data.requests_page}}">',
    '    <i class="fa fa-list-alt" aria-hidden="true"></i> View my requests</a>',
    '    <span ng-if="::c.data.end_access_page"> &middot; <a ng-href="?id={{::c.data.end_access_page}}">',
    '    <i class="fa fa-power-off" aria-hidden="true"></i> End access</a></span></p>',
    '</div>'
].join('\n');

var LANDING_WIDGET_CSS = [
    '.idira-access { padding: 24px 0; }',
    '.idira-title { margin-top: 0; }',
    '.idira-subtitle { margin-bottom: 24px; }',
    '.idira-tile { display: block; min-height: 190px; color: inherit; text-decoration: none; transition: box-shadow .15s, transform .15s; }',
    '.idira-tile:hover, .idira-tile:focus { box-shadow: 0 4px 14px rgba(0,0,0,.15); transform: translateY(-2px); text-decoration: none; color: inherit; }',
    '.idira-icon { display: inline-flex; align-items: center; justify-content: center; width: 56px; height: 56px; border-radius: 12px; color: #fff; }',
    '.idira-name { font-size: 18px; margin: 14px 0 6px; }',
    '.idira-desc { margin: 0; }',
    '.idira-requests { margin-top: 8px; }'
].join('\n');

var LANDING_WIDGET_CLIENT = 'api.controller = function () {\n    var c = this;\n};';

// Runs as the signed-in user: only items they may order are shown.
var LANDING_WIDGET_SERVER = [
    '(function () {',
    '    data.title = options.title || "Privileged Access";',
    '    data.subtitle = options.subtitle || "";',
    '    data.requests_page = options.requests_page || "requests";',
    '    data.end_access_page = options.end_access_page || "";',
    '    data.tiles = [];',
    '    var tiles = [];',
    '    try { tiles = typeof options.tiles === "string" ? JSON.parse(options.tiles) : (options.tiles || []); } catch (e) { tiles = []; }',
    '    for (var i = 0; i < tiles.length; i++) {',
    '        var gr = new GlideRecord("sc_cat_item");',
    '        gr.addActiveQuery();',
    '        gr.addQuery("name", tiles[i].item);',
    '        gr.setLimit(1);',
    '        gr.query();',
    '        if (!gr.next()) continue;',
    '        var allowed = true;',
    '        try { allowed = GlideappCatalogItem.get(gr.getUniqueValue()).canView(); } catch (e) { allowed = gr.canRead(); }',
    '        if (!allowed) continue;',
    '        data.tiles.push({',
    '            sys_id: gr.getUniqueValue(),',
    '            name: gr.getDisplayValue("name"),',
    '            short_description: gr.getDisplayValue("short_description"),',
    '            icon: tiles[i].icon || "fa-key",',
    '            color: tiles[i].color || "#0b5cad"',
    '        });',
    '    }',
    '})();'
].join('\n');

var LANDING_WIDGET_OPTION_SCHEMA = JSON.stringify([
    { name: 'title', label: 'Title', type: 'string', default_value: 'Privileged Access' },
    { name: 'subtitle', label: 'Subtitle', type: 'string' },
    { name: 'tiles', label: 'Tiles (JSON: [{item, icon, color}])', type: 'string' },
    { name: 'requests_page', label: 'My requests page id', type: 'string', default_value: 'requests' },
    { name: 'end_access_page', label: 'End access page id (blank = hide link)', type: 'string', default_value: 'idira_end_access' }
]);

var END_ACCESS_WIDGET_TEMPLATE = [
    '<div class="idira-end">',
    '  <h2 class="idira-title">{{::c.data.title}}</h2>',
    '  <p class="idira-subtitle text-muted">{{::c.data.subtitle}}</p>',
    '  <div ng-if="c.data.result" class="alert" role="status"',
    '       ng-class="c.data.result.ok ? \'alert-success\' : \'alert-danger\'">{{c.data.result.message}}</div>',
    '  <div ng-if="c.data.error" class="alert alert-danger" role="alert">{{c.data.error}}</div>',
    '  <div class="panel panel-default idira-grant" ng-repeat="g in c.data.items track by g.ritm">',
    '    <div class="panel-body">',
    '      <span class="idira-icon"><i class="fa {{g.icon}} fa-lg" aria-hidden="true"></i></span>',
    '      <div class="idira-grant-text">',
    '        <h3 class="idira-name">{{g.item}} <small>{{g.number}}</small></h3>',
    '        <p class="text-muted">{{g.policy_name}}<br>Valid until {{g.valid_to}}</p>',
    '      </div>',
    '      <button type="button" class="btn btn-danger idira-end-btn" ng-click="c.end(g)"',
    '              ng-disabled="c.busy" aria-label="End access for {{g.number}}">',
    '        <i class="fa" ng-class="c.busy === g.ritm ? \'fa-spinner fa-spin\' : \'fa-power-off\'" aria-hidden="true"></i>',
    '        End access now</button>',
    '    </div>',
    '  </div>',
    '  <p ng-if="!c.data.items.length && !c.data.error" class="text-muted">You have no active privileged access.</p>',
    '  <p class="idira-back"><a ng-href="?id={{::c.data.request_page}}">',
    '    <i class="fa fa-arrow-left" aria-hidden="true"></i> Request access</a></p>',
    '</div>'
].join('\n');

var END_ACCESS_WIDGET_CSS = [
    '.idira-end { padding: 24px 0; }',
    '.idira-title { margin-top: 0; }',
    '.idira-subtitle { margin-bottom: 24px; }',
    '.idira-grant .panel-body { display: flex; align-items: center; gap: 16px; }',
    '.idira-icon { display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 10px; background: #0b5cad; color: #fff; flex: none; }',
    '.idira-grant-text { flex: 1; min-width: 0; }',
    '.idira-name { font-size: 17px; margin: 0 0 4px; }',
    '.idira-grant-text p { margin: 0; }',
    '.idira-end-btn { flex: none; }',
    '.idira-back { margin-top: 8px; }'
].join('\n');

var END_ACCESS_WIDGET_CLIENT = [
    'api.controller = function (spModal) {',
    '    var c = this;',
    '    c.busy = null;',
    '    c.end = function (g) {',
    '        spModal.open({',
    '            title: "End access to " + g.item + "?",',
    '            message: "This removes " + g.policy_name + " from CyberArk Idira and closes " + g.number +',
    '                ". Open sessions may be disconnected. Reason (optional):",',
    '            input: true,',
    '            value: ""',
    '        }).then(function (reason) {',
    '            c.busy = g.ritm;',
    '            c.server.get({ action: "end", ritm: g.ritm, reason: reason || "" }).then(function (r) {',
    '                c.data.items = r.data.items;',
    '                c.data.result = r.data.result;',
    '                c.data.error = r.data.error;',
    '                c.busy = null;',
    '            }, function () { c.busy = null; });',
    '        });',
    '    };',
    '};'
].join('\n');

// Runs in global for the signed-in user. Widget scripts bypass ACLs, so the ownership check
// in endAccess() is the security boundary — keep it.
var END_ACCESS_WIDGET_SERVER = [
    '(function () {',
    '    var me = gs.getUserID();',
    '    var ledgerTable = options.ledger_table || "";',
    '    var icons = {};',
    '    try { icons = typeof options.icons === "string" ? JSON.parse(options.icons) : (options.icons || {}); } catch (e) { icons = {}; }',
    '    data.title = options.title || "End access";',
    '    data.subtitle = options.subtitle || "";',
    '    data.request_page = options.request_page || "idira_access";',
    '    data.items = [];',
    '    if (!ledgerTable || !new GlideRecord(ledgerTable).isValid()) {',
    '        data.error = "This page is not configured (ledger table). Ask your ServiceNow administrator.";',
    '        return;',
    '    }',
    '',
    '    if (input && input.action === "end") data.result = endAccess(String(input.ritm || ""), String(input.reason || ""));',
    '',
    '    var led = new GlideRecord(ledgerTable);',
    '    led.addQuery("requested_for", me);',
    '    led.addQuery("state", "active");',
    '    led.orderBy("valid_to");',
    '    led.query();',
    '    while (led.next()) {',
    '        var ritm = openRitm(led.getValue("request_item"));',
    '        if (!ritm) continue; // already closed: revoke is in flight or done',
    '        data.items.push({',
    '            ritm: ritm.getUniqueValue(),',
    '            number: ritm.getValue("number"),',
    '            item: ritm.getDisplayValue("cat_item"),',
    '            policy_name: led.getValue("policy_name"),',
    '            valid_to: led.getDisplayValue("valid_to"),',
    '            icon: icons[led.getValue("policy_type")] || "fa-key"',
    '        });',
    '    }',
    '',
    '    function openRitm(id) {',
    '        var r = new GlideRecord("sc_req_item");',
    '        r.addQuery("sys_id", id);',
    '        r.addQuery("active", true);',
    '        r.setLimit(1);',
    '        r.query();',
    '        return r.next() ? r : null;',
    '    }',
    '',
    '    function endAccess(ritmId, reason) {',
    '        var denied = { ok: false, message: "That access is not active, or it is not yours to end." };',
    '        if (!/^[0-9a-f]{32}$/.test(ritmId)) return denied;',
    '        var own = new GlideRecord(ledgerTable);',
    '        own.addQuery("request_item", ritmId);',
    '        own.addQuery("requested_for", me);',
    '        own.addQuery("state", "active");',
    '        own.setLimit(1);',
    '        own.query();',
    '        if (!own.next()) return denied;',
    '        var ritm = openRitm(ritmId);',
    '        if (!ritm) return denied;',
    '        reason = reason.replace(/[\\r\\n]+/g, " ").substring(0, 500);',
    '        ritm.setValue("state", 4); // Closed Incomplete -> BR "Idira - Revoke on RITM cancel"',
    '        ritm.setValue("work_notes", "[Idira] Access ended early by " + gs.getUserDisplayName() +',
    '            " from the End access page." + (reason ? " Reason: " + reason : ""));',
    '        ritm.update();',
    '        return { ok: true, message: ritm.getValue("number") + " closed. Your access is being removed from CyberArk Idira." };',
    '    }',
    '})();'
].join('\n');

var END_ACCESS_WIDGET_OPTION_SCHEMA = JSON.stringify([
    { name: 'title', label: 'Title', type: 'string', default_value: 'End access' },
    { name: 'subtitle', label: 'Subtitle', type: 'string' },
    { name: 'ledger_table', label: 'Idira ledger table', type: 'string' },
    { name: 'request_page', label: 'Request access page id', type: 'string', default_value: 'idira_access' },
    { name: 'icons', label: 'Icons per policy type (JSON)', type: 'string' }
]);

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

// ------------------------------------------------------------------ build

function IdiraPortalBuilder(spec, dryRun, buildEndAccess, targetScope, ledgerTable) {
    idiraBuilderInit(this, dryRun, 'portal');
    this.spec = spec;
    this.buildEndAccess = buildEndAccess;
    this.targetScope = targetScope;
    this.ledgerSetting = ledgerTable;
}

IdiraPortalBuilder.prototype = {
    run: function () {
        var stop = this.requireGlobal('Portal tables refuse writes from scoped apps');
        if (stop) return stop;
        var s = this.spec;
        var base = String(gs.getProperty('glide.servlet.uri', '')).replace(/\/+$/, '');

        var ledger = '';
        if (this.buildEndAccess) {
            var scope = this.resolveScope(this.targetScope);
            if (!scope && !this.ledgerSetting) {
                return this.finish('ABORT: could not determine the Idira app scope. Set TARGET_SCOPE (e.g. x_1234567_idira) ' +
                    'or LEDGER_TABLE, or set BUILD_END_ACCESS = false.');
            }
            var l = this.resolveLedger(scope, this.ledgerSetting);
            if (!l.ok) {
                return this.finish('ABORT: ledger table ' + l.table + ' not found. Set LEDGER_TABLE to the real name of the ' +
                    '"Idira Policy" table, or set BUILD_END_ACCESS = false.');
            }
            ledger = l.table;
            this.checkRevokeRule();
        }

        var landingOpts = this.copy(s.landing.options);
        if (!this.buildEndAccess) landingOpts.end_access_page = '';
        this.buildPage(s.landing, {
            template: LANDING_WIDGET_TEMPLATE, css: LANDING_WIDGET_CSS, client: LANDING_WIDGET_CLIENT,
            server: LANDING_WIDGET_SERVER, schema: LANDING_WIDGET_OPTION_SCHEMA
        }, landingOpts);
        this.checkItems();
        this.say('Landing page URL: ' + base + '/sp?id=' + s.landing.pageId + '  (Employee Center: ' + base + '/esc?id=' + s.landing.pageId + ')');

        if (this.buildEndAccess) {
            var endOpts = { ledger_table: ledger };
            var o = s.endAccess.options;
            for (var k in o) if (o.hasOwnProperty(k)) endOpts[k] = o[k];
            this.buildPage(s.endAccess, {
                template: END_ACCESS_WIDGET_TEMPLATE, css: END_ACCESS_WIDGET_CSS, client: END_ACCESS_WIDGET_CLIENT,
                server: END_ACCESS_WIDGET_SERVER, schema: END_ACCESS_WIDGET_OPTION_SCHEMA
            }, endOpts);
            this.say('End access page URL: ' + base + '/sp?id=' + s.endAccess.pageId + '  (Employee Center: ' + base + '/esc?id=' + s.endAccess.pageId + ')');
        }
        return this.finish('Done.');
    },

    /** widget -> page -> (existing or new) container/row/column -> widget instance with options. */
    buildPage: function (p, src, options) {
        var widgetId = this.upsert('sp_widget', { id: p.widgetId }, {
            name: p.widgetName,
            template: src.template,
            css: src.css,
            client_script: src.client,
            script: src.server,
            option_schema: src.schema,
            data_table: 'sp_instance',
            description: p.widgetDescription
        });
        var pageId = this.upsert('sp_page', { id: p.pageId }, {
            title: p.pageTitle,
            short_description: p.pageDescription,
            'public': false
        });
        // Reuse the column that already holds the widget (removing duplicate copies); build the
        // container -> row -> column only when the page has none.
        var columnId = this.placeWidget(pageId, widgetId);
        if (!columnId) {
            var containerId = this.upsert('sp_container', { sp_page: pageId, order: 1 }, { width: 'container' });
            var rowId = this.upsert('sp_row', { sp_container: containerId, order: 1 }, {});
            columnId = this.upsert('sp_column', { sp_row: rowId, order: 1 }, { size: 12 });
        }
        var params = {};
        for (var k in options) {
            if (!options.hasOwnProperty(k)) continue;
            params[k] = (typeof options[k] === 'string') ? options[k] : JSON.stringify(options[k]);
        }
        this.upsert('sp_instance', { sp_column: columnId, sp_widget: widgetId }, {
            order: 1,
            title: p.pageTitle,
            widget_parameters: JSON.stringify(params)
        });
    },

    /**
     * Find every copy of a widget on its page (container -> row -> column -> instance), oldest
     * first. Keep the oldest and delete the others, plus any column / row / container left empty.
     * Returns the kept column's sys_id, or '' when the page has no copy yet.
     */
    placeWidget: function (pageId, widgetId) {
        var found = [];
        if (this.isFake(pageId) || this.isFake(widgetId)) return '';
        var c = new GlideRecord('sp_container');
        c.addQuery('sp_page', pageId);
        c.orderBy('sys_created_on');
        c.query();
        while (c.next()) {
            var r = new GlideRecord('sp_row');
            r.addQuery('sp_container', c.getUniqueValue());
            r.orderBy('sys_created_on');
            r.query();
            while (r.next()) {
                var col = new GlideRecord('sp_column');
                col.addQuery('sp_row', r.getUniqueValue());
                col.orderBy('sys_created_on');
                col.query();
                while (col.next()) {
                    var i = new GlideRecord('sp_instance');
                    i.addQuery('sp_column', col.getUniqueValue());
                    i.addQuery('sp_widget', widgetId);
                    i.orderBy('sys_created_on');
                    i.query();
                    while (i.next()) {
                        found.push({ container: c.getUniqueValue(), row: r.getUniqueValue(),
                                     column: col.getUniqueValue(), instance: i.getUniqueValue() });
                    }
                }
            }
        }
        for (var k = 1; k < found.length; k++) {
            var f = found[k];
            this.say('duplicate copy of the widget found (container ' + f.container + ') — removing it, keeping the oldest');
            this.remove('sp_instance', f.instance);
            if (this.childless('sp_instance', 'sp_column', f.column)) this.remove('sp_column', f.column);
            if (this.childless('sp_column', 'sp_row', f.row)) this.remove('sp_row', f.row);
            if (this.childless('sp_row', 'sp_container', f.container)) this.remove('sp_container', f.container);
        }
        return found.length ? found[0].column : '';
    },

    checkItems: function () {
        var tiles = this.spec.landing.options.tiles;
        for (var i = 0; i < tiles.length; i++) {
            var gr = new GlideRecord('sc_cat_item');
            gr.addQuery('name', tiles[i].item);
            gr.addQuery('active', true);
            gr.setLimit(1);
            gr.query();
            if (!gr.next()) this.warn('Catalog item "' + tiles[i].item + '" not found or inactive — its tile will not show (run 10_build_catalog.js).');
        }
    },

    /** The End access page only closes the RITM; without the cancel BR nothing would be revoked. */
    checkRevokeRule: function () {
        var br = new GlideRecord('sys_script');
        br.addQuery('name', 'Idira - Revoke on RITM cancel');
        br.addQuery('active', true);
        br.setLimit(1);
        br.query();
        if (!br.next()) this.warn('Business rule "Idira - Revoke on RITM cancel" not found or inactive — ending access would only close the RITM. Run 20_build_automation.js.');
    },

    copy: function (o) {
        var out = {};
        for (var k in o) if (o.hasOwnProperty(k)) out[k] = o[k];
        return out;
    }
};

idiraBuilder(IdiraPortalBuilder);

if (typeof GlideRecord !== 'undefined') {
    new IdiraPortalBuilder(IDIRA_PORTAL, DRY_RUN, BUILD_END_ACCESS, TARGET_SCOPE, LEDGER_TABLE).run();
}
