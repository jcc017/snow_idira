// Loads ServiceNow Script Includes into a Node VM context with a minimal Glide shim.
// Only the pure classes (builders + mapper) are loaded — nothing that needs Glide APIs.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SI_DIR = path.join(__dirname, '..', 'servicenow', 'script_includes');
const PURE = [
  'IdiraPolicyBuilder.js',
  'IdiraVMPolicyBuilder.js',
  'IdiraSiaVMPolicyBuilder.js',
  'IdiraDBPolicyBuilder.js',
  'IdiraSiaDBPolicyBuilder.js',
  'IdiraCloudPolicyBuilder.js',
  'IdiraRequestMapper.js',
  'IdiraConnectInfo.js',
];

function load() {
  const ctx = vm.createContext({});
  // ServiceNow's PrototypeJS-style class helpers.
  vm.runInContext(`
    var Class = { create: function () { return function () { this.initialize.apply(this, arguments); }; } };
    Object.extendsObject = function (Parent, props) {
      var proto = Object.create(Parent.prototype);
      for (var k in props) proto[k] = props[k];
      return proto;
    };
    var gs = { info: function () {}, warn: function () {}, error: function () {} };
  `, ctx);
  for (const f of PURE) {
    vm.runInContext(fs.readFileSync(path.join(SI_DIR, f), 'utf8'), ctx, { filename: f });
  }
  return vm.runInContext(
    '({ IdiraPolicyBuilder, IdiraVMPolicyBuilder, IdiraSiaVMPolicyBuilder, IdiraDBPolicyBuilder, IdiraSiaDBPolicyBuilder, IdiraCloudPolicyBuilder, IdiraRequestMapper, IdiraConnectInfo })',
    ctx);
}

// Objects created inside the VM have a foreign prototype; round-trip for deepStrictEqual.
const plain = (o) => JSON.parse(JSON.stringify(o));

module.exports = { load, plain };
