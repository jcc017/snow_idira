/**
 * Script Include: IdiraDBPolicyBuilder   (extends IdiraPolicyBuilder)
 * STATUS: framework — payload matches the SDK serializer but has not been run against a tenant yet.
 *
 * SIA DB access policy. Wire format from idsec-sdk-golang v0.13.0
 * (services/policy/db — serializeProfile()):
 *
 *   targets: { "FQDN/IP": { instances: [ { instanceName, instanceType, instanceId,
 *                                          authenticationMethod, profile: {...} } ] } }
 *
 * The instance must already be onboarded in SIA (instanceId = SIA database target id).
 *
 * req.db = { instances: [ { name, id, type, authMethod, profile } ] }
 *   authMethod / profile shape:
 *     ldap_auth          { assignGroups: [] }
 *     db_auth            { roles: [] }
 *     oracle_auth        { roles: [], dbaRole, sysdbaRole, sysoperRole }
 *     mongo_auth         { globalBuiltinRoles: [], databaseBuiltinRoles: {}, databaseCustomRoles: {} }
 *     sqlserver_auth     { globalBuiltinRoles: [], globalCustomRoles: [], databaseBuiltinRoles: {}, databaseCustomRoles: {} }
 *     rds_iam_user_auth  { dbUser }
 */
var IdiraDBPolicyBuilder = Class.create();

IdiraDBPolicyBuilder.AUTH_METHODS = ['ldap_auth', 'db_auth', 'oracle_auth', 'mongo_auth', 'sqlserver_auth', 'rds_iam_user_auth'];

IdiraDBPolicyBuilder.prototype = Object.extendsObject(IdiraPolicyBuilder, {

    targetCategory: function () { return 'DB'; },
    locationType: function () { return 'FQDN/IP'; },

    validateSpecific: function (req) {
        var e = [];
        var instances = (req.db && req.db.instances) || [];
        if (!instances.length) e.push('At least one database instance is required');
        if (instances.length > 1000) e.push('Too many database instances (max 1000)');
        instances.forEach(function (i) {
            if (!i.name || !i.id || !i.type) e.push('Database instance needs name, id and type');
            if (IdiraDBPolicyBuilder.AUTH_METHODS.indexOf(i.authMethod) < 0) e.push('Unsupported DB auth method ' + i.authMethod);
            if (!i.profile) e.push('Database instance ' + i.name + ' is missing an auth profile');
            if (i.authMethod === 'rds_iam_user_auth' && i.profile && !i.profile.dbUser) e.push('rds_iam_user_auth needs dbUser');
        });
        return e;
    },

    buildSpecific: function (req) {
        return {
            targets: {
                'FQDN/IP': {
                    instances: req.db.instances.map(function (i) {
                        return {
                            instanceName: i.name,
                            instanceType: i.type,
                            instanceId: i.id,
                            authenticationMethod: i.authMethod,
                            profile: i.profile
                        };
                    })
                }
            }
        };
    },

    type: 'IdiraDBPolicyBuilder'
});
