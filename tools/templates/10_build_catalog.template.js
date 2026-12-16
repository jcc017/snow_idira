/**
 * Background Script: build the Idira catalog (variable set, items, variables, choices, UI policies)
 *
 *   ##GENERATED## from tools/templates/10_build_catalog.template.js by `npm run build`.
 *   Edit the template (the IDIRA_CATALOG spec lives there), then rebuild.
 *
 * Run in: System Definition > Scripts - Background with "in scope" = global.
 *         ServiceNow refuses writes to sc_cat_item, question_choice, catalog_ui_policy, ...
 *         from scoped apps, so a live run outside global is blocked by this script.
 *         (A dry run in the app scope is allowed but only warns.) The catalog records
 *         belong to Global; the integration's Script Includes stay in the Idira app.
 *
 * 1. Run with DRY_RUN = true and read the log: it lists every create/update it WOULD do.
 * 2. Set DRY_RUN = false and run again.
 * 3. Re-run any time after editing IDIRA_CATALOG — it is idempotent (find-or-create by
 *    name, updates changed fields, re-syncs choices and UI policy actions).
 *
 * The variable NAMES here are what IdiraRequestMapper reads. tests/catalog.test.js checks
 * that the two stay in sync — run `npm test` after editing this spec.
 */
var DRY_RUN = true;

// Delete item-level variables that are NOT in the spec (e.g. ones created by hand earlier,
// or start_time/end_time created on the item before they moved into the variable set).
// false = only list them in the log.
var PRUNE_EXTRA_VARIABLES = false;

// Optional Azure dropdowns for Cloud Console Access. Each list holds [id, label] pairs, e.g.
//   directories:   [['<directory (tenant) id>', 'Contoso Entra ID']]
//   subscriptions: [['<subscription id>', 'Contoso Production']]
// A non-empty list replaces the matching free-text field for Azure requests: "directories"
// replaces the directory ID, "subscriptions" the workspace ID when the workspace type is
// Subscription. The form shows each option as "label (id)". Empty = the text field stays. Keep real IDs out of git: set them in
// local/install.json under "10_build_catalog" and run `npm run build:local`.
var AZURE_CHOICES = {
    directories: [],
    subscriptions: []
};

