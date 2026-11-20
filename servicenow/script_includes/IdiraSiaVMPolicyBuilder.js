/**
 * Script Include: IdiraSiaVMPolicyBuilder   (extends IdiraVMPolicyBuilder)
 *
 * SIA VM access policy for tenants whose VM policies are served by the SIA access-policies
 * API, not UAP:
 *
 *   POST   https://<subdomain>-jit.cyberark.cloud/api/access-policies
 *   DELETE https://<subdomain>-jit.cyberark.cloud/api/access-policies/<policyId>
 *
 * On such tenants UAP answers 401 (empty body) to any targetCategory "VM" create, while the
 * Idira portal creates VM policies through this API. Selected with <scope>.vm_api = sia.
 *
 * Wire format is the one the Idira portal sends (captured 2026-11-18). idsec-sdk-golang
 * v0.13.0 has no client for this API, so the portal is the reference:
 *
 *   { policyName, description, startDate:'yyyy-MM-dd', endDate:'yyyy-MM-dd',
 *     providersData: { OnPrem: { fqdnRules:[{computernamePattern, domain, operator}],
 *                                ipRules:[...], fqdnRulesConjunction:'OR' } },
 *     userAccessRules: [ { ruleName,
 *         userData: { users:[{name, source}], groups:[], roles:[] },
 *         connectionInformation: { connectAs: { OnPrem: { ssh?, rdp? } },
 *             idleTime, grantAccess, fullDays, daysOfWeek:['Mon',...],
 *             hoursFrom:'HH:MM', hoursTo:'HH:MM', timeZone } } ],
 *     status: 'Enabled' }
 *
 * Time window: SIA dates are whole days and hours apply to every day in the range.
 *   - Window within one UTC day -> exact: startDate = endDate, hoursFrom/To = the window.
 *   - Longer window -> startDate..endDate, 00:00-23:59 (or the request's access-window hours).
 *     Access can begin before validFrom on the first day; the expiry sweep deletes the
 *     policy at validTo (it always deletes for SIA - see IdiraProvisioner.sweep).
 *
 * Only on-prem (FQDN/IP) targets are supported here. Unverified against a tenant:
 * the SSH connectAs shape, ipRules shape, and the groups/roles shape in userData.
 */
var IdiraSiaVMPolicyBuilder = Class.create();

IdiraSiaVMPolicyBuilder.DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

IdiraSiaVMPolicyBuilder.prototype = Object.extendsObject(IdiraVMPolicyBuilder, {

    api: function () { return 'sia'; },

    validateSpecific: function (req) {
        var e = IdiraVMPolicyBuilder.prototype.validateSpecific.call(this, req);
        if (this.locationType(req) !== 'FQDN/IP') {
            e.push('SIA access-policies mode supports on-prem (FQDN/IP) targets only, not ' + this.locationType(req));
        }
        return e;
    },

    build: function (req) {
        var errors = this.validate(req);
        if (errors.length) throw new Error('Invalid Idira policy request: ' + errors.join('; '));

        var vm = req.vm;
        var win = this.window(req);
        return {
            policyName: req.name,
            description: req.description || '',
            startDate: win.startDate,
            endDate: win.endDate,
            providersData: {
                OnPrem: {
                    fqdnRules: (vm.fqdnRules || []).map(this._fqdnRule),
                    ipRules: (vm.ipRules || []).map(function (r) {
                        return { operator: r.operator, ipAddresses: r.ipAddresses, logicalName: r.logicalName };
                    }),
                    fqdnRulesConjunction: 'OR'
                }
            },
            userAccessRules: [{
                ruleName: req.name,
                userData: this._userData(req.principals),
                connectionInformation: {
                    connectAs: { OnPrem: this._siaConnectAs(vm) },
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

    /** validFrom/validTo (UTC 'yyyy-MM-ddTHH:mm:ss') -> SIA day range + daily hours. */
    window: function (req) {
        var fromDate = req.validFrom.substring(0, 10);
        var toDate = req.validTo.substring(0, 10);
        var w = req.accessWindow || {};
        var days = (w.days && w.days.length) ? w.days : [0, 1, 2, 3, 4, 5, 6];
        var out = {
            startDate: fromDate,
            endDate: toDate,
            daysOfWeek: days.map(function (d) { return IdiraSiaVMPolicyBuilder.DAY_NAMES[d]; })
        };
        if (fromDate === toDate) {
            out.hoursFrom = req.validFrom.substring(11, 16);
            out.hoursTo = req.validTo.substring(11, 16);
        } else {
            out.hoursFrom = w.fromHour || '00:00';
            out.hoursTo = w.toHour || '23:59';
        }
        return out;
    },

    /** The portal sends host and domain separately: "web01.corp.example" -> web01 + corp.example. */
    _fqdnRule: function (r) {
        var pattern = r.pattern;
        var domain = r.domain || '';
        var dot = pattern.indexOf('.');
        if (!domain && r.operator === 'EXACTLY' && dot > 0) {
            domain = pattern.substring(dot + 1);
            pattern = pattern.substring(0, dot);
        }
        return { computernamePattern: pattern, domain: domain, operator: r.operator };
    },

    _userData: function (principals) {
        var out = { groups: [], roles: [], users: [] };
        (principals || []).forEach(function (p) {
            var entry = { name: p.name, source: p.sourceDirectoryName || '' };
            if (p.type === 'ROLE') out.roles.push(entry);
            else if (p.type === 'GROUP') out.groups.push(entry);
            else out.users.push(entry);
        });
        return out;
    },

    _siaConnectAs: function (vm) {
        var c = {};
        if (vm.ssh) c.ssh = vm.ssh.username;
        if (vm.rdp) {
            var user = {
                assignGroups: vm.rdp.assignGroups || [],
                enableEphemeralUserReconnect: !!vm.rdp.reconnect
            };
            if (vm.rdp.mode === 'domain') {
                user.assignDomainGroups = vm.rdp.assignDomainGroups || [];
                c.rdp = { domainEphemeralUser: user, localEphemeralUser: null };
            } else {
                c.rdp = { domainEphemeralUser: null, localEphemeralUser: user };
            }
        }
        return c;
    },

    type: 'IdiraSiaVMPolicyBuilder'
});
