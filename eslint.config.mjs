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
import obsidianmd from 'eslint-plugin-obsidianmd';
import tseslint from 'typescript-eslint';

const names = (list) => Object.fromEntries(list.split(/\s+/).filter(Boolean).map((n) => [n, 'readonly']));
const GLOBALS = names(`
  AbortController Array Boolean Buffer CSS CustomEvent DataView Date Element Error Infinity Intl JSON KeyboardEvent Map
  Math MutationObserver NaN Number Object Promise RegExp Set String TextDecoder TextEncoder TypeError URLSearchParams
  Uint32Array Uint8Array WeakMap WeakSet activeDocument btoa clearTimeout console createFragment crypto decodeURI
  decodeURIComponent document encodeURIComponent globalThis isNaN module navigator parseInt require setTimeout undefined
  window
`);

/* 2.0.4: the directory's Source code review runs typed lint over src/ (typescript-eslint with type information, beside
 * eslint-plugin-obsidianmd), plain JavaScript included, and 2.0.3 drew thousands of "Unsafe member access on an error
 * or any typed value". So the same scan runs here: obsidianmd's recommended set, then typescript-eslint's
 * recommendedTypeChecked on src/**\/*.js through tsconfig.json (allowJs: TypeScript reads the JSDoc types the modules
 * carry and src/types/*.d.ts). The five no-unsafe-* rules are errors: a value the type checker cannot see fails the gate
 * before it reaches the directory. The rest of the set stays at the directory's own level. */
const UNSAFE = Object.fromEntries(['member-access', 'assignment', 'call', 'argument', 'return']
  .map((r) => [`@typescript-eslint/no-unsafe-${r}`, 'error']));
/* A promise is awaited or let go on purpose (`void`), never dropped where a listener or a timer expects nothing back:
 * errors too, clean since 2.0.4. */
const PROMISES = { '@typescript-eslint/no-floating-promises': 'error', '@typescript-eslint/no-misused-promises': 'error' };
/* What the scan still finds in code older than 2.0.4, at the directory's own level (a warning there): each needs a
 * change of behaviour to clear (`document` to `activeDocument` in a pop-out window, an `async` that callers await, a
 * rejection reason that is not an Error, the cause on a rethrown error), so it is listed, not failed, until the code
 * it is in changes for its own reason. A new finding of these shows in `npm run lint` too. */
const KNOWN = Object.fromEntries([
  'no-useless-assignment', 'preserve-caught-error', '@typescript-eslint/require-await',
  '@typescript-eslint/prefer-promise-reject-errors', '@typescript-eslint/no-this-alias', '@typescript-eslint/unbound-method',
  'obsidianmd/no-static-styles-assignment',
].map((r) => [r, 'warn']));

export default defineConfig([
  ...obsidianmd.configs.recommended.map((c) => ({ files: ['src/**/*.js', 'src/**/*.ts'], ...c })),
  {
    files: ['src/**/*.js', 'src/**/*.ts'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { ...UNSAFE, ...PROMISES, ...KNOWN },
  },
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
