/**
 * Script Include: IdiraClient
 *
 * Thin HTTP client for the Idira (CyberArk) platform:
 *   - OAuth2 client-credentials token from the Identity tenant (/oauth2/platformtoken)
 *   - Unified Access Policies API: https://<subdomain>.uap.cyberark.cloud/api/policies
 *   - Identity admin APIs (Redrock query, directory services) for principal lookup
 *
 * Endpoints and payload shapes mirror cyberark/idsec-sdk-golang v0.13.0
 * (pkg/services/policy/common/idsec_policy_base_service.go).
 *
 * Every call returns { ok, status, body, error } — it never throws on HTTP errors,
 * so callers (Flow actions, BRs) can record failures instead of aborting.
 * Tokens and secrets are never logged.
 */
var IdiraClient = Class.create();

IdiraClient.prototype = {
    initialize: function (config) {
        this.config = config || new IdiraConfig();
        this._token = null;
        this._tokenExpiresAt = 0;
    },

    // ------------------------------------------------------------------ policies

    /**
     * api = 'uap' (default): POST <uap>/api/policies
     * api = 'sia':           POST <subdomain>-jit/api/access-policies (VM on tenants where UAP refuses VM)
     * api = 'sia_db':        POST <subdomain>-jit/api/adb/access-policies (DB, same situation)
     */
    createPolicy: function (payload, api) {
        var res = this._call('POST', this._policiesUrl(api), payload);
        if (res.ok) {
            res.policyId = res.body && (res.body.policyId || res.body.policy_id || res.body.id ||
                (res.body.metadata && res.body.metadata.policyId));
            if (!res.policyId && (api === 'sia' || api === 'sia_db')) {
                // Response shape not yet confirmed for SIA; recover the id by name.
                var found = this.findPolicyByName(payload.policyName, api);
                if (found.ok && found.policyId) res.policyId = found.policyId;
            }
            if (!res.policyId) {
                res.ok = false;
                res.error = 'Create returned HTTP ' + res.status + ' but no policyId in response';
            }
        }
        return res;
    },

    getPolicy: function (policyId) {
        return this._call('GET', this.config.uapBaseUrl() + '/api/policies/' + encodeURIComponent(policyId));
    },

    updatePolicy: function (policyId, payload) {
        return this._call('PUT', this.config.uapBaseUrl() + '/api/policies/' + encodeURIComponent(policyId), payload);
    },

    /** 404 is reported as ok with alreadyGone=true so revocation is idempotent. */
    deletePolicy: function (policyId, api) {
        var res = this._call('DELETE', this._policiesUrl(api) + '/' + encodeURIComponent(policyId));
        if (res.status === 404) {
            res.ok = true;
            res.alreadyGone = true;
        }
        return res;
    },

    /**
     * Exact-name lookup. Used to recover when a create succeeded but the response was lost.
     * Sets res.policy (raw record) and res.policyId.
     */
    findPolicyByName: function (name, api) {
        var res;
        var i;
        if (api === 'sia' || api === 'sia_db') {
            res = this._call('GET', this._policiesUrl(api) + '?limit=100&offset=0&sort=' + encodeURIComponent('updatedOn desc'));
            if (!res.ok) return res;
            res.policy = null;
            var items = (res.body && res.body.items) || [];
            for (i = 0; i < items.length; i++) {
                if (items[i].policyName === name) {
                    res.policy = items[i];
                    res.policyId = items[i].policyId;
                    break;
                }
            }
            return res;
        }
        res = this._call('GET', this._policiesUrl('uap') + '?limit=50&q=' + encodeURIComponent(name));
        if (!res.ok) return res;
        res.policy = null;
        var results = (res.body && res.body.results) || [];
        for (i = 0; i < results.length; i++) {
            if (results[i].metadata && results[i].metadata.name === name) {
                res.policy = results[i];
                res.policyId = results[i].metadata.policyId;
                break;
            }
        }
        return res;
    },

    _policiesUrl: function (api) {
        if (api === 'sia') return this.config.siaBaseUrl() + '/api/access-policies';
        if (api === 'sia_db') return this.config.siaBaseUrl() + '/api/adb/access-policies';
        return this.config.uapBaseUrl() + '/api/policies';
    },

    // ------------------------------------------------------------------ identity

    redrockQuery: function (sql) {
        return this._call('POST', this.config.identityBaseUrl() + '/Redrock/query', { Script: sql });
    },

    getDirectoryServices: function () {
        return this._call('GET', this.config.identityBaseUrl() + '/Core/GetDirectoryServices');
    },

    // ------------------------------------------------------------------ auth

    getToken: function () {
        var now = new Date().getTime();
        if (this._token && now < this._tokenExpiresAt - 60000) return this._token;

        var mode = this.config.get('auth_mode');
        var tok = (mode === 'credential') ? this._tokenFromCredential() : this._tokenFromOAuthRegistry();
        this._token = tok.accessToken;
        this._tokenExpiresAt = now + (tok.expiresIn || 900) * 1000;
        return this._token;
    },

    /**
     * Uses System OAuth > Application Registry ("Connect to a third party OAuth Provider")
     * with grant type Client Credentials and Token URL <identity_url>/oauth2/platformtoken.
     * ServiceNow stores the client secret encrypted.
     */
    _tokenFromOAuthRegistry: function () {
        var client = new sn_auth.GlideOAuthClient();
        var resp = client.requestToken(this.config.get('oauth_profile_name'),
            JSON.stringify({ grant_type: 'client_credentials' }));
        var token = resp && resp.getToken();
        if (!token || !token.getAccessToken()) {
            var err = resp ? resp.getErrorMessage() : 'no response';
            throw new Error('Idira auth failed via OAuth registry "' +
                this.config.get('oauth_profile_name') + '": ' + err);
        }
        return { accessToken: token.getAccessToken(), expiresIn: token.getExpiresIn() };
    },

    /** Fallback: Basic Auth credential record holds client id (user) + secret (password). */
    _tokenFromCredential: function () {
        var cred = new sn_cc.StandardCredentialsProvider().getCredentialByID(this.config.get('credential_sys_id'));
        if (!cred) throw new Error('Idira auth failed: credential ' + this.config.get('credential_sys_id') + ' not found');

        var rm = new sn_ws.RESTMessageV2();
        rm.setEndpoint(this.config.identityBaseUrl() + '/oauth2/platformtoken');
        rm.setHttpMethod('POST');
        rm.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
        rm.setRequestBody('grant_type=client_credentials' +
            '&client_id=' + encodeURIComponent(cred.getAttribute('user_name')) +
            '&client_secret=' + encodeURIComponent(cred.getAttribute('password')));
        this._applyTransport(rm);

        var resp = rm.execute();
        var status = resp.getStatusCode();
        var body = this._parse(resp.getBody());
        if (status !== 200 || !body || !body.access_token) {
            throw new Error('Idira auth failed: HTTP ' + status + ' ' + ((body && body.error_description) || ''));
        }
        return { accessToken: body.access_token, expiresIn: parseInt(body.expires_in, 10) };
    },

    // ------------------------------------------------------------------ transport

    _call: function (method, url, payload, isRetry) {
        var result = { ok: false, status: 0, body: null, error: null, method: method, url: url };
        try {
            var rm = new sn_ws.RESTMessageV2();
            rm.setEndpoint(url);
            rm.setHttpMethod(method);
            rm.setRequestHeader('Authorization', 'Bearer ' + this.getToken());
            rm.setRequestHeader('Accept', 'application/json');
            rm.setRequestHeader('X-IDAP-NATIVE-CLIENT', 'true');
            if (payload !== undefined && payload !== null) {
                rm.setRequestHeader('Content-Type', 'application/json');
                rm.setRequestBody(JSON.stringify(payload));
            }
            this._applyTransport(rm);

            var resp = rm.execute();
            result.status = resp.getStatusCode();
            result.body = this._parse(resp.getBody());

            if (result.status === 401 && !isRetry) {
                this._token = null; // token expired or revoked — refresh once
                return this._call(method, url, payload, true);
            }
            result.ok = result.status >= 200 && result.status < 300;
            if (!result.ok) {
                result.error = 'HTTP ' + result.status + ': ' + this._errorText(result.body, resp);
            }
        } catch (e) {
            result.error = String(e.message || e);
        }
        if (!result.ok) gs.warn('[Idira] ' + method + ' ' + url + ' failed: ' + result.error);
        return result;
    },

    _applyTransport: function (rm) {
        rm.setHttpTimeout(this.config.getInt('http_timeout_ms'));
        var mid = this.config.get('mid_server');
        if (mid) rm.setMIDServer(mid);
    },

    _parse: function (text) {
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return { raw: String(text) }; }
    },

    _errorText: function (body, resp) {
        if (!body) return resp.getErrorMessage() || 'empty response';
        // UAP errors look like {"code":"UAP1000","message":"The policy name must be unique", ...}
        if (body.code || body.message) return (body.code ? body.code + ' ' : '') + (body.message || '');
        if (body.Message) return body.Message; // Identity-style errors
        return JSON.stringify(body).substring(0, 1000);
    },

    type: 'IdiraClient'
};
