/**
 * Script Include: IdiraIdentityResolver
 *
 * Turns a ServiceNow user (or an Idira role name) into an Idira policy principal:
 *   USER -> { id, name, type:'USER', sourceDirectoryName, sourceDirectoryId }
 *   ROLE -> { id, name, type:'ROLE' }          (source directory not required for roles)
 *
 * Lookups use the same Identity endpoints the idsec SDK uses:
 *   POST <identity>/Redrock/query           "Select ID, Username, DirectoryServiceUuid from User WHERE Username='..'"
 *   GET  <identity>/Core/GetDirectoryServices  -> maps DirectoryServiceUuid -> display name
 */
var IdiraIdentityResolver = Class.create();

// Identity usernames are email-like. Anything else is rejected before it reaches the
// Redrock SQL string, so a crafted sys_user value can't inject into the query.
IdiraIdentityResolver.SAFE_NAME = /^[A-Za-z0-9._@+\- ]{1,256}$/;

IdiraIdentityResolver.prototype = {
    initialize: function (client, config) {
        this.config = config || new IdiraConfig();
        this.client = client || new IdiraClient(this.config);
        this._directories = null;
    },

    /** @param userGr GlideRecord on sys_user */
    principalForSysUser: function (userGr) {
        var field = this.config.get('user_identity_field');
        var username = String(userGr.getValue(field) || '').toLowerCase();
        if (!username) {
            return { error: 'User ' + userGr.getDisplayValue() + ' has no ' + field + ' value to match an Idira identity' };
        }
        return this.principalForUsername(username);
    },

    principalForUsername: function (username) {
        if (!IdiraIdentityResolver.SAFE_NAME.test(username)) {
            return { error: 'Username contains characters not allowed in an Idira lookup: ' + username };
        }
        var res = this.client.redrockQuery(
            "Select ID, Username, DirectoryServiceUuid from User WHERE Username='" + username.toLowerCase() + "'");
        if (!res.ok) return { error: 'Idira user lookup failed: ' + res.error };

        var row = this._firstRow(res.body);
        if (!row) return { error: 'No Idira identity found with Username ' + username };

        var dirId = row.DirectoryServiceUuid || '';
        var dirName = this._directoryName(dirId);
        if (!dirName) return { error: 'Could not resolve directory name for ' + username + ' (directory ' + dirId + ')' };

        return {
            principal: {
                id: row.ID,
                name: row.Username,
                type: 'USER',
                sourceDirectoryName: dirName,
                sourceDirectoryId: dirId
            }
        };
    },

    principalForRole: function (roleName) {
        if (!IdiraIdentityResolver.SAFE_NAME.test(roleName)) {
            return { error: 'Role name contains characters not allowed in an Idira lookup: ' + roleName };
        }
        var res = this.client.redrockQuery("Select ID, Name from Role WHERE Name='" + roleName + "'");
        if (!res.ok) return { error: 'Idira role lookup failed: ' + res.error };
        var row = this._firstRow(res.body);
        if (!row) return { error: 'No Idira role named ' + roleName };
        return { principal: { id: row.ID, name: row.Name, type: 'ROLE' } };
    },

    _firstRow: function (body) {
        var results = body && body.Result && body.Result.Results;
        return (results && results.length) ? results[0].Row : null;
    },

    _directoryName: function (dirId) {
        if (!this._directories) {
            this._directories = {};
            var res = this.client.getDirectoryServices();
            var results = res.ok && res.body && res.body.Result && res.body.Result.Results;
            for (var i = 0; results && i < results.length; i++) {
                var row = results[i].Row || {};
                var id = row.DirectoryServiceUuid || row.directoryServiceUuid;
                if (id) this._directories[id] = row.DisplayName || row.Service;
            }
        }
        return this._directories[dirId] || '';
    },

    type: 'IdiraIdentityResolver'
};
