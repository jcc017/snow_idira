'use strict';
// Runs 10_build_catalog.js against an in-memory GlideRecord to check the engine:
// creates everything once, is a no-op on re-run, honours DRY_RUN and PRUNE.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { makeInstance, runScript } = require('./mock_glide');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'servicenow', 'background_scripts', '10_build_catalog.js'), 'utf8');
const SEED = { sc_catalog: [{ sys_id: 'c'.repeat(32), title: 'Service Catalog' }] };

function makeCatalogInstance(opts = {}) {
  const inst = makeInstance({ seed: SEED, ...opts });
  inst.run = ({ dryRun = false, prune = false } = {}) => runScript(inst, SRC, { DRY_RUN: dryRun, PRUNE_EXTRA_VARIABLES: prune });
  return inst;
}

test('dry run writes nothing and never calls setValue', () => {
  const inst = makeCatalogInstance();
  const r = inst.run({ dryRun: true });
  assert.ok(r.created > 0);
  assert.equal(inst.stats.setValue, 0);
  assert.equal((inst.db.sc_cat_item || []).length, 0);
  assert.equal((inst.db.item_option_new || []).length, 0);
});

test('live run creates the full catalog; second run is a no-op', () => {
  const inst = makeCatalogInstance();
  inst.run();
  const db = inst.db;
  assert.deepEqual(db.sc_cat_item.map((i) => i.name).sort(), ['Cloud Console Access', 'SIA DB Access', 'SIA VM Access']);
  assert.equal(db.item_option_new_set.length, 1);
  assert.equal(db.io_set_item.length, 3);
  const vmItem = db.sc_cat_item.find((i) => i.name === 'SIA VM Access');
  assert.equal(vmItem.no_quantity, '1');
  const pt = db.item_option_new.find((v) => v.cat_item === vmItem.sys_id && v.name === 'idira_policy_type');
  assert.equal(pt.type, '5');
  assert.equal(pt.default_value, 'vm');
  const custom = db.item_option_new.find((v) => v.cat_item === vmItem.sys_id && v.name === 'rdp_groups_custom');
  const groups = db.item_option_new.find((v) => v.cat_item === vmItem.sys_id && v.name === 'rdp_groups');
  assert.deepEqual(db.question_choice.filter((c) => c.question === groups.sys_id).map((c) => c.value),
    ['Remote Desktop Users', 'Administrators', 'Power Users', 'custom']);
  const pol = db.catalog_ui_policy.find((p) => p.short_description === 'Idira: RDP custom groups');
  assert.match(pol.catalog_conditions, new RegExp(`^IO:${groups.sys_id}=custom\\^IO:\\w+=rdp\\^ORIO:\\w+=both\\^EQ$`));
  const action = db.catalog_ui_policy_action.find((a) => a.ui_policy === pol.sys_id);
  assert.equal(action.catalog_variable, 'IO:' + custom.sys_id);
  assert.equal(action.mandatory, 'true');

  const again = inst.run();
  assert.equal(again.created + again.updated + again.deleted, 0, again.log);
});

test('spec changes are applied as updates; extra variables are pruned only when asked', () => {
  const inst = makeCatalogInstance();
  inst.run();
  const vmItem = inst.db.sc_cat_item.find((i) => i.name === 'SIA VM Access');
  inst.db.item_option_new.find((v) => v.cat_item === vmItem.sys_id && v.name === 'protocol').question_text = 'old label';
  inst.db.item_option_new.push({ sys_id: 'e'.repeat(32), name: 'start_time', cat_item: vmItem.sys_id });

  const r = inst.run();
  assert.equal(r.updated, 1);
  assert.match(r.log, /Extra variable on item: start_time \(duplicates the Idira Common variable set\)/);
  assert.ok(inst.db.item_option_new.some((v) => v.sys_id === 'e'.repeat(32)));

  const p = inst.run({ prune: true });
  assert.equal(p.deleted, 1);
  assert.ok(!inst.db.item_option_new.some((v) => v.sys_id === 'e'.repeat(32)));
});

test('fields missing on an instance are skipped with one warning each', () => {
  const inst = makeCatalogInstance({ missingFields: ['sc_cat_item.no_cart'] });
  const r = inst.run();
  assert.equal((r.log.match(/sc_cat_item\.no_cart does not exist/g) || []).length, 1);
  assert.ok(inst.db.sc_cat_item.every((i) => i.no_cart === undefined));
});

test('live run outside global scope aborts before writing; dry run only warns', () => {
  const inst = makeCatalogInstance({ scope: 'x_1234567_idira' });
  const live = inst.run();
  assert.match(live.log, /ABORT: Scope is "x_1234567_idira"/);
  assert.equal((inst.db.sc_cat_item || []).length, 0);
  const dry = inst.run({ dryRun: true });
  assert.match(dry.log, /WARNING: Scope is "x_1234567_idira"/);
  assert.ok(dry.created > 0);
});

test('extras inside the variable set are reported too', () => {
  const inst = makeCatalogInstance();
  inst.run();
  const set = inst.db.item_option_new_set[0];
  inst.db.item_option_new.push({ sys_id: 'f'.repeat(32), name: 'old_field', variable_set: set.sys_id });
  const r = inst.run();
  assert.match(r.log, /Extra variable on variable set Idira Common: old_field \(not in spec\)/);
});

test('re-run with AZURE_CHOICES adds the Azure dropdowns and updates the existing cloud UI policies in place', () => {
  const inst = makeCatalogInstance();
  inst.run();
  const policies = () => inst.db.catalog_ui_policy.length;
  const before = policies();
  const AZ = { directories: [['bbbbbbbb-2222-4222-8222-000000000002', 'Acme Entra ID']],
    subscriptions: [['aaaaaaaa-1111-4111-8111-000000000001', 'Acme Production'], ['aaaaaaaa-1111-4111-8111-000000000009', 'Acme Dev']] };
  const r = runScript(inst, SRC, { DRY_RUN: false, PRUNE_EXTRA_VARIABLES: false, AZURE_CHOICES: AZ });
  assert.deepEqual(r.log.split('\n').filter((l) => /WARNING/.test(l) && !/Flow .* not found/.test(l)), [], r.log);
  const db = inst.db;
  const cloud = db.sc_cat_item.find((i) => i.name === 'Cloud Console Access');
  const dirVar = db.item_option_new.find((v) => v.cat_item === cloud.sys_id && v.name === 'azure_directory');
  const subVar = db.item_option_new.find((v) => v.cat_item === cloud.sys_id && v.name === 'azure_subscription');
  assert.ok(dirVar && subVar);
  assert.deepEqual(db.question_choice.filter((c) => c.question === subVar.sys_id).map((c) => c.text),
    ['Acme Production (aaaaaaaa-1111-4111-8111-000000000001)', 'Acme Dev (aaaaaaaa-1111-4111-8111-000000000009)']);
  assert.equal(policies(), before + 1, 'only "Idira: Azure subscription" is new');
  const again = runScript(inst, SRC, { DRY_RUN: false, PRUNE_EXTRA_VARIABLES: false, AZURE_CHOICES: AZ });
  assert.equal(again.created + again.updated + again.deleted, 0, again.log);
});
