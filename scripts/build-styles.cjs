#!/usr/bin/env node
/* Writes styles.css: the INKLINE plugin kit first (vendor/ik-kit.css, a copy
 * of icor-for-life-inkline kit/ik-kit.css, never edited here), then the ICOR
 * kit's settings page (src/icor-kit/settings.css since 1.24.1, written by ICOR
 * Objects' kit/sync.mjs, never edited here),
 * then the INKLINERL dense layer (vendor/inklinerl.css, 1.14.0), then the
 * Planner's own rules (src/planner.css, then the Projects view's
 * src/projects.css). Obsidian loads styles.css; src/planner.css and
 * src/projects.css are what you edit. `npm run build` (esbuild.config.mjs runs
 * this too), then commit them. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

function stylesFrom(k, o, set, dn) {
  const mid = (set ? `\n${set.replace(/\s*$/, '\n')}` : '') + (dn ? `\n${dn.replace(/\s*$/, '\n')}` : '');
  return `${k.replace(/\s*$/, '\n')}${mid}\n/* ===== ICOR Planner (src/planner.css) ===== */\n${o}`;
}

/** styles.css as the build makes it now (text). */
function stylesText() {
  const kit = read('vendor', 'ik-kit.css');
  // As the kit's copy is, its "ICOR kit x.y.z, copied from …" header line included (as vendor/icor-kit-settings.css
  // had it up to 1.24.0, so styles.css is the same).
  const settings = read('src', 'icor-kit', 'settings.css');
  // 1.14.0: the INKLINERL dense layer, copied from the approved mockups' kit.css.
  const dense = read('vendor', 'inklinerl.css');
  // 1.16.0: the Projects view's own rules, after the Planner's.
  const projects = read('src', 'projects.css');
  const own = `${read('src', 'planner.css').replace(/\s*$/, '\n')}\n${projects}`;
  return stylesFrom(kit, own, settings, dense);
}

if (require.main === module) {
  const out = stylesText();
  fs.writeFileSync(path.join(root, 'styles.css'), out);
  console.log(`OK styles.css written (${out.length} bytes)`);
}
module.exports = { stylesFrom, stylesText };
