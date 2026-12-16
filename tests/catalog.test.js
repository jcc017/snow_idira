'use strict';
// Keeps the catalog builder spec (10_build_catalog.js) consistent with what the
// mapper and builders actually read/accept. Runs the script with no GlideRecord
// defined, so only the spec + pure engine helpers load.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { load, plain } = require('./load');

const ROOT = path.join(__dirname, '..', 'servicenow');
const SI = load();

const { override } = require('../tools/build_local');

const CATALOG_SRC = fs.readFileSync(path.join(ROOT, 'background_scripts', '10_build_catalog.js'), 'utf8');
function loadSpec(azureChoices) {
  const c = vm.createContext({});
  vm.runInContext(azureChoices ? override(CATALOG_SRC, 'AZURE_CHOICES', azureChoices) : CATALOG_SRC, c);
  return { spec: plain(vm.runInContext('IDIRA_CATALOG', c)), Builder: vm.runInContext('IdiraCatalogBuilder', c) };
}
const { spec: SPEC, Builder } = loadSpec();
// Same spec with the optional Azure dropdowns configured (as local/install.json would).
const AZ_DIR = 'bbbbbbbb-2222-4222-8222-000000000002';
const AZ_SUBS = [['aaaaaaaa-1111-4111-8111-000000000001', 'Acme Production'], ['aaaaaaaa-1111-4111-8111-000000000009', 'Acme Dev']];
const SPEC_AZ = loadSpec({ directories: [[AZ_DIR, 'Acme Entra ID']], subscriptions: AZ_SUBS }).spec;
const mapperSrc = fs.readFileSync(path.join(ROOT, 'script_includes', 'IdiraRequestMapper.js'), 'utf8');
const provisionerSrc = fs.readFileSync(path.join(ROOT, 'script_includes', 'IdiraProvisioner.js'), 'utf8');

// Variables the code reads that intentionally have no catalog field.
const OPTIONAL_NOT_IN_CATALOG = new Set(['idle_minutes', 'rdp_reconnect', 'idira_role']);
// Variables that only exist when AZURE_CHOICES is configured.
const AZURE_DROPDOWNS = ['azure_directory', 'azure_subscription'];

const setNames = SPEC.variableSet.variables.map((v) => v.name);
const itemByType = Object.fromEntries(SPEC.items.map((i) => [i.policyType, i]));
const varsOf = (item) => Object.fromEntries([...SPEC.variableSet.variables, ...item.variables].map((v) => [v.name, v]));
const choiceValues = (v) => (v.choices || []).map((c) => c[0]);

test('one catalog item per policy type, each with a hidden idira_policy_type defaulting to it', () => {
  assert.deepEqual(Object.keys(itemByType).sort(), ['cloud', 'db', 'vm']);
  for (const item of SPEC.items) {
    const v = item.variables.find((x) => x.name === 'idira_policy_type');
    assert.ok(v, item.name + ' lacks idira_policy_type');
    assert.equal(v.type, 'select');
    assert.equal(v.defaultValue, item.policyType);
    for (const t of choiceValues(v)) assert.doesNotThrow(() => SI.IdiraPolicyBuilder.forType(t));
    assert.ok(item.uiPolicies.some((p) => p.actions.some((a) => a.variable === 'idira_policy_type' && a.visible === false)));
  }
});

test('every variable the mapper/provisioner reads exists in the catalog spec', () => {
  const read = new Set([...(mapperSrc + provisionerSrc).matchAll(/vars\.([a-z_]+)/g)].map((m) => m[1]));
  for (const [spec, conditional] of [[SPEC, AZURE_DROPDOWNS], [SPEC_AZ, []]]) {
    const all = new Set([...setNames, ...spec.items.flatMap((i) => i.variables.map((v) => v.name))]);
    const missing = [...read].filter((n) => !all.has(n) && !OPTIONAL_NOT_IN_CATALOG.has(n) && !conditional.includes(n));
    assert.deepEqual(missing, []);
  }
});

test('per-type mapper variables live on the right item', () => {
  const sections = { vm: /_map_vm:[\s\S]*?\n    },\n/, db: /_map_db:[\s\S]*?\n    },\n/, cloud: /_map_cloud:[\s\S]*?\n    },\n/ };
  const rdpSrc = /rdpGroups: function[\s\S]*?\n    },\n/.exec(mapperSrc)[0];
  for (const [type, re] of Object.entries(sections)) {
    let src = re.exec(mapperSrc)[0];
    if (type === 'vm') src += rdpSrc;
    const names = [...src.matchAll(/vars\.([a-z_]+)/g)].map((m) => m[1]).filter((n) => !OPTIONAL_NOT_IN_CATALOG.has(n));
    const have = varsOf(SPEC_AZ.items.find((i) => i.policyType === type));
    for (const n of names) assert.ok(have[n], `${type} mapper reads ${n} but "${itemByType[type].name}" has no such variable`);
  }
});

