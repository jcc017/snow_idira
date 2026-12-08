'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./load');

const SI = load();

const USER = {
  id: '00000000-0000-4000-8000-0000000000a2',
  name: 'jane.doe@corp.example',
  type: 'USER',
  sourceDirectoryName: 'CyberArk Cloud Directory',
  sourceDirectoryId: '09B9A9B0-6CE8-465F-AB03-65766D33B05E',
};

const SETTINGS = {
  prefix: 'SNOW', timeZone: 'GMT', defaultDurationHours: 8, maxDurationHours: 72,
  defaultMaxSessionHours: 2, defaultIdleMinutes: 10, ipLogicalName: 'defaultNetwork',
  defaultSshUsername: 'ec2-user', defaultRdpGroups: ['Remote Desktop Users'],
};

const CTX = {
  ritmNumber: 'RITM0010001', requestedForName: 'Jane Doe', principals: [USER],
  now: '2026-11-04 15:00:00', settings: SETTINGS,
};

function mapAndBuild(type, vars, ctx = CTX) {
  const mapper = new SI.IdiraRequestMapper();
  const { request, errors } = mapper.map(type, vars, ctx);
  assert.deepEqual(plain(errors), [], 'mapper errors');
  return plain(SI.IdiraPolicyBuilder.forType(type).build(request));
}

// ------------------------------------------------------------------ host parsing

test('parseHosts splits FQDNs, exact IPs and wildcard IPs', () => {
  const m = new SI.IdiraRequestMapper();
  const r = plain(m.parseHosts('web01.corp.example\n10.0.0.5, 10.0.0.6\n10.1.*.*\n*.db.corp.example\nWEB01.corp.example', 'net1'));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.fqdnRules, [
    { operator: 'EXACTLY', pattern: 'web01.corp.example', domain: '' },
    { operator: 'WILDCARD', pattern: '*.db.corp.example', domain: '' },
  ]);
  assert.deepEqual(r.ipRules, [
    { operator: 'EXACTLY', ipAddresses: ['10.0.0.5', '10.0.0.6'], logicalName: 'net1' },
    { operator: 'WILDCARD', ipAddresses: ['10.1.*.*'], logicalName: 'net1' },
  ]);
});

test('parseHosts rejects junk and out-of-range octets', () => {
  const m = new SI.IdiraRequestMapper();
  // whitespace splits "bad host'; drop" into 3 tokens; bare "bad"/"drop" are legal short hostnames
  const r = plain(m.parseHosts("10.0.0.300\nbad host'; drop\n", 'n'));
  assert.deepEqual(r.errors, ['Invalid IPv4 address: 10.0.0.300', "Not a valid hostname or IP: host'"]);
  assert.deepEqual(r.fqdnRules.map((f) => f.pattern), ['bad', 'drop']);
});

// ------------------------------------------------------------------ VM payload

test('VM policy payload matches the UAP wire format', () => {
  const p = mapAndBuild('vm', {
    target_hosts: 'web01.corp.example\n10.0.0.5',
    protocol: 'both',
    ssh_username: 'ec2-user',
    start_time: '2026-11-04 16:00:00',
    end_time: '2026-11-04 20:00:00',
    max_session_hours: '4',
    justification: 'CHG0001234 patching',
  });

  assert.deepEqual(p, {
    metadata: {
      name: 'SNOW-RITM0010001-VM',
      description: 'ServiceNow RITM0010001 for Jane Doe: CHG0001234 patching',
      status: { status: 'Active' },
      timeFrame: { fromTime: '2026-11-04T16:00:00', toTime: '2026-11-04T20:00:00' },
      policyEntitlement: { targetCategory: 'VM', locationType: 'FQDN/IP', policyType: 'Recurring' },
      policyTags: ['servicenow', 'RITM0010001'],
      timeZone: 'GMT',
    },
    principals: [USER],
    delegationClassification: 'Unrestricted',
    conditions: {
      accessWindow: { daysOfTheWeek: [0, 1, 2, 3, 4, 5, 6] },
      maxSessionDuration: 4,
      idleTime: 10,
    },
    targets: {
      'FQDN/IP': {
        fqdnRules: [{ operator: 'EXACTLY', computernamePattern: 'web01.corp.example', domain: '' }],
        ipRules: [{ operator: 'EXACTLY', ipAddresses: ['10.0.0.5'], logicalName: 'defaultNetwork' }],
      },
    },
    behavior: {
      connectAs: {
        ssh: { username: 'ec2-user' },
        rdp: { localEphemeralUser: { assignGroups: ['Remote Desktop Users'], enableEphemeralUserReconnect: false } },
      },
    },
  });
});

