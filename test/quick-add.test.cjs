/* Quick add (0.20.0): one line in, one task out, and the planner on its own.
 *
 * Today is fixed at Wednesday 2026-12-02 so the weekday arithmetic is
 * checkable by hand: Mon 30.11, Tue 1.12, Wed 2.12 (today), Thu 3.12,
 * Fri 4.12, Sat 5.12, Sun 6.12, next Monday 7.12.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('./harness.cjs');

const TODAY = '2026-12-02';
const P = (text, extra) => T.parseQuickAdd(text, { today: TODAY, splitHour: 13, nowHour: 9, ...extra });

test('a plain line is a task with nothing else set', () => {
  assert.deepEqual(P('Order printer toner'),
    { title: 'Order printer toner', day: null, half: null, priority: null, due: null });
});

test('today, tomorrow and their German words plan the day', () => {
  assert.equal(P('Water the plants today').day, TODAY);
  assert.equal(P('Water the plants tomorrow').day, '2026-12-03');
  assert.equal(P('Pflanzen gießen heute').day, TODAY);
  assert.equal(P('Pflanzen gießen morgen').day, '2026-12-03');
  assert.equal(P('Pflanzen gießen übermorgen').day, '2026-12-04');
  assert.equal(P('Water the plants tomorrow').title, 'Water the plants');
});

test('a weekday is the next one, today included', () => {
  assert.equal(P('Send the report friday').day, '2026-12-04');
  assert.equal(P('Send the report fri').day, '2026-12-04');
  assert.equal(P('Send the report Freitag').day, '2026-12-04');
  assert.equal(P('Send the report wednesday').day, TODAY, 'the weekday we are in is today');
  assert.equal(P('Send the report monday').day, '2026-12-07');
  assert.equal(P('Send the report on friday').title, 'Send the report', '"on" goes with the day');
  assert.equal(P('Bericht schicken am Freitag').title, 'Bericht schicken', '"am" goes with the day');
});

test('next week, next weekday, this weekend, in n days', () => {
  assert.equal(P('Plan the offsite next week').day, '2026-12-07');
  assert.equal(P('Plan the offsite nächste Woche').day, '2026-12-07');
  assert.equal(P('Plan the offsite next friday').day, '2026-12-11');
  assert.equal(P('Clean the garage this weekend').day, '2026-12-05');
  assert.equal(P('Clean the garage in 3 days').day, '2026-12-05');
  assert.equal(P('Garage aufräumen in 10 Tagen').day, '2026-12-12');
});

test('dates in day.month. and ISO form; a past day.month. is next year', () => {
  assert.equal(P('Renew the passport 15.12.').day, '2026-12-15');
  assert.equal(P('Renew the passport 15.1.2027').day, '2027-01-15');
  assert.equal(P('Renew the passport 2026-12-24').day, '2026-12-24');
  assert.equal(P('Renew the passport 1.11.').day, '2027-11-01');
  assert.equal(P('Read 2.5 chapters').title, 'Read 2.5 chapters', 'a decimal is not a day');
  assert.equal(P('Book 31.02.').day, null, 'no such day');
});

test('the half: words, times by the split, and the default', () => {
  assert.equal(P('Call the dentist tomorrow afternoon').half, 'pm');
  assert.equal(P('Call the dentist tomorrow morning').half, 'am');
  assert.equal(P('Zahnarzt anrufen morgen nachmittags').half, 'pm');
  assert.equal(P('Call the dentist tomorrow 3pm').half, 'pm');
  assert.equal(P('Call the dentist tomorrow 11am').half, 'am');
  assert.equal(P('Call the dentist tomorrow 15:00').half, 'pm');
  assert.equal(P('Call the dentist tomorrow 9:30').half, 'am');
  assert.equal(P('Call the dentist tomorrow').half, 'am', 'another day starts in the morning');
  assert.equal(P('Call the dentist today', { nowHour: 15 }).half, 'pm', 'today, after the split, is the afternoon');
  const halfOnly = P('Call the dentist afternoon');
  assert.equal(halfOnly.day, TODAY, 'a half alone means today');
  assert.equal(halfOnly.half, 'pm');
  assert.equal(P('Pick up the kids tonight').half, 'pm');
});

test('priority p1 to p4 and !1 to !4', () => {
  assert.equal(P('Fix the leak p1').priority, 1);
  assert.equal(P('Fix the leak !2').priority, 2);
  assert.equal(P('Fix the leak P3').priority, 3);
  assert.equal(P('Fix the leak p5').priority, null);
  assert.equal(P('Fix the leak p1').title, 'Fix the leak');
});

test('due goes to the due date, not the plan', () => {
  const r = P('Submit the tax return due friday p2');
  assert.equal(r.due, '2026-12-04');
  assert.equal(r.day, null);
  assert.equal(r.priority, 2);
  assert.equal(r.title, 'Submit the tax return');
  const both = P('Submit the tax return tomorrow bis Freitag');
  assert.equal(both.day, '2026-12-03');
  assert.equal(both.due, '2026-12-04');
});

test('everyday words are left alone', () => {
  for (const line of ['Do the dishes', 'So much to read', 'Am I free', 'Watch the sun set', 'Sat nav update', 'Today show notes']) {
    const r = P(line);
    if (line === 'Today show notes') { assert.equal(r.title, 'show notes'); continue; }
    assert.equal(r.title, line, line);
    assert.equal(r.day, null, line);
  }
  assert.equal(P("Read today's paper").day, null, "today's is a word, not a day");
});

test('a line that is only a date is a task called that', () => {
  assert.deepEqual(P('tomorrow'), { title: 'tomorrow', day: null, half: null, priority: null, due: null });
});

test('the summary says what was understood', () => {
  assert.equal(T.quickAddSummary(P('Call the plumber tomorrow 3pm p2'), TODAY), 'Planned tomorrow · afternoon · P2');
  assert.equal(T.quickAddSummary(P('Plain task'), TODAY), '');
  assert.match(T.quickAddSummary(P('Report due friday'), TODAY), /^Due Fri /);
});

test('left over: open tasks planned before today, oldest first', () => {
  const it = (o) => ({ status: 'open', doneLocal: false, plannedOrder: 0, ...o });
  const items = [
    it({ path: 'a', plannedDay: '2026-12-01', plannedHalf: 'pm' }),
    it({ path: 'b', plannedDay: '2026-11-30', plannedHalf: 'am' }),
    it({ path: 'c', plannedDay: '2026-12-01', plannedHalf: 'am' }),
    it({ path: 'd', plannedDay: TODAY, plannedHalf: 'am' }),
    it({ path: 'e', plannedDay: '2026-11-30', plannedHalf: 'am', doneLocal: true }),
    it({ path: 'f', plannedDay: '2026-11-30', plannedHalf: 'am', ghost: true }),
    it({ path: 'g', plannedDay: null }),
  ];
  assert.deepEqual(T.leftOverItems(items, TODAY).map((i) => i.path), ['b', 'c', 'a']);
});

test('today is always on the board, weekend or not', () => {
  const mon = '2026-11-30';
  assert.equal(T.visibleWeekDays(mon, false, TODAY).length, 5);
  assert.deepEqual(T.visibleWeekDays(mon, false, '2026-12-06'),
    ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-06']);
  assert.equal(T.visibleWeekDays(mon, true, TODAY).length, 7);
});

test('the card menu edits only what will stay', () => {
  const S = { pushEdits: true };
  assert.deepEqual(T.cardEditCaps({ source: 'manual' }, {}), { title: true, priority: true, due: true, delete: true });
  assert.deepEqual(T.cardEditCaps({ source: 'todoist', recurring: false }, S), { title: true, priority: true, due: true, delete: false });
  assert.equal(T.cardEditCaps({ source: 'todoist', recurring: true }, S).due, false, 'a repeating task keeps its series');
  assert.equal(T.cardEditCaps({ source: 'clickup', recurring: null }, S).due, false, 'unknown is treated as repeating');
  assert.deepEqual(T.cardEditCaps({ source: 'todoist', recurring: false }, { pushEdits: false }),
    { title: false, priority: false, due: false, delete: false }, 'the next sync would undo it');
  assert.equal(T.cardEditCaps({ source: 'email' }, S).title, false, 'mail takes no edits');
});

test('current half by the split', () => {
  assert.equal(T.currentHalf(13, 9), 'am');
  assert.equal(T.currentHalf(13, 13), 'pm');
});

test('SOURCE: the planner on its own', () => {
  const main = fs.readFileSync(T.__mainPath, 'utf8');
  // the board no longer warns that nothing is connected
  const board = main.slice(main.indexOf('class PlannerBoardView'), main.indexOf('function trayDefaultTab('));
  assert.ok(!/notices\.push\(TRAY_COPY\.lead\)/.test(board), 'local use is not a warning');
  assert.ok(/visibleWeekDays\(this\.weekStart, this\.plugin\.settings\.showWeekend, today\)/.test(board), 'today is always on the board');
  assert.ok(/renderLaneAdd\(/.test(board), 'every lane has its add row');
  // hand-made tasks are "My tasks"
  assert.equal(T.SOURCES.manual.label, 'My tasks');
  assert.equal(T.SOURCES.manual.folder, 'Manual', 'the folder does not move');
  // every place a task is typed goes through the parser
  assert.ok((main.match(/addQuickTask\(/g) || []).length >= 4, 'tray field, lane row and the command all parse');
  assert.ok(/id: 'add-manual-task', name: 'Add a task', callback: \(\) => new QuickAddModal\(/.test(main), 'the command opens Quick add');
});

test('the card menu: plan first, then what may change, delete last', () => {
  const { Menu } = T.__obsidian;
  const shown = [];
  const saved = { ...Menu.prototype };
  Menu.prototype.addItem = function (fn) {
    const mi = {};
    for (const k of ['setTitle', 'setIcon', 'onClick', 'setChecked', 'setWarning', 'setSection']) {
      mi[k] = (v) => { if (k === 'setTitle') this._items.push(v); if (k === 'onClick') mi._click = v; return mi; };
    }
    if (!this._items) this._items = [];
    fn(mi);
    return this;
  };
  Menu.prototype.addSeparator = function () { (this._items = this._items || []).push('---'); return this; };
  Menu.prototype.showAtPosition = function () { shown.push(this._items || []); return this; };
  try {
    const plugin = { settings: { pushEdits: true } };
    const base = { path: 'p.md', title: 'A task', plannedDay: '2026-12-02', priority: 5, due: null, weeklyGoal: false, doneLocal: false, status: 'open', linkedNote: null, url: null };
    T.showCardMenu(plugin, { ...base, source: 'manual' }, null, { x: 0, y: 0 });
    const own = shown.pop();
    assert.deepEqual(own.slice(0, 9), ['Mark done', 'Pin to this week', 'Link a note', '---', 'Today', 'Tomorrow', 'Next week', 'Plan on...', 'Send back to tray']);
    for (const t of ['Priority...', 'Due date...', 'Rename...']) assert.ok(own.includes(t), t);
    assert.equal(own[own.length - 1], 'Delete', 'delete is last');

    T.showCardMenu({ settings: { pushEdits: false } }, { ...base, source: 'todoist', url: 'https://example.test/t/1', recurring: false }, null, { x: 0, y: 0 });
    const synced = shown.pop();
    for (const t of ['Priority...', 'Due date...', 'Rename...', 'Delete']) assert.ok(!synced.includes(t), `no ${t} when edits stay local`);
    assert.ok(synced.includes('Today'), 'planning is always yours');

    T.showPriorityMenu(plugin, { ...base, source: 'manual' }, { x: 0, y: 0 });
    assert.deepEqual(shown.pop(), ['P1', 'P2', 'P3', 'P4', 'No priority']);
    T.showDueMenu(plugin, { ...base, source: 'manual', due: '2026-12-04' }, { x: 0, y: 0 });
    const due = shown.pop();
    assert.ok(due[0].startsWith('Today ('));
    assert.ok(due.includes('Another day...'));
    assert.equal(due[due.length - 1], 'No due date');
  } finally {
    for (const k of ['addItem', 'addSeparator', 'showAtPosition']) {
      if (k in saved) Menu.prototype[k] = saved[k]; else delete Menu.prototype[k];
    }
  }
});