var IDIRA_CATALOG = {
    catalogTitle: 'Service Catalog',
    categoryTitle: 'Privileged Access',
    flowName: 'Idira - Access Request', // one flow serves every item; attached if it exists

    variableSet: {
        title: 'Idira Common',
        internalName: 'idira_common',
        order: 2000, // position of the set on each item (after the item's own variables)
        variables: [
            { name: 'start_time', type: 'datetime', order: 100, question: 'Access start',
              help: 'Leave blank to start immediately. A time in the past is treated as now.' },
            { name: 'end_time', type: 'datetime', order: 200, question: 'Access end',
              help: 'Leave blank for the default duration. Requests longer than the configured maximum are rejected.' },
            { name: 'max_session_hours', type: 'select', order: 300, question: 'Max session length (hours)',
              includeNone: true, choices: [['1', '1'], ['2', '2'], ['4', '4'], ['8', '8']] },
            { name: 'justification', type: 'multiline', order: 400, question: 'Business justification', mandatory: true }
        ]
    },

    items: [
        // ------------------------------------------------------------------ SIA VM
        {
            name: 'SIA VM Access',
            policyType: 'vm',
            shortDescription: 'Request time-limited SSH/RDP access to servers via CyberArk Idira',
            description: 'Creates a just-in-time Secure Infrastructure Access (SIA) VM policy in CyberArk Idira once approved.',
            variables: [
                policyTypeVar('vm'),
                { name: 'target_location', type: 'select', order: 200, question: 'Target location', mandatory: true,
                  defaultValue: 'FQDN/IP', includeNone: false,
                  choices: [['FQDN/IP', 'On-Prem (FQDN/IP)'], ['AWS', 'Cloud - AWS'], ['Azure', 'Cloud - Azure'], ['GCP', 'Cloud - GCP']] },
                { name: 'target_hosts', type: 'multiline', order: 300, question: 'Targets', mandatory: true,
                  help: 'On-Prem: one FQDN or IP per line; * is a wildcard (*.db.corp.com, 10.1.*.*).\n' +
                        'Cloud: one account / subscription / project id per line, optionally narrowed with\n' +
                        '  region=us-east-1   vpc=vpc-0abc (AWS, GCP)   rg=my-rg  vnet=... (Azure)\n' +
                        '  tag=Env:prod (AWS, Azure)   label=env:prod (GCP)' },
                { name: 'protocol', type: 'select', order: 400, question: 'Protocol', mandatory: true,
                  defaultValue: 'ssh', includeNone: false, choices: [['ssh', 'SSH'], ['rdp', 'RDP'], ['both', 'Both']] },
                { name: 'ssh_username', type: 'text', order: 500, question: 'SSH connect-as user',
                  help: 'Leave blank to use the default configured for the integration.' },
                { name: 'rdp_mode', type: 'select', order: 600, question: 'RDP user type',
                  defaultValue: 'local', includeNone: false, choices: [['local', 'Local ephemeral user'], ['domain', 'Domain ephemeral user']] },
                { name: 'rdp_groups', type: 'select', order: 700, question: 'RDP local groups',
                  defaultValue: 'Remote Desktop Users', includeNone: false,
                  choices: [['Remote Desktop Users', 'Remote Desktop Users'], ['Administrators', 'Administrators'],
                            ['Power Users', 'Power Users'], ['custom', 'Custom...']] },
                { name: 'rdp_groups_custom', type: 'text', order: 750, question: 'Custom RDP local groups',
                  help: 'Comma-separated local group names, e.g. Remote Desktop Users, App Operators' },
                { name: 'rdp_domain_groups', type: 'text', order: 800, question: 'RDP domain groups',
                  help: 'Comma-separated domain groups, e.g. CORP\\Server Admins' }
            ],
            uiPolicies: [
                hidePolicyTypeUiPolicy(),
                { name: 'Idira: SSH fields', conditions: 'protocol=ssh^ORprotocol=both',
                  actions: [{ variable: 'ssh_username', visible: true }] },
                { name: 'Idira: RDP fields', conditions: 'protocol=rdp^ORprotocol=both',
                  actions: [{ variable: 'rdp_mode', visible: true }, { variable: 'rdp_groups', visible: true }] },
                // "A^B^ORC" = A AND (B OR C) in ServiceNow encoded queries
                { name: 'Idira: RDP custom groups', conditions: 'rdp_groups=custom^protocol=rdp^ORprotocol=both',
                  actions: [{ variable: 'rdp_groups_custom', visible: true, mandatory: true }] },
                { name: 'Idira: RDP domain groups', conditions: 'rdp_mode=domain^protocol=rdp^ORprotocol=both',
                  actions: [{ variable: 'rdp_domain_groups', visible: true }] }
            ]
        },

        // ------------------------------------------------------------------ SIA DB
        {
            name: 'SIA DB Access',
            policyType: 'db',
            shortDescription: 'Request time-limited database access via CyberArk Idira',
            description: 'Creates a just-in-time Secure Infrastructure Access (SIA) database policy in CyberArk Idira once approved.',
            variables: [
                policyTypeVar('db'),
                { name: 'db_instance_name', type: 'text', order: 200, question: 'Database name (as onboarded in SIA)', mandatory: true },
                { name: 'db_instance_id', type: 'text', order: 300, question: 'SIA database target ID',
                  help: 'Needed only when db_api = uap. Leave blank when DB policies go through the SIA API (db_api = sia).' },
                { name: 'db_instance_type', type: 'text', order: 400, question: 'Database type', mandatory: true,
                  help: 'As shown in SIA, e.g. Postgres, MySQL, MSSQL, Oracle, Mongo' },
                { name: 'db_auth_method', type: 'select', order: 500, question: 'Authentication method', mandatory: true,
                  defaultValue: 'db_auth', includeNone: false,
                  choices: [['db_auth', 'Local DB user (roles)'], ['ldap_auth', 'LDAP (groups)'], ['oracle_auth', 'Oracle'],
                            ['mongo_auth', 'MongoDB'], ['sqlserver_auth', 'SQL Server'], ['rds_iam_user_auth', 'RDS IAM user']] },
                { name: 'db_roles', type: 'text', order: 600, question: 'Roles / groups',
                  help: 'Comma-separated. For RDS IAM user, enter the database user name.' }
            ],
            uiPolicies: [hidePolicyTypeUiPolicy()]
        },

        // ------------------------------------------------------------------ SCA cloud console
        {
            name: 'Cloud Console Access',
            policyType: 'cloud',
            shortDescription: 'Request time-limited AWS / Azure / GCP console access via CyberArk Idira',
            description: 'Creates a just-in-time Secure Cloud Access (SCA) policy in CyberArk Idira once approved.',
            variables: cloudVariables([
                policyTypeVar('cloud'),
                { name: 'cloud_provider', type: 'select', order: 200, question: 'Cloud provider', mandatory: true,
                  defaultValue: 'AWS', includeNone: false, choices: [['AWS', 'AWS'], ['Azure', 'Azure'], ['GCP', 'GCP']] },
                // Workspace type comes first: it decides whether the workspace ID is asked for.
                { name: 'cloud_workspace_type', type: 'select', order: 300, question: 'Workspace type', includeNone: true,
                  choices: [['directory', 'Azure: Directory (Entra ID)'], ['subscription', 'Azure: Subscription'], ['resource_group', 'Azure: Resource group'],
                            ['resource', 'Azure: Resource'], ['management_group', 'Azure: Management group'],
                            ['gcp_organization', 'GCP: Organization'], ['folder', 'GCP: Folder'], ['project', 'GCP: Project']] },
                { name: 'cloud_org_id', type: 'text', order: 400, question: 'Organization / directory ID',
                  help: 'Azure: directory (tenant) ID — required. AWS org targets: management account ID. GCP: organization ID.' },
                // Not asked for an Azure directory target: there the workspace IS the directory,
                // so the mapper sends the directory ID as workspaceId (UI policy below).
                { name: 'cloud_workspace_id', type: 'text', order: 500, question: 'Account / subscription / project ID' },
                { name: 'cloud_role_id', type: 'text', order: 600, question: 'Role', mandatory: true,
                  help: 'AWS: IAM role name (e.g. ReadOnlyAccessRole), role ARN, or a friendly name from aws_role_map. Azure directory: Entra ID role name (e.g. Global Reader) or role ID. Other Azure: Azure role name (e.g. Reader) or role definition ID. GCP: role name.' }
            ]),
            uiPolicies: cloudUiPolicies()
        }
    ]
};