test('select-box choices match the values the code accepts', () => {
  const vmVars = varsOf(itemByType.vm);
  assert.deepEqual(choiceValues(vmVars.target_location), plain(SI.IdiraRequestMapper.VM_LOCATIONS));
  assert.deepEqual(choiceValues(vmVars.target_location), plain(SI.IdiraVMPolicyBuilder.LOCATIONS));
  assert.ok(choiceValues(vmVars.rdp_groups).includes(SI.IdiraRequestMapper.RDP_CUSTOM));
  assert.deepEqual(choiceValues(vmVars.protocol), ['ssh', 'rdp', 'both']);
  assert.deepEqual(choiceValues(vmVars.rdp_mode), ['local', 'domain']);
  assert.deepEqual(choiceValues(varsOf(itemByType.db).db_auth_method).sort(), plain(SI.IdiraDBPolicyBuilder.AUTH_METHODS).sort());
  assert.deepEqual(choiceValues(varsOf(itemByType.cloud).cloud_provider), plain(SI.IdiraCloudPolicyBuilder.PROVIDERS));
});

test('defaults are valid choices, names are unique, types are known', () => {
  const types = new Set(Object.keys(plain(Builder.TYPES)));
  for (const item of [...SPEC.items, ...SPEC_AZ.items]) {
    const all = [...SPEC.variableSet.variables, ...item.variables];
    const names = all.map((v) => v.name);
    assert.equal(new Set(names).size, names.length, item.name + ' has duplicate variable names');
    for (const v of all) {
      assert.ok(types.has(v.type), `${v.name}: unknown type ${v.type}`);
      assert.match(v.name, /^[a-z][a-z0-9_]*$/);
      if (v.type === 'select') assert.ok(v.choices && v.choices.length, v.name + ' has no choices');
      if (v.defaultValue) assert.ok(choiceValues(v).includes(v.defaultValue), `${v.name} default ${v.defaultValue} is not a choice`);
    }
  }
});

test('UI policy conditions and actions reference real variables and choice values', () => {
  for (const item of [...SPEC.items, ...SPEC_AZ.items]) {
    const have = varsOf(item);
    for (const p of item.uiPolicies) {
      for (const a of p.actions) assert.ok(have[a.variable], `${p.name}: no variable ${a.variable}`);
      if (!p.conditions) continue;
      for (const term of p.conditions.split('^')) {
        const m = /^(?:OR)?([a-z0-9_]+)(?:!=|=)(.*)$/.exec(term);
        assert.ok(m, `${p.name}: bad term ${term}`);
        assert.ok(have[m[1]], `${p.name}: no variable ${m[1]}`);
        if (have[m[1]].choices) assert.ok(choiceValues(have[m[1]]).includes(m[2]), `${p.name}: ${m[2]} is not a ${m[1]} choice`);
      }
    }
  }
});

test('encodeConditions turns names into IO:<sys_id> terms with OR precedence preserved', () => {
  const b = new Builder(SPEC, true, false);
  b.warn = () => assert.fail('unexpected warning');
  const ids = { rdp_groups: 'aaa', protocol: 'bbb' };
  assert.equal(b.encodeConditions('rdp_groups=custom^protocol=rdp^ORprotocol=both', ids, 'p'),
    'IO:aaa=custom^IO:bbb=rdp^ORIO:bbb=both^EQ');
  assert.equal(b.encodeConditions('', ids, 'p'), '');
});

test('Azure dropdowns: absent by default; with AZURE_CHOICES they replace the text fields for Azure', () => {
  const cloud = (spec) => spec.items.find((i) => i.policyType === 'cloud');
  const names = (spec) => cloud(spec).variables.map((v) => v.name);
  for (const n of AZURE_DROPDOWNS) assert.ok(!names(SPEC).includes(n), n + ' should need configuration');
  const v = varsOf(cloud(SPEC_AZ));
  assert.deepEqual(v.azure_directory.choices, [[AZ_DIR, `Acme Entra ID (${AZ_DIR})`]]);
  assert.deepEqual(v.azure_subscription.choices, AZ_SUBS.map(([id, label]) => [id, `${label} (${id})`]));

  const pol = (spec, name) => cloud(spec).uiPolicies.find((p) => p.name === name);
  // Same policy names in both modes, so a re-run updates instead of leaving stale policies.
  for (const n of ['Idira: Azure directory ID', 'Idira: cloud workspace ID']) assert.ok(pol(SPEC, n) && pol(SPEC_AZ, n), n);
  assert.deepEqual(pol(SPEC_AZ, 'Idira: Azure directory ID').actions,
    [{ variable: 'azure_directory', visible: true, mandatory: true }, { variable: 'cloud_org_id', visible: false }]);
  assert.doesNotMatch(pol(SPEC_AZ, 'Idira: cloud workspace ID').conditions, /subscription|directory/);
  assert.equal(pol(SPEC_AZ, 'Idira: Azure subscription').conditions, 'cloud_provider=Azure^cloud_workspace_type=subscription');
  assert.equal(pol(SPEC, 'Idira: Azure subscription'), undefined);
});
