'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { override, render } = require('../tools/build_local');

test('override replaces scalar and multi-line object settings and keeps the rest', () => {
  const src = "var DRY_RUN = true;\nvar TARGET_SCOPE = ''; // note\nvar PROPS = {\n    'a': '', // x\n    'b': 'y'\n};\nvar KEEP = 1;\n";
  let out = override(src, 'TARGET_SCOPE', 'x_1234567_idira');
  out = override(out, 'PROPS', { a: 'acme' });
  assert.equal(out, 'var DRY_RUN = true;\nvar TARGET_SCOPE = "x_1234567_idira"; // note\nvar PROPS = {\n    "a": "acme"\n};\nvar KEEP = 1;\n');
  assert.throws(() => override(src, 'MISSING', 1), /setting MISSING not found/);
});

test('render fills the real installer and diagnostic scripts', () => {
  const r = render({
    _comment: 'ignored',
    '05_build_app': { TARGET_SCOPE: 'x_1234567_idira', IDIRA_PROPERTIES: { subdomain: 'acme', dry_run: 'true' } },
    '30_build_portal': { TARGET_SCOPE: 'x_1234567_idira' },
    test_connection: { TEST_USERNAME: 'jane@example.com' },
  });
  assert.match(r['05_build_app'], /^var TARGET_SCOPE = "x_1234567_idira";$/m);
  assert.match(r['05_build_app'], /^var IDIRA_PROPERTIES = \{\n    "subdomain": "acme",\n    "dry_run": "true"\n\};$/m);
  assert.match(r['05_build_app'], /^var DRY_RUN = true;$/m);
  assert.match(r['05_build_app'], /var IdiraProvisioner = Class\.create\(\);/); // embedded SIs untouched
  assert.match(r['30_build_portal'], /^var TARGET_SCOPE = "x_1234567_idira";$/m);
  assert.match(r.test_connection, /^var TEST_USERNAME = "jane@example.com";$/m);
  assert.throws(() => render({ nope: {} }), /unknown script nope/);
});
