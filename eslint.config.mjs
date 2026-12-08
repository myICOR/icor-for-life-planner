/* `npm run lint`: the community directory's CSS scanner, run in-repo on the stylesheet the plugin ships (the INKLINE kit
 * and the Planner's own rules, as built), and (1.24.1) the Planner's source modules in src/. A finding fails here
 * before it fails a listing in public.
 *
 * The source check is the one a split into modules needs: every name a module uses is declared in it or imported
 * (no-undef; esbuild itself would take an unknown name for a global and say nothing), and nothing is imported that is
 * not used. The globals are exactly the ones the hand-written main.js used: the browser's, Obsidian's
 * (activeDocument, createFragment), and require and module for the host's modules and the export. The ICOR kit
 * (src/icor-kit/, TypeScript, copied from ICOR Objects) is checked where it is made. main.js is built, not linted. */
import { defineConfig } from 'eslint/config';
import css from '@eslint/css';

const names = (list) => Object.fromEntries(list.split(/\s+/).filter(Boolean).map((n) => [n, 'readonly']));
const GLOBALS = names(`
  AbortController Array Boolean Buffer CSS CustomEvent DataView Date Element Error Infinity Intl JSON KeyboardEvent Map
  Math MutationObserver NaN Number Object Promise RegExp Set String TextDecoder TextEncoder TypeError URLSearchParams
  Uint32Array Uint8Array WeakMap WeakSet activeDocument btoa clearTimeout console createFragment crypto decodeURI
  decodeURIComponent document encodeURIComponent globalThis isNaN module navigator parseInt require setTimeout undefined
  window
`);

export default defineConfig([
  {
    files: ['src/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: GLOBALS },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { vars: 'all', args: 'none', caughtErrors: 'none' }],
    },
  },
  {
    files: ['styles.css'],
    plugins: { css },
    language: 'css/css',
    rules: {
      ...css.configs.recommended.rules,
      /* Every value is an INKLINE or Obsidian variable, which the scanner
         cannot see; it validates the shape and lets the names through. */
      'css/no-invalid-properties': ['error', { allowUnknownVariables: true }],
    },
  },
  { ignores: ['main.js', 'node_modules/**', 'test/**', 'src/icor-kit/**', 'vendor/**', 'scripts/**', '*.config.mjs'] },
]);
