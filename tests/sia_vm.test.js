'use strict';
// SIA access-policies VM builder (vm_api = sia). Expected shape = what the Idira portal sent
// to POST https://<subdomain>-jit.cyberark.cloud/api/access-policies (captured 2026-11-18).
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const SI = load();

const USER = {
  id: '00000000-0000-4000-8000-0000000000a1',
  name: 'jane.doe@example.com',
  type: 'USER',
  sourceDirectoryName: 'Idira Cloud Directory',
  sourceDirectoryId: '09B9A9B0-6CE8-465F-AB03-65766D33B05E',
};

const SETTINGS = {
  prefix: 'SNOW', timeZone: 'GMT', defaultDurationHours: 8, maxDurationHours: 72,
  defaultMaxSessionHours: 2, defaultIdleMinutes: 10, ipLogicalName: 'defaultNetwork',
  defaultSshUsername: '', defaultRdpGroups: ['Remote Desktop Users'],
};

const CTX = {
  ritmNumber: 'RITM0010004', requestedForName: 'Joshua Clark', principals: [USER],
  now: '2026-11-18 11:00:00', settings: SETTINGS,
};

function build(vars) {
  const { request, errors } = new SI.IdiraRequestMapper().map('vm', vars, CTX);
  assert.deepEqual(plain(errors), [], 'mapper errors');
  return plain(SI.IdiraPolicyBuilder.forType('vm', 'sia').build(request));
}

test('forType picks the SIA builder only when vm_api = sia', () => {
  assert.equal(SI.IdiraPolicyBuilder.forType('vm', 'sia').api(), 'sia');
  assert.equal(SI.IdiraPolicyBuilder.forType('vm', 'uap').api(), 'uap');
  assert.equal(SI.IdiraPolicyBuilder.forType('vm').api(), 'uap');
  assert.equal(SI.IdiraPolicyBuilder.forType('db', 'sia').api(), 'uap');
  assert.equal(SI.IdiraPolicyBuilder.forType('cloud', 'sia').api(), 'uap');
});

test('same-day RDP request matches the portal wire format with exact hours', () => {
  const p = build({
    target_hosts: 'wint-tgt-1.corp.example.com',
    protocol: 'rdp',
    start_time: '2026-11-18 11:30:00',
    end_time: '2026-11-18 12:23:00',
    max_session_hours: '1',
    justification: 'Demo',
  });
  assert.deepEqual(p, {
    policyName: 'SNOW-RITM0010004-VM',
    description: 'ServiceNow RITM0010004 for Joshua Clark: Demo',
    startDate: '2026-11-18',
    endDate: '2026-11-18',
    providersData: {
      OnPrem: {
        fqdnRules: [{ computernamePattern: 'wint-tgt-1', domain: 'corp.example.com', operator: 'EXACTLY' }],
        ipRules: [],
        fqdnRulesConjunction: 'OR',
      },
    },
    userAccessRules: [{
      ruleName: 'SNOW-RITM0010004-VM',
      userData: { groups: [], roles: [], users: [{ name: 'jane.doe@example.com', source: 'Idira Cloud Directory' }] },
      connectionInformation: {
        connectAs: {
          OnPrem: {
            rdp: {
              domainEphemeralUser: null,
              localEphemeralUser: { assignGroups: ['Remote Desktop Users'], enableEphemeralUserReconnect: false },
            },
          },
        },
        idleTime: 10,
        grantAccess: 1,
        fullDays: false,
        daysOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        hoursFrom: '11:30',
        hoursTo: '12:23',
        timeZone: 'GMT',
      },
    }],
    status: 'Enabled',
  });
});

test('multi-day request spans whole days 00:00-23:59', () => {
  const p = build({
    target_hosts: 'wint-tgt-1.corp.example.com',
    protocol: 'rdp',
    start_time: '2026-11-18 22:00:00',
    end_time: '2026-11-19 06:00:00',
  });
  const ci = p.userAccessRules[0].connectionInformation;
  assert.equal(p.startDate, '2026-11-18');
  assert.equal(p.endDate, '2026-11-19');
  assert.equal(ci.hoursFrom, '00:00');
  assert.equal(ci.hoursTo, '23:59');
});

test('wildcard FQDN and IP hosts are passed through; SSH user is a plain string', () => {
  const p = build({
    target_hosts: '*.corp.example.com\n10.0.0.5',
    protocol: 'ssh',
    ssh_username: 'ec2-user',
  });
  assert.deepEqual(p.providersData.OnPrem.fqdnRules,
    [{ computernamePattern: '*.corp.example.com', domain: '', operator: 'WILDCARD' }]);
  assert.deepEqual(p.providersData.OnPrem.ipRules,
    [{ operator: 'EXACTLY', ipAddresses: ['10.0.0.5'], logicalName: 'defaultNetwork' }]);
  assert.deepEqual(p.userAccessRules[0].connectionInformation.connectAs, { OnPrem: { ssh: 'ec2-user' } });
});

test('cloud-hosted VM targets are rejected in SIA mode', () => {
  const { request } = new SI.IdiraRequestMapper().map('vm', {
    target_location: 'AWS', aws_account_ids: '123456789012', protocol: 'ssh', ssh_username: 'ec2-user',
  }, CTX);
  request.vm.location = 'AWS';
  assert.throws(() => SI.IdiraPolicyBuilder.forType('vm', 'sia').build(request), /on-prem \(FQDN\/IP\) targets only/);
});