test('VM: SSH only omits rdp; blank times default to now + default duration', () => {
  const p = mapAndBuild('vm', { target_hosts: 'linux01.corp.example', protocol: 'ssh' });
  assert.deepEqual(p.behavior, { connectAs: { ssh: { username: 'ec2-user' } } });
  assert.deepEqual(p.metadata.timeFrame, { fromTime: '2026-11-04T15:00:00', toTime: '2026-11-04T23:00:00' });
});

test('VM: RDP domain ephemeral user', () => {
  const p = mapAndBuild('vm', {
    target_hosts: 'win01.corp.example', protocol: 'rdp', rdp_mode: 'domain',
    rdp_groups: 'Administrators', rdp_domain_groups: 'CORP\\Server Admins',
  });
  assert.deepEqual(p.behavior.connectAs, {
    rdp: { domainEphemeralUser: { assignGroups: ['Administrators'], enableEphemeralUserReconnect: false, assignDomainGroups: ['CORP\\Server Admins'] } },
  });
});

test('ROLE principals omit source directory fields', () => {
  const role = { id: 'role-id', name: 'Linux Admins', type: 'ROLE' };
  const p = mapAndBuild('vm', { target_hosts: 'a.example', protocol: 'ssh' }, { ...CTX, principals: [role] });
  assert.deepEqual(p.principals, [role]);
});

// ------------------------------------------------------------------ validation

test('mapper enforces max duration and end after start', () => {
  const m = new SI.IdiraRequestMapper();
  const tooLong = plain(m.map('vm', { target_hosts: 'a.example', start_time: '2026-11-04 16:00:00', end_time: '2026-11-10 16:00:00' }, CTX));
  assert.match(tooLong.errors.join(), /exceeds the maximum of 72h/);
  const backwards = plain(m.map('vm', { target_hosts: 'a.example', start_time: '2026-11-04 16:00:00', end_time: '2026-11-04 15:30:00' }, CTX));
  assert.match(backwards.errors.join(), /End time must be after start time/);
});

test('past start time is clamped to now', () => {
  const p = mapAndBuild('vm', { target_hosts: 'a.example', start_time: '2026-11-01 08:00:00', end_time: '2026-11-04 18:00:00' });
  assert.equal(p.metadata.timeFrame.fromTime, '2026-11-04T15:00:00');
});

test('VM builder rejects missing targets, protocol and SSH user', () => {
  const m = new SI.IdiraRequestMapper();
  const { request } = m.map('vm', { target_hosts: '', protocol: 'ssh' },
    { ...CTX, settings: { ...SETTINGS, defaultSshUsername: '' } });
  const errs = plain(new SI.IdiraVMPolicyBuilder().validate(request));
  assert.ok(errs.some((e) => /At least one target host/.test(e)));
  assert.ok(errs.some((e) => /SSH requires a connect-as username/.test(e)));
  assert.throws(() => new SI.IdiraVMPolicyBuilder().build(request), /Invalid Idira policy request/);
});

