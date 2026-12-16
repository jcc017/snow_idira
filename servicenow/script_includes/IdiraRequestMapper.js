/**
 * Script Include: IdiraRequestMapper
 *
 * Catalog variables (plain strings) -> normalized policy request for IdiraPolicyBuilder.
 * PURE — no Glide APIs. IdiraProvisioner reads the RITM, flattens its variables into a
 * plain object and passes a context; this class does parsing, defaulting and naming.
 *
 *   map(policyType, vars, ctx) -> { request, errors: [] }
 *
 *   ctx = {
 *     ritmNumber:       'RITM0010001',
 *     requestedForName: 'Jane Doe',
 *     principals:       [ ...resolved principals ],
 *     now:              'yyyy-MM-dd HH:mm:ss'  (UTC, e.g. new GlideDateTime().getValue())
 *     settings: { prefix, timeZone, defaultDurationHours, maxDurationHours,
 *                 defaultMaxSessionHours, defaultIdleMinutes, ipLogicalName,
 *                 defaultSshUsername, defaultRdpGroups: [],
 *                 entraRoleMap: '' (optional JSON {"Role name": "id"}),
 *                 azureRoleMap: '' (optional JSON {"Role name": "role definition id | roleDefinitions path"}),
 *                 awsRoleMap: '' (optional JSON {"Friendly name": "RoleName | path/RoleName | role ARN"}) }
 *   }
 *
 * Variable names per policy type are documented in docs/CATALOG_ITEMS.md and created by
 * tools/templates/10_build_catalog.template.js (keep the three in sync — a node test checks it).
 */
var IdiraRequestMapper = Class.create();

IdiraRequestMapper.IPV4 = /^(\d{1,3}|\*)(\.(\d{1,3}|\*)){3}$/;
IdiraRequestMapper.IPV6 = /^[0-9A-Fa-f:]+$/;
IdiraRequestMapper.FQDN = /^[A-Za-z0-9*]([A-Za-z0-9*\-]{0,62})(\.[A-Za-z0-9*\-]{1,63})*$/;

/** target_location choice values == SIA policy locationType. */
IdiraRequestMapper.VM_LOCATIONS = ['FQDN/IP', 'AWS', 'Azure', 'GCP'];

/** rdp_groups choice value that reveals the rdp_groups_custom free-text variable. */
IdiraRequestMapper.RDP_CUSTOM = 'custom';

/**
 * Cloud VM target keywords allowed per provider in target_hosts ("key=value" lines).
 * Plain lines are workspace ids: AWS account ids / Azure subscription ids / GCP project ids.
 */
IdiraRequestMapper.CLOUD_KEYS = {
    AWS: { region: 'regions', vpc: 'vpcIds', tag: 'tags' },
    Azure: { region: 'regions', rg: 'resourceGroups', vnet: 'vnetIds', tag: 'tags' },
    GCP: { region: 'regions', vpc: 'vpcIds', label: 'labels' }
};
IdiraRequestMapper.CLOUD_IDS = {
    AWS: { field: 'accountIds', re: /^\d{12}$/, what: 'AWS account id (12 digits)' },
    Azure: { field: 'subscriptions', re: /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, what: 'Azure subscription id (GUID)' },
    GCP: { field: 'projects', re: /^[a-z][a-z0-9\-]{4,28}[a-z0-9]$/, what: 'GCP project id' }
};

IdiraRequestMapper.GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * Microsoft Entra built-in role display name -> role template id. Template ids are fixed by
 * Microsoft and identical in every tenant; Idira needs the id (it fills roleName itself).
 * Used for Azure directory targets when the requester types a role NAME. Matching ignores
 * case and extra spaces. Custom roles or corrections go in the <scope>.entra_role_map
 * property (JSON {"Role name": "id"}), which wins over this table.
 * Check any id in the Entra admin center: Roles and administrators -> role -> Description.
 */
