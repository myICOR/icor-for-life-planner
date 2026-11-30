/* The Planner on the INKLINE plugin kit (0.25.0), as a gate.
 *
 * Same reach as the design-contract gates: it proves the source still SAYS
 * what INKLINER requires; whether Obsidian paints it needs the Demo vault and
 * an eye. It fails on:
 *   - a styles.css that is not the kit followed by src/planner.css (a stale
 *     build, or an edit made to the built file instead of its sources);
 *   - an edited copy of the kit (vendor/ik-kit.css is the theme's file, byte
 *     for byte: re-copy it and update the pinned hash, never edit it here);
 *   - a raw colour (hex, rgb, hsl) in the Planner's own rules;
 *   - a font size off the scale (12 / 13 / 13.5 / 15 / 22 through --ik-t-*,
 *     and the 16px iOS correction under a coarse pointer only);
 *   - a mono label, an uppercase label, or tracking on a label;
 *   - the marker anywhere in the Planner's rules but the keyboard ring;
 *   - more than one .ik-btn--marker (or Setting CTA, which inkFooter turns
 *     into the marker) drawn by one view.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const kit = read('vendor', 'ik-kit.css');
const own = read('src', 'planner.css');
const styles = read('styles.css');
const main = read('main.js');
const rules = own.replace(/\/\*[\s\S]*?\*\//g, '');   // declarations only, the prose out

// The kit as copied from icor-for-life-inkline kit/ik-kit.css (INKLINE 2.1.2).
const KIT_SHA256 = '15ede9ed6a14b6b721dcfc7330949af941f41acb6dffa80d224efc8ab22da49f';

test('styles.css is the kit first, then the Planner: npm run build is fresh', () => {
  const { stylesFrom } = require('../scripts/build-styles.cjs');
  assert.equal(styles, stylesFrom(kit, own), 'styles.css is stale or was edited by hand: run npm run build');
  assert.ok(styles.startsWith('/* INKLINE plugin kit'), 'the kit comes first');
});

test('the bundled kit is the theme\'s file, never edited here', () => {
  const sha = crypto.createHash('sha256').update(kit).digest('hex');
  assert.equal(sha, KIT_SHA256, 'vendor/ik-kit.css differs from the copy pinned here: re-copy it from the theme and update KIT_SHA256');
});

test('no raw colour in the Planner\'s rules: every colour is an --ik-* token', () => {
  assert.deepEqual(rules.match(/#[0-9a-fA-F]{3,8}\b/g) || [], [], 'a hex colour');
  assert.deepEqual(rules.match(/\b(rgba?|hsla?)\(/g) || [], [], 'a raw rgb or hsl colour');
  assert.deepEqual(styles.match(/#[0-9a-fA-F]{3,8}\b/g) || [], [], 'a hex colour anywhere in the built file');
  // the private tokens are aliases of the kit's, with Obsidian's as fallback
  const block = own.slice(own.indexOf('/* ------------------------------------------------------------ tokens ---- */'), own.indexOf('.iplan-root {'));
  for (const m of block.matchAll(/^\s*(--iplan-[a-z0-9-]+):\s*([^;]+);/gm)) {
    const [, name, value] = m;
    assert.ok(/var\(--(ik|ink|iplan)-|color-mix\(in srgb, var\(--iplan-/.test(value), `${name} is not an alias: ${value}`);
  }
});

test('the directory scanner\'s CSS rules: no font shorthand with a variable, no user-select, no resize, no !important', () => {
  assert.doesNotMatch(rules, /\bfont:\s*[^;]*var\(/, 'a font shorthand with a variable');
  assert.doesNotMatch(styles.replace(/\/\*[\s\S]*?\*\//g, ''), /\buser-select\s*:|\bresize\s*:|!important/, 'user-select, resize or !important in the shipped stylesheet');
  assert.match(read('package.json'), /"lint": "eslint styles\.css"/, 'npm run lint runs the scanner\'s CSS rules on the built stylesheet');
});

test('font sizes stay on the scale', () => {
  const coarse = [];
  for (const m of own.matchAll(/@media \(any-pointer: coarse\) \{/g)) {
    let depth = 0; let i = m.index + m[0].length - 1;
    for (; i < own.length; i++) { if (own[i] === '{') depth++; else if (own[i] === '}') { depth--; if (!depth) break; } }
    coarse.push([m.index, i]);
  }
  const inCoarse = (at) => coarse.some(([a, b]) => at > a && at < b);
  const off = [];
  for (const m of own.matchAll(/\bfont(?:-size)?\s*:\s*([^;]+);/g)) {
    const left = m[1]
      .replace(/var\(--ik-t-(meta|ui|read|title|section),\s*(12|13|13\.5|15|22)px\)/g, 'SIZE')
      .replace(/\/\s*[\d.]+(px)?/g, '')
      .replace(/var\(--[a-z0-9-]+(,[^)]*\))?\)?/g, '');
    for (const px of left.match(/[\d.]+(px|em|rem)\b/g) || []) {
      if (px === '16px' && inCoarse(m.index)) continue;   // the labelled iOS correction
      off.push(m[0]);
    }
  }
  assert.deepEqual(off, [], `off the scale:\n  ${off.join('\n  ')}`);
});

test('no mono labels, no uppercase, no tracking on a label', () => {
  // the device code is a code, not a label: its rule alone takes the code face
  assert.doesNotMatch(rules.replace(/code\.iplan-auth-code \{[^}]*\}/, ''), /--ink-font-mono|--iplan-mono|(?<![-\w])monospace/, 'a mono face on a label');
  assert.doesNotMatch(rules, /text-transform:\s*uppercase/, 'an uppercase label');
  for (const m of rules.matchAll(/letter-spacing:\s*([\d.]+)em/g)) {
    const em = Number(m[1]);
    assert.ok(em === 0.14, `tracking ${m[1]}em on a label (only the spaced device code is tracked)`);
  }
  assert.doesNotMatch(rules, /--iplan-display|--ink-font-display/, 'the display face inside a view (the kit\'s .ik-title owns it)');
});

test('the marker marks the keyboard ring only; the view\'s one action is the kit\'s marker button', () => {
  const users = [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter((m) => /--ik-marker\b|--iplan-marker\b|--interactive-accent\b|--ink-marker\b/.test(m[2]))
    .map((m) => m[1].trim());
  assert.deepEqual(users.filter((sel) => !/:focus-visible/.test(sel)), [], 'the marker outside the keyboard ring');
  assert.doesNotMatch(own, /--iplan-marker:/, 'no private marker token');
  // a fallback of none inside a shadow list voids the whole shadow without the theme
  assert.doesNotMatch(rules, /var\(--[a-z0-9-]+,\s*none\)\s*,|,\s*var\(--[a-z0-9-]+,\s*none\)/, 'none as a fallback inside a shadow list');
});

test('one marker per view', () => {
  // A view is a class: the board, the tray, the week note, the task page,
  // each modal. The settings tab is Obsidian's own surface and not counted.
  const classes = [...main.matchAll(/^class (\w+) extends (ItemView|Modal|NotePage)\b/gm)].map((m) => ({ name: m[1], at: m.index }));
  const settingsAt = main.indexOf('class IcorPlannerSettingTab');
  const counts = {};
  for (let i = 0; i < classes.length; i++) {
    const end = Math.min(...[classes[i + 1] ? classes[i + 1].at : main.length, settingsAt > classes[i].at ? settingsAt : main.length]);
    const body = main.slice(classes[i].at, end);
    const n = (body.match(/ik-btn--marker/g) || []).length + (body.match(/\.setCta\(\)/g) || []).length;
    counts[classes[i].name] = n;
  }
  const over = Object.entries(counts).filter(([, n]) => n > 1);
  assert.deepEqual(over, [], `a view draws more than one marker: ${over.map(([k, n]) => `${k} ${n}`).join(', ')}`);
  assert.equal(counts.PlannerBoardView, 1, 'the board\'s one marker is Add task');
  assert.equal(counts.PlannerTrayView, 0, 'the tray, chrome beside the board, carries none');
  assert.equal(counts.EventDetailModal, 1, 'the event\'s one marker is Join meeting');
  assert.match(main, /cls: 'iplan-add-task ik-btn ik-btn--sm ik-btn--marker'/);
  assert.match(main, /addBtn\.createSpan\(\{ cls: 'ik-key', text: 'N'/, 'the primary action shows its key');
  assert.match(main, /if \(!boardAddKey\(e\)\) return;/, 'and the key works');
});

test('the views wear the kit: data-ink-plugin on every root, the kit\'s classes on the controls', () => {
  for (const cls of ['ik-seg', 'ik-icon-btn', 'ik-chip', 'ik-field', 'ik-section-head', 'ik-title', 'ik-meter', 'ik-card']) {
    assert.ok(main.includes(cls), `${cls} is not used`);
  }
  assert.doesNotMatch(main, /iplan-kicker-marker/, 'the marker slash in the kickers is gone');
  assert.doesNotMatch(own, /\.iplan-kicker-marker|\.iplan-seg-btn\.is-active|button\.iplan-nav-btn/, 'an old copy of a kit component is still drawn');
});

test('reduced motion stops everything in the Planner', () => {
  const at = own.indexOf('=== 0.25.0: reduced motion');
  assert.ok(at > 0, 'the reduced-motion block is findable');
  const block = own.slice(at);
  assert.match(block, /@media \(prefers-reduced-motion: reduce\) \{/);
  assert.match(block, /\{ --iplan-quick: 0s; \}/, 'every transition rides --iplan-quick, which drops to nothing');
  assert.match(block, /button\.iplan-sync-btn\.is-syncing svg, \.iplan-event\.is-stale \{ animation: none; \}/, 'the two loops stop');
  const loose = [...rules.matchAll(/transition:\s*([^;]+);/g)].map((m) => m[1]).filter((v) => v !== 'none' && !/^([a-z-]+ var\(--iplan-quick\)(, )?)+$/.test(v));
  assert.deepEqual(loose, [], 'a transition that does not ride --iplan-quick');
});

test('times, dates and counts take tabular figures', () => {
  const sel = /([^{}]+)\{\s*font-variant-numeric: tabular-nums;\s*\}/.exec(rules);
  assert.ok(sel, 'the tabular-figures rule');
  for (const c of ['.iplan-day-date', '.iplan-event-time', '.iplan-tray-count', '.iplan-next-strip-count', '.iplan-cal-num', '.iplan-week-label']) {
    assert.ok(sel[1].includes(c), `${c} takes tabular figures`);
  }
});