test('USER principal without directory info is rejected', () => {
  const m = new SI.IdiraRequestMapper();
  const { request } = m.map('vm', { target_hosts: 'a.example', protocol: 'ssh' },
    { ...CTX, principals: [{ id: 'x', name: 'x@y', type: 'USER' }] });
  assert.ok(plain(new SI.IdiraVMPolicyBuilder().validate(request)).some((e) => /sourceDirectoryName/.test(e)));
});

test('unknown policy type throws from registry', () => {
  assert.throws(() => SI.IdiraPolicyBuilder.forType('k8s'), /unsupported policy type/);
});

// ------------------------------------------------------------------ DB + Cloud framework

test('DB policy payload (framework)', () => {
  const p = mapAndBuild('db', {
    db_instance_name: 'orders-pg', db_instance_id: '1234', db_instance_type: 'Postgres',
    db_auth_method: 'db_auth', db_roles: 'pg_read_all_data, app_rw',
  });
  assert.equal(p.metadata.policyEntitlement.targetCategory, 'DB');
  assert.deepEqual(p.targets, {
    'FQDN/IP': { instances: [{
      instanceName: 'orders-pg', instanceType: 'Postgres', instanceId: '1234',
      authenticationMethod: 'db_auth', profile: { roles: ['pg_read_all_data', 'app_rw'] },
    }] },
  });
  assert.equal(p.behavior, undefined);
});

test('Cloud (SCA) AWS policy payload (framework)', () => {
  const p = mapAndBuild('cloud', {
    cloud_provider: 'AWS', cloud_workspace_id: '123456789012',
    cloud_role_id: 'arn:aws:iam::123456789012:role/PowerUser',
  });
  assert.deepEqual(p.metadata.policyEntitlement, { targetCategory: 'Cloud console', locationType: 'AWS', policyType: 'Recurring' });
  assert.deepEqual(p.conditions, { accessWindow: { daysOfTheWeek: [0, 1, 2, 3, 4, 5, 6] }, maxSessionDuration: 2 });
  assert.deepEqual(p.targets, { targets: [{ roleId: 'arn:aws:iam::123456789012:role/PowerUser', workspaceId: '123456789012' }] });
});

test('Cloud Azure target requires orgId and workspaceType', () => {
  const m = new SI.IdiraRequestMapper();
  const { request } = m.map('cloud', { cloud_provider: 'Azure', cloud_workspace_id: 'sub', cloud_role_id: 'role' }, CTX);
  assert.ok(plain(new SI.IdiraCloudPolicyBuilder().validate(request)).some((e) => /Azure target needs orgId/.test(e)));
});

test('Cloud Azure subscription: bare GUIDs get the ARM prefixes the portal sends', () => {
  const p = mapAndBuild('cloud', {
    cloud_provider: 'Azure',
    cloud_workspace_id: 'aaaaaaaa-1111-4111-8111-000000000001',
    cloud_role_id: 'cccccccc-3333-4333-8333-000000000003',
    cloud_org_id: 'bbbbbbbb-2222-4222-8222-000000000002',
    cloud_workspace_type: 'subscription',
  });
  assert.deepEqual(p.metadata.policyEntitlement, { targetCategory: 'Cloud console', locationType: 'Azure', policyType: 'Recurring' });
  assert.deepEqual(p.targets, { targets: [{
    roleId: '/providers/Microsoft.Authorization/roleDefinitions/cccccccc-3333-4333-8333-000000000003',
    workspaceId: 'subscriptions/aaaaaaaa-1111-4111-8111-000000000001',
    orgId: 'bbbbbbbb-2222-4222-8222-000000000002',
    workspaceType: 'subscription',
  }] });
});

test('Cloud Azure directory (Entra ID): workspaceId = directory id, Entra role id stays a bare GUID', () => {
  const dir = 'bbbbbbbb-2222-4222-8222-000000000002';
  const p = mapAndBuild('cloud', {
    cloud_provider: 'Azure',
    cloud_workspace_id: 'stale-value-from-a-hidden-field',
    cloud_role_id: '62e90394-69f5-4237-9190-012177145e10',
    cloud_org_id: dir,
    cloud_workspace_type: 'directory',
  });
  assert.deepEqual(p.targets, { targets: [{
    roleId: '62e90394-69f5-4237-9190-012177145e10', workspaceId: dir, orgId: dir, workspaceType: 'directory',
  }] });
});