function policyTypeVar(type) {
    return { name: 'idira_policy_type', type: 'select', order: 100, question: 'Policy type', mandatory: true,
             defaultValue: type, includeNone: false, readOnly: true,
             choices: [['vm', 'SIA VM'], ['db', 'SIA DB'], ['cloud', 'Cloud console']] };
}

/** Cloud item variables, plus the Azure dropdowns that AZURE_CHOICES enables. */
function cloudVariables(base) {
    var vars = base.slice();
    if (AZURE_CHOICES.directories.length) {
        vars.push({ name: 'azure_directory', type: 'select', order: 410, question: 'Entra tenant (directory)',
                    includeNone: true, choices: labelWithId(AZURE_CHOICES.directories) });
    }
    if (AZURE_CHOICES.subscriptions.length) {
        vars.push({ name: 'azure_subscription', type: 'select', order: 510, question: 'Azure subscription',
                    includeNone: true, choices: labelWithId(AZURE_CHOICES.subscriptions) });
    }
    return vars;
}

/** [id, label] -> [id, 'label (id)'], so requesters can check the ID they're picking. */
function labelWithId(choices) {
    return choices.map(function (c) {
        var label = String(c[1] || '').trim();
        return [c[0], label ? label + ' (' + c[0] + ')' : c[0]];
    });
}

/**
 * Cloud item UI policies. Policy names stay the same whether or not the Azure dropdowns are
 * configured, so a re-run after changing AZURE_CHOICES updates the existing policies.
 * Every condition tests the provider too, so a stale workspace type left over after
 * switching to AWS doesn't hide or show the wrong field.
 */
