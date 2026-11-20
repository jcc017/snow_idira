'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeInstance } = require('./mock_glide');

const SI = path.join(__dirname, '..', 'servicenow', 'script_includes');
const TABLE = 'x_test_idira_policy';
const USER = 'u'.repeat(32);

function provisionerWith(seed, deleteResult) {
  const inst = makeInstance({ scope: 'x_test_idira', seed });
  vm.runInContext(`
    var Class = { create: function () { return function () { this.initialize.apply(this, arguments); }; } };
    Object.extendsObject = function (P, props) { var o = Object.create(P.prototype); for (var k in props) o[k] = props[k]; return o; };
    function GlideDateTime() {}
    GlideDateTime.prototype.getValue = function () { return '2026-11-13 12:00:00'; };
    GlideDateTime.prototype.toString = function () { return '2026-11-13 12:00:00'; };`, inst.ctx);
  for (const f of ['IdiraConfig.js', 'IdiraClient.js', 'IdiraIdentityResolver.js', 'IdiraRequestMapper.js', 'IdiraProvisioner.js']) {
    vm.runInContext(fs.readFileSync(path.join(SI, f), 'utf8'), inst.ctx, { filename: f });
  }
  const deleted = [];
  inst.ctx.fakeClient = { deletePolicy: (id) => { deleted.push(id); return deleteResult(id); } };
  const p = vm.runInContext('new IdiraProvisioner(new IdiraConfig(), fakeClient)', inst.ctx);
  return { inst, p, deleted };
}

const seed = () => ({
  [TABLE]: [
    { sys_id: 'a'.repeat(32), requested_for: USER, state: 'active', policy_id: 'p1', policy_name: 'SNOW-RITM1-VM', request_item: 'r1'.padEnd(32, '0') },
    { sys_id: 'b'.repeat(32), requested_for: USER, state: 'active', policy_id: 'p2', policy_name: 'SNOW-RITM2-DB', request_item: 'r2'.padEnd(32, '0') },
    { sys_id: 'c'.repeat(32), requested_for: USER, state: 'expired', policy_id: 'p3', policy_name: 'SNOW-RITM3-VM', request_item: 'r3'.padEnd(32, '0') },
    { sys_id: 'd'.repeat(32), requested_for: 'other'.padEnd(32, '0'), state: 'active', policy_id: 'p4', policy_name: 'SNOW-RITM4-VM', request_item: 'r4'.padEnd(32, '0') },
  ],
  sc_req_item: ['r1', 'r2', 'r3', 'r4'].map((r) => ({ sys_id: r.padEnd(32, '0'), active: '1', state: '2' })),
});

test('revokeAllForUser revokes only that user\'s active grants and closes their RITMs', () => {
  const { inst, p, deleted } = provisionerWith(seed(), () => ({ ok: true, status: 204 }));
  const r = JSON.parse(JSON.stringify(p.revokeAllForUser(USER, 'User left')));
  assert.deepEqual(r, { revoked: 2, failed: 0, messages: [] });
  assert.deepEqual(deleted.sort(), ['p1', 'p2']);
  const states = Object.fromEntries(inst.db[TABLE].map((l) => [l.policy_id, l.state]));
  assert.deepEqual(states, { p1: 'revoked', p2: 'revoked', p3: 'expired', p4: 'active' });
  const ritm = Object.fromEntries(inst.db.sc_req_item.map((x) => [x.sys_id.slice(0, 2), x.state]));
  assert.deepEqual(ritm, { r1: '4', r2: '4', r3: '2', r4: '2' });
});

test('a failed delete is counted, reported, and leaves that grant active', () => {
  const { inst, p } = provisionerWith(seed(), (id) => (id === 'p2' ? { ok: false, status: 500, error: 'HTTP 500: boom' } : { ok: true, status: 204 }));
  const r = JSON.parse(JSON.stringify(p.revokeAllForUser(USER)));
  assert.equal(r.revoked, 1);
  assert.equal(r.failed, 1);
  assert.match(r.messages[0], /SNOW-RITM2-DB: HTTP 500: boom/);
  assert.equal(inst.db[TABLE].find((l) => l.policy_id === 'p2').state, 'active');
  assert.equal(inst.db.sc_req_item.find((x) => x.sys_id.startsWith('r2')).state, '2');
});

test('user with no active grants is a no-op', () => {
  const { p, deleted } = provisionerWith(seed(), () => ({ ok: true }));
  assert.deepEqual(JSON.parse(JSON.stringify(p.revokeAllForUser('nobody'.padEnd(32, '0')))), { revoked: 0, failed: 0, messages: [] });
  assert.equal(deleted.length, 0);
});

test('grant comment names the right Idira service per policy type', () => {
  const { p } = provisionerWith(seed(), () => ({ ok: true }));
  const req = { validFrom: '2026-11-19T15:00:00', validTo: '2026-11-19T23:00:00' };
  const builder = (cat) => ({ targetCategory: () => cat });
  const cloud = p._grantComment('cloud', req, null, builder('Cloud console'));
  assert.match(cloud, /Sign in through Secure Cloud Access\./);
  assert.doesNotMatch(cloud, /Infrastructure/);
  assert.match(p._grantComment('db', req, null, builder('DB')), /Connect through Secure Infrastructure Access\./);
});
