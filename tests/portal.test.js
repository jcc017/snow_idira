'use strict';
// 30_build_portal.js: Privileged Access landing page + End access page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeInstance, runScript } = require('./mock_glide');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'servicenow', 'background_scripts', '30_build_portal.js'), 'utf8');
const SCOPE = 'x_test_idira';
const LEDGER = 'x_test_idira_policy';
const ME = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const id = (c) => c.repeat(32);
const pad = (s) => s.padEnd(32, '0');

const ITEMS = ['SIA VM Access', 'SIA DB Access', 'Cloud Console Access'].map((name, i) => ({
  sys_id: String(i + 1).repeat(32), name, short_description: name + ' desc', active: '1',
}));

const seed = () => ({
  sc_cat_item: ITEMS,
  sys_scope: [{ sys_id: id('5'), scope: SCOPE, name: 'Idira Policy Creator' }],
  sys_script_include: [{ sys_id: id('6'), name: 'IdiraProvisioner', sys_scope: id('5') }],
  sys_script: [{ sys_id: id('7'), name: 'Idira - Revoke on RITM cancel', active: '1' }],
  [LEDGER]: [
    { sys_id: id('1'), request_item: id('c'), requested_for: ME, state: 'active', policy_type: 'vm', policy_name: 'SNOW-RITM1-VM', valid_to: '2026-11-19 18:00:00' },
    { sys_id: id('2'), request_item: id('d'), requested_for: ME, state: 'revoked', policy_type: 'db', policy_name: 'SNOW-RITM2-DB', valid_to: '2026-11-19 18:00:00' },
    { sys_id: id('3'), request_item: id('e'), requested_for: OTHER, state: 'active', policy_type: 'db', policy_name: 'SNOW-RITM3-DB', valid_to: '2026-11-19 18:00:00' },
    { sys_id: id('4'), request_item: id('f'), requested_for: ME, state: 'active', policy_type: 'cloud', policy_name: 'SNOW-RITM4-CLOUD', valid_to: '2026-11-19 17:00:00' },
  ],
  sc_req_item: [
    { sys_id: id('c'), number: 'RITM0001', cat_item: 'SIA VM Access', active: '1', state: '2' },
    { sys_id: id('d'), number: 'RITM0002', cat_item: 'SIA DB Access', active: '0', state: '4' },
    { sys_id: id('e'), number: 'RITM0003', cat_item: 'SIA DB Access', active: '1', state: '2' },
    { sys_id: id('f'), number: 'RITM0004', cat_item: 'Cloud Console Access', active: '0', state: '4' }, // closed, revoke in flight
  ],
});

function portal(opts = {}) {
  const inst = makeInstance({ seed: seed(), ...opts });
  inst.run = (overrides = {}) => runScript(inst, SRC, { DRY_RUN: false, ...overrides });
  return inst;
}

const byWidget = (inst, widgetId) => {
  const w = inst.db.sp_widget.find((x) => x.id === widgetId);
  return { widget: w, instance: inst.db.sp_instance.find((x) => x.sp_widget === w.sys_id) };
};

/** Run a generated widget server script for user ME. */
function serve(inst, widgetId, input, extra = {}) {
  vm.runInContext(`
    GlideRecord.prototype.addActiveQuery = function () { this.addQuery('active', '1'); };
    GlideRecord.prototype.getDisplayValue = function (f) { return this.getValue(f); };
    GlideRecord.prototype.canRead = function () { return true; };`, inst.ctx);
  Object.assign(inst.ctx, extra);
  inst.ctx.gs.getUserID = () => ME;
  inst.ctx.gs.getUserDisplayName = () => 'Jo Tester';
  const { widget, instance } = byWidget(inst, widgetId);
  inst.ctx.options = JSON.parse(instance.widget_parameters);
  inst.ctx.input = input;
  inst.ctx.data = {};
  vm.runInContext(widget.script, inst.ctx);
  return JSON.parse(JSON.stringify(inst.ctx.data));
}

// ------------------------------------------------------------------ build

test('dry run writes nothing', () => {
  const inst = portal();
  const r = inst.run({ DRY_RUN: true });
  assert.equal(r.created, 12, r.log);
  assert.equal(inst.stats.setValue, 0);
  assert.equal((inst.db.sp_page || []).length, 0);
});

