/**
 * Script Include: IdiraConfig
 * Scope:          <your Idira app scope>   Accessible from: This application scope only
 *
 * Central place for every tunable. All values are System Properties created in
 * the app scope, so the real property name is "<scope>.<key>" — e.g.
 * "x_1234_idira.subdomain". The scope prefix is resolved at runtime, so nothing
 * here hard-codes your PDI's vendor prefix.
 */
var IdiraConfig = Class.create();

IdiraConfig.DEFAULTS = {
    // --- Tenant / auth -------------------------------------------------------
    'subdomain': '',                    // ISP tenant NAME: prefix of <name>.cyberark.cloud (NOT the Identity tenant id)
    'identity_url': '',                 // https://<identity-tenant-id>.id.cyberark.cloud
    'vm_api': 'uap',                    // uap | sia — sia = VM policies via https://<subdomain>-jit.cyberark.cloud/api/access-policies
    'db_api': 'uap',                    // uap | sia — sia = DB policies via https://<subdomain>-jit.cyberark.cloud/api/adb/access-policies
    'auth_mode': 'oauth_registry',      // oauth_registry | credential
    'oauth_profile_name': 'Idira',      // Application Registry entry name (auth_mode=oauth_registry)
    'credential_sys_id': '',            // sys_id of a Basic Auth credential (auth_mode=credential)
    'mid_server': '',                   // optional MID server name; blank = direct from instance
    'ledger_table': '',                 // ledger table name override; blank = "<scope>_policy"
    'http_timeout_ms': '30000',

    // --- Behaviour -----------------------------------------------------------
    'dry_run': 'true',                  // build + log payloads but never call Idira. Flip to false when ready.
    'policy_name_prefix': 'SNOW',
    'time_zone': 'GMT',                 // all time frames are sent in UTC/GMT
    'default_duration_hours': '8',      // used when the requester leaves end time blank
    'max_duration_hours': '72',         // hard ceiling on a single grant
    'default_max_session_hours': '2',
    'default_idle_minutes': '10',
    'user_identity_field': 'email',     // sys_user field that equals the Idira Identity Username
    'delete_on_expiry': 'true',         // sweep deletes policies Idira has already expired (cleanup)

    // --- SIA VM specifics ----------------------------------------------------
    'vm_ip_logical_name': 'defaultNetwork', // network logical name used for IP rules — must match SIA
    'vm_default_network_id': '',            // SIA network UUID put in the approval comment's "Connect" deep links (blank = omitted)
    'vm_default_ssh_username': '',          // "connect as" user for SSH when the request doesn't set one
    'vm_default_rdp_groups': 'Remote Desktop Users', // local groups for the RDP ephemeral user (comma separated)

    // --- SCA cloud specifics -------------------------------------------------
    'entra_role_map': '',               // optional JSON {"Role name": "<role id>"}: custom Entra roles / overrides for directory targets
    'azure_role_map': '',               // optional JSON {"Role name": "<role definition id>"}: custom Azure RBAC roles / overrides for subscription etc. targets
    'aws_role_map': ''                  // optional JSON {"Friendly name": "RoleName | path/RoleName | role ARN"}: AWS role names for SCA
};

IdiraConfig.prototype = {
    initialize: function () {
        this.scope = gs.getCurrentScopeName();
    },

    get: function (key) {
        var fallback = IdiraConfig.DEFAULTS.hasOwnProperty(key) ? IdiraConfig.DEFAULTS[key] : '';
        return String(gs.getProperty(this.scope + '.' + key, fallback));
    },

    getInt: function (key) {
        var n = parseInt(this.get(key), 10);
        return isNaN(n) ? parseInt(IdiraConfig.DEFAULTS[key], 10) : n;
    },

    getBool: function (key) {
        return this.get(key).toLowerCase() === 'true';
    },

    getList: function (key) {
        return this.get(key).split(',').map(function (s) { return s.trim(); })
            .filter(function (s) { return s.length > 0; });
    },

    /** Ledger table that tracks every policy this app creates ("<scope>_policy" unless overridden). */
    ledgerTable: function () {
        return this.get('ledger_table') || (this.scope + '_policy');
    },

    /** Unified Access Policies service — serves VM, DB and cloud policies. */
    uapBaseUrl: function () {
        var sub = this.get('subdomain');
        if (!sub) throw new Error('Idira: system property ' + this.scope + '.subdomain is not set');
        return 'https://' + sub + '.uap.cyberark.cloud';
    },

    /** SIA access-policies service — used for VM policies when vm_api = sia. */
    siaBaseUrl: function () {
        var sub = this.get('subdomain');
        if (!sub) throw new Error('Idira: system property ' + this.scope + '.subdomain is not set');
        return 'https://' + sub + '-jit.cyberark.cloud';
    },

    identityBaseUrl: function () {
        var url = this.get('identity_url').replace(/\/+$/, '');
        if (!url) throw new Error('Idira: system property ' + this.scope + '.identity_url is not set');
        return url;
    },

    type: 'IdiraConfig'
};