test('Cloud Azure directory: Entra role NAME resolves to its template id (case/space-insensitive)', () => {
  const dir = 'bbbbbbbb-2222-4222-8222-000000000002';
  for (const name of ['Global Reader', '  global   reader ']) {
    const p = mapAndBuild('cloud', { cloud_provider: 'Azure', cloud_role_id: name, cloud_org_id: dir, cloud_workspace_type: 'directory' });
    assert.equal(p.targets.targets[0].roleId, 'f2ef992c-3afb-46b9-b7cf-a126ee74c451');
  }
});

test('Cloud Azure directory: entra_role_map adds custom roles and overrides built-ins', () => {
  const dir = 'bbbbbbbb-2222-4222-8222-000000000002';
  const custom = '11111111-2222-3333-4444-555555555555';
  const ctx = { ...CTX, settings: { ...SETTINGS, entraRoleMap: JSON.stringify({ 'Murphy Lab Reader': custom, 'Global Reader': custom }) } };
  for (const name of ['murphy lab reader', 'Global Reader']) {
    const p = mapAndBuild('cloud', { cloud_provider: 'Azure', cloud_role_id: name, cloud_org_id: dir, cloud_workspace_type: 'directory' }, ctx);
    assert.equal(p.targets.targets[0].roleId, custom);
  }
});

test('Cloud Azure directory: unknown role name or bad entra_role_map fails the request instead of sending a blank role', () => {
  const m = new SI.IdiraRequestMapper();
  const vars = { cloud_provider: 'Azure', cloud_role_id: 'Global Reeder', cloud_org_id: 'bbbbbbbb-2222-4222-8222-000000000002', cloud_workspace_type: 'directory' };
  assert.match(plain(m.map('cloud', vars, CTX).errors).join(), /Unknown Entra ID role "Global Reeder"/);
  const bad = { ...CTX, settings: { ...SETTINGS, entraRoleMap: '{not json' } };
  assert.match(plain(m.map('cloud', vars, bad).errors).join(), /entra_role_map is not valid JSON/);
  const notGuid = { ...CTX, settings: { ...SETTINGS, entraRoleMap: JSON.stringify({ 'Global Reeder': 'oops' }) } };
  assert.match(plain(m.map('cloud', vars, notGuid).errors).join(), /"Global Reeder" is not a role id/);
});

const AZ_SUB = { cloud_provider: 'Azure', cloud_workspace_id: 'aaaaaaaa-1111-4111-8111-000000000001',
  cloud_org_id: 'bbbbbbbb-2222-4222-8222-000000000002', cloud_workspace_type: 'subscription' };
const ROLE_DEF = '/providers/Microsoft.Authorization/roleDefinitions/';

test('Cloud Azure subscription: Azure RBAC role NAME resolves to its role definition (case/space-insensitive)', () => {
  const cases = { 'Reader': 'acdd72a7-3385-48ef-bd42-f606fba81ae7', '  reader ': 'acdd72a7-3385-48ef-bd42-f606fba81ae7',
    'virtual machine   contributor': '9980e02c-c2be-4d73-94e8-173b1dc7cf3c' };
  for (const [name, id] of Object.entries(cases)) {
    const p = mapAndBuild('cloud', { ...AZ_SUB, cloud_role_id: name });
    assert.equal(p.targets.targets[0].roleId, ROLE_DEF + id, name);
  }
});

