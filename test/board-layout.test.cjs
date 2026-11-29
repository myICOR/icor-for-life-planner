/* The board's layout (0.24.0): two cards a day with the lunch line between
 * them, a habits row at the foot, and a week that scrolls instead of
 * wrapping. Source checks: the layout is CSS and a render, measured in the
 * Demo vault at three widths. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('./harness.cjs');

const main = () => fs.readFileSync(T.__mainPath, 'utf8');
const css = () => fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');

test('a day is a morning card and an afternoon card, the lunch line on the ground between', () => {
  const src = main();
  assert.match(src, /const amPart = col\.createDiv\(\{ cls: 'iplan-day-part is-am' \}\);/);
  assert.match(src, /if \(half === 'pm'\) pmPart = col\.createDiv\(\{ cls: 'iplan-day-part is-pm' \}\);/);
  const c = css();
  assert.match(c, /\.iplan-day-part \{[^}]*background: var\(--iplan-surface\);/, 'the cards carry the surface');
  assert.match(c, /\.iplan-day \{[^}]*grid-template-rows: subgrid;/, 'the day itself is no card: it lines its parts up with the other days');
  assert.ok(!/\.iplan-day \{[^}]*background:/.test(c), 'and has no background of its own');
  assert.match(c, /\.iplan-noon \{[^}]*grid-row: 2;[^}]*\}/, 'the lunch line sits in the row between the cards');
  assert.match(c, /\.iplan-day-part\.is-am \{ grid-row: 1; \}/);
  assert.match(c, /\.iplan-day-part\.is-pm \{ grid-row: 3; \}/);
});

test('the habits are a row at the foot, folded to a count and dots, one switch for the row', () => {
  const src = main();
  assert.match(src, /boardHabitsOpen: false,/, 'folded by default');
  assert.match(src, /head\.setAttribute\('aria-expanded', open \? 'true' : 'false'\);/);
  assert.match(src, /this\.plugin\.settings\.boardHabitsOpen = !open;/);
  const c = css();
  assert.match(c, /\.iplan-day > \.iplan-habits \{ grid-row: 4; \}/);
  assert.match(c, /\.iplan-habits\.is-collapsed \.iplan-checklist \{ display: none; \}/);
  assert.match(c, /\.iplan-habits\.is-collapsed \.iplan-habits-dots \{ display: flex; \}/);
});

test('the week never wraps: it scrolls sideways, one day wide on a narrow pane, today in view', () => {
  const c = css();
  assert.ok(!/grid-template-columns: repeat\(2, minmax/.test(c), 'no two-column wrap');
  assert.ok(!/\.iplan-board \{ grid-template-columns: 1fr; \}/.test(c), 'no one-column stack');
  assert.match(c, /\.iplan-board \{[^}]*overflow-x: auto;/);
  assert.match(c, /@container iplan \(max-width: 560px\) \{ \.iplan-board \{ --iplan-col-min: 100%; scroll-snap-type: x mandatory; \} \}/);
  const src = main();
  assert.match(src, /scrollBoardToToday\(board\) \{/);
  assert.match(src, /if \(prevScroll != null && this\._scrollKey === scrollKey\) board\.scrollLeft = prevScroll;/, 'a re-render after a tick keeps the scroll');
});