test('live run builds both pages with intact layouts; re-run is a no-op', () => {
  const inst = portal();
  const r = inst.run();
  assert.equal(r.created, 12);
  assert.equal(r.warnings, 0, r.log);
  assert.match(r.log, /Idira app scope: x_test_idira/);
  assert.match(r.log, /ledger table: x_test_idira_policy/);
  assert.match(r.log, /Landing page URL: https:\/\/dev000000\.service-now\.com\/sp\?id=idira_access/);
  assert.match(r.log, /End access page URL: https:\/\/dev000000\.service-now\.com\/sp\?id=idira_end_access/);
  const db = inst.db;
  assert.deepEqual(db.sp_page.map((p) => [p.id, p.public]), [['idira_access', '0'], ['idira_end_access', '0']]);
  for (const [widgetId, pageId] of [['idira-access-tiles', 'idira_access'], ['idira-end-access', 'idira_end_access']]) {
    const { instance } = byWidget(inst, widgetId);
    const col = db.sp_column.find((c) => c.sys_id === instance.sp_column);
    const row = db.sp_row.find((x) => x.sys_id === col.sp_row);
    const cont = db.sp_container.find((x) => x.sys_id === row.sp_container);
    assert.equal(db.sp_page.find((p) => p.sys_id === cont.sp_page).id, pageId);
  }
  const landing = JSON.parse(byWidget(inst, 'idira-access-tiles').instance.widget_parameters);
  assert.deepEqual(JSON.parse(landing.tiles).map((t) => t.item), ITEMS.map((i) => i.name));
  assert.equal(landing.end_access_page, 'idira_end_access');
  assert.equal(JSON.parse(byWidget(inst, 'idira-end-access').instance.widget_parameters).ledger_table, LEDGER);

  const again = inst.run();
  assert.equal(again.created + again.updated + again.deleted, 0, again.log);
});

test('BUILD_END_ACCESS = false builds only the landing page and hides its End access link', () => {
  const inst = makeInstance({ seed: { sc_cat_item: ITEMS } }); // no app, no ledger
  const r = runScript(inst, SRC, { DRY_RUN: false, BUILD_END_ACCESS: false });
  assert.equal(r.created, 6, r.log);
  assert.deepEqual(inst.db.sp_page.map((p) => p.id), ['idira_access']);
  assert.equal(JSON.parse(inst.db.sp_instance[0].widget_parameters).end_access_page, '');
});

test('aborts on scoped live run, unknown scope or missing ledger; warns on missing items or revoke BR', () => {
  const scoped = portal({ scope: SCOPE });
  assert.match(scoped.run().log, /ABORT: Scope is "x_test_idira"/);
  assert.equal((scoped.db.sp_page || []).length, 0);

  const noSi = portal({ seed: { ...seed(), sys_script_include: [] } });
  assert.match(noSi.run().log, /ABORT: could not determine the Idira app scope/);

  const noLedger = portal({ invalidTables: [LEDGER] });
  assert.match(noLedger.run().log, /ABORT: ledger table x_test_idira_policy not found/);
  assert.equal((noLedger.db.sp_page || []).length, 0);

  const sparse = portal({ seed: { ...seed(), sc_cat_item: ITEMS.slice(0, 1), sys_script_include: [], sys_script: [] } });
  const s = sparse.run({ LEDGER_TABLE: LEDGER });
  assert.equal(s.created, 12, s.log);
  assert.match(s.log, /"SIA DB Access" not found or inactive/);
  assert.match(s.log, /"Cloud Console Access" not found or inactive/);
  assert.match(s.log, /WARNING: Business rule "Idira - Revoke on RITM cancel" not found/);
});

test('tile item names match the catalog spec', () => {
  const ctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'servicenow', 'background_scripts', '10_build_catalog.js'), 'utf8'), ctx);
  vm.runInContext(SRC, ctx);
  const items = vm.runInContext('IDIRA_CATALOG.items.map(function (i) { return i.name; })', ctx);
  const tiles = vm.runInContext('IDIRA_PORTAL.landing.options.tiles.map(function (t) { return t.item; })', ctx);
  assert.deepEqual([...tiles].sort(), [...items].sort());
});

// ------------------------------------------------------------------ duplicate layouts

// ServiceNow renames containers on insert ("<page title> - Container 1"); a lookup by name then
// missed on re-run and built a second copy of the layout (seen on a PDI 2026-11-19).
test('re-run after ServiceNow renames the containers does not add a second copy', () => {
  const inst = portal();
  inst.run();
  inst.db.sp_container.forEach((c, i) => { c.name = 'Page ' + i + ' - Container 1'; });
  const again = inst.run();
  assert.equal(again.created + again.deleted, 0, again.log);
  assert.equal(inst.db.sp_container.length, 2);
  assert.equal(inst.db.sp_instance.length, 2);
});

