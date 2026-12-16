'use strict';
// ServiceNow background scripts can run at "ES Level 0" (ES3 rules): a reserved word is not
// allowed as a property name (obj.with, obj.delete, { default: ... }). Node accepts both, so check here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RESERVED = 'abstract boolean break byte case catch char class const continue debugger default delete do double ' +
  'else enum export extends false final finally float for function goto if implements import in instanceof int ' +
  'interface long native new null package private protected public return short static super switch synchronized ' +
  'this throw throws transient true try typeof var void volatile while with';
const WORD = `(?:${RESERVED.split(' ').join('|')})`;
const DOT = new RegExp(`\\.${WORD}\\b(?!\\s*[-\\w])`);          // obj.with(
const KEY = new RegExp(`[{,]\\s*${WORD}\\s*:`);                  // { with: ... }  /  , default: ...

const SN = path.join(__dirname, '..', 'servicenow');
const files = ['background_scripts', 'script_includes', 'business_rules', 'ui_actions', 'scheduled_jobs', 'flow_actions', 'diagnostics']
  .flatMap((d) => fs.readdirSync(path.join(SN, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(SN, d, f)));

test('no reserved words used as property names (ES3 / ES Level 0)', () => {
  const hits = [];
  for (const file of files) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''");
      if (/^\s*\*/.test(code)) return; // block comment line
      if (DOT.test(code) || KEY.test(code)) hits.push(`${path.relative(SN, file)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, []);
});
