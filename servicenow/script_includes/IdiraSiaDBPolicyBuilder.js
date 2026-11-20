/**
 * Script Include: IdiraSiaDBPolicyBuilder   (extends IdiraDBPolicyBuilder)
 *
 * SIA DB access policy for tenants whose DB policies are served by the SIA API, not UAP:
 *
 *   POST   https://<subdomain>-jit.cyberark.cloud/api/adb/access-policies
 *   DELETE https://<subdomain>-jit.cyberark.cloud/api/adb/access-policies/<policyId>   (assumed, as for VM)
 *
 * Selected with <scope>.db_api = sia. Wire format is the one the Idira portal sends
 * (captured 2026-11-18); the SDK has no client for this API:
 *
 *   { policyName, description, startDate:'yyyy-MM-dd', endDate:'yyyy-MM-dd',
 *     providersData: { <engine>: { resources: ['<database name in SIA>'] } },
 *     userAccessRules: [ { ruleName,
 *         userData: { users:[{name, source}], groups:[], roles:[] },
 *         connectionInformation: {
 *             connectAs: { dbAuth: [ { roles:[...], appliedTo:[{name, type:'resource'}] } ] },
 *             idleTime, grantAccess, fullDays, daysOfWeek, hoursFrom, hoursTo, timeZone } } ],
 *     status: 'Enabled' }
 *
 * Time window: same rules as IdiraSiaVMPolicyBuilder (whole days + daily hours; the sweep
 * deletes at validTo). Only the db_auth method (local DB roles) is supported - it is the only
 * connectAs shape seen from the portal. Engine keys other than "postgres" are unverified.
 */
var IdiraSiaDBPolicyBuilder = Class.create();

/** Free-text "Database type" -> SIA providersData key. Only "postgres" is confirmed. */
IdiraSiaDBPolicyBuilder.ENGINES = {
    postgres: 'postgres', postgresql: 'postgres',
    mysql: 'mysql', mariadb: 'mariadb',
    mssql: 'mssql', sqlserver: 'mssql', 'sql server': 'mssql',
    oracle: 'oracle',
    mongo: 'mongo', mongodb: 'mongo'
};

IdiraSiaDBPolicyBuilder.prototype = Object.extendsObject(IdiraDBPolicyBuilder, {

    api: function () { return 'sia_db'; },

    engine: function (type) {
        var t = String(type || '').trim().toLowerCase();
        return IdiraSiaDBPolicyBuilder.ENGINES[t] || t;
    },

    /** No instanceId needed: SIA addresses databases by their onboarded name. */
    validateSpecific: function (req) {
        var e = [];
        var instances = (req.db && req.db.instances) || [];
        if (!instances.length) e.push('At least one database instance is required');
        var self = this;
        instances.forEach(function (i) {
            if (!i.name) e.push('Database instance needs its name as onboarded in SIA');
            if (!self.engine(i.type)) e.push('Database instance ' + i.name + ' needs a database type (e.g. Postgres)');
            if (i.authMethod !== 'db_auth') {
                e.push('SIA DB mode supports the "Local DB user (roles)" method only, not ' + i.authMethod);
            } else if (!i.profile || !i.profile.roles || !i.profile.roles.length) {
                e.push('Enter at least one database role');
            }
        });
        return e;
    },

    build: function (req) {
        var errors = this.validate(req);
        if (errors.length) throw new Error('Invalid Idira policy request: ' + errors.join('; '));

        var self = this;
        var providers = {};
        var dbAuth = [];
        req.db.instances.forEach(function (i) {
            var key = self.engine(i.type);
            if (!providers[key]) providers[key] = { resources: [] };
            providers[key].resources.push(i.name);
            dbAuth.push({ roles: i.profile.roles, appliedTo: [{ name: i.name, type: 'resource' }] });
        });

        var win = IdiraSiaVMPolicyBuilder.prototype.window.call(this, req);
        return {
            policyName: req.name,
            description: req.description || '',
            startDate: win.startDate,
            endDate: win.endDate,
            providersData: providers,
            userAccessRules: [{
                ruleName: req.name,
                userData: IdiraSiaVMPolicyBuilder.prototype._userData.call(this, req.principals),
                connectionInformation: {
                    connectAs: { dbAuth: dbAuth },
                    idleTime: req.idleMinutes || null,
                    grantAccess: req.maxSessionHours,
                    fullDays: false,
                    daysOfWeek: win.daysOfWeek,
                    hoursFrom: win.hoursFrom,
                    hoursTo: win.hoursTo,
                    timeZone: req.timeZone || 'GMT'
                }
            }],
            status: 'Enabled'
        };
    },

    type: 'IdiraSiaDBPolicyBuilder'
});
