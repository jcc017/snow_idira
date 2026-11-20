/**
 * Script Include: IdiraConnectInfo
 *
 * PURE (no Glide APIs; unit-tested in tests/connect_info.test.js). Builds the "how to connect"
 * part of the requester-facing RITM comment for an approved SIA VM request:
 *
 *   - a deep link per exact target and protocol that opens the Idira portal on
 *     Infrastructure > Add target, pre-filled (the user clicks "Add and connect"):
 *       https://<subdomain>.cyberark.cloud/userportal/infraaccess/add-target
 *           ?address=<host>&platform=rdp|ssh&networkId=<SIA network id>
 *   - for SSH, a terminal command:
 *       ssh <idira username>#<subdomain>@<host>@<subdomain>.ssh.cyberark.cloud
 *
 * Both formats are copied from a working deployment (screen recording, 2026-11-18).
 * Wildcard host rules have no single address, so they get a hint instead of a link.
 *
 * IdiraConnectInfo.vmComment(opts) -> HTML string (wrap in [code]...[/code] for a journal field)
 *   opts = {
 *     subdomain:   'acme',
 *     username:    'jane.doe@example.com',   Idira username of the requester
 *     networkId:   '<uuid>' | '',                  <scope>.vm_default_network_id
 *     vm:          req.vm from IdiraRequestMapper  { fqdnRules, ipRules, ssh, rdp }
 *     validTo:     'yyyy-MM-ddTHH:mm:ss' (UTC)
 *     maxLinks:    10 (optional)
 *   }
 */
var IdiraConnectInfo = Class.create();

IdiraConnectInfo.PLATFORM_DOMAIN = 'cyberark.cloud';

/** Exact hosts only: [{ address, kind:'fqdn'|'ip' }] and wildcard patterns. */
IdiraConnectInfo.targets = function (vm) {
    var exact = [];
    var wildcards = [];
    ((vm && vm.fqdnRules) || []).forEach(function (r) {
        var host = r.domain ? r.pattern + '.' + r.domain : r.pattern;
        if (r.operator === 'EXACTLY') exact.push({ address: host, kind: 'fqdn' });
        else wildcards.push(host);
    });
    ((vm && vm.ipRules) || []).forEach(function (r) {
        (r.ipAddresses || []).forEach(function (ip) {
            if (r.operator === 'EXACTLY' && ip.indexOf('*') < 0) exact.push({ address: ip, kind: 'ip' });
            else wildcards.push(ip);
        });
    });
    return { exact: exact, wildcards: wildcards };
};

IdiraConnectInfo.addTargetUrl = function (opts, address, platform) {
    var q = 'address=' + encodeURIComponent(address) + '&platform=' + platform;
    if (opts.networkId) q += '&networkId=' + encodeURIComponent(opts.networkId);
    return 'https://' + opts.subdomain + '.' + IdiraConnectInfo.PLATFORM_DOMAIN +
        '/userportal/infraaccess/add-target?' + q;
};

IdiraConnectInfo.sshCommand = function (opts, address) {
    return 'ssh ' + opts.username + '#' + opts.subdomain + '@' + address + '@' +
        opts.subdomain + '.ssh.' + IdiraConnectInfo.PLATFORM_DOMAIN;
};

IdiraConnectInfo.esc = function (s) {
    return String(s === null || s === undefined ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
};

IdiraConnectInfo.vmComment = function (opts) {
    var esc = IdiraConnectInfo.esc;
    var vm = opts.vm || {};
    var t = IdiraConnectInfo.targets(vm);
    var max = opts.maxLinks || 10;
    var protocols = [];
    if (vm.rdp) protocols.push({ id: 'rdp', label: 'RDP', os: 'Windows' });
    if (vm.ssh) protocols.push({ id: 'ssh', label: 'SSH', os: 'Linux' });

    var html = ['<p><b>Your access has been approved.</b></p>'];
    var shown = t.exact.slice(0, max);

    shown.forEach(function (target) {
        protocols.forEach(function (p) {
            var url = IdiraConnectInfo.addTargetUrl(opts, target.address, p.id);
            html.push('<p><a href="' + esc(url) + '" target="_blank">Connect to ' + esc(target.address) +
                ' (' + p.label + ')</a></p>');
        });
    });

    if (shown.length) {
        var oses = protocols.map(function (p) { return '<i>' + p.os + '</i>'; }).join(' or ');
        html.push('<p>The link opens Idira. Choose ' + oses + ' if asked, then click <b>Add and connect</b>. ' +
            'After the first time, the target stays in your Idira <i>Infrastructure</i> list so you can reconnect from there.</p>');
    }

    if (vm.ssh && shown.length) {
        html.push('<p>Or connect from a terminal:</p>');
        shown.forEach(function (target) {
            html.push('<p><code>' + esc(IdiraConnectInfo.sshCommand(opts, target.address)) + '</code></p>');
        });
        html.push('<p>Sign in with your Idira password and MFA' +
            (vm.ssh.username ? ', then pick the user <b>' + esc(vm.ssh.username) + '</b> if asked' : '') + '.</p>');
    }

    if (t.exact.length > shown.length) {
        html.push('<p>Links are shown for the first ' + shown.length + ' of ' + t.exact.length +
            ' hosts. Add the others from <i>Infrastructure &gt; Add target</i> in Idira.</p>');
    }
    if (t.wildcards.length) {
        html.push('<p>Pattern rules (' + esc(t.wildcards.join(', ')) + ') cover more than one host. ' +
            'Add the specific host from <i>Infrastructure &gt; Add target</i> in Idira.</p>');
    }
    if (opts.validTo) {
        html.push('<p>Access ends: ' + esc(opts.validTo.replace('T', ' ')) + ' UTC</p>');
    }
    return html.join('');
};

IdiraConnectInfo.prototype = {
    initialize: function () {},
    type: 'IdiraConnectInfo'
};
