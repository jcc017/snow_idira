/**
 * Script Include: IdiraProvisioner
 *
 * Orchestrates the lifecycle. Called from Flow actions, the cancel BR, the UI action
 * and the expiry sweep. Every operation is recorded in the ledger table
 * (<scope>_policy), which is the source of truth for "what did ServiceNow create in Idira".
 *
 *   provision(ritmSysId)            -> create policy for an approved RITM (idempotent)
 *   revokeForRitm(ritmSysId, why)   -> delete the RITM's active policy (idempotent)
 *   sweep()                         -> close out grants whose end time has passed
 *   revokeAllForUser(userSysId, why) -> offboarding: revoke every active grant for a user
 *
 * provision/revoke/revokeForRitm return { success, state, policyId, policyName, message };
 * sweep/revokeAllForUser return counts. None of them throw.
 *
 * Ledger states: pending -> active -> revoked | expired
 *                pending -> failed (retryable) | dry_run
 */
var IdiraProvisioner = Class.create();

IdiraProvisioner.RITM_STATE = { WORK_IN_PROGRESS: 2, CLOSED_COMPLETE: 3, CLOSED_INCOMPLETE: 4, CLOSED_SKIPPED: 7 };

IdiraProvisioner.prototype = {
    initialize: function (config, client) {
        this.config = config || new IdiraConfig();
        this.client = client || new IdiraClient(this.config);
        this.resolver = new IdiraIdentityResolver(this.client, this.config);
        this.mapper = new IdiraRequestMapper();
        this.table = this.config.ledgerTable();
    },

    // =================================================================== provision

    provision: function (ritmSysId) {
        var ritm = new GlideRecord('sc_req_item');
        if (!ritm.get(ritmSysId)) return this._result(false, 'failed', null, null, 'RITM ' + ritmSysId + ' not found');

        var vars = this._variables(ritm);
        var policyType = vars.idira_policy_type || 'vm';

        // Idempotency: never create a second policy for the same RITM.
        var ledger = this._ledgerFor(ritm.getUniqueValue());
        if (ledger && ledger.getValue('state') === 'active') {
            return this._result(true, 'active', ledger.getValue('policy_id'), ledger.getValue('policy_name'),
                'Policy already provisioned for ' + ritm.getValue('number'));
        }
        if (!ledger) {
            ledger = new GlideRecord(this.table);
            ledger.initialize();
            ledger.setValue('request_item', ritm.getUniqueValue());
            ledger.setValue('policy_type', policyType);
            ledger.setValue('attempts', 0);
            ledger.setValue('state', 'pending');
            ledger.insert(); // row exists from here on; all later writes are update()
        }
        ledger.setValue('attempts', parseInt(ledger.getValue('attempts') || 0, 10) + 1);
        ledger.setValue('state', 'pending');
        ledger.setValue('last_error', '');

        // ---- who gets access
        var user = this._requestedFor(ritm);
        if (!user) return this._fail(ledger, ritm, 'RITM has no Requested For user');
        ledger.setValue('requested_for', user.getUniqueValue());

        var p = vars.idira_role ? this.resolver.principalForRole(vars.idira_role)
                                : this.resolver.principalForSysUser(user);
        if (p.error) return this._fail(ledger, ritm, p.error);

        // ---- build payload
        var mapped = this.mapper.map(policyType, vars, {
            ritmNumber: ritm.getValue('number'),
            requestedForName: user.getDisplayValue(),
            principals: [p.principal],
            now: new GlideDateTime().getValue(),
            settings: this._settings()
        });
        ledger.setValue('policy_name', mapped.request.name);
        if (mapped.errors.length) return this._fail(ledger, ritm, mapped.errors.join('; '));

        var builder;
        var payload;
        var name = mapped.request.name;
        try {
            builder = IdiraPolicyBuilder.forType(policyType, this._apis());
            payload = builder.build(mapped.request);
        } catch (e) {
            return this._fail(ledger, ritm, String(e.message || e));
        }
        ledger.setValue('request_payload', JSON.stringify(payload, null, 2));
        ledger.setValue('valid_from', this._gdt(mapped.request.validFrom));
        ledger.setValue('valid_to', this._gdt(mapped.request.validTo));

        // ---- dry run: stop before touching Idira
        if (this.config.getBool('dry_run')) {
            ledger.setValue('state', 'dry_run');
            this._save(ledger);
            this._note(ritm, '[Idira] DRY RUN — policy "' + name +
                '" built but not sent. Review the payload on the Idira Policy ledger record.');
            return this._result(true, 'dry_run', null, name, 'Dry run: payload built, Idira not called');
        }

        // ---- create in Idira
        this._save(ledger);
        var api = builder.api();
        var res = this.client.createPolicy(payload, api);
        if (!res.ok && /UAP1000|unique|already exist/i.test(res.error || '')) {
            // Name collision: most likely a previous attempt succeeded but we lost the response.
            var found = this.client.findPolicyByName(name, api);
            if (found.ok && found.policyId) {
                res = { ok: true, status: 200, policyId: found.policyId, body: found.policy };
            }
        }
        ledger.setValue('last_response', this._clip(JSON.stringify(res.body)));
        if (!res.ok) return this._fail(ledger, ritm, 'Idira rejected the policy: ' + res.error);

        ledger.setValue('policy_id', res.policyId);
        ledger.setValue('state', 'active');
        this._save(ledger);

        this._note(ritm, '[Idira] Created ' + builder.targetCategory() + ' policy "' + name +
            '" (id ' + res.policyId + '), valid ' + mapped.request.validFrom + ' to ' + mapped.request.validTo + ' UTC.');
        ritm.comments = this._grantComment(policyType, mapped.request, user, builder);
        ritm.update();

        return this._result(true, 'active', res.policyId, name, 'Policy created');
    },

    // =================================================================== revoke

    revokeForRitm: function (ritmSysId, reason) {
        var ledger = this._ledgerFor(ritmSysId, 'active');
        if (!ledger) return this._result(true, 'none', null, null, 'No active Idira policy for this request');
        return this.revoke(ledger, reason);
    },

    revoke: function (ledger, reason, finalState) {
        var policyId = ledger.getValue('policy_id');
        var res = this.client.deletePolicy(policyId, this._apiFor(ledger));
        var ritm = new GlideRecord('sc_req_item');
        var hasRitm = ritm.get(ledger.getValue('request_item'));

        if (!res.ok) {
            ledger.setValue('last_error', 'Revoke failed: ' + res.error);
            this._save(ledger);
            if (hasRitm) this._note(ritm, '[Idira] FAILED to revoke policy ' + policyId + ': ' + res.error);
            return this._result(false, ledger.getValue('state'), policyId, ledger.getValue('policy_name'), res.error);
        }

        ledger.setValue('state', finalState || 'revoked');
        ledger.setValue('revoked_at', new GlideDateTime());
        ledger.setValue('last_error', '');
        this._save(ledger);
        if (hasRitm) {
            this._note(ritm, '[Idira] Policy "' + ledger.getValue('policy_name') + '" ' +
                (res.alreadyGone ? 'was already removed in Idira' : 'deleted') + '. Reason: ' + (reason || 'n/a'));
        }
        return this._result(true, ledger.getValue('state'), policyId, ledger.getValue('policy_name'), 'Revoked');
    },

    // =================================================================== offboarding

    /**
     * Revoke every active Idira policy held by a user and close the matching RITMs as
     * Closed Incomplete. Called when SCIM deactivates the user (BR "Idira - Revoke on user
     * deactivation"). Closing the RITM also fires the cancel BR, which is then a no-op
     * because the ledger record is no longer active.
     */
    revokeAllForUser: function (userSysId, reason) {
        var out = { revoked: 0, failed: 0, messages: [] };
        var gr = new GlideRecord(this.table);
        gr.addQuery('requested_for', userSysId);
        gr.addQuery('state', 'active');
        gr.query();
        while (gr.next()) {
            var r = this.revoke(gr, reason || 'User deactivated');
            if (r.success) {
                out.revoked++;
                this._closeRitm(gr.getValue('request_item'), IdiraProvisioner.RITM_STATE.CLOSED_INCOMPLETE,
                    '[Idira] Requester deactivated; access revoked and request closed.');
            } else {
                out.failed++;
                out.messages.push(gr.getValue('policy_name') + ': ' + r.message);
            }
        }
        return out;
    },

    // =================================================================== expiry sweep

    /**
     * Idira enforces timeFrame.toTime natively, so access already stops on time even if
     * ServiceNow is down. The sweep is bookkeeping: mark expired, optionally delete the
     * expired policy (keeps the Idira policy list clean), and close the RITM.
     */
    sweep: function () {
        var done = 0;
        var failed = 0;
        var gr = new GlideRecord(this.table);
        gr.addQuery('state', 'active');
        gr.addQuery('valid_to', '<=', new GlideDateTime());
        gr.setLimit(200);
        gr.query();
        while (gr.next()) {
            var r;
            // SIA policies end on a whole day, not at valid_to, so they must always be deleted.
            if (this.config.getBool('delete_on_expiry') || this._apiFor(gr) !== 'uap') {
                r = this.revoke(gr, 'Access window ended', 'expired');
            } else {
                gr.setValue('state', 'expired');
                this._save(gr);
                r = { success: true };
            }
            if (!r.success) { failed++; continue; }
            done++;
            this._closeRitm(gr.getValue('request_item'), IdiraProvisioner.RITM_STATE.CLOSED_COMPLETE,
                '[Idira] Access window ended; request closed.');
        }
        if (done || failed) gs.info('[Idira] Expiry sweep: ' + done + ' closed, ' + failed + ' failed');
        return { closed: done, failed: failed };
    },

    // =================================================================== helpers

    _variables: function (ritm) {
        var out = {};
        for (var name in ritm.variables) {
            var el = ritm.variables[name];
            if (el === null || el === undefined) continue;
            var v = (typeof el.getValue === 'function') ? el.getValue() : el.toString();
            out[name] = (v === null || v === undefined) ? '' : String(v);
        }
        return out;
    },

    _requestedFor: function (ritm) {
        var id = ritm.getValue('requested_for') || ritm.request.requested_for.toString();
        var user = new GlideRecord('sys_user');
        return (id && user.get(id)) ? user : null;
    },

    /**
     * Requester-facing comment after a successful create. On-prem VM requests get Idira
     * "Connect" deep links (+ SSH commands) via IdiraConnectInfo; other types a plain summary.
     */
    _grantComment: function (policyType, req, user, builder) {
        var summary = 'Your access has been granted via CyberArk Idira (' + builder.targetCategory() +
            '), valid from ' + req.validFrom.replace('T', ' ') + ' to ' + req.validTo.replace('T', ' ') +
            ' UTC. ' + (policyType === 'cloud' ? 'Sign in through Secure Cloud Access.' : 'Connect through Secure Infrastructure Access.');
        if (policyType !== 'vm' || !req.vm || (req.vm.location && req.vm.location !== 'FQDN/IP')) return summary;
        try {
            return '[code]' + IdiraConnectInfo.vmComment({
                subdomain: this.config.get('subdomain'),
                username: user.getValue(this.config.get('user_identity_field')) || '',
                networkId: this.config.get('vm_default_network_id'),
                vm: req.vm,
                validTo: req.validTo
            }) + '[/code]';
        } catch (e) {
            gs.warn('[Idira] Could not build connect links: ' + (e.message || e));
            return summary;
        }
    },

    _apis: function () {
        return { vm: this.config.get('vm_api'), db: this.config.get('db_api') };
    },

    /** 'uap', 'sia' or 'sia_db': which API holds this ledger row's policy (follows vm_api / db_api). */
    _apiFor: function (ledger) {
        try {
            return IdiraPolicyBuilder.forType(ledger.getValue('policy_type'), this._apis()).api();
        } catch (e) {
            return 'uap';
        }
    },

    _ledgerFor: function (ritmSysId, state) {
        var gr = new GlideRecord(this.table);
        gr.addQuery('request_item', ritmSysId);
        if (state) gr.addQuery('state', state);
        gr.orderByDesc('sys_created_on');
        gr.setLimit(1);
        gr.query();
        return gr.next() ? gr : null;
    },

    _settings: function () {
        var c = this.config;
        return {
            prefix: c.get('policy_name_prefix'),
            timeZone: c.get('time_zone'),
            defaultDurationHours: c.getInt('default_duration_hours'),
            maxDurationHours: c.getInt('max_duration_hours'),
            defaultMaxSessionHours: c.getInt('default_max_session_hours'),
            defaultIdleMinutes: c.getInt('default_idle_minutes'),
            ipLogicalName: c.get('vm_ip_logical_name'),
            defaultSshUsername: c.get('vm_default_ssh_username'),
            defaultRdpGroups: c.getList('vm_default_rdp_groups'),
            entraRoleMap: c.get('entra_role_map'),
            azureRoleMap: c.get('azure_role_map'),
            awsRoleMap: c.get('aws_role_map')
        };
    },

    _fail: function (ledger, ritm, message) {
        ledger.setValue('state', 'failed');
        ledger.setValue('last_error', this._clip(message, 4000));
        this._save(ledger);
        this._note(ritm, '[Idira] Provisioning FAILED: ' + message);
        gs.warn('[Idira] ' + ritm.getValue('number') + ': ' + message);
        return this._result(false, 'failed', null, ledger.getValue('policy_name'), message);
    },

    _closeRitm: function (ritmSysId, state, note) {
        var ritm = new GlideRecord('sc_req_item');
        if (!ritm.get(ritmSysId) || ritm.getValue('active') === '0') return;
        ritm.setValue('state', state);
        ritm.work_notes = note;
        ritm.update();
    },

    _note: function (ritm, text) {
        ritm.work_notes = text;
        ritm.update();
    },

    _save: function (gr) {
        return gr.update();
    },

    _gdt: function (isoUtc) {
        var g = new GlideDateTime();
        g.setValue(isoUtc.replace('T', ' '));
        return g;
    },

    _clip: function (s, n) {
        s = String(s || '');
        n = n || 60000;
        return s.length > n ? s.substring(0, n) : s;
    },

    _result: function (success, state, policyId, policyName, message) {
        return { success: success, state: state, policyId: policyId || '', policyName: policyName || '', message: message || '' };
    },

    type: 'IdiraProvisioner'
};
