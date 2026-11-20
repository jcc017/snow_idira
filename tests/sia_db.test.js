'use strict';
// SIA DB builder (db_api = sia). Expected shape = what the Idira portal sent to
// POST https://<subdomain>-jit.cyberark.cloud/api/adb/access-policies (captured 2026-11-18).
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

const CTX = {
  ritmNumber: 'RITM0010007', requestedForName: 'Joshua Clark', principals: [USER],
  now: '2026-11-18 13:00:00',
  settings: {
    prefix: 'SNOW', timeZone: 'GMT', defaultDurationHours: 8, maxDurationHours: 72,
    defaultMaxSessionHours: 2, defaultIdleMinutes: 10, ipLogicalName: 'defaultNetwork',
    defaultSshUsername: '', defaultRdpGroups: ['Remote Desktop Users'],
  },
};

const APIS = { vm: 'sia', db: 'sia' };

function mapped(vars) {
  const { request, errors } = new SI.IdiraRequestMapper().map('db', vars, CTX);
  assert.deepEqual(plain(errors), [], 'mapper errors');
  return request;
}

test('forType picks the SIA DB builder only when db_api = sia', () => {
  assert.equal(SI.IdiraPolicyBuilder.forType('db', APIS).api(), 'sia_db');
  assert.equal(SI.IdiraPolicyBuilder.forType('db', { vm: 'sia', db: 'uap' }).api(), 'uap');
  assert.equal(SI.IdiraPolicyBuilder.forType('db', 'sia').api(), 'uap'); // string = VM setting only
  assert.equal(SI.IdiraPolicyBuilder.forType('vm', APIS).api(), 'sia');
});

test('Postgres request matches the portal wire format', () => {
  const p = plain(SI.IdiraPolicyBuilder.forType('db', APIS).build(mapped({
    db_instance_name: 'orders-postgresql',
    db_instance_type: 'Postgres',
    db_auth_method: 'db_auth',
    db_roles: 'pg_read_all_data',
    start_time: '2026-11-18 14:00:00',
    end_time: '2026-11-18 16:00:00',
    justification: 'Reporting',
  })));
  assert.deepEqual(p, {
    policyName: 'SNOW-RITM0010007-DB',
    description: 'ServiceNow RITM0010007 for Joshua Clark: Reporting',
    startDate: '2026-11-18',
    endDate: '2026-11-18',
    providersData: { postgres: { resources: ['orders-postgresql'] } },
    userAccessRules: [{
      ruleName: 'SNOW-RITM0010007-DB',
      userData: { groups: [], roles: [], users: [{ name: 'jane.doe@example.com', source: 'Idira Cloud Directory' }] },
      connectionInformation: {
        connectAs: { dbAuth: [{ roles: ['pg_read_all_data'], appliedTo: [{ name: 'orders-postgresql', type: 'resource' }] }] },
        idleTime: 10,
        grantAccess: 2,
        fullDays: false,
        daysOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        hoursFrom: '14:00',
        hoursTo: '16:00',
        timeZone: 'GMT',
      },
    }],
    status: 'Enabled',
  });
});

test('SIA target ID is not required in SIA mode', () => {
  const req = mapped({ db_instance_name: 'db1', db_instance_type: 'PostgreSQL', db_auth_method: 'db_auth', db_roles: 'r1, r2' });
  const p = plain(SI.IdiraPolicyBuilder.forType('db', APIS).build(req));
  assert.deepEqual(p.providersData, { postgres: { resources: ['db1'] } });
  assert.deepEqual(p.userAccessRules[0].connectionInformation.connectAs.dbAuth[0].roles, ['r1', 'r2']);
});

test('only the db_auth method is accepted, and it needs roles', () => {
  const b = SI.IdiraPolicyBuilder.forType('db', APIS);
  assert.throws(() => b.build(mapped({ db_instance_name: 'db1', db_instance_type: 'Postgres', db_auth_method: 'ldap_auth', db_roles: 'g' })),
    /Local DB user \(roles\)" method only/);
  assert.throws(() => b.build(mapped({ db_instance_name: 'db1', db_instance_type: 'Postgres', db_auth_method: 'db_auth', db_roles: '' })),
    /at least one database role/);
});
