'use strict';
// "Connect" deep links + SSH commands in the approval comment (IdiraConnectInfo).
// Formats copied from a working deployment's screen recording (2026-11-18).
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./load');

const { IdiraConnectInfo: C } = load();

const BASE = {
  subdomain: 'acme',
  username: 'jane.doe@example.com',
  networkId: '00000000-0000-4000-8000-000000000001',
  validTo: '2026-11-18T16:00:00',
};

const rdpVm = {
  fqdnRules: [{ operator: 'EXACTLY', pattern: 'wint-tgt-1.corp.example.com', domain: '' }],
  ipRules: [],
  ssh: null,
  rdp: { mode: 'local', assignGroups: ['Remote Desktop Users'] },
};

test('add-target deep link matches the Idira portal URL', () => {
  assert.equal(C.addTargetUrl(BASE, 'wint-tgt-1.corp.example.com', 'rdp'),
    'https://acme.cyberark.cloud/userportal/infraaccess/add-target' +
    '?address=wint-tgt-1.corp.example.com&platform=rdp&networkId=00000000-0000-4000-8000-000000000001');
});

test('networkId is omitted when the property is blank', () => {
  assert.equal(C.addTargetUrl({ ...BASE, networkId: '' }, '10.0.0.5', 'ssh'),
    'https://acme.cyberark.cloud/userportal/infraaccess/add-target?address=10.0.0.5&platform=ssh');
});

test('SSH command uses <user>#<subdomain>@<host>@<subdomain>.ssh.cyberark.cloud', () => {
  assert.equal(C.sshCommand(BASE, 'i-0123456789abcdef0'),
    'ssh jane.doe@example.com#acme@i-0123456789abcdef0@acme.ssh.cyberark.cloud');
});

test('RDP comment: link, Add-and-connect hint, end time, no SSH section', () => {
  const html = C.vmComment({ ...BASE, vm: rdpVm });
  assert.match(html, /Your access has been approved/);
  assert.match(html, /<a href="https:\/\/acme\.cyberark\.cloud\/userportal\/infraaccess\/add-target\?address=wint-tgt-1\.corp\.example\.com&amp;platform=rdp&amp;networkId=00000000[^"]*" target="_blank">Connect to wint-tgt-1\.corp\.example\.com \(RDP\)<\/a>/);
  assert.match(html, /Choose <i>Windows<\/i> if asked, then click <b>Add and connect<\/b>/);
  assert.match(html, /Access ends: 2026-11-18 16:00:00 UTC/);
  assert.doesNotMatch(html, /terminal/);
});

test('SSH + RDP on two hosts: a link per host and protocol, SSH commands, connect-as user', () => {
  const html = C.vmComment({ ...BASE, vm: {
    fqdnRules: [{ operator: 'EXACTLY', pattern: 'web01.corp.example', domain: '' }],
    ipRules: [{ operator: 'EXACTLY', ipAddresses: ['10.0.0.5'], logicalName: 'n' }],
    ssh: { username: 'ec2-user' },
    rdp: { mode: 'local', assignGroups: ['g'] },
  } });
  assert.equal((html.match(/<a href=/g) || []).length, 4);
  assert.match(html, /Connect to 10\.0\.0\.5 \(SSH\)/);
  assert.match(html, /<i>Windows<\/i> or <i>Linux<\/i>/);
  assert.match(html, /<code>ssh jane\.doe@example\.com#acme@web01\.corp\.example@acme\.ssh\.cyberark\.cloud<\/code>/);
  assert.match(html, /pick the user <b>ec2-user<\/b>/);
});

test('wildcard rules get a hint, not a link', () => {
  const html = C.vmComment({ ...BASE, vm: {
    fqdnRules: [{ operator: 'WILDCARD', pattern: '*.corp.example', domain: '' }],
    ipRules: [{ operator: 'WILDCARD', ipAddresses: ['10.1.*.*'], logicalName: 'n' }],
    ssh: null, rdp: { mode: 'local', assignGroups: ['g'] },
  } });
  assert.doesNotMatch(html, /<a href=/);
  assert.match(html, /Pattern rules \(\*\.corp\.example, 10\.1\.\*\.\*\) cover more than one host/);
});

test('long host lists are capped and say so', () => {
  const ips = Array.from({ length: 12 }, (_, i) => `10.0.0.${i + 1}`);
  const html = C.vmComment({ ...BASE, vm: {
    fqdnRules: [], ipRules: [{ operator: 'EXACTLY', ipAddresses: ips, logicalName: 'n' }],
    ssh: null, rdp: { mode: 'local', assignGroups: ['g'] },
  } });
  assert.equal((html.match(/<a href=/g) || []).length, 10);
  assert.match(html, /first 10 of 12 hosts/);
});

test('values are HTML-escaped', () => {
  const html = C.vmComment({ ...BASE, username: 'a"<b>', vm: {
    fqdnRules: [{ operator: 'EXACTLY', pattern: 'h<x>', domain: '' }], ipRules: [],
    ssh: { username: 'u' }, rdp: null,
  } });
  assert.doesNotMatch(html, /<x>|a"<b>/);
  assert.match(html, /h&lt;x&gt;/);
});