test('Cloud Azure: RBAC lookup applies to every non-directory workspace type', () => {
  for (const ws of ['resource_group', 'resource', 'management_group']) {
    const m = new SI.IdiraRequestMapper();
    const { request, errors } = m.map('cloud', { ...AZ_SUB, cloud_workspace_type: ws, cloud_role_id: 'Owner' }, CTX);
    assert.deepEqual(plain(errors), [], ws);
    assert.equal(request.cloud.targets[0].roleId, '8e3af657-a8ff-443c-a75c-2fe8c4bcb635', ws);
  }
});

test('Cloud Azure subscription: role definition GUIDs and ARM paths pass through', () => {
  const guid = 'cccccccc-3333-4333-8333-000000000003';
  const scoped = '/subscriptions/aaaaaaaa-1111-4111-8111-000000000001' + ROLE_DEF + guid;
  assert.equal(mapAndBuild('cloud', { ...AZ_SUB, cloud_role_id: guid }).targets.targets[0].roleId, ROLE_DEF + guid);
  assert.equal(mapAndBuild('cloud', { ...AZ_SUB, cloud_role_id: ROLE_DEF + guid }).targets.targets[0].roleId, ROLE_DEF + guid);
  assert.equal(mapAndBuild('cloud', { ...AZ_SUB, cloud_role_id: scoped }).targets.targets[0].roleId, scoped);
});

test('Cloud Azure subscription: azure_role_map adds custom roles and overrides built-ins', () => {
  const custom = '11111111-2222-3333-4444-555555555555';
  const path = '/subscriptions/aaaaaaaa-1111-4111-8111-000000000001' + ROLE_DEF + custom;
  const ctx = { ...CTX, settings: { ...SETTINGS, azureRoleMap: JSON.stringify({ 'Murphy Lab Operator': path, 'Reader': custom }) } };
  assert.equal(mapAndBuild('cloud', { ...AZ_SUB, cloud_role_id: 'murphy lab operator' }, ctx).targets.targets[0].roleId, path);
  assert.equal(mapAndBuild('cloud', { ...AZ_SUB, cloud_role_id: 'Reader' }, ctx).targets.targets[0].roleId, ROLE_DEF + custom);
});

test('Cloud Azure subscription: unknown role, Entra role or bad azure_role_map fails the request', () => {
  const m = new SI.IdiraRequestMapper();
  const err = (vars, ctx) => plain(m.map('cloud', vars, ctx || CTX).errors).join();
  assert.match(err({ ...AZ_SUB, cloud_role_id: 'Raeder' }), /Unknown Azure role "Raeder"/);
  assert.match(err({ ...AZ_SUB, cloud_role_id: 'Global Reader' }), /"Global Reader" is an Entra ID role.*Directory \(Entra ID\)/);
  assert.match(err({ ...AZ_SUB, cloud_role_id: 'Raeder' }, { ...CTX, settings: { ...SETTINGS, azureRoleMap: '{not json' } }),
    /azure_role_map is not valid JSON/);
  assert.match(err({ ...AZ_SUB, cloud_role_id: 'Raeder' }, { ...CTX, settings: { ...SETTINGS, azureRoleMap: JSON.stringify({ Raeder: 'oops' }) } }),
    /azure_role_map entry "Raeder" is not a role definition id/);
});

test('Cloud Azure: a name in both tables follows the workspace type', () => {
  const m = new SI.IdiraRequestMapper();
  const sub = m.map('cloud', { ...AZ_SUB, cloud_role_id: 'Security Reader' }, CTX).request.cloud.targets[0].roleId;
  const dir = m.map('cloud', { ...AZ_SUB, cloud_workspace_type: 'directory', cloud_role_id: 'Security Reader' }, CTX).request.cloud.targets[0].roleId;
  assert.equal(sub, '39bc4728-0917-49c7-9d2c-d95423bc2eb4');
  assert.equal(dir, '5d6b6bb7-de71-4623-b4af-96380a352509');
});