function cloudUiPolicies() {
    var dirs = AZURE_CHOICES.directories.length > 0;
    var subs = AZURE_CHOICES.subscriptions.length > 0;
    var pols = [
        hidePolicyTypeUiPolicy(),
        { name: 'Idira: cloud workspace type', conditions: 'cloud_provider=Azure^ORcloud_provider=GCP',
          actions: [{ variable: 'cloud_workspace_type', visible: true, mandatory: true }] },
        // Azure needs the directory: the dropdown when configured (text field hidden), else the text field.
        { name: 'Idira: Azure directory ID', conditions: 'cloud_provider=Azure',
          actions: dirs ? [{ variable: 'azure_directory', visible: true, mandatory: true }, { variable: 'cloud_org_id', visible: false }]
                        : [{ variable: 'cloud_org_id', mandatory: true }] },
        // Show + require the text workspace ID unless (Azure AND directory) — and, with the
        // subscription dropdown, unless (Azure AND subscription).
        { name: 'Idira: cloud workspace ID',
          conditions: subs ? 'cloud_provider!=Azure^ORcloud_workspace_type=resource_group^ORcloud_workspace_type=resource^ORcloud_workspace_type=management_group'
                           : 'cloud_provider!=Azure^ORcloud_workspace_type!=directory',
          actions: [{ variable: 'cloud_workspace_id', visible: true, mandatory: true }] }
    ];
    if (subs) {
        pols.push({ name: 'Idira: Azure subscription', conditions: 'cloud_provider=Azure^cloud_workspace_type=subscription',
                    actions: [{ variable: 'azure_subscription', visible: true, mandatory: true }] });
    }
    return pols;
}

function hidePolicyTypeUiPolicy() {
    // Hidden on the order form; left visible (read-only) on the RITM for fulfillers.
    return { name: 'Idira: hide policy type', conditions: '', appliesRitm: false,
             actions: [{ variable: 'idira_policy_type', visible: false }] };
}

// =====================================================================================
// Engine — nothing below needs editing.
// =====================================================================================

__BUILDER_BASE__

function IdiraCatalogBuilder(spec, dryRun, prune) {
    idiraBuilderInit(this, dryRun, 'catalog');
    this.spec = spec;
    this.prune = prune;
}

IdiraCatalogBuilder.TYPES = { text: 6, multiline: 2, select: 5, datetime: 10 };

