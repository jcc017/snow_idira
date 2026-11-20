'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeInstance, runScript } = require('./mock_glide');
const build = require('../tools/build');

const SRC = fs.readFileSync(build.outPath('20_build_automation'), 'utf8');
const SCOPE = 'x_1234567_idira';
const APP = 's'.repeat(32);

function seed({ role = true, provisioner = true } = {}) {
  return {
    sys_scope: [{ sys_id: APP, scope: SCOPE, name: 'Idira Policy Creator' }],
    sys_script_include: provisioner ? [{ sys_id: 'i'.repeat(32), name: 'IdiraProvisioner', api_name: SCOPE + '.IdiraProvisioner', sys_scope: APP }] : [],
    sys_user_role: role ? [{ sys_id: 'r'.repeat(32), name: SCOPE + '.admin' }] : [],
  };
}
function automation({ seedOpts, ...opts } = {}) {
  const inst = makeInstance({ scope: 'global', seed: seed(seedOpts), ...opts });
  inst.run = (o = {}) => runScript(inst, SRC, { DRY_RUN: false, REVOKE_ROLE: '', TARGET_SCOPE: '', ...o });
  return inst;
}
const TABLES = ['sys_script', 'sys_ui_action', 'sysauto_script'];
const all = (db) => TABLES.flatMap((t) => db[t] || []);

test('generated scripts are up to date with their templates and sources (run `npm run build`)', () => {
  for (const name of build.SCRIPTS) assert.equal(fs.readFileSync(build.outPath(name), 'utf8'), build.render(name), name);
});

test('embedded bodies are byte-identical to the source files', () => {
  const inst = makeInstance();
  vm.runInContext(SRC.replace(/if \(typeof GlideRecord[\s\S]*$/, ''), inst.ctx);
  const bodies = JSON.parse(JSON.stringify(vm.runInContext('IDIRA_BODIES', inst.ctx)));
  for (const [key, rel] of Object.entries(build.SOURCES)) {
    assert.equal(bodies[key], fs.readFileSync(path.join(__dirname, '..', 'servicenow', rel), 'utf8'), key);
  }
});

test('dry run from global writes nothing and auto-detects the app', () => {
  const inst = automation();
  const r = inst.run({ DRY_RUN: true });
  assert.match(r.log, /target app: Idira Policy Creator \(x_1234567_idira\)/);
  assert.equal(r.created, 4, r.log);
  assert.equal(r.warnings, 0, r.log);
  assert.equal(all(inst.db).length, 0);
});

test('live run from global creates the four records owned by the app; re-run is a no-op', () => {
  const inst = automation();
  const r = inst.run();
  assert.equal(r.created, 4, r.log);
  assert.equal(r.warnings, 0, r.log);
  for (const rec of all(inst.db)) {
    assert.equal(rec.sys_scope, APP, rec.name);
    assert.equal(rec.sys_package, APP, rec.name);
  }
  const brs = Object.fromEntries(inst.db.sys_script.map((b) => [b.name, b]));
  const cancel = brs['Idira - Revoke on RITM cancel'];
  assert.equal(cancel.collection, 'sc_req_item');
  assert.equal(cancel.when, 'async');
  assert.equal(cancel.action_update, '1');
  assert.equal(cancel.action_insert, '0');
  assert.equal(cancel.filter_condition, 'stateCHANGESTO4^ORstateCHANGESTO7^EQ');
  assert.match(cancel.script, /revokeForRitm/);
  const deact = brs['Idira - Revoke on user deactivation'];
  assert.equal(deact.collection, 'sys_user');
  assert.equal(deact.filter_condition, 'activeCHANGESTOfalse^EQ');
  assert.match(deact.script, /revokeAllForUser/);
  const ui = inst.db.sys_ui_action[0];
  assert.equal(ui.table, 'sc_req_item');
  assert.equal(ui.form_button, '1');
  assert.equal(ui.client, '0');
  assert.match(ui.condition, new RegExp(`gs\\.hasRole\\('${SCOPE}\\.admin'\\)`));
  const job = inst.db.sysauto_script[0];
  assert.equal(job.run_type, 'periodically');
  assert.equal(job.run_period, '1970-01-01 00:15:00');
  assert.match(job.script, /sweep\(\)/);

  const again = inst.run();
  assert.equal(again.created + again.updated, 0, again.log);
});

test('edited source is picked up as an update on re-run', () => {
  const inst = automation();
  inst.run();
  inst.db.sysauto_script[0].script = 'old body';
  const r = inst.run();
  assert.equal(r.updated, 1);
  assert.match(r.log, /update sysauto_script "Idira - Expiry sweep"  \[script\]/);
});

test('inside the app scope: works when writes are allowed (no explicit owner), aborts with advice when refused', () => {
  const ok = automation({ scope: SCOPE });
  const r = ok.run();
  assert.equal(r.created, 4, r.log);
  assert.equal(ok.db.sys_script[0].sys_scope, undefined);

  const refused = automation({ scope: SCOPE, refusedTables: TABLES });
  const a = refused.run();
  assert.match(a.log, /ABORT: scope "x_1234567_idira" cannot write to sys_script, sys_ui_action, sysauto_script\. Nothing was saved\. Set "in scope" to global/);
  assert.equal(all(refused.db).length, 0);
});

test('aborts when the target app cannot be determined or the scope is wrong', () => {
  const none = automation({ seedOpts: { provisioner: false } });
  assert.match(none.run().log, /ABORT: could not determine the Idira app scope\. Set TARGET_SCOPE/);

  const wrong = automation({ scope: 'x_other_app' });
  assert.match(wrong.run({ TARGET_SCOPE: SCOPE }).log, /ABORT: running in scope "x_other_app" but the target is "x_1234567_idira"/);

  const explicit = automation({ seedOpts: { provisioner: false } });
  const r = explicit.run({ TARGET_SCOPE: SCOPE, DRY_RUN: true });
  assert.match(r.log, /IdiraProvisioner not found/);
  assert.equal(r.created, 4);
});

test('ledger table check honours the ledger_table property', () => {
  const missing = automation({ invalidTables: [SCOPE + '_policy'] });
  assert.match(missing.run().log, /ABORT: ledger table x_1234567_idira_policy not found/);

  const inst = automation({ invalidTables: [SCOPE + '_policy'] });
  const realGet = inst.ctx.gs.getProperty;
  inst.ctx.gs.getProperty = (k, d) => (k === SCOPE + '.ledger_table' ? SCOPE + '_idira_policies' : realGet(k, d));
  const r = inst.run({ DRY_RUN: true });
  assert.match(r.log, /ledger table: x_1234567_idira_idira_policies/);
  assert.equal(r.created, 4, r.log);
});

test('missing app admin role falls back to admin with a warning; REVOKE_ROLE overrides', () => {
  const inst = automation({ seedOpts: { role: false } });
  const r = inst.run();
  assert.match(r.log, /Role x_1234567_idira\.admin does not exist/);
  assert.match(inst.db.sys_ui_action[0].condition, /gs\.hasRole\('admin'\)/);

  const custom = automation();
  custom.run({ REVOKE_ROLE: 'pam_fulfiller' });
  assert.match(custom.db.sys_ui_action[0].condition, /gs\.hasRole\('pam_fulfiller'\)/);
});
