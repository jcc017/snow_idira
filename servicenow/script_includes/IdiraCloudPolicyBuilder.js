/**
 * Script Include: IdiraCloudPolicyBuilder   (extends IdiraPolicyBuilder)
 * STATUS: Azure subscription targets verified live (create + revoke, 2026-11-18). AWS/GCP not yet run live.
 *
 * SCA "Cloud console" access policy. Wire format from idsec-sdk-golang v0.13.0
 * (services/policy/cloudaccess — SerializeTargets()): targets are a FLAT list
 *
 *   targets: { targets: [ { roleId, workspaceId, orgId?, workspaceType? }, ... ] }
 *
 *   AWS account       { roleId: 'arn:aws:iam::<acct>:role/<name>', workspaceId: '<acct>' }
 *   AWS organization  { roleId, workspaceId, orgId: '<mgmt acct>' }
 *   Azure             { roleId, workspaceId, orgId: '<directory uuid>', workspaceType: directory|subscription|resource_group|resource|management_group }
 *   Azure directory   { roleId: '<Entra role guid>', workspaceId: '<directory uuid>', orgId: '<directory uuid>', workspaceType: 'directory' }
 *   GCP               { roleId, workspaceId, orgId?, workspaceType: gcp_organization|folder|project }
 *
 * Cloud conditions differ from VM/DB: no idleTime.
 *
 * req.cloud = { provider: 'AWS'|'Azure'|'GCP', targets: [ {roleId, workspaceId, orgId?, workspaceType?} ] }
 */
var IdiraCloudPolicyBuilder = Class.create();

IdiraCloudPolicyBuilder.PROVIDERS = ['AWS', 'Azure', 'GCP'];

IdiraCloudPolicyBuilder.prototype = Object.extendsObject(IdiraPolicyBuilder, {

    targetCategory: function () { return 'Cloud console'; },
    locationType: function (req) { return req.cloud.provider; },

    validateSpecific: function (req) {
        var e = [];
        var c = req.cloud || {};
        if (IdiraCloudPolicyBuilder.PROVIDERS.indexOf(c.provider) < 0) e.push('Cloud provider must be AWS, Azure or GCP');
        if (!c.targets || !c.targets.length) e.push('At least one cloud target (workspace + role) is required');
        (c.targets || []).forEach(function (t) {
            if (!t.roleId || !t.workspaceId) e.push('Cloud target needs roleId and workspaceId');
            if (c.provider === 'Azure' && (!t.orgId || !t.workspaceType)) e.push('Azure target needs orgId (directory id) and workspaceType');
            if (c.provider === 'GCP' && !t.workspaceType) e.push('GCP target needs workspaceType');
        });
        return e;
    },

    buildConditions: function (req) {
        return { accessWindow: this.accessWindow(req), maxSessionDuration: req.maxSessionHours };
    },

    buildSpecific: function (req) {
        var provider = req.cloud.provider;
        var self = this;
        return {
            targets: {
                targets: req.cloud.targets.map(function (t) {
                    var out = { roleId: t.roleId, workspaceId: t.workspaceId };
                    if (provider === 'Azure') self._azureIds(out, t.workspaceType);
                    if (t.orgId) out.orgId = t.orgId;
                    if (t.workspaceType) out.workspaceType = t.workspaceType;
                    return out;
                })
            }
        };
    },

    /**
     * The Idira portal sends Azure ids as ARM paths (captured 2026-11-18):
     *   roleId      "/providers/Microsoft.Authorization/roleDefinitions/<guid>"
     *   workspaceId "subscriptions/<guid>"            (workspaceType subscription)
     * Requesters usually paste bare GUIDs, so add the prefix when it's missing.
     * Directory (Entra ID) targets use Entra role ids, which stay bare GUIDs, and
     * workspaceId = the directory id (idsec-sdk-golang v0.13.0 SCA e2e test data).
     * Other workspace types are passed through unchanged (formats not captured yet).
     */
    _azureIds: function (out, workspaceType) {
        if (workspaceType === 'directory') return;
        var guid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
        if (guid.test(out.roleId)) out.roleId = '/providers/Microsoft.Authorization/roleDefinitions/' + out.roleId;
        if (workspaceType === 'subscription' && guid.test(out.workspaceId)) out.workspaceId = 'subscriptions/' + out.workspaceId;
    },

    type: 'IdiraCloudPolicyBuilder'
});
