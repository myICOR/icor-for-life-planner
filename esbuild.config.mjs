/* Build ICOR Planner into one CommonJS main.js for Obsidian (1.24.1; main.js was hand-written until 1.24.0).
 *
 *   node esbuild.config.mjs           writes styles.css (scripts/build-styles.cjs) and main.js from src/main.js
 *   node esbuild.config.mjs --check   writes nothing; fails when main.js or styles.css is not what the build makes
 *
 * `obsidian`, `electron`, CodeMirror and Node's own modules come from the host; everything else is the Planner's own
 * code (src/) and the ICOR kit (src/icor-kit/, copied by ICOR Objects' kit/sync.mjs). Plain JavaScript modules, one
 * TypeScript folder (the kit), no minifying, no source map, no tree shaking (every function the source has is in the
 * bundle, as it was in the hand-written file), ES2022 as the kit's plain-JavaScript build has it since kit 1.12.3 (ES2018
 * lowered the kit's `catch { }` and `??=` into findings of the directory's scanner). The same source
 * gives the same bytes: the Obsidian directory runs `npm run build` and compares the result with main.js.
 *
 * Load order matters in a bundle (esbuild turns a module's top-level const and class into var, so a value read at load
 * before its module ran is undefined, not an error): scripts/check-load-order.mjs reads the built main.js and fails
 * when top-level code reads something declared further down. `npm run gate` runs it. */
import esbuild from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { builtinModules, createRequire } from 'node:module';
import process from 'node:process';

const check = process.argv.includes('--check');
const require = createRequire(import.meta.url);
const { stylesText } = require('./scripts/build-styles.cjs');

export const options = {
  entryPoints: ['src/main.js'],
  bundle: true,
  outfile: 'main.js',
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  // import() of a host module becomes require(): in the Obsidian renderer a native import() goes to Chromium's module
  // loader, which cannot resolve a Node built-in (import('tls') failed, and starred email never synced on desktop).
  supported: { 'dynamic-import': false },
  charset: 'utf8',
  treeShaking: false,
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  logLevel: 'warning',
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*', ...builtinModules, ...builtinModules.map((m) => `node:${m}`)],
};

const result = await esbuild.build({ ...options, write: false });
if (result.warnings.length) {
  console.error(`FAIL the build has ${result.warnings.length} warning(s); a warning here is a bug to fix, not to silence`);
  process.exit(1);
}
const js = result.outputFiles[0].text;
const css = stylesText();
if (check) {
  const stale = [];
  if (readFileSync('main.js', 'utf8') !== js) stale.push('main.js');
  if (readFileSync('styles.css', 'utf8') !== css) stale.push('styles.css');
  if (stale.length) {
    console.error(`FAIL ${stale.join(' and ')} differ${stale.length === 1 ? 's' : ''} from what the build makes from src/: run npm run build, then commit`);
    process.exit(1);
  }
  console.log(`OK main.js (${js.length} bytes) and styles.css (${css.length} bytes) are what the build makes from src/`);
} else {
  writeFileSync('styles.css', css);
  writeFileSync('main.js', js);
  console.log(`OK main.js (${js.length} bytes) from src/main.js, styles.css (${css.length} bytes)`);
}
