'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeInstance, runScript } = require('./mock_glide');
const build = require('../tools/build');

const SRC = fs.readFileSync(build.outPath('05_build_app'), 'utf8');
const SCOPE = 'x_1234567_idira';
const APP = 's'.repeat(32);
const TABLE = SCOPE + '_policy';
const LIST = 'l'.repeat(32);
const SI_NAMES = fs.readdirSync(path.join(__dirname, '..', 'servicenow', 'script_includes'))
  .filter((f) => f.endsWith('.js')).map((f) => f.replace(/\.js$/, ''));

function seed({ relatedList = true, role = false } = {}) {
  return {
    sys_scope: [{ sys_id: APP, scope: SCOPE, name: 'Idira Access' }],
    sys_user_role: role ? [{ sys_id: 'r'.repeat(32), name: SCOPE + '.admin', sys_scope: APP }] : [],
    sys_ui_related_list: relatedList ? [{ sys_id: LIST, name: 'sc_req_item', view: 'Default view' }] : [],
    sys_ui_related_list_entry: relatedList ? [
      { sys_id: 'e'.repeat(32), list_id: LIST, related_list: 'sc_task.request_item', position: '0' },
      { sys_id: 'f'.repeat(32), list_id: LIST, related_list: 'REL:approvers', position: '1' },
    ] : [],
  };
}
function app({ seedOpts, ...opts } = {}) {
  const inst = makeInstance({ scope: 'global', seed: seed(seedOpts), ...opts });
  inst.run = (o = {}) => runScript(inst, SRC, { DRY_RUN: false, TARGET_SCOPE: SCOPE, ...o });
  return inst;
}
const PROPS = { subdomain: 'acme', identity_url: 'https://abc1234.id.cyberark.cloud', auth_mode: 'oauth_registry',
  oauth_profile_name: 'Idira', dry_run: 'true', vm_api: 'sia', db_api: '', aws_role_map: '{"Read Only":"ReadOnlyRole"}' };
const OWNED = ['sys_user_role', 'sys_db_object', 'sys_dictionary', 'sys_properties', 'sys_script_include'];

