/* The routine and habit pages (0.23.0): the month grid, the day states, the
 * month's score, the streak, and the tidy of notes written before.
 *
 * Today is fixed at Sunday 2026-11-29. The routine runs on Mondays:
 * 2, 9, 16, 23 and 30 November.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const T = require('./harness.cjs');

const TODAY = '2026-11-29';
const log = (rows) => T.parseLogTable(['<!-- routine-log: schema=steps -->', '', '| Date | Done | Steps |', '| --- | --- | --- |', ...rows].join('\n'), 'routine-log');
const routine = (rows, over) => ({
  name: 'Monday start', routineType: 'morning', start: '07:00', end: '07:20', weekdays: ['mon'], active: true,
  createdAt: '2026-10-01T08:00:00Z', steps: [1, 2, 3, 4].map((i) => ({ index: i, label: `Step ${i}` })), log: log(rows), ...over,
});
const R = routine([
  '| 2026-11-16 | 4/4 | 1,2,3,4 |',
  '| 2026-11-09 | 2/4 | 1,3 |',
  '| 2026-11-02 | 4/4 | 1,2,3,4 |',
  '| 2026-11-07 | 4/4 | 1,2,3,4 |',
]);

test('a month is whole weeks, Monday first, padded with the days around it', () => {
  const g = T.monthGrid('2026-11');
  assert.equal(g[0][0].day, '2026-10-26');
  assert.equal(g[0][6].day, '2026-11-01');
  assert.equal(g[g.length - 1][0].day, '2026-11-30');
  assert.equal(g.length, 6);
  assert.equal(g.flat().filter((c) => c.inMonth).length, 30);
  assert.equal(T.monthGrid('2027-02').length, 4, 'February 2027 starts on a Monday and fills four weeks');
  assert.equal(T.addMonths('2026-12', 1), '2027-01');
  assert.equal(T.addMonths('2026-01', -1), '2025-12');
});

test('a routine day is done, partly done, missed, pending, still ahead or off', () => {
  const s = (d) => T.routineDayState(R, d, TODAY).state;
  assert.equal(s('2026-11-16'), 'done');
  assert.equal(s('2026-11-09'), 'partial');
  assert.equal(s('2026-11-23'), 'missed', 'a Monday gone by with nothing done');
  assert.equal(s('2026-11-30'), 'future');
  assert.equal(s('2026-11-24'), 'off');
  assert.equal(s('2026-11-07'), 'done', 'done on a day off still counts as done');
  assert.equal(T.routineDayState(routine([], { weekdays: ['sun'] }), TODAY, TODAY).state, 'pending');
  assert.equal(T.routineDayState(R, '2026-09-28', TODAY).state, 'off', 'nothing is due before the routine existed');
  const skipped = routine(['| 2026-11-23 | S |  |']);
  assert.equal(T.routineDayState(skipped, '2026-11-23', TODAY).state, 'skipped');
});

test('the month so far: due days, done, partly; days ahead are not counted', () => {
  const st = T.monthStatsOf('2026-11', TODAY, (d) => T.routineDayState(R, d, TODAY));
  assert.deepEqual(st, { due: 4, done: 3, partial: 1, missed: 1, skipped: 0 });
  assert.equal(T.monthStatsText(st), '3 of 4 days done · 1 partly');
  assert.equal(T.monthStatsText({ due: 0, done: 0, partial: 0, missed: 0, skipped: 0 }), 'Nothing due this month yet');
});

test('the streak counts full days back from today, a day ahead or today pending does not break it', () => {
  assert.equal(T.routineStreak(R, TODAY), 0, 'the 23rd was missed');
  const run = routine(['| 2026-11-23 | 4/4 | 1,2,3,4 |', '| 2026-11-16 | 4/4 | 1,2,3,4 |', '| 2026-11-09 | 2/4 | 1,3 |']);
  assert.equal(T.routineStreak(run, TODAY), 2);
  const skip = routine(['| 2026-11-23 | S |  |', '| 2026-11-16 | 4/4 | 1,2,3,4 |']);
  assert.equal(T.routineStreak(skip, TODAY), 1, 'a skipped day neither counts nor breaks');
  assert.equal(T.routineStreak(routine(['| 2026-11-30 | 4/4 | 1,2,3,4 |'], { weekdays: ['mon', 'sun'] }), TODAY), 0);
});

test('a habit day reads its marker and its rhythm', () => {
  const hlog = T.parseLogTable(['<!-- habit-log: schema=streak -->', '', '| Date | Y/N | Note |', '| --- | --- | --- |', '| 2026-11-28 | Y |  |', '| 2026-11-27 | N |  |'].join('\n'), 'habit-log');
  const h = { status: 'active', cadence: 'daily', cadenceDays: null, monthDay: null, startedOn: '2026-11-01', log: hlog };
  const s = (d) => T.habitDayState(h, d, TODAY).state;
  assert.equal(s('2026-11-28'), 'done');
  assert.equal(s('2026-11-27'), 'missed');
  assert.equal(s('2026-11-26'), 'missed');
  assert.equal(s(TODAY), 'pending');
  assert.equal(s('2026-11-30'), 'future');
  assert.equal(s('2026-10-30'), 'off', 'before the habit started');
  assert.equal(T.habitRhythmText(h), 'Every day');
  assert.equal(T.habitRhythmText({ cadence: 'weekly', cadenceDays: ['tue', 'thu'] }), 'Tue · Thu');
  assert.equal(T.habitRhythmText({ cadence: 'monthly', monthDay: 2 }), 'Monthly, on the 2nd');
  assert.equal(T.habitRhythmText({ cadence: null }), 'No rhythm yet');
});

test('the rhythm of a routine reads as words', () => {
  assert.equal(T.routineRhythmText(R), 'Mondays, 07:00 - 07:20');
  assert.equal(T.routineRhythmText({ weekdays: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '06:30', end: '07:30' }), 'Weekdays, 06:30 - 07:30');
  assert.equal(T.routineRhythmText({ weekdays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] }), 'Every day');
  assert.equal(T.routineRhythmText({ weekdays: ['tue', 'sat'] }), 'Tue · Sat');
});

test('the tidy: a blank line after the sentinel, no heading repeating the name, the rest as written', () => {
  const before = '---\ntype: planner-routine\nname: "Monday start"\n---\n\n# Monday start\n\n## Steps\n- [ ] One\n\n## Log\n<!-- routine-log: schema=steps -->\n| Date | Done | Steps |\n| --- | --- | --- |\n';
  const after = T.tidyPlannerNoteText(before, { sentinel: 'routine-log', name: 'Monday start' });
  assert.equal(after, '---\ntype: planner-routine\nname: "Monday start"\n---\n\n## Steps\n- [ ] One\n\n## Log\n<!-- routine-log: schema=steps -->\n\n| Date | Done | Steps |\n| --- | --- | --- |\n');
  assert.equal(T.tidyPlannerNoteText(after, { sentinel: 'routine-log', name: 'Monday start' }), after, 'a second pass changes nothing');
  const other = before.replace('# Monday start', '# Why I start the week this way');
  assert.ok(T.tidyPlannerNoteText(other, { sentinel: 'routine-log', name: 'Monday start' }).includes('# Why I start the week this way'), 'a heading of the person\'s own stays');
  const crlf = before.replace(/\n/g, '\r\n');
  assert.ok(T.tidyPlannerNoteText(crlf, { sentinel: 'routine-log' }).includes('-->\r\n\r\n| Date'));
});

test('each planner note opens as its page; any other note does not', () => {
  assert.equal(T.pageKindOf({ type: 'planner-item' }), 'planner-item');
  assert.equal(T.pageKindOf({ type: 'planner-routine' }), 'planner-routine');
  assert.equal(T.pageKindOf({ type: 'habit-log' }), 'habit-log');
  assert.equal(T.pageKindOf({ type: 'habit' }), null, 'the My Life habit is the person\'s note');
  assert.equal(T.pageKindOf(null), null);
});

test('SOURCE: a routine card and Open check-ins open the page; startup tidies once', () => {
  const src = fs.readFileSync(T.__mainPath, 'utf8');
  assert.match(src, /card\.addEventListener\('click', \(e\) => \{ if \(!e\.defaultPrevented\) plugin\.openTask\(routine\.path\); \}\);/);
  assert.match(src, /setTitle\('Open check-ins'\)\.setIcon\('calendar-check'\)\.onClick\(\(\) => this\.plugin\.openTask\(h\.logPath\)\)/);
  assert.match(src, /\.then\(\(\) => this\.tidyPlannerNotes\(\)\);/);
  assert.match(src, /if \(tidyPlannerNoteText\(text, opts\) === text\) continue;/, 'only a note that changes is written');
});