test('Cloud: a workspace type left over from another provider is ignored', () => {
  const p = mapAndBuild('cloud', {
    cloud_provider: 'AWS', cloud_workspace_id: '123456789012',
    cloud_role_id: 'arn:aws:iam::123456789012:role/PowerUser', cloud_workspace_type: 'directory',
  });
  assert.deepEqual(p.targets, { targets: [{ roleId: 'arn:aws:iam::123456789012:role/PowerUser', workspaceId: '123456789012' }] });
});

test('Cloud AWS: a bare IAM role name (or path/name) becomes an ARN in the request account', () => {
  for (const [typed, arn] of [
    ['ReadOnlyAccessRole', 'arn:aws:iam::123456789012:role/ReadOnlyAccessRole'],
    ['ops/PowerUser', 'arn:aws:iam::123456789012:role/ops/PowerUser'],
    ['/ops/PowerUser', 'arn:aws:iam::123456789012:role/ops/PowerUser'],
  ]) {
    const p = mapAndBuild('cloud', { cloud_provider: 'AWS', cloud_workspace_id: '123456789012', cloud_role_id: typed });
    assert.deepEqual(p.targets, { targets: [{ roleId: arn, workspaceId: '123456789012' }] });
  }
});

test('Cloud AWS: aws_role_map resolves friendly names (case/space-insensitive) to a role name or ARN', () => {
  const ctx = { ...CTX, settings: { ...SETTINGS, awsRoleMap: JSON.stringify({
    'Read Only': 'CyberArk-ReadOnly',
    'Power User': 'arn:aws:iam::123456789012:role/sca/CyberArk-PowerUser',
  }) } };
  const ro = mapAndBuild('cloud', { cloud_provider: 'AWS', cloud_workspace_id: '123456789012', cloud_role_id: '  read   only ' }, ctx);
  assert.equal(ro.targets.targets[0].roleId, 'arn:aws:iam::123456789012:role/CyberArk-ReadOnly');
  const pu = mapAndBuild('cloud', { cloud_provider: 'AWS', cloud_workspace_id: '123456789012', cloud_role_id: 'Power User' }, ctx);
  assert.equal(pu.targets.targets[0].roleId, 'arn:aws:iam::123456789012:role/sca/CyberArk-PowerUser');
});

test('Cloud AWS: unknown friendly name, wrong-account ARN, missing account or bad aws_role_map fail the request', () => {
  const m = new SI.IdiraRequestMapper();
  const errs = (vars, ctx = CTX) => plain(m.map('cloud', { cloud_provider: 'AWS', ...vars }, ctx).errors).join();
  assert.match(errs({ cloud_workspace_id: '123456789012', cloud_role_id: 'Power User' }), /Unknown AWS role "Power User"/);
  assert.match(errs({ cloud_workspace_id: '123456789012', cloud_role_id: 'arn:aws:iam::210987654321:role/X' }),
    /is in account 210987654321, but the request is for account 123456789012/);
  assert.match(errs({ cloud_workspace_id: '', cloud_role_id: 'PowerUser' }), /AWS account ID \(12 digits\) is needed/);
  const bad = { ...CTX, settings: { ...SETTINGS, awsRoleMap: '{not json' } };
  assert.match(errs({ cloud_workspace_id: '123456789012', cloud_role_id: 'PowerUser' }, bad), /aws_role_map is not valid JSON/);
  const junk = { ...CTX, settings: { ...SETTINGS, awsRoleMap: JSON.stringify({ 'Power User': 'not a role!' }) } };
  assert.match(errs({ cloud_workspace_id: '123456789012', cloud_role_id: 'power user' }, junk), /"Power User" is not an IAM role name or role ARN/);
});

test('Cloud AWS: GovCloud ARNs pass through; Azure/GCP roles are not touched by the AWS resolver', () => {
  const gov = mapAndBuild('cloud', { cloud_provider: 'AWS', cloud_workspace_id: '123456789012',
    cloud_role_id: 'arn:aws-us-gov:iam::123456789012:role/PowerUser' });
  assert.equal(gov.targets.targets[0].roleId, 'arn:aws-us-gov:iam::123456789012:role/PowerUser');
  const gcp = mapAndBuild('cloud', { cloud_provider: 'GCP', cloud_workspace_id: 'my-project',
    cloud_role_id: 'roles/viewer', cloud_workspace_type: 'project' });
  assert.equal(gcp.targets.targets[0].roleId, 'roles/viewer');
});