test('embedded Script Includes are byte-identical to servicenow/script_includes/*.js', () => {
  const inst = makeInstance();
  vm.runInContext(SRC.replace(/if \(typeof GlideRecord[\s\S]*$/, ''), inst.ctx);
  const sis = JSON.parse(JSON.stringify(vm.runInContext('IDIRA_SCRIPT_INCLUDES', inst.ctx)));
  assert.deepEqual(Object.keys(sis).sort(), SI_NAMES.sort());
  for (const name of SI_NAMES) {
    assert.equal(sis[name], fs.readFileSync(path.join(__dirname, '..', 'servicenow', 'script_includes', name + '.js'), 'utf8'), name);
  }
});

test('dry run writes nothing', () => {
  const inst = app();
  const r = inst.run({ DRY_RUN: true, IDIRA_PROPERTIES: PROPS });
  assert.match(r.log, /DRY RUN/);
  assert.equal(r.warnings, 0, r.log);
  // role + table + 13 columns + 9 choices + related list + 7 non-blank props + Script Includes
  assert.equal(r.created, 1 + 1 + 13 + 9 + 1 + 7 + SI_NAMES.length, r.log);
  for (const t of OWNED) assert.equal((inst.db[t] || []).length, 0, t);
  assert.equal(inst.db.sys_ui_related_list_entry.length, 2);
});

test('live run builds role, ledger, columns, choices, related list, properties and Script Includes owned by the app', () => {
  const inst = app();
  const r = inst.run({ IDIRA_PROPERTIES: PROPS });
  assert.equal(r.warnings, 1, r.log); // the mock generates no ACLs
  assert.match(r.log, /No ACLs were generated/);

  for (const t of OWNED) for (const rec of inst.db[t]) {
    assert.equal(rec.sys_scope, APP, `${t} ${rec.name}`);
    assert.equal(rec.sys_package, APP, `${t} ${rec.name}`);
  }
  const role = inst.db.sys_user_role[0];
  assert.equal(role.name, SCOPE + '.admin');

  const tbl = inst.db.sys_db_object[0];
  assert.equal(tbl.name, TABLE);
  assert.equal(tbl.label, 'Idira Policy');
  assert.equal(tbl.read_access, '1');
  assert.equal(tbl.create_access_controls, '1');
  assert.equal(tbl.user_role, role.sys_id);

  const cols = Object.fromEntries(inst.db.sys_dictionary.map((c) => [c.element, c]));
  assert.equal(Object.keys(cols).length, 13);
  assert.equal(cols.request_item.internal_type, 'reference');
  assert.equal(cols.request_item.reference, 'sc_req_item');
  assert.equal(cols.requested_for.reference, 'sys_user');
  assert.equal(cols.policy_name.display, '1');
  assert.equal(cols.request_payload.max_length, '65000');
  assert.equal(cols.valid_to.internal_type, 'glide_date_time');
  assert.equal(cols.attempts.internal_type, 'integer');
  assert.equal(cols.state.choice, '1');

  const choices = (el) => inst.db.sys_choice.filter((c) => c.element === el).map((c) => c.value);
  assert.deepEqual(choices('policy_type'), ['vm', 'db', 'cloud']);
  assert.deepEqual(choices('state'), ['pending', 'dry_run', 'active', 'revoked', 'expired', 'failed']);

  const entry = inst.db.sys_ui_related_list_entry.find((e) => e.related_list === TABLE + '.request_item');
  assert.equal(entry.list_id, LIST);
  assert.equal(entry.position, '2');
  assert.equal(entry.sys_scope, undefined, 'related list entry stays global');

  const props = Object.fromEntries(inst.db.sys_properties.map((p) => [p.name, p]));
  assert.deepEqual(Object.keys(props).sort(), ['auth_mode', 'aws_role_map', 'dry_run', 'identity_url', 'oauth_profile_name', 'subdomain', 'vm_api']
    .map((k) => SCOPE + '.' + k)); // db_api blank -> not created
  assert.equal(props[SCOPE + '.dry_run'].type, 'boolean');
  assert.equal(props[SCOPE + '.subdomain'].value, 'acme');

  const sis = Object.fromEntries(inst.db.sys_script_include.map((s) => [s.name, s]));
  assert.deepEqual(Object.keys(sis).sort(), SI_NAMES.sort());
  assert.equal(sis.IdiraProvisioner.api_name, SCOPE + '.IdiraProvisioner');
  assert.equal(sis.IdiraProvisioner.access, 'package_private');
  assert.equal(sis.IdiraProvisioner.client_callable, '0');
  assert.match(sis.IdiraProvisioner.script, /^[\s\S]*var IdiraProvisioner = Class\.create\(\);/);

  const again = inst.run({ IDIRA_PROPERTIES: PROPS });
  assert.equal(again.created + again.updated, 0, again.log);
  assert.equal(again.warnings, 0, again.log);
});

test('every ledger state the code writes or queries is a choice on the state column', () => {
  const src = fs.readdirSync(path.join(__dirname, '..', 'servicenow', 'script_includes'))
    .map((f) => fs.readFileSync(path.join(__dirname, '..', 'servicenow', 'script_includes', f), 'utf8')).join('\n');
  const used = new Set([...src.matchAll(/'state', '([a-z_]+)'/g)].map((m) => m[1]));
  used.add('revoked'); // IdiraProvisioner: finalState || 'revoked'
  const inst = app();
  inst.run();
  const choices = new Set(inst.db.sys_choice.filter((c) => c.element === 'state').map((c) => c.value));
  for (const s of used) assert.ok(choices.has(s), `state "${s}" missing from choices`);
});

test('existing properties are kept unless OVERWRITE_PROPERTIES; bad JSON maps are skipped', () => {
  const inst = app();
  inst.run({ IDIRA_PROPERTIES: PROPS });
  inst.db.sys_properties.find((p) => p.name === SCOPE + '.dry_run').value = 'false';
  const kept = inst.run({ IDIRA_PROPERTIES: PROPS });
  assert.match(kept.log, /keep x_1234567_idira\.dry_run/);
  assert.equal(inst.db.sys_properties.find((p) => p.name === SCOPE + '.dry_run').value, 'false');

  const forced = inst.run({ IDIRA_PROPERTIES: PROPS, OVERWRITE_PROPERTIES: true });
  assert.equal(forced.updated, 1, forced.log);
  assert.equal(inst.db.sys_properties.find((p) => p.name === SCOPE + '.dry_run').value, 'true');

  const bad = app();
  const r = bad.run({ IDIRA_PROPERTIES: { entra_role_map: '{nope' } });
  assert.match(r.log, /Property entra_role_map is not valid JSON — skipped/);
  assert.equal((bad.db.sys_properties || []).length, 0);
});

test('a changed Script Include source is an update on re-run', () => {
  const inst = app();
  inst.run();
  inst.db.sys_script_include.find((s) => s.name === 'IdiraConfig').script = 'old';
  const r = inst.run();
  assert.equal(r.updated, 1, r.log);
  assert.match(r.log, /update Script Include x_1234567_idira\.IdiraConfig  \[script\]/);
});

test('custom LEDGER_TABLE sets the ledger_table property and must carry the scope prefix', () => {
  const inst = app();
  inst.run({ LEDGER_TABLE: SCOPE + '_idira_policies' });
  assert.equal(inst.db.sys_db_object[0].name, SCOPE + '_idira_policies');
  assert.equal(inst.db.sys_properties.find((p) => p.name === SCOPE + '.ledger_table').value, SCOPE + '_idira_policies');

  const bad = app();
  assert.match(bad.run({ LEDGER_TABLE: 'u_policy' }).log, /ABORT: LEDGER_TABLE "u_policy" must start with "x_1234567_idira_"/);
});

test('existing role from Studio is reused; missing related-list layout is a warning', () => {
  const inst = app({ seedOpts: { role: true, relatedList: false } });
  const r = inst.run();
  assert.equal(inst.db.sys_user_role.length, 1);
  assert.equal(inst.db.sys_user_role[0].description, undefined, 'Studio role left untouched');
  assert.equal(inst.db.sys_choice[0].sys_scope, undefined, 'choices carry no owner');
  assert.match(r.log, /No related-list layout found for the Requested Item default view/);
});

test('aborts outside global, without a scope, or when the app does not exist', () => {
  const scoped = app({ scope: SCOPE });
  assert.match(scoped.run().log, /ABORT: Scope is "x_1234567_idira"/);
  assert.equal((scoped.db.sys_db_object || []).length, 0);

  const blank = app();
  assert.match(blank.run({ TARGET_SCOPE: '' }).log, /ABORT: set TARGET_SCOPE/);

  const missing = app();
  assert.match(missing.run({ TARGET_SCOPE: 'x_9999999_nope' }).log, /ABORT: application with scope x_9999999_nope not found/);
});

test('table that fails to materialise skips columns with a warning', () => {
  const inst = app({ invalidTables: [TABLE] });
  const r = inst.run();
  assert.match(r.log, /Table x_1234567_idira_policy was not created — columns skipped/);
  assert.equal((inst.db.sys_dictionary || []).length, 0);
});
