#!/usr/bin/env node
'use strict';
// Generates the installer background scripts in servicenow/background_scripts/ from
// tools/templates/*.template.js:
//   - every template gets tools/lib/builder_base.js embedded at __BUILDER_BASE__
//   - 05_build_app also gets every servicenow/script_includes/*.js embedded at __SCRIPT_INCLUDES__
//   - 20_build_automation also gets the business rule / UI action / scheduled job sources
//     embedded at __BODIES__
//   node tools/build.js          write the generated files
//   node tools/build.js --check  exit 1 if any generated file is stale (used by tests)
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SN = path.join(ROOT, 'servicenow');
const TEMPLATES = path.join(__dirname, 'templates');
const BASE = path.join(__dirname, 'lib', 'builder_base.js');

/** Script bodies embedded into 20_build_automation.js (key -> path under servicenow/). */
const SOURCES = {
  ritmRevokeOnCancel: 'business_rules/ritm_revoke_on_cancel.js',
  userRevokeOnDeactivate: 'business_rules/user_revoke_on_deactivate.js',
  revokeUiAction: 'ui_actions/revoke_idira_access.js',
  expirySweep: 'scheduled_jobs/idira_expiry_sweep.js',
};

/** Script Includes embedded into 05_build_app.js (name -> source), sorted by name. */
const SI_DIR = path.join(SN, 'script_includes');
function scriptIncludes() {
  const out = {};
  for (const f of fs.readdirSync(SI_DIR).filter((x) => x.endsWith('.js')).sort()) {
    out[f.replace(/\.js$/, '')] = fs.readFileSync(path.join(SI_DIR, f), 'utf8');
  }
  return out;
}

const SCRIPTS = ['05_build_app', '10_build_catalog', '20_build_automation', '30_build_portal'];
const outPath = (name) => path.join(SN, 'background_scripts', name + '.js');

function render(name) {
  let src = fs.readFileSync(path.join(TEMPLATES, name + '.template.js'), 'utf8');
  if (!src.includes('__BUILDER_BASE__')) throw new Error(name + ': template is missing __BUILDER_BASE__');
  const base = fs.readFileSync(BASE, 'utf8').trimEnd();
  src = src.replace('##GENERATED##', 'GENERATED').replace('__BUILDER_BASE__', () => base);
  if (name === '05_build_app') {
    if (!src.includes('__SCRIPT_INCLUDES__')) throw new Error(name + ': template is missing __SCRIPT_INCLUDES__');
    src = src.replace('__SCRIPT_INCLUDES__', () => JSON.stringify(scriptIncludes(), null, 4));
  }
  if (name === '20_build_automation') {
    if (!src.includes('__BODIES__')) throw new Error(name + ': template is missing __BODIES__');
    const bodies = {};
    for (const [key, rel] of Object.entries(SOURCES)) bodies[key] = fs.readFileSync(path.join(SN, rel), 'utf8');
    src = src.replace('__BODIES__', () => JSON.stringify(bodies, null, 4));
  }
  return src;
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const name of SCRIPTS) {
    const out = render(name);
    const file = outPath(name);
    if (check) {
      const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (current !== out) { console.error(name + '.js is stale — run `npm run build`'); stale++; }
    } else {
      fs.writeFileSync(file, out);
      console.log('wrote ' + path.relative(ROOT, file));
    }
  }
  if (check) {
    if (stale) process.exit(1);
    console.log('generated scripts are up to date');
  }
}

module.exports = { render, outPath, scriptIncludes, SCRIPTS, SOURCES };
