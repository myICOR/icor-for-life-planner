#!/usr/bin/env node
/* The load-order check of the built main.js (1.24.1, when main.js became an esbuild bundle of src/).
 *
 *   node scripts/check-load-order.mjs [main.js]
 *
 * A bundle puts every module's top-level code in one scope, in the order the imports reach the modules, and turns a
 * module's top-level const, let and class into var. So code that runs at load (a constant built from another, a
 * class that extends another, Object.assign onto a prototype, a call at the top level) and reads a name declared
 * further down gets undefined instead of an error, and nothing says so. This check reads the bundle, finds every name
 * the top-level code reads while main.js loads (directly; in a function it calls, hands to a call or constructs with
 * new; in an inline callback or a function called where it is written), and fails when that name is declared below
 * the statement that reads it. A function declaration is ready from the start and never counts.
 *
 * A static reading cannot follow everything (a method called on an object, a getter), so the check then also LOADS
 * the bundle once with every top-level var made a let again: a read before its declaration then throws, as it would
 * have in the hand-written file, and the check fails with the error. Prints OK … or FAIL …, with each place. */
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';
import * as eslintScope from 'eslint-scope';

/** The places in `code` where top-level code reads, at load, a name declared further down. */
export function loadOrderProblems(code) {
  const ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, ranges: true, locations: true });
  const parent = new Map();
  (function link(node, up) {
    if (!node || typeof node.type !== 'string') return;
    if (up) parent.set(node, up);
    for (const k of Object.keys(node)) {
      if (k === 'loc' || k === 'range') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach((c) => link(c, node));
      else if (v && typeof v.type === 'string') link(v, node);
    }
  })(ast, null);
  const sm = eslintScope.analyze(ast, { ecmaVersion: 2022, sourceType: 'script', nodejsScope: true });
  const mod = sm.globalScope.childScopes[0];
  const stmtAt = (pos) => {
    let lo = 0, hi = ast.body.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1, s = ast.body[mid];
      if (pos < s.start) hi = mid - 1; else if (pos >= s.end) lo = mid + 1; else return mid;
    }
    return -1;
  };
  // Every top-level name: the statement that declares it, whether it is ready from the start (a function
  // declaration), and the code that runs when it is called (a function's body), when it is a function.
  const info = new Map();
  for (const v of mod.variables) {
    if (!v.defs.length) continue;
    const d = v.defs[0];
    const hoisted = d.type === 'FunctionName' && d.node.type === 'FunctionDeclaration';
    let fn = null;
    if (hoisted) fn = d.node;
    else if (d.type === 'Variable' && d.node.init && /Function/.test(d.node.init.type)) fn = d.node.init;
    else {
      // A class: `new C()` runs its constructor and its instance fields (and, over-reading, the rest of its body).
      const cls = d.type === 'ClassName' ? d.node : (d.type === 'Variable' && d.node.init && d.node.init.type === 'ClassExpression' ? d.node.init : null);
      if (cls) fn = cls.body;
    }
    info.set(v, { at: stmtAt(d.name.start), hoisted, fn });
  }
  // Every reference to a top-level name, by where it is.
  const refs = [];
  for (const v of mod.variables) for (const r of v.references) if (info.has(v) && !r.init) refs.push({ v, r, pos: r.identifier.start });
  refs.sort((a, b) => a.pos - b.pos);
  const refsIn = (start, end) => {
    let lo = 0, hi = refs.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (refs[mid].pos < start) lo = mid + 1; else hi = mid; }
    const out = [];
    for (let i = lo; i < refs.length && refs[i].pos < end; i++) out.push(refs[i]);
    return out;
  };
  // A function written inline runs at load when it is called where it stands or handed to a call (a callback of
  // map or filter, an immediately-invoked function).
  const runsWhereWritten = (fnNode) => {
    const p = parent.get(fnNode);
    return !!p && (p.type === 'CallExpression' || p.type === 'NewExpression') && (p.callee === fnNode || p.arguments.includes(fnNode));
  };
  const atLoad = (r) => {
    for (let s = r.from; s; s = s.upper) {
      if (s === mod) return true;
      if (s.type === 'class-static-block') return true;
      if (s.type === 'function' && runsWhereWritten(s.block)) continue;
      if (s.type === 'function' || s.type === 'class-field-initializer') return false;
    }
    return false;
  };
  // A function read at load may run at load when it is called or handed to a call.
  const mayRun = (id) => {
    const p = parent.get(id);
    return !!p && (p.type === 'CallExpression' || p.type === 'NewExpression' || p.type === 'TaggedTemplateExpression');
  };
  const problems = [];
  const lineOf = (pos) => code.slice(0, pos).split('\n').length;
  ast.body.forEach((stmt, i) => {
    const seen = new Set();
    const visit = (list, via) => {
      for (const { v, r } of list) {
        const it = info.get(v);
        if (!it.hoisted && it.at >= i && !(it.at === i && via.length === 0)) {
          problems.push({ line: lineOf(r.identifier.start), name: v.name, declaredAt: lineOf(ast.body[it.at].start), via: [...via] });
        }
        if (it.fn && mayRun(r.identifier) && !seen.has(v)) {
          seen.add(v);
          visit(refsIn(it.fn.start, it.fn.end), [...via, v.name]);
        }
      }
    };
    visit(refsIn(stmt.start, stmt.end).filter(({ r }) => atLoad(r)), []);
  });
  return problems;
}

/** Loads the bundle once with its top-level var made let again (a stub for the host's modules), so a read before
 *  a declaration throws. Returns the error's message, or null when it loaded. */
export function loadAsLet(code) {
  const ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });
  let out = '';
  let at = 0;
  for (const st of ast.body) {
    if (st.type === 'VariableDeclaration' && st.kind === 'var') { out += `${code.slice(at, st.start)}let`; at = st.start + 3; }
  }
  out += code.slice(at);
  const host = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (t[k] = class {})) });
  const nodeRequire = createRequire(import.meta.url);
  const req = (id) => (id === 'obsidian' ? host : nodeRequire(id));
  const module = { exports: {} };
  try {
    new Function('module', 'exports', 'require', out)(module, module.exports, req);
  } catch (e) {
    return `${e.name}: ${e.message}`;
  }
  return typeof module.exports === 'function' ? null : 'the bundle exported no plugin class';
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  const file = resolve(process.argv[2] || 'main.js');
  const problems = loadOrderProblems(readFileSync(file, 'utf8'));
  if (problems.length) {
    console.error(`FAIL ${problems.length} place(s) in ${file} read at load a name declared further down:`);
    for (const p of problems.slice(0, 50)) console.error(`  line ${p.line}: ${p.name} (declared at line ${p.declaredAt})${p.via.length ? `, through ${p.via.join(' -> ')}` : ''}`);
    process.exit(1);
  }
  const thrown = loadAsLet(readFileSync(file, 'utf8'));
  if (thrown) {
    console.error(`FAIL ${file}, loaded with its top-level var as let, reads something before it is declared: ${thrown}`);
    process.exit(1);
  }
  console.log(`OK ${file}: nothing read at load before it is declared (read, and loaded with let)`);
}