test('duplicate copies are removed (oldest kept, its options updated); dry run only reports', () => {
  const inst = portal();
  inst.run({ BUILD_END_ACCESS: false });
  const db = inst.db;
  const orig = { c: db.sp_container[0], r: db.sp_row[0], col: db.sp_column[0], i: db.sp_instance[0] };
  const dup = (rec, sysId, extra) => ({ ...rec, sys_id: sysId, ...extra });
  db.sp_container.push(dup(orig.c, pad('c2')));
  db.sp_row.push(dup(orig.r, pad('r2'), { sp_container: pad('c2') }));
  db.sp_column.push(dup(orig.col, pad('k2'), { sp_row: pad('r2') }));
  db.sp_instance.push(dup(orig.i, pad('i2'), { sp_column: pad('k2') }));

  const dry = inst.run({ DRY_RUN: true });
  assert.equal(dry.deleted, 4, dry.log);
  assert.equal(db.sp_container.length, 2);

  // live: duplicates removed, kept instance gains end_access_page, End access page created
  const live = inst.run();
  assert.equal(live.deleted, 4, live.log);
  assert.equal(live.updated, 1);
  assert.equal(live.created, 6);
  const landingContainers = db.sp_container.filter((c) => c.sp_page === db.sp_page[0].sys_id);
  assert.deepEqual(landingContainers.map((c) => c.sys_id), [orig.c.sys_id]);
  assert.equal(JSON.parse(orig.i.widget_parameters).end_access_page, 'idira_end_access');
  const again = inst.run();
  assert.equal(again.created + again.updated + again.deleted, 0, again.log);
});

test('a container holding other widgets is kept when only our duplicate instance is removed', () => {
  const inst = portal();
  inst.run({ BUILD_END_ACCESS: false });
  const db = inst.db;
  db.sp_instance.push({ ...db.sp_instance[0], sys_id: pad('i2') }); // same column, second copy
  db.sp_instance.push({ sys_id: pad('i3'), sp_column: db.sp_column[0].sys_id, sp_widget: pad('other') });
  const r = inst.run({ BUILD_END_ACCESS: false });
  assert.equal(r.deleted, 1, r.log);
  assert.equal(db.sp_container.length, 1);
  assert.deepEqual(db.sp_instance.map((x) => x.sys_id).sort(), [db.sp_instance[0].sys_id, pad('i3')].sort());
});

// ------------------------------------------------------------------ landing widget

test('landing widget shows only active items the user can view, in configured order', () => {
  const inst = portal();
  inst.run();
  const hidden = ITEMS[1].sys_id; // pretend the user may not order SIA DB Access
  const data = serve(inst, 'idira-access-tiles', undefined,
    { GlideappCatalogItem: { get: (sysId) => ({ canView: () => sysId !== hidden }) } });
  assert.equal(data.title, 'Privileged Access');
  assert.deepEqual(data.tiles.map((t) => [t.name, t.icon]), [['SIA VM Access', 'fa-server'], ['Cloud Console Access', 'fa-cloud']]);
  assert.equal(data.requests_page, 'requests');
  assert.equal(data.end_access_page, 'idira_end_access');
});

// ------------------------------------------------------------------ End access widget

test('End access lists only the user\'s active grants whose RITM is still open', () => {
  const inst = portal();
  inst.run();
  const data = serve(inst, 'idira-end-access');
  assert.equal(data.error, undefined);
  assert.deepEqual(data.items, [
    { ritm: id('c'), number: 'RITM0001', item: 'SIA VM Access', policy_name: 'SNOW-RITM1-VM', valid_to: '2026-11-19 18:00:00', icon: 'fa-server' },
  ]);
});

test('ending own access closes the RITM as Closed Incomplete with the reason in work notes', () => {
  const inst = portal();
  inst.run();
  const data = serve(inst, 'idira-end-access', { action: 'end', ritm: id('c'), reason: 'Done early\nthanks' });
  assert.equal(data.result.ok, true);
  assert.match(data.result.message, /RITM0001 closed/);
  const ritm = inst.db.sc_req_item.find((x) => x.sys_id === id('c'));
  assert.equal(ritm.state, '4');
  assert.equal(ritm.work_notes, '[Idira] Access ended early by Jo Tester from the End access page. Reason: Done early thanks');
  assert.equal(inst.db[LEDGER][0].state, 'active'); // the BR revokes; the widget never touches the ledger
});

test('End access refuses other users\' grants, inactive grants and malformed ids', () => {
  const inst = portal();
  inst.run();
  for (const ritm of [id('e'), id('d'), id('f'), 'not-a-sys-id', '']) {
    assert.equal(serve(inst, 'idira-end-access', { action: 'end', ritm }).result.ok, false, ritm);
  }
  assert.deepEqual(inst.db.sc_req_item.map((x) => x.state), ['2', '4', '2', '4']);
});

test('unconfigured End access widget shows an error instead of querying', () => {
  const inst = portal();
  inst.run();
  const { instance } = byWidget(inst, 'idira-end-access');
  const params = JSON.parse(instance.widget_parameters);
  params.ledger_table = '';
  instance.widget_parameters = JSON.stringify(params);
  const data = serve(inst, 'idira-end-access');
  assert.match(data.error, /not configured/);
  assert.deepEqual(data.items, []);
});
