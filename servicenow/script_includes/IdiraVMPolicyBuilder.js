/**
 * Script Include: IdiraVMPolicyBuilder   (extends IdiraPolicyBuilder)
 *
 * SIA VM access policy. Wire format from idsec-sdk-golang v0.13.0
 * (services/policy/vm/models — Serialize()). `targets` is keyed by the policy locationType:
 *
 *   On-prem   "FQDN/IP": { fqdnRules:[{operator, computernamePattern, domain}],
 *                          ipRules:[{operator, ipAddresses:[], logicalName}] }
 *   Cloud     "AWS":     { regions:[], tags:[{key, value:[]}], vpcIds:[], accountIds:[] }
 *             "Azure":   { regions:[], tags:[{key, value:[]}], resourceGroups:[], vnetIds:[], subscriptions:[] }
 *             "GCP":     { regions:[], labels:[{key, value:[]}], vpcIds:[], projects:[] }
 *
 *   behavior: { connectAs: { ssh: { username },
 *                            rdp: { localEphemeralUser|domainEphemeralUser: {...} } } }
 *
 * req.vm = {
 *   location:  'FQDN/IP' | 'AWS' | 'Azure' | 'GCP',
 *   fqdnRules: [ {operator, pattern, domain?} ],             (FQDN/IP)
 *   ipRules:   [ {operator, ipAddresses:[], logicalName} ],  (FQDN/IP)
 *   cloudResource: { ...wire fields above }                  (AWS/Azure/GCP)
 *   ssh: { username } | null,
 *   rdp: { mode:'local'|'domain', assignGroups:[], assignDomainGroups:[], reconnect:false } | null
 * }
 */
var IdiraVMPolicyBuilder = Class.create();

IdiraVMPolicyBuilder.LOCATIONS = ['FQDN/IP', 'AWS', 'Azure', 'GCP'];
IdiraVMPolicyBuilder.FQDN_OPS = ['EXACTLY', 'WILDCARD', 'PREFIX', 'SUFFIX', 'CONTAINS'];
IdiraVMPolicyBuilder.IP_OPS = ['EXACTLY', 'WILDCARD'];

/** Wire field order + workspace-id field per cloud provider (mirrors the SDK serializers). */
IdiraVMPolicyBuilder.CLOUD_FIELDS = {
    AWS: { ids: 'accountIds', fields: ['regions', 'tags', 'vpcIds', 'accountIds'] },
    Azure: { ids: 'subscriptions', fields: ['regions', 'tags', 'resourceGroups', 'vnetIds', 'subscriptions'] },
    GCP: { ids: 'projects', fields: ['regions', 'labels', 'vpcIds', 'projects'] }
};

IdiraVMPolicyBuilder.prototype = Object.extendsObject(IdiraPolicyBuilder, {

    targetCategory: function () { return 'VM'; },
    locationType: function (req) { return (req.vm && req.vm.location) || 'FQDN/IP'; },

    validateSpecific: function (req) {
        var e = [];
        var vm = req.vm || {};
        var location = this.locationType(req);

        if (IdiraVMPolicyBuilder.LOCATIONS.indexOf(location) < 0) {
            e.push('Unsupported VM target location ' + location);
        } else if (location === 'FQDN/IP') {
            var fqdn = vm.fqdnRules || [];
            var ip = vm.ipRules || [];
            if (!fqdn.length && !ip.length) e.push('At least one target host (FQDN or IP) is required');
            if (fqdn.length + ip.length > 1000) e.push('Too many target rules (max 1000)');
            fqdn.forEach(function (r) {
                if (IdiraVMPolicyBuilder.FQDN_OPS.indexOf(r.operator) < 0) e.push('Bad FQDN operator ' + r.operator);
                if (!r.pattern || r.pattern.length > 300) e.push('FQDN pattern must be 1-300 chars');
            });
            ip.forEach(function (r) {
                if (IdiraVMPolicyBuilder.IP_OPS.indexOf(r.operator) < 0) e.push('Bad IP operator ' + r.operator);
                if (!r.ipAddresses || !r.ipAddresses.length) e.push('IP rule has no addresses');
                if (!r.logicalName) e.push('IP rule needs a logicalName (network name)');
            });
        } else {
            var spec = IdiraVMPolicyBuilder.CLOUD_FIELDS[location];
            var res = vm.cloudResource || {};
            if (!res[spec.ids] || !res[spec.ids].length) e.push(location + ' targets need at least one ' + spec.ids + ' entry');
        }

        if (!vm.ssh && !vm.rdp) e.push('Select at least one protocol (SSH and/or RDP)');
        if (vm.ssh && !vm.ssh.username) e.push('SSH requires a connect-as username');
        if (vm.rdp) {
            if (['local', 'domain'].indexOf(vm.rdp.mode) < 0) e.push('RDP mode must be local or domain');
            var groups = (vm.rdp.assignGroups || []).length + (vm.rdp.assignDomainGroups || []).length;
            if (!groups) e.push('RDP ephemeral user needs at least one group to join');
        }
        return e;
    },

    buildSpecific: function (req) {
        var vm = req.vm;
        var location = this.locationType(req);
        var targets = {};
        targets[location] = (location === 'FQDN/IP') ? this._fqdnIpTargets(vm) : this._cloudTargets(location, vm.cloudResource);
        return { targets: targets, behavior: { connectAs: this._connectAs(vm) } };
    },

    _fqdnIpTargets: function (vm) {
        return {
            fqdnRules: (vm.fqdnRules || []).map(function (r) {
                return { operator: r.operator, computernamePattern: r.pattern, domain: r.domain || '' };
            }),
            ipRules: (vm.ipRules || []).map(function (r) {
                return { operator: r.operator, ipAddresses: r.ipAddresses, logicalName: r.logicalName };
            })
        };
    },

    _cloudTargets: function (location, res) {
        var out = {};
        IdiraVMPolicyBuilder.CLOUD_FIELDS[location].fields.forEach(function (f) {
            out[f] = (res && res[f]) ? res[f] : [];
        });
        return out;
    },

    _connectAs: function (vm) {
        var connectAs = {};
        if (vm.ssh) connectAs.ssh = { username: vm.ssh.username };
        if (vm.rdp) {
            var user = {
                assignGroups: vm.rdp.assignGroups || [],
                enableEphemeralUserReconnect: !!vm.rdp.reconnect
            };
            if (vm.rdp.mode === 'domain') {
                user.assignDomainGroups = vm.rdp.assignDomainGroups || [];
                connectAs.rdp = { domainEphemeralUser: user };
            } else {
                connectAs.rdp = { localEphemeralUser: user };
            }
        }
        return connectAs;
    },

    type: 'IdiraVMPolicyBuilder'
});
