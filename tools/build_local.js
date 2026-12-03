#!/usr/bin/env node
'use strict';
// Writes copies of the installer / diagnostic scripts with YOUR values filled in, so nothing
// instance-specific is committed. Both input and output live in the git-ignored local/ folder.
//
//   local/install.json   { "05_build_app": { "TARGET_SCOPE": "x_...", "IDIRA_PROPERTIES": {...} },
//                          "test_connection": { "TEST_USERNAME": "you@example.com" }, ... }
//   npm run build:local  -> local/scripts/<name>.js  (DRY_RUN stays as in the original)
//
// Keys are script names (without .js) from servicenow/background_scripts/ or
// servicenow/diagnostics/; values override the script's top-level `var NAME = ...;` settings.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(ROOT, 'local', 'install.json');
const OUT = path.join(ROOT, 'local', 'scripts');
const DIRS = ['background_scripts', 'diagnostics'].map((d) => path.join(ROOT, 'servicenow', d));

/** Replaces `var NAME = <value>;` (scalar, or an object literal closed by `};` at column 0). */
function override(src, name, value) {
  const json = JSON.stringify(value, null, 4);
  const obj = new RegExp(`^var ${name} = \\{[\\s\\S]*?\\n\\};`, 'm');
  const scalar = new RegExp(`^var ${name} = [^\\n;]+;`, 'm');
  const re = obj.test(src) ? obj : scalar;
  if (!re.test(src)) throw new Error(`setting ${name} not found`);
  return src.replace(re, () => `var ${name} = ${json};`);
}

function render(config) {
  const out = {};
  for (const [script, vars] of Object.entries(config)) {
    if (script.startsWith('_')) continue; // comments
    const file = DIRS.map((d) => path.join(d, script + '.js')).find((f) => fs.existsSync(f));
    if (!file) throw new Error(`unknown script ${script}`);
    let src = fs.readFileSync(file, 'utf8');
    for (const [name, value] of Object.entries(vars)) {
      try { src = override(src, name, value); } catch (e) { throw new Error(`${script}: ${e.message}`); }
    }
    out[script] = src;
  }
  return out;
}

if (require.main === module) {
  if (!fs.existsSync(CONFIG)) {
    console.error('local/install.json not found — see the header of tools/build_local.js');
    process.exit(1);
  }
  const rendered = render(JSON.parse(fs.readFileSync(CONFIG, 'utf8')));
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, src] of Object.entries(rendered)) {
    fs.writeFileSync(path.join(OUT, name + '.js'), src);
    console.log('wrote local/scripts/' + name + '.js');
  }
}

module.exports = { override, render };