test('Cloud Azure: ids already in ARM form are left alone', () => {
  const p = mapAndBuild('cloud', {
    cloud_provider: 'Azure',
    cloud_workspace_id: 'subscriptions/aaaaaaaa-1111-4111-8111-000000000001',
    cloud_role_id: '/providers/Microsoft.Authorization/roleDefinitions/cccccccc-3333-4333-8333-000000000003',
    cloud_org_id: 'bbbbbbbb-2222-4222-8222-000000000002',
    cloud_workspace_type: 'subscription',
  });
  assert.equal(p.targets.targets[0].workspaceId, 'subscriptions/aaaaaaaa-1111-4111-8111-000000000001');
  assert.equal(p.targets.targets[0].roleId, '/providers/Microsoft.Authorization/roleDefinitions/cccccccc-3333-4333-8333-000000000003');
});

// ------------------------------------------------------------------ RDP group select + custom

test('rdp_groups select: choice value is the group; "custom" uses rdp_groups_custom', () => {
  const pick = mapAndBuild('vm', { target_hosts: 'w.example', protocol: 'rdp', rdp_groups: 'Administrators' });
  assert.deepEqual(pick.behavior.connectAs.rdp.localEphemeralUser.assignGroups, ['Administrators']);

  const custom = mapAndBuild('vm', { target_hosts: 'w.example', protocol: 'rdp', rdp_groups: 'custom', rdp_groups_custom: 'App Ops, Backup Operators' });
  assert.deepEqual(custom.behavior.connectAs.rdp.localEphemeralUser.assignGroups, ['App Ops', 'Backup Operators']);
});

test('rdp_groups "custom" with no text is a mapper error; ignored when protocol is ssh', () => {
  const m = new SI.IdiraRequestMapper();
  const bad = plain(m.map('vm', { target_hosts: 'w.example', protocol: 'both', rdp_groups: 'custom' }, CTX));
  assert.match(bad.errors.join(), /Custom RDP groups was selected/);
  const sshOnly = plain(m.map('vm', { target_hosts: 'w.example', protocol: 'ssh', rdp_groups: 'custom' }, CTX));
  assert.deepEqual(sshOnly.errors, []);
});

// ------------------------------------------------------------------ cloud-hosted VM targets

test('VM on AWS: account ids + region/vpc/tag lines -> targets.AWS', () => {
  const p = mapAndBuild('vm', {
    target_location: 'AWS', protocol: 'ssh',
    target_hosts: '123456789012\n210987654321\nregion=us-east-1, us-west-2\nvpc=vpc-0abc\ntag=Env:prod\ntag=Env:stage\ntag=Team:payments',
  });
  assert.equal(p.metadata.policyEntitlement.locationType, 'AWS');
  assert.deepEqual(p.targets, {
    AWS: {
      regions: ['us-east-1', 'us-west-2'],
      tags: [{ key: 'Env', value: ['prod', 'stage'] }, { key: 'Team', value: ['payments'] }],
      vpcIds: ['vpc-0abc'],
      accountIds: ['123456789012', '210987654321'],
    },
  });
});

test('VM on Azure and GCP use their own wire fields', () => {
  const az = mapAndBuild('vm', {
    target_location: 'Azure', protocol: 'rdp',
    target_hosts: '0f8fad5b-d9cb-469f-a165-70867728950e\nrg=prod-rg\nregion=eastus',
  });
  assert.deepEqual(az.targets, { Azure: {
    regions: ['eastus'], tags: [], resourceGroups: ['prod-rg'], vnetIds: [], subscriptions: ['0f8fad5b-d9cb-469f-a165-70867728950e'],
  } });

  const gcp = mapAndBuild('vm', { target_location: 'GCP', protocol: 'ssh', target_hosts: 'my-project-123\nlabel=env:prod' });
  assert.deepEqual(gcp.targets, { GCP: {
    regions: [], labels: [{ key: 'env', value: ['prod'] }], vpcIds: [], projects: ['my-project-123'],
  } });
});