IdiraRequestMapper.ENTRA_ROLES = {
    'Global Administrator': '62e90394-69f5-4237-9190-012177145e10',
    'Global Reader': 'f2ef992c-3afb-46b9-b7cf-a126ee74c451',
    'Security Administrator': '194ae4cb-b126-40b2-bd5b-6091b380977d',
    'Security Reader': '5d6b6bb7-de71-4623-b4af-96380a352509',
    'Security Operator': '5f2222b1-57c3-48ba-8ad5-d4759f1fde6f',
    'User Administrator': 'fe930be7-5e62-47db-91af-98c3a49a38b1',
    'Privileged Role Administrator': 'e8611ab8-c189-46e8-94e1-60213ab1f814',
    'Privileged Authentication Administrator': '7be44c8a-adaf-4e2a-84d6-ab2649e08a13',
    'Authentication Administrator': 'c4e39bd9-1100-46d3-8c65-fb160da0071f',
    'Application Administrator': '9b895d92-2cd3-44c7-9d02-a6ac2d5ea5c3',
    'Cloud Application Administrator': '158c047a-c907-4556-b7ef-446551a6b5f7',
    'Application Developer': 'cf1c38e5-3621-4004-a7cb-879624dced7c',
    'Helpdesk Administrator': '729827e3-9c14-49f7-bb1b-9608f156bbb8',
    'Password Administrator': '966707d0-3269-4727-9be2-8c3a10f19b9d',
    'Groups Administrator': 'fdd7a751-b60b-444a-984c-02652fe8fa1c',
    'Conditional Access Administrator': 'b1be1c3e-b65d-4f19-8427-f6fa0d97feb9',
    'Hybrid Identity Administrator': '8ac3fc64-6eca-42ea-9e69-59f4c7b60eb2',
    'Identity Governance Administrator': '45d8d3c5-c802-45c6-b32a-1d70b5e1e86e',
    'Directory Readers': '88d8e3e3-8f55-4a1e-953a-9b9898b8876b',
    'Reports Reader': '4a5d8f65-41da-4de4-8968-e035b65339cf',
    'Exchange Administrator': '29232cdf-9323-42fd-ade2-1d097af3e4de',
    'SharePoint Administrator': 'f28a1f50-f6e7-4571-818b-6a12f2af6b6c',
    'Teams Administrator': '69091246-20e8-4a56-aa4d-066075b2a7a8',
    'Intune Administrator': '3a2c62db-5318-420d-8d74-23affee5d9d5',
    'Cloud Device Administrator': '7698a772-787b-4ac8-901f-60d6b08affd2',
    'Compliance Administrator': '17315797-102d-40b4-93e0-432062caca18',
    'Billing Administrator': 'b0f54661-2d74-4c50-afa3-1ec803f12efe',
    'License Administrator': '4d6ac14f-3453-41d0-bef9-a3e0c569773a',
    'Service Support Administrator': 'f023fd81-a637-4b56-95fd-791ac0226033'
};

/**
 * Azure RBAC built-in role name -> role definition id (Azure resource roles: subscription,
 * resource group, resource and management group targets — not Entra ID directory roles).
 * Like Entra template ids, built-in role definition ids are fixed by Microsoft and identical
 * in every tenant; IdiraCloudPolicyBuilder adds the /providers/Microsoft.Authorization/
 * roleDefinitions/ prefix. Matching ignores case and extra spaces. Custom roles or corrections
 * go in the <scope>.azure_role_map property (JSON {"Role name": "id or roleDefinitions path"}),
 * which wins over this table.
 * Check any id in the Azure portal: Access control (IAM) -> Roles -> role -> JSON (name field),
 * or `az role definition list --name "<role>" --query [].name`.
 */
