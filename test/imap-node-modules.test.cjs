/* Starred email on desktop: the built main.js loads Node's tls and net through require, never a native import().
 *
 * In the Obsidian renderer a dynamic import() goes to Chromium's module loader, which cannot resolve a Node built-in
 * ("Failed to resolve module specifier 'tls'"); imapNodeModules turned that into 'tls unavailable', the source was
 * reported unsupported, and starred email never synced on the desktop app. The app calls it with no deps, so this
 * test goes through that path: it runs imapNodeModules as built into main.js (with the bundle's own helpers), in a
 * context whose import() cannot resolve anything, as in the renderer, and whose require can. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { builtinModules } = require('node:module');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');

function builtFunction(name) {
  const start = MAIN.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} is in main.js`);
  return MAIN.slice(start, MAIN.indexOf('\n}\n', start) + 2);
}

/** imapNodeModules from main.js, run where import() rejects (no importModuleDynamically) and require works. */
function builtImapNodeModules(isDesktop, req) {
  const helpers = MAIN.slice(0, MAIN.indexOf('\n// src/'));
  const sandbox = { import_obsidian: { Platform: { isDesktop } }, require: req, Object, Promise, Error };
  vm.createContext(sandbox);
  vm.runInContext(`${helpers}\n${builtFunction('imapNodeModules')}\nthis.imapNodeModules = imapNodeModules;`, sandbox);
  return sandbox.imapNodeModules;
}

test('implicit TLS: the app path (no deps) gets Node tls where import() cannot resolve it', async () => {
  const [tlsMod, netMod] = await builtImapNodeModules(true, require)({ security: 'tls' }, undefined);
  assert.equal(tlsMod.connect, require('node:tls').connect);
  assert.equal(netMod, null);
});

test('STARTTLS: the app path (no deps) gets Node tls and net where import() cannot resolve them', async () => {
  const [tlsMod, netMod] = await builtImapNodeModules(true, require)({ security: 'starttls' }, undefined);
  assert.equal(tlsMod.connect, require('node:tls').connect);
  assert.equal(netMod.connect, require('node:net').connect);
});

test('mobile still rejects before a module is loaded', async () => {
  const noModule = () => assert.fail('no module is loaded on mobile');
  await assert.rejects(builtImapNodeModules(false, noModule)({ security: 'tls' }, undefined), /tls unavailable/);
});

test('main.js loads no Node built-in through a native import()', () => {
  const found = builtinModules.flatMap((m) => [m, `node:${m}`])
    .filter((m) => MAIN.includes(`import("${m}")`) || MAIN.includes(`import('${m}')`));
  assert.deepEqual(found, []);
});