test('cloud target parsing rejects bad ids, wrong keywords and missing workspace ids', () => {
  const m = new SI.IdiraRequestMapper();
  const r = plain(m.parseCloudTargets('12345\nvnet=foo\ntag=novalue', 'AWS'));
  assert.ok(r.errors.some((e) => /Not a valid AWS account id/.test(e)));
  assert.ok(r.errors.some((e) => /"vnet=" is not valid for AWS/.test(e)));
  assert.ok(r.errors.some((e) => /tag must look like tag=Key:Value/.test(e)));
  assert.ok(r.errors.some((e) => /At least one AWS account id/.test(e)));
});

test('FQDN/IP is the default target location', () => {
  const p = mapAndBuild('vm', { target_hosts: 'a.example', protocol: 'ssh' });
  assert.equal(p.metadata.policyEntitlement.locationType, 'FQDN/IP');
  assert.ok(p.targets['FQDN/IP']);
});

test('rdp_groups "Power Users" choice passes through as the local group', () => {
  const p = mapAndBuild('vm', { target_hosts: 'w.example', protocol: 'rdp', rdp_groups: 'Power Users' });
  assert.deepEqual(p.behavior.connectAs.rdp.localEphemeralUser.assignGroups, ['Power Users']);
});

test('Cloud Azure dropdowns: azure_directory / azure_subscription win over the text fields', () => {
  const dir = 'dddddddd-4444-4444-8444-000000000004';
  const sub = 'eeeeeeee-5555-4555-8555-000000000005';
  const p = mapAndBuild('cloud', { ...AZ_SUB, cloud_org_id: '', cloud_workspace_id: 'stale', azure_directory: dir,
    azure_subscription: sub, cloud_role_id: 'Reader' });
  assert.deepEqual(p.targets.targets[0], { roleId: ROLE_DEF + 'acdd72a7-3385-48ef-bd42-f606fba81ae7',
    workspaceId: 'subscriptions/' + sub, orgId: dir, workspaceType: 'subscription' });

  const d = mapAndBuild('cloud', { cloud_provider: 'Azure', cloud_workspace_type: 'directory', azure_directory: dir,
    azure_subscription: sub, cloud_role_id: 'Global Reader' });
  assert.deepEqual(d.targets.targets[0], { roleId: 'f2ef992c-3afb-46b9-b7cf-a126ee74c451', workspaceId: dir, orgId: dir, workspaceType: 'directory' });
});

test('Cloud Azure dropdowns: subscription dropdown is ignored for other workspace types and other providers', () => {
  const m = new SI.IdiraRequestMapper();
  const rg = m.map('cloud', { ...AZ_SUB, cloud_workspace_type: 'resource_group', cloud_workspace_id: 'subscriptions/x/resourceGroups/rg1',
    azure_subscription: 'eeeeeeee-5555-4555-8555-000000000005', cloud_role_id: 'Reader' }, CTX).request.cloud.targets[0];
  assert.equal(rg.workspaceId, 'subscriptions/x/resourceGroups/rg1');
  const aws = m.map('cloud', { cloud_provider: 'AWS', cloud_workspace_id: '123456789012', cloud_role_id: 'ReadOnly',
    azure_directory: 'dddddddd-4444-4444-8444-000000000004', azure_subscription: 'eeeeeeee-5555-4555-8555-000000000005' }, CTX).request.cloud.targets[0];
  assert.equal(aws.workspaceId, '123456789012');
  assert.equal(aws.orgId, undefined);
});