IdiraRequestMapper.AZURE_ROLES = {
    'Owner': '8e3af657-a8ff-443c-a75c-2fe8c4bcb635',
    'Contributor': 'b24988ac-6180-49b2-a7e3-52cc1f8db306',
    'Reader': 'acdd72a7-3385-48ef-bd42-f606fba81ae7',
    'User Access Administrator': '18d7d88d-d35e-4fb5-a5c3-7773c20a72d9',
    'Role Based Access Control Administrator': 'f58310d9-a9f6-439a-9e8d-f62e7b41a168',
    'Security Admin': 'fb1c8493-542b-48eb-b624-b4c8fea62acd',
    'Security Reader': '39bc4728-0917-49c7-9d2c-d95423bc2eb4',
    'Virtual Machine Contributor': '9980e02c-c2be-4d73-94e8-173b1dc7cf3c',
    'Virtual Machine Administrator Login': '1c0163c0-47e6-4577-8991-ea5c82e286e4',
    'Virtual Machine User Login': 'fb879df8-f326-4884-b1cf-06f3ad86be52',
    'Network Contributor': '4d97b98b-1d4f-4787-a291-c67834d212e7',
    'Storage Account Contributor': '17d1049b-9a84-46fb-8f53-869881c3d3ab',
    'Storage Blob Data Owner': 'b7e6dc6d-f1e8-4753-8033-0f276bb0955b',
    'Storage Blob Data Contributor': 'ba92f5b4-2d11-453d-a403-e96b0029c9fe',
    'Storage Blob Data Reader': '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1',
    'Key Vault Administrator': '00482a5a-887f-4fb3-b363-3b7fe8e74483',
    'Key Vault Contributor': 'f25e0fa2-a7c8-4377-a976-54943a77a395',
    'Key Vault Reader': '21090545-7ca7-4776-b22c-e363652d74d2',
    'Key Vault Secrets Officer': 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7',
    'Key Vault Secrets User': '4633458b-17de-408a-b874-0445c86b69e6',
    'Monitoring Contributor': '749f88d5-cbae-40b8-bcfc-e573ddc772fa',
    'Monitoring Reader': '43d0d8ad-25c7-4714-9337-8ba259a9fe05',
    'Log Analytics Contributor': '92aaf0da-9dab-42b6-94a3-d43ce8d16293',
    'Log Analytics Reader': '73c42c96-874c-492b-b04d-ab87d138a893',
    'SQL DB Contributor': '9b7fa17d-e63e-47b0-bb0a-15c516ac86ec',
    'SQL Server Contributor': '6d8ee4ec-f05a-4a1d-8b00-a9b17e38b437',
    'Website Contributor': 'de139f84-1756-47ae-9be6-808fbbe84772',
    'Azure Kubernetes Service Cluster Admin Role': '0ab0b1a8-8aac-4efd-b8c2-3ee1fb270be8',
    'Azure Kubernetes Service Cluster User Role': '4abbcc35-e782-43d8-92c5-2d3f1bd2253f',
    'Billing Reader': 'fa23ad8b-c56e-40d8-ac0c-ce449e1d2c64',
    'Cost Management Contributor': '434105ed-43f6-45c7-a02f-909b2ba83430',
    'Cost Management Reader': '72fafb9e-0641-4937-9268-a91bfd8191a3',
    'Backup Operator': '00c29273-979b-4161-815c-10b084fb9324'
};

/** A role definition ARM path, optionally scoped: [/subscriptions/<id>[/resourceGroups/<rg>]]/providers/Microsoft.Authorization/roleDefinitions/<guid> */
IdiraRequestMapper.AZURE_ROLE_DEF = /^(\/[^\s]+)?\/providers\/Microsoft\.Authorization\/roleDefinitions\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/i;

