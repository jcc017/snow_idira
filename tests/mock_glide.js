'use strict';
// In-memory GlideRecord + gs for running ServiceNow background scripts under node.
const vm = require('node:vm');

function makeInstance({ missingFields = [], scope = 'global', seed = {}, invalidTables = [], refusedTables = [] } = {}) {
  const db = JSON.parse(JSON.stringify(seed));
  let seq = 0;
  const logs = [];
  const stats = { setValue: 0 };
  function GlideRecord(t) { this.t = t; this.q = []; this.rows = []; this.i = -1; this.cur = null; this.lim = Infinity; db[t] = db[t] || []; }
  GlideRecord.prototype = {
    addQuery(f, v) {
      // ServiceNow matches booleans against stored '1'/'0' (and 'true'/'false').
      const norm = (x) => (x === true || x === 'true' ? '1' : x === false || x === 'false' ? '0' : String(x ?? ''));
      this.q.push((r) => norm(r[f]) === norm(v));
    },
    addNullQuery(f) { this.q.push((r) => !r[f]); },
    setLimit(n) { this.lim = n; },
    orderBy() {}, // rows stay in insertion (= creation) order
    query() { this.rows = db[this.t].filter((r) => this.q.every((fn) => fn(r))).slice(0, this.lim); this.i = -1; },
    next() { this.cur = this.rows[++this.i] || null; return !!this.cur; },
    get(a, b) {
      this.q = [];
      if (b === undefined) this.addQuery('sys_id', a); else this.addQuery(a, b);
      this.query();
      return this.next();
    },
    initialize() { this.cur = {}; },
    getValue(f) { return this.cur[f] === undefined ? null : String(this.cur[f]); },
    setValue(f, v) {
      stats.setValue++;
      if (refusedTables.includes(this.t)) return; // simulates a cross-scope write refusal (silently ignored)
      this.cur[f] = typeof v === 'boolean' ? (v ? '1' : '0') : String(v);
    },
    isValid() { return !invalidTables.includes(this.t); },
    isValidField(f) { return !missingFields.includes(`${this.t}.${f}`); },
    getTableName() { return this.t; },
    getUniqueValue() { return this.cur.sys_id; },
    insert() { this.cur.sys_id = (++seq).toString(16).padStart(32, '0'); db[this.t].push(this.cur); return this.cur.sys_id; },
    update() { return this.cur.sys_id; },
    deleteRecord() { db[this.t] = db[this.t].filter((r) => r !== this.cur); },
    getLastErrorMessage() { return ''; },
  };
  const gs = {
    info: (m) => logs.push(String(m)),
    warn: (m) => logs.push('WARN ' + m),
    error: (m) => logs.push('ERROR ' + m),
    getCurrentScopeName: () => scope,
    getProperty: (k, d) => (k === 'glide.servlet.uri' ? 'https://dev000000.service-now.com/' : d),
  };
  const ctx = vm.createContext({ GlideRecord, gs });
  return { db, ctx, logs, stats, lastLog: () => logs[logs.length - 1] || '' };
}

/** Runs a background script source with optional `var X = ...;` overrides. Returns the summary counts. */
function runScript(inst, src, overrides = {}) {
  for (const [name, value] of Object.entries(overrides)) {
    const re = new RegExp(`var ${name} = [^;]+;`);
    if (!re.test(src)) throw new Error(`override target var ${name} not found`);
    src = src.replace(re, `var ${name} = ${JSON.stringify(value)};`);
  }
  vm.runInContext(src, inst.ctx);
  const log = inst.lastLog();
  const m = /created=(\d+) updated=(\d+) unchanged=(\d+) deleted=(\d+) warnings=(\d+)/.exec(log);
  if (!m) return { log };
  return { created: +m[1], updated: +m[2], unchanged: +m[3], deleted: +m[4], warnings: +m[5], log };
}

module.exports = { makeInstance, runScript };
