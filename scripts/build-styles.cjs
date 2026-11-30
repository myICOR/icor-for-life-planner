#!/usr/bin/env node
/* Writes styles.css: the INKLINE plugin kit first (vendor/ik-kit.css, a copy
 * of icor-for-life-inkline kit/ik-kit.css, never edited here), then the
 * Planner's own rules (src/planner.css). Obsidian loads styles.css; the two
 * sources are what you edit. `npm run build`, then commit all three. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const kit = fs.readFileSync(path.join(root, 'vendor', 'ik-kit.css'), 'utf8');
const own = fs.readFileSync(path.join(root, 'src', 'planner.css'), 'utf8');
const out = stylesFrom(kit, own);

function stylesFrom(k, o) {
  return `${k.replace(/\s*$/, '\n')}\n/* ===== ICOR Planner (src/planner.css) ===== */\n${o}`;
}

if (require.main === module) {
  fs.writeFileSync(path.join(root, 'styles.css'), out);
  console.log(`OK styles.css written: the kit (${kit.length} bytes), then the Planner (${own.length} bytes)`);
}
module.exports = { stylesFrom };