/**
 * AWS (SCA, IAM federation — not IAM Identity Center). SCA wants the IAM role ARN
 * arn:aws:iam::<account id>:role/<path/><RoleName>. Unlike Entra there are no global role ids:
 * roles are created per account, so there is no built-in table. The equivalent is:
 *   1. <scope>.aws_role_map JSON {"Friendly name": value}, matched ignoring case and extra spaces.
 *      value = "RoleName", "path/RoleName" (ARN built with the request's account id) or a full ARN.
 *   2. A full role ARN typed by the requester passes through.
 *   3. A bare IAM role name (optionally with a path) becomes an ARN in the request's account.
 * A full ARN must belong to the request's account id.
 */
IdiraRequestMapper.AWS_ACCOUNT = /^\d{12}$/;
IdiraRequestMapper.AWS_ROLE_ARN = /^arn:aws(-[a-z]+)*:iam::(\d{12}):role\/([\w+=,.@\-]+\/)*[\w+=,.@\-]{1,64}$/;
IdiraRequestMapper.AWS_ROLE_NAME = /^\/?([\w+=,.@\-]+\/)*[\w+=,.@\-]{1,64}$/;

IdiraRequestMapper.prototype = {
    initialize: function () {},

    map: function (policyType, vars, ctx) {
        var errors = [];
        var s = ctx.settings;
        var req = {
            policyType: policyType,
            name: this.policyName(s.prefix, ctx.ritmNumber, policyType),
            description: this._truncate('ServiceNow ' + ctx.ritmNumber + ' for ' + ctx.requestedForName +
                (vars.justification ? ': ' + vars.justification : ''), 200),
            tags: ['servicenow', ctx.ritmNumber],
            principals: ctx.principals || [],
            timeZone: s.timeZone || 'GMT',
            maxSessionHours: this._int(vars.max_session_hours, s.defaultMaxSessionHours),
            idleMinutes: this._int(vars.idle_minutes, s.defaultIdleMinutes)
        };

        errors = errors.concat(this._mapTimeFrame(req, vars, ctx));

        var mapper = this['_map_' + policyType];
        if (!mapper) {
            errors.push('No mapper for policy type ' + policyType);
        } else {
            errors = errors.concat(mapper.call(this, req, vars, s));
        }
        return { request: req, errors: errors };
    },

    policyName: function (prefix, ritmNumber, policyType) {
        return [prefix || 'SNOW', ritmNumber, String(policyType).toUpperCase()].join('-');
    },

    // ------------------------------------------------------------------ SIA VM

    _map_vm: function (req, vars, s) {
        var errors = [];
        var location = vars.target_location || 'FQDN/IP';
        req.vm = { location: location, fqdnRules: [], ipRules: [], cloudResource: null };

        if (IdiraRequestMapper.VM_LOCATIONS.indexOf(location) < 0) {
            errors.push('Unknown target location: ' + location);
        } else if (location === 'FQDN/IP') {
            var hosts = this.parseHosts(vars.target_hosts, s.ipLogicalName);
            errors = errors.concat(hosts.errors);
            req.vm.fqdnRules = hosts.fqdnRules;
            req.vm.ipRules = hosts.ipRules;
        } else {
            var cloud = this.parseCloudTargets(vars.target_hosts, location);
            errors = errors.concat(cloud.errors);
            req.vm.cloudResource = cloud.resource;
        }

        var protocol = String(vars.protocol || 'ssh').toLowerCase();
        var wantSsh = protocol === 'ssh' || protocol === 'both';
        var wantRdp = protocol === 'rdp' || protocol === 'both';

        req.vm.ssh = wantSsh ? { username: vars.ssh_username || s.defaultSshUsername || '' } : null;
        req.vm.rdp = null;
        if (wantRdp) {
            var groups = this.rdpGroups(vars, s);
            errors = errors.concat(groups.errors);
            req.vm.rdp = {
                mode: vars.rdp_mode === 'domain' ? 'domain' : 'local',
                assignGroups: groups.list,
                assignDomainGroups: this._list(vars.rdp_domain_groups),
                reconnect: String(vars.rdp_reconnect) === 'true'
            };
        }
        return errors;
    },

    /**
     * rdp_groups is a select box. A normal choice's value IS the group name; the "custom"
     * choice means "use the comma-separated rdp_groups_custom text". Blank -> property default.
     */
    rdpGroups: function (vars, s) {
        var choice = String(vars.rdp_groups || '');
        if (choice === IdiraRequestMapper.RDP_CUSTOM) {
            var custom = this._list(vars.rdp_groups_custom);
            return { list: custom, errors: custom.length ? [] : ['Custom RDP groups was selected but no groups were entered'] };
        }
        if (choice) return { list: [choice], errors: [] };
        return { list: (s.defaultRdpGroups || []).slice(), errors: [] };
    },

    /**
     * Cloud-hosted VM targets (location AWS / Azure / GCP). One entry per line:
     *   123456789012                 plain value -> workspace id (account / subscription / project)
     *   region=us-east-1,us-west-2   key=value   -> comma-separated values
     *   vpc=vpc-0abc  vnet=..  rg=..
     *   tag=Env:prod  (AWS/Azure)    label=env:prod (GCP)  -> repeated keys merge their values
     * Returns { resource, errors } where resource is in builder (wire) field names.
     */
    parseCloudTargets: function (text, provider) {
        var keys = IdiraRequestMapper.CLOUD_KEYS[provider];
        var ids = IdiraRequestMapper.CLOUD_IDS[provider];
        var resource = { regions: [] };
        var errors = [];
        var tagField = keys.tag ? 'tags' : 'labels';
        var tagIndex = {};
        resource[ids.field] = [];
        resource[tagField] = [];
        for (var k in keys) {
            if (keys.hasOwnProperty(k) && !resource[keys[k]]) resource[keys[k]] = [];
        }

        String(text || '').split(/\n+/).forEach(function (line) {
            line = line.trim();
            if (!line) return;
            var eq = line.indexOf('=');
            if (eq < 0) {
                line.split(/[\s,;]+/).forEach(function (id) {
                    if (!id) return;
                    if (!ids.re.test(id)) errors.push('Not a valid ' + ids.what + ': ' + id);
                    else if (resource[ids.field].indexOf(id) < 0) resource[ids.field].push(id);
                });
                return;
            }
            var key = line.substring(0, eq).trim().toLowerCase();
            var value = line.substring(eq + 1).trim();
            var field = keys[key];
            if (!field) {
                errors.push('"' + key + '=" is not valid for ' + provider + ' targets (allowed: ' +
                    Object.keys(keys).join(', ') + ')');
                return;
            }
            if (field === 'tags' || field === 'labels') {
                var colon = value.indexOf(':');
                if (colon < 1) { errors.push(key + ' must look like ' + key + '=Key:Value — got ' + line); return; }
                var tk = value.substring(0, colon).trim();
                var tv = value.substring(colon + 1).trim();
                if (!tagIndex.hasOwnProperty(tk)) {
                    tagIndex[tk] = resource[field].length;
                    resource[field].push({ key: tk, value: [] });
                }
                if (tv) resource[field][tagIndex[tk]].value.push(tv);
                return;
            }
            value.split(/[\s,;]+/).forEach(function (v) {
                if (v && resource[field].indexOf(v) < 0) resource[field].push(v);
            });
        });

        if (!resource[ids.field].length) errors.push('At least one ' + ids.what + ' is required for ' + provider + ' targets');
        return { resource: resource, errors: errors };
    },

    /**
     * One host per line (commas/spaces also accepted). IPs -> ipRules, names -> fqdnRules.
     * '*' anywhere switches the rule to WILDCARD.
     */
    parseHosts: function (text, ipLogicalName) {
        var out = { fqdnRules: [], ipRules: [], errors: [] };
        var seen = {};
        var exactIps = [];
        var wildIps = [];
        String(text || '').split(/[\s,;]+/).forEach(function (raw) {
            var h = raw.trim().toLowerCase();
            if (!h || seen[h]) return;
            seen[h] = true;
            var wild = h.indexOf('*') >= 0;

            if (IdiraRequestMapper.IPV4.test(h)) {
                var octetsOk = h.split('.').every(function (o) { return o === '*' || parseInt(o, 10) <= 255; });
                if (!octetsOk) { out.errors.push('Invalid IPv4 address: ' + raw); return; }
                (wild ? wildIps : exactIps).push(h);
            } else if (h.indexOf(':') >= 0 && IdiraRequestMapper.IPV6.test(h)) {
                exactIps.push(h);
            } else if (IdiraRequestMapper.FQDN.test(h) && h.length <= 300) {
                out.fqdnRules.push({ operator: wild ? 'WILDCARD' : 'EXACTLY', pattern: h, domain: '' });
            } else {
                out.errors.push('Not a valid hostname or IP: ' + raw);
            }
        });
        if (exactIps.length) out.ipRules.push({ operator: 'EXACTLY', ipAddresses: exactIps, logicalName: ipLogicalName });
        if (wildIps.length) out.ipRules.push({ operator: 'WILDCARD', ipAddresses: wildIps, logicalName: ipLogicalName });
        return out;
    },

    // ------------------------------------------------------------------ SIA DB (framework)

    _map_db: function (req, vars) {
        var method = String(vars.db_auth_method || '');
        var roles = this._list(vars.db_roles);
        var profile;
        switch (method) {
            case 'ldap_auth': profile = { assignGroups: roles }; break;
            case 'db_auth': profile = { roles: roles }; break;
            case 'oracle_auth': profile = { roles: roles, dbaRole: false, sysdbaRole: false, sysoperRole: false }; break;
            case 'mongo_auth': profile = { globalBuiltinRoles: roles, databaseBuiltinRoles: {}, databaseCustomRoles: {} }; break;
            case 'sqlserver_auth': profile = { globalBuiltinRoles: roles, globalCustomRoles: [], databaseBuiltinRoles: {}, databaseCustomRoles: {} }; break;
            case 'rds_iam_user_auth': profile = { dbUser: roles[0] || '' }; break;
            default: profile = null;
        }
        req.db = {
            instances: [{
                name: vars.db_instance_name || '',
                id: vars.db_instance_id || '',
                type: vars.db_instance_type || '',
                authMethod: method,
                profile: profile
            }]
        };
        return [];
    },

    // ------------------------------------------------------------------ SCA cloud (framework)

    _map_cloud: function (req, vars, s) {
        var errors = [];
        var provider = vars.cloud_provider || '';
        // Workspace type only applies to Azure/GCP; ignore a value left over from switching provider.
        var wsType = (provider === 'Azure' || provider === 'GCP') ? (vars.cloud_workspace_type || '') : '';
        var t = { roleId: vars.cloud_role_id || '', workspaceId: vars.cloud_workspace_id || '' };
        var orgId = vars.cloud_org_id || '';
        // Azure dropdowns (optional catalog variables, see AZURE_CHOICES in 10_build_catalog)
        // win over the text fields they replace on the form.
        if (provider === 'Azure') {
            if (vars.azure_directory) orgId = vars.azure_directory;
            if (wsType === 'subscription' && vars.azure_subscription) t.workspaceId = vars.azure_subscription;
        }
        // Azure directory (Entra ID) target: the workspace is the directory itself, so
        // workspaceId = orgId = directory id (idsec-sdk-golang v0.13.0 SCA e2e test data).
        // The form hides cloud_workspace_id for this case.
        if (provider === 'Azure' && wsType === 'directory') {
            t.workspaceId = orgId;
            var role = this._entraRoleId(t.roleId, (s || {}).entraRoleMap);
            if (role.error) errors.push(role.error); else t.roleId = role.id;
        } else if (provider === 'Azure') {
            // Subscription / resource group / resource / management group: Azure RBAC roles.
            var rbac = this._azureRoleId(t.roleId, (s || {}).azureRoleMap);
            if (rbac.error) errors.push(rbac.error); else t.roleId = rbac.id;
        }
        if (provider === 'AWS') {
            var arn = this._awsRoleArn(t.roleId, t.workspaceId, (s || {}).awsRoleMap);
            if (arn.error) errors.push(arn.error); else t.roleId = arn.id;
        }
        if (orgId) t.orgId = orgId;
        if (wsType) t.workspaceType = wsType;
        req.cloud = { provider: provider, targets: [t] };
        return errors;
    },

    /**
     * Entra role name or id -> role template id. A GUID passes through unchanged.
     * overridesJson: optional JSON object {"Role name": "id"} from <scope>.entra_role_map.
     */
    _entraRoleId: function (value, overridesJson) {
        var v = String(value || '').trim();
        if (!v || IdiraRequestMapper.GUID.test(v)) return { id: v };
        var r = this._lookupRole(v, overridesJson, 'entra_role_map', IdiraRequestMapper.ENTRA_ROLES,
            function (id) { return IdiraRequestMapper.GUID.test(id); }, 'a role id (GUID)');
        return r || { error: 'Unknown Entra ID role "' + v + '". Enter the built-in role name exactly as shown in ' +
            'Entra (e.g. Global Reader), or the role ID. Custom roles must be added to the entra_role_map property.' };
    },

    /**
     * Azure RBAC role name, role definition id or roleDefinitions ARM path -> role definition id/path.
     * A GUID or ARM path passes through (the builder prefixes a bare GUID).
     * overridesJson: optional JSON object {"Role name": "id or path"} from <scope>.azure_role_map.
     */
    _azureRoleId: function (value, overridesJson) {
        var v = String(value || '').trim();
        if (!v || IdiraRequestMapper.GUID.test(v) || IdiraRequestMapper.AZURE_ROLE_DEF.test(v)) return { id: v };
        var r = this._lookupRole(v, overridesJson, 'azure_role_map', IdiraRequestMapper.AZURE_ROLES,
            function (id) { return IdiraRequestMapper.GUID.test(id) || IdiraRequestMapper.AZURE_ROLE_DEF.test(id); },
            'a role definition id (GUID or .../roleDefinitions/<guid> path)');
        if (r) return r;
        // Common mix-up: an Entra ID role requested against a subscription.
        if (this._lookupRole(v, '', '', IdiraRequestMapper.ENTRA_ROLES, null, '')) {
            return { error: '"' + v + '" is an Entra ID role, not an Azure resource role. For Entra ID roles choose ' +
                'workspace type "Azure: Directory (Entra ID)".' };
        }
        return { error: 'Unknown Azure role "' + v + '". Enter the built-in role name exactly as shown in the ' +
            'Azure portal (e.g. Reader), or the role definition ID. Custom roles must be added to the azure_role_map property.' };
    },

    /**
     * Shared name lookup: the override property first (validated with isId), then the built-in table.
     * Matching ignores case and extra spaces. Returns { id } / { error }, or null when the name is unknown.
     */
    _lookupRole: function (value, overridesJson, prop, table, isId, idDescription) {
        function norm(n) { return String(n).toLowerCase().replace(/\s+/g, ' ').trim(); }
        var key = norm(value);
        if (overridesJson) {
            var extra;
            try { extra = JSON.parse(overridesJson); } catch (e) {
                return { error: 'System property ' + prop + ' is not valid JSON' };
            }
            for (var o in extra) {
                if (extra.hasOwnProperty(o) && norm(o) === key) {
                    var id = String(extra[o]).trim();
                    if (!isId(id)) return { error: prop + ' entry "' + o + '" is not ' + idDescription };
                    return { id: id };
                }
            }
        }
        for (var n in table) {
            if (table.hasOwnProperty(n) && norm(n) === key) return { id: table[n] };
        }
        return null;
    },

    /**
     * AWS role friendly name / role name / ARN -> IAM role ARN in the request's account.
     * overridesJson: optional JSON object {"Friendly name": "RoleName|path/RoleName|ARN"}
     * from <scope>.aws_role_map.
     */
    _awsRoleArn: function (value, accountId, overridesJson) {
        var v = String(value || '').trim();
        if (!v) return { id: v };
        var acct = String(accountId || '').trim();
        function norm(n) { return String(n).toLowerCase().replace(/\s+/g, ' ').trim(); }
        function resolve(role, source) {
            var m = IdiraRequestMapper.AWS_ROLE_ARN.exec(role);
            if (m) {
                if (acct && m[2] !== acct) {
                    return { error: source + ' ARN ' + role + ' is in account ' + m[2] +
                        ', but the request is for account ' + acct };
                }
                return { id: role };
            }
            if (!IdiraRequestMapper.AWS_ROLE_NAME.test(role)) return null;
            if (!IdiraRequestMapper.AWS_ACCOUNT.test(acct)) {
                return { error: 'An AWS account ID (12 digits) is needed to build the role ARN for "' + role + '"' };
            }
            return { id: 'arn:aws:iam::' + acct + ':role/' + role.replace(/^\//, '') };
        }
        if (overridesJson) {
            var extra;
            try { extra = JSON.parse(overridesJson); } catch (e) {
                return { error: 'System property aws_role_map is not valid JSON' };
            }
            var key = norm(v);
            for (var o in extra) {
                if (extra.hasOwnProperty(o) && norm(o) === key) {
                    var r = resolve(String(extra[o]).trim(), 'aws_role_map entry "' + o + '":');
                    return r || { error: 'aws_role_map entry "' + o + '" is not an IAM role name or role ARN' };
                }
            }
        }
        return resolve(v, 'Role') || { error: 'Unknown AWS role "' + v + '". Enter the IAM role name exactly as ' +
            'it appears in AWS (e.g. ReadOnlyAccessRole) or its role ARN. Friendly names must be added to the ' +
            'aws_role_map property.' };
    },

    // ------------------------------------------------------------------ helpers

    _mapTimeFrame: function (req, vars, ctx) {
        var s = ctx.settings;
        var errors = [];
        var now = this._parse(ctx.now);
        var start = vars.start_time ? this._parse(vars.start_time) : now;
        if (start === null) return ['Start time is not a valid date/time'];
        if (start < now) start = now; // a start in the past just means "now"

        var end = vars.end_time ? this._parse(vars.end_time) : start + s.defaultDurationHours * 3600000;
        if (end === null) return ['End time is not a valid date/time'];

        var hours = (end - start) / 3600000;
        if (end <= start) errors.push('End time must be after start time');
        if (hours > s.maxDurationHours) errors.push('Requested access (' + Math.round(hours) +
            'h) exceeds the maximum of ' + s.maxDurationHours + 'h');

        req.validFrom = this._fmt(start);
        req.validTo = this._fmt(end);
        return errors;
    },

    /** 'yyyy-MM-dd HH:mm:ss' or 'yyyy-MM-ddTHH:mm:ss' (UTC) -> epoch ms */
    _parse: function (v) {
        var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(v || '').trim());
        if (!m) return null;
        return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    },

    _fmt: function (ms) {
        var d = new Date(ms);
        function p(n) { return (n < 10 ? '0' : '') + n; }
        return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + 'T' +
            p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
    },

    _list: function (v) {
        return String(v || '').split(/[,\n]+/).map(function (x) { return x.trim(); })
            .filter(function (x) { return x.length > 0; });
    },

    _int: function (v, fallback) {
        var n = parseInt(v, 10);
        return isNaN(n) ? fallback : n;
    },

    _truncate: function (s, n) {
        return s.length > n ? s.substring(0, n - 3) + '...' : s;
    },

    type: 'IdiraRequestMapper'
};
