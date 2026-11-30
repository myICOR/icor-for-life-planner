/* The task page and the lunch line (0.22.0).
 *
 * Today is fixed at Wednesday 2026-12-02: Mon 30.11, Tue 1.12, Wed 2.12
 * (today), Thu 3.12, Fri 4.12.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('./harness.cjs');

const TODAY = '2026-12-02';
const root = path.join(__dirname, '..');
const main = () => fs.readFileSync(T.__mainPath, 'utf8');
const css = () => fs.readFileSync(path.join(root, 'styles.css'), 'utf8');

const task = (over) => ({
  path: '07 Planner/Manual/Order printer toner (manual-abc).md',
  source: 'manual', id: 'manual-abc', title: 'Order printer toner', status: 'open',
  due: null, priority: 5, url: null, tags: [], plannedDay: null, plannedHalf: null,
  plannedOrder: 0, doneLocal: false, weeklyGoal: false, linkedNote: null, linkedNoteTarget: null,
  recurring: false, dueString: null, parentId: null, ...over,
});
const rowsOf = (item, settings) => T.taskDetailRows(item, settings || { pushEdits: true }, TODAY);
const row = (item, key, settings) => rowsOf(item, settings).find((r) => r.key === key);

test('a day reads as Today, Tomorrow, Yesterday, else its weekday and date', () => {
  assert.equal(T.taskDayText(TODAY, TODAY), 'Today');
  assert.equal(T.taskDayText('2026-12-03', TODAY), 'Tomorrow');
  assert.equal(T.taskDayText('2026-12-01', TODAY), 'Yesterday');
  assert.match(T.taskDayText('2026-12-04', TODAY), /^Fri /);
  assert.match(T.taskDayText('2026-11-30', TODAY), /^Mon /);
  assert.equal(T.taskDayText(null, TODAY), '');
});

test('the properties column: planned, due, priority, for, this week, from, in that order', () => {
  assert.deepEqual(rowsOf(task()).map((r) => r.key), ['planned', 'due', 'priority', 'linked', 'week', 'source']);
  const full = rowsOf(task({ recurring: true, dueString: 'every monday', tags: ['errand', 'office'] })).map((r) => r.key);
  assert.deepEqual(full, ['planned', 'due', 'priority', 'linked', 'week', 'repeats', 'labels', 'source']);
});

test('an empty property says so, and is marked empty', () => {
  assert.equal(row(task(), 'planned').text, 'Not planned');
  assert.equal(row(task(), 'planned').empty, true);
  assert.equal(row(task(), 'due').text, 'No due date');
  assert.equal(row(task(), 'priority').text, 'No priority');
  assert.equal(row(task(), 'linked').text, 'No linked note');
  assert.equal(row(task(), 'week').text, 'Not pinned');
  assert.equal(row(task(), 'source').text, 'My tasks');
});

test('a planned task names its day and its half', () => {
  assert.equal(row(task({ plannedDay: TODAY, plannedHalf: 'pm' }), 'planned').text, 'Today, afternoon');
  assert.equal(row(task({ plannedDay: '2026-12-03', plannedHalf: 'am' }), 'planned').text, 'Tomorrow, morning');
  assert.equal(row(task({ plannedDay: '2026-11-30', plannedHalf: 'am' }), 'planned').tone, 'overdue');
  assert.equal(row(task({ plannedDay: '2026-11-30', plannedHalf: 'am', doneLocal: true }), 'planned').tone, null);
});

test('a due date past today says how long ago, in the overdue tone', () => {
  const r = row(task({ due: '2026-11-23' }), 'due');
  assert.match(r.text, /\(9 days ago\)$/);
  assert.equal(r.tone, 'overdue');
  assert.match(row(task({ due: '2026-12-01' }), 'due').text, /^Yesterday \(1 day ago\)$/);
  assert.equal(row(task({ due: '2026-12-04' }), 'due').tone, null);
});

test('priority P1 to P4 carries its tone; five is none', () => {
  assert.equal(row(task({ priority: 2 }), 'priority').text, 'P2');
  assert.equal(row(task({ priority: 2 }), 'priority').tone, 'prio-2');
  assert.equal(row(task({ priority: 5 }), 'priority').tone, null);
});

test('only what can be changed has an action: a synced task without push edits keeps due and priority read-only', () => {
  const synced = task({ source: 'todoist', id: '42', url: 'https://app.todoist.com/app/task/42' });
  const off = rowsOf(synced, { pushEdits: false });
  assert.equal(off.find((r) => r.key === 'due').action, null);
  assert.equal(off.find((r) => r.key === 'priority').action, null);
  assert.equal(off.find((r) => r.key === 'planned').action, 'plan', 'the plan is always the planner\'s own');
  assert.equal(off.find((r) => r.key === 'linked').action, 'link');
  assert.equal(off.find((r) => r.key === 'source').action, 'source', 'a task with a link opens it at its source');
  const on = rowsOf(synced, { pushEdits: true });
  assert.equal(on.find((r) => r.key === 'priority').action, 'priority');
  assert.equal(on.find((r) => r.key === 'due').action, 'due');
  assert.equal(rowsOf(task(), {}).find((r) => r.key === 'source').action, null, 'a hand-made task has nowhere else to open');
});

test('the description write keeps the frontmatter as written and replaces only the body', () => {
  const note = '---\ntype: planner-item\ntitle: "Order printer toner"\n---\nOld words.\n';
  assert.equal(T.withTaskBody(note, 'Two boxes, the black one.'), '---\ntype: planner-item\ntitle: "Order printer toner"\n---\nTwo boxes, the black one.\n');
  assert.equal(T.withTaskBody(note, ''), '---\ntype: planner-item\ntitle: "Order printer toner"\n---\n');
  assert.equal(T.withTaskBody(note, 'Trailing space   \n\n'), '---\ntype: planner-item\ntitle: "Order printer toner"\n---\nTrailing space\n');
  assert.equal(T.withTaskBody('---\ntype: planner-item\n---', 'New'), '---\ntype: planner-item\n---\nNew\n');
  assert.equal(T.withTaskBody('No frontmatter at all', 'New'), 'New\n');
});

test('the lunch line says the split time, or the lunch hours', () => {
  assert.equal(T.noonLineText({ splitTime: '12:30' }), '12:30');
  assert.equal(T.noonLineText({}), '13:00');
  assert.equal(T.noonLineText({ lunchEnabled: true, lunchStart: '12:00', lunchEnd: '13:00' }), '12:00 - 13:00 LUNCH');
});

test('SOURCE: a card opens the task page; the note is one click further', () => {
  const src = main();
  assert.match(src, /card\.addEventListener\('click', \(e\) => \{\n\s*if \(e\.defaultPrevented\) return;\n[^\n]*\n\s*if \(file instanceof TFile\) plugin\.openTask\(notePath\);/);
  assert.match(src, /this\.registerView\(TASK_VIEW_TYPE, \(leaf\) => new PlannerTaskView\(leaf, this\)\);/);
  assert.match(src, /mi\.setTitle\('Open as note'\)/);
  assert.match(src, /taskPages: true,/);
  // the description goes through the person-made write path, sync stamp first
  assert.match(src, /async setItemBody\(path, text\) \{[\s\S]{0,200}this\.clearSyncWrite\(path\);[\s\S]{0,120}vault\.process\(file, \(data\) => withTaskBody\(data, text\)\)/);
});

test('SOURCE: the week is one grid; the lunch line crosses it once', () => {
  const src = main();
  assert.match(src, /col\.style\.setProperty\('--iplan-col', String\(colIdx \+ 1\)\);/);
  assert.match(src, /board\.appendChild\(noonLine\(this\.plugin\.settings\)\);/);
  const c = css();
  assert.match(c, /grid-template-rows: subgrid;/);
  assert.match(c, /\.iplan-noon \{[^}]*grid-column: 1 \/ -1;/);
  assert.match(c, /\.iplan-day > \.iplan-split, \.iplan-day > \.iplan-lunch \{[^}]*visibility: hidden;/);
});

test('a title read from a file name loses the source and id the file name carries (0.25.2)', () => {
  assert.equal(T.titleFromBasename('Order printer toner (manual-mw54f4lc-67f0aa)'), 'Order printer toner');
  assert.equal(T.titleFromBasename('Call the plumber (todoist-8812345678)'), 'Call the plumber');
  assert.equal(T.titleFromBasename('Call the plumber (todoist-8812345678)-2'), 'Call the plumber');
  assert.equal(T.titleFromBasename('Budget (draft)'), 'Budget (draft)', 'a bracket of the person\'s own stays');
  assert.equal(T.titleFromBasename('(manual-abc)'), '(manual-abc)', 'never an empty title');
  const src = main();
  assert.match(src, /title: fm\.title != null \? String\(fm\.title\) : titleFromBasename\(basename\),/);
  assert.match(src, /else if \(file instanceof TFile\) this\.title = titleFromBasename\(file\.basename\);/);
});
