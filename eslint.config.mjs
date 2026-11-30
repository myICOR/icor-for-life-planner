/* The community directory's CSS scanner, run in-repo on the stylesheet the
 * plugin ships (the INKLINE kit and the Planner's own rules, as built). A
 * finding fails `npm run lint` here before it fails a listing in public.
 * main.js is plain JavaScript with no build step and is not linted here. */
import { defineConfig } from 'eslint/config';
import css from '@eslint/css';

export default defineConfig([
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
  { ignores: ['main.js', 'node_modules/**', 'test/**', 'src/**', 'vendor/**', 'scripts/**'] },
]);