IdiraCatalogBuilder.prototype = {

    run: function () {
        var stop = this.requireGlobal('Catalog tables refuse writes from scoped apps');
        if (stop) return stop;
        var s = this.spec;

        var catalogId = this.findId('sc_catalog', { title: s.catalogTitle });
        if (!catalogId) return this.finish('ABORT: catalog "' + s.catalogTitle + '" not found');
        var categoryId = this.upsert('sc_category', { title: s.categoryTitle, sc_catalog: catalogId }, { active: true });

        // Variable set + its variables
        var setId = this.upsert('item_option_new_set', { internal_name: s.variableSet.internalName },
            { title: s.variableSet.title, type: 'one_to_one', description: 'Common variables for CyberArk Idira access requests' });
        var setVarIds = this.syncVariables(s.variableSet.variables, { variable_set: setId });
        var setNames = s.variableSet.variables.map(function (v) { return v.name; });
        this.pruneVariables('variable_set', setId, s.variableSet.variables, [], 'variable set ' + s.variableSet.title);

        var flowId = s.flowName ? this.findId('sys_hub_flow', { name: s.flowName }) : null;
        if (s.flowName && !flowId) this.warn('Flow "' + s.flowName + '" not found yet — attach it to the items after building it (docs/INSTALL.md step 10), or re-run this script.');

        for (var i = 0; i < s.items.length; i++) {
            var item = s.items[i];
            this.say('--- ' + item.name + ' (' + item.policyType + ')');
            var fields = {
                short_description: item.shortDescription,
                description: item.description,
                sc_catalogs: catalogId,
                category: categoryId,
                active: true,
                no_quantity: true, // quantity > 1 would create several RITMs = several policies
                no_cart: true
            };
            if (flowId) fields.flow_designer_flow = flowId;
            var itemId = this.upsert('sc_cat_item', { name: item.name }, fields);

            var varIds = this.syncVariables(item.variables, { cat_item: itemId });
            this.upsert('io_set_item', { sc_cat_item: itemId, variable_set: setId }, { order: s.variableSet.order });
            this.pruneVariables('cat_item', itemId, item.variables, setNames, 'item');

            var allIds = {};
            var k;
            for (k in setVarIds) if (setVarIds.hasOwnProperty(k)) allIds[k] = setVarIds[k];
            for (k in varIds) if (varIds.hasOwnProperty(k)) allIds[k] = varIds[k];
            for (var p = 0; p < (item.uiPolicies || []).length; p++) {
                this.syncUiPolicy(itemId, item.uiPolicies[p], allIds, (p + 1) * 100);
            }
        }
        return this.finish('Done.');
    },

    // ---------------------------------------------------------------- variables

    /** @returns { name: sys_id } */
    syncVariables: function (vars, owner) {
        var ids = {};
        for (var i = 0; i < vars.length; i++) {
            var v = vars[i];
            var type = IdiraCatalogBuilder.TYPES[v.type];
            if (!type) { this.warn('Unknown variable type ' + v.type + ' for ' + v.name); continue; }
            var key = { name: v.name };
            for (var o in owner) if (owner.hasOwnProperty(o)) key[o] = owner[o];
            var fields = {
                question_text: v.question,
                type: type,
                order: v.order,
                mandatory: !!v.mandatory,
                default_value: v.defaultValue || '',
                help_text: v.help || '',
                show_help: !!v.help,
                read_only: !!v.readOnly,
                active: true
            };
            if (v.type === 'select') fields.include_none = v.includeNone !== false;
            var id = this.upsert('item_option_new', key, fields);
            ids[v.name] = id;
            if (v.choices) this.syncChoices(id, v.name, v.choices);
        }
        return ids;
    },

    syncChoices: function (varId, varName, choices) {
        var keep = {};
        for (var i = 0; i < choices.length; i++) {
            keep[choices[i][0]] = true;
            this.upsert('question_choice', { question: varId, value: choices[i][0] },
                { text: choices[i][1], order: (i + 1) * 100 }, varName + ' choice');
        }
        if (this.isFake(varId)) return;
        var gr = new GlideRecord('question_choice');
        gr.addQuery('question', varId);
        gr.query();
        while (gr.next()) {
            if (!keep[gr.getValue('value')]) this.removeRecord(gr, varName + ' choice "' + gr.getValue('value') + '"');
        }
    },

    pruneVariables: function (ownerField, ownerId, specVars, setNames, where) {
        if (this.isFake(ownerId)) return;
        var wanted = {};
        specVars.forEach(function (v) { wanted[v.name] = true; });
        var gr = new GlideRecord('item_option_new');
        gr.addQuery(ownerField, ownerId);
        if (ownerField === 'cat_item') gr.addNullQuery('variable_set');
        gr.query();
        while (gr.next()) {
            var name = gr.getValue('name');
            if (wanted[name]) continue;
            var why = setNames.indexOf(name) >= 0 ? ' (duplicates the Idira Common variable set)' : ' (not in spec)';
            if (this.prune) {
                this.deleteChildren('question_choice', 'question', gr.getUniqueValue());
                this.removeRecord(gr, 'variable ' + name + why);
            } else {
                this.warn('Extra variable on ' + where + ': ' + name + why + ' — set PRUNE_EXTRA_VARIABLES = true to delete');
            }
        }
    },

    // ---------------------------------------------------------------- UI policies

    syncUiPolicy: function (itemId, pol, varIds, order) {
        var cond = this.encodeConditions(pol.conditions, varIds, pol.name);
        if (cond === null) return;
        var policyId = this.upsert('catalog_ui_policy', { catalog_item: itemId, short_description: pol.name }, {
            applies_to: 'item',
            catalog_conditions: cond,
            applies_catalog: true,
            applies_req_item: pol.appliesRitm !== false,
            applies_sc_task: false,
            on_load: true,
            reverse_if_false: true,
            active: true,
            order: order
        });

        // The spec is the source of truth for actions: if the existing set differs in any
        // way, replace it wholesale; if identical, leave it alone.
        var wanted = [];
        for (var i = 0; i < pol.actions.length; i++) {
            var a = pol.actions[i];
            if (!varIds[a.variable]) { this.warn(pol.name + ': unknown variable ' + a.variable); continue; }
            wanted.push({
                label: pol.name + ' -> ' + a.variable,
                fields: {
                    ui_policy: policyId,
                    catalog_item: itemId,
                    catalog_variable: 'IO:' + varIds[a.variable],
                    visible: this.tri(a.visible),
                    mandatory: this.tri(a.mandatory),
                    disabled: this.tri(a.readOnly)
                }
            });
        }
        var sig = function (f) { return [f.catalog_variable, f.visible, f.mandatory, f.disabled].join('|'); };
        var want = wanted.map(function (w) { return sig(w.fields); }).sort().join(';');
        var have = [];
        if (!this.isFake(policyId)) {
            var gr = new GlideRecord('catalog_ui_policy_action');
            gr.addQuery('ui_policy', policyId);
            gr.query();
            while (gr.next()) {
                have.push(sig({ catalog_variable: gr.getValue('catalog_variable'), visible: gr.getValue('visible'),
                    mandatory: gr.getValue('mandatory'), disabled: gr.getValue('disabled') }));
            }
        }
        if (have.sort().join(';') === want) { this.counts.unchanged += wanted.length; return; }
        if (have.length) {
            this.say('replace ' + have.length + ' action(s) on "' + pol.name + '"');
            this.deleteChildren('catalog_ui_policy_action', 'ui_policy', policyId, true);
            this.counts.deleted += have.length;
        }
        for (var j = 0; j < wanted.length; j++) this.insert('catalog_ui_policy_action', wanted[j].fields, wanted[j].label);
    },

    /** 'protocol=ssh^ORprotocol=both' -> 'IO:<sys_id>=ssh^ORIO:<sys_id>=both^EQ' */
    encodeConditions: function (text, varIds, policyName) {
        if (!text) return '';
        var out = [];
        var terms = text.split('^');
        for (var i = 0; i < terms.length; i++) {
            var t = terms[i];
            var or = t.indexOf('OR') === 0;
            if (or) t = t.substring(2);
            var m = /^([a-z0-9_]+)(!=|=)(.*)$/.exec(t);
            if (!m || !varIds[m[1]]) { this.warn(policyName + ': cannot resolve condition "' + terms[i] + '"'); return null; }
            out.push((or ? 'OR' : '') + 'IO:' + varIds[m[1]] + m[2] + m[3]);
        }
        return out.join('^') + '^EQ';
    },

    tri: function (b) {
        return b === true ? 'true' : (b === false ? 'false' : 'ignore');
    },

    // ---------------------------------------------------------------- record helpers

    findId: function (table, key) {
        var gr = new GlideRecord(table);
        for (var f in key) if (key.hasOwnProperty(f)) gr.addQuery(f, key[f]);
        gr.setLimit(1);
        gr.query();
        return gr.next() ? gr.getUniqueValue() : null;
    },

    /** Find by key fields; update changed fields or insert. Returns sys_id (fake id in dry run). */
    /**
     * Sets fields that exist on the table; returns names of fields whose value changed.
     * validateOnly (dry run): never calls setValue, so no cross-scope privilege noise.
     */
    deleteChildren: function (table, refField, parentId, quiet) {
        var gr = new GlideRecord(table);
        gr.addQuery(refField, parentId);
        gr.query();
        var n = 0;
        while (gr.next()) {
            n++;
            if (!this.dryRun) gr.deleteRecord();
        }
        if (n && !quiet) { this.say('delete ' + n + ' ' + table + ' record(s)'); this.counts.deleted += n; }
    }

};

idiraBuilder(IdiraCatalogBuilder);

if (typeof GlideRecord !== 'undefined') {
    new IdiraCatalogBuilder(IDIRA_CATALOG, DRY_RUN, PRUNE_EXTRA_VARIABLES).run();
}
