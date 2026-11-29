/* Habits managed in the HABITS tab (0.10.0; the My Life habit since 0.21.0).
 *
 * The habit is the person's `type: habit` note. The tab writes its rhythm
 * and status there, one field at a time; a check-in is a row in the
 * habit's log note under <planner folder>/Habits/. New habit makes a My Life
 * note from the scaffold's template. A vault from before 0.21.0 moves its
 * planner habit notes onto My Life once. Exercised without Obsidian through
 * a recording app.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('./harness.cjs');

const root = process.env.PLANNER_ROOT
  ? path.resolve(process.env.PLANNER_ROOT)
  : path.join(__dirname, '..');
const PluginClass = require(T.__mainPath);
const { TFile, TFolder } = T.__obsidian;

const ML = '02 My Life/Habits';
const LOGS = '07 Planner/Habits';

function instance(settings, app) {
  const p = Object.create(PluginClass.prototype);
  p.settings = { plannerFolder: '07 Planner', habitsImportFolder: ML, ...settings };
  p.app = app;
  p.habits = [];
  p.legacyHabits = [];
  p._habitCache = new Map();
  p.emitModelChanged = () => { };
  p.ensureFolders = async () => { };
  return p;
}

// A vault of files: path -> { text, fm }. processFrontMatter edits fm in
// place; vault.process edits text; links resolve by full path or basename.
function fakeApp(files) {
  const calls = { process: [], frontmatter: [], create: [], rename: [], trash: [], folders: [] };
  const fileOf = (p) => {
    const f = new TFile(); f.path = p; f.basename = p.split('/').pop().replace(/\.md$/, ''); f.extension = 'md'; f.stat = { mtime: 1 };
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    f.parent = { path: dir };
    return f;
  };
  const folderOf = (dir) => {
    const kids = Object.keys(files).filter((p) => p.slice(0, p.lastIndexOf('/')) === dir).map(fileOf);
    if (!kids.length) return null;
    const d = new TFolder(); d.path = dir; d.children = kids; return d;
  };
  const app = {
    vault: {
      getAbstractFileByPath: (p) => (files[p] ? fileOf(p) : folderOf(p)),
      getMarkdownFiles: () => Object.keys(files).map(fileOf),
      read: async (f) => files[f.path].text,
      cachedRead: async (f) => files[f.path].text,
      process: async (f, fn) => { calls.process.push(f.path); files[f.path].text = fn(files[f.path].text); },
      create: async (p, content) => {
        calls.create.push({ path: p, content });
        const m = /^---\n([\s\S]*?)\n---/.exec(content);
        const fm = {};
        if (m) for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) fm[line.slice(0, i)] = line.slice(i + 1).trim().replace(/^"|"$/g, ''); }
        files[p] = { text: content, fm };
        return fileOf(p);
      },
      createFolder: async (p) => { calls.folders.push(p); },
    },
    fileManager: {
      processFrontMatter: async (f, fn) => { calls.frontmatter.push(f.path); fn(files[f.path].fm); },
      renameFile: async (f, to) => { calls.rename.push([f.path, to]); files[to] = files[f.path]; delete files[f.path]; },
      trashFile: async (f) => { calls.trash.push(f.path); delete files[f.path]; },
    },
    metadataCache: {
      getFileCache: (f) => ({ frontmatter: files[f.path] && files[f.path].fm }),
      getFirstLinkpathDest: (target) => {
        if (files[`${target}.md`]) return fileOf(`${target}.md`);
        const hit = Object.keys(files).find((p) => p.split('/').pop() === `${target}.md`);
        return hit ? fileOf(hit) : null;
      },
    },
  };
  return { app, calls, files };
}

test('THE ASK: New habit writes the scaffold\'s habit template, with the rhythm on it', () => {
  const daily = T.habitTemplate({ name: 'Morning pages', cadence: 'daily', startedOn: '2026-08-27' }, { today: '2026-09-06' });
  assert.equal(daily, [
    '---',
    'type: habit',
    'name: "Morning pages"',
    'status: active',
    'cadence: daily',
    'goals: []',
    'key_elements: []',
    'started_on: 2026-08-27',
    'created: 2026-09-06',
    'tags: []',
    '---',
    '## Why it matters',
    '',
    '## What counts as done',
    '',
    "## How it's going",
    '',
  ].join('\n'), 'no title heading, one paragraph per line');
  assert.deepEqual(Object.keys(T.habitFrontmatterOf({ name: 'x', cadence: 'weekly', cadenceDays: ['mon'] }, { today: '2026-09-06' })),
    ['type', 'name', 'status', 'cadence', 'cadence_days', 'goals', 'key_elements', 'started_on', 'created', 'tags']);
  assert.match(T.habitTemplate({ name: 'Walk', cadence: 'weekly', cadenceDays: ['fri', 'mon'] }, {}), /^cadence_days: \[mon, fri\]$/m);
  assert.match(T.habitTemplate({ name: 'Walk', cadence: 'monthly', monthDay: '15' }, {}), /^month_day: 15$/m);
  for (const c of ['daily', 'weekdays']) assert.doesNotMatch(T.habitTemplate({ name: 'Walk', cadence: c, cadenceDays: ['mon'], monthDay: 3 }, {}), /cadence_days|month_day/, c);
  // no start date: the local day pinned by opts.today
  assert.match(T.habitTemplate({ name: 'Walk', cadence: 'daily' }, { today: '2026-09-06' }), /^started_on: 2026-09-06$/m);
  assert.equal(T.habitFrontmatterOf({ name: 'Walk', cadence: 'daily' }, { today: 'yesterday' }).started_on, T.todayStr(), 'a today that is not a date is ignored');
  // and the reader reads it back as the same habit
  const fm = T.habitFrontmatterOf({ name: 'Morning pages', cadence: 'weekly', cadenceDays: ['mon', 'fri'], startedOn: '2026-08-27' }, {});
  const h = T.habitFromFrontmatter(fm, `${ML}/Morning pages.md`, '', null);
  assert.equal(h.cadence, 'weekly');
  assert.deepEqual(h.cadenceDays, ['mon', 'fri']);
  assert.equal(h.startedOn, '2026-08-27');
  assert.deepEqual(T.HABIT_SCHEDULE_FIELDS, ['cadence', 'cadence_days', 'month_day']);
});

test('THE ASK: a log note links to its habit by full path and carries the log section', () => {
  assert.equal(T.habitLogText(`${ML}/Walk`, '2026-09-06'), [
    '---', 'type: habit-log', `habit: "[[${ML}/Walk]]"`, 'created: 2026-09-06', '---',
    '## Log', '<!-- habit-log: schema=streak -->', '', '| Date | Y/N | Note |', '| --- | --- | --- |', '',
  ].join('\n'));
  const block = '<!-- habit-log: schema=streak -->\n| Date | Y/N | Note |\n|---|---|---|\n| 2026-09-04 | Y |  |';
  assert.ok(T.habitLogText(`${ML}/Walk`, '2026-09-06', block).endsWith(`## Log\n${block}\n`), 'a moved block byte for byte');
});

test('THE ASK: a cadence switch clears the fields that no longer apply and seeds the one that does', () => {
  const sw = (fm, c) => T.applyHabitCadence({ ...fm }, c);
  const base = { type: 'habit', name: 'Walk', status: 'active', started_on: '2026-08-27' };
  // weekly -> daily: the days go
  assert.deepEqual(sw({ ...base, cadence: 'weekly', cadence_days: ['mon'] }, 'daily'), { ...base, cadence: 'daily' });
  // weekly -> weekdays: the days go
  assert.deepEqual(sw({ ...base, cadence: 'weekly', cadence_days: ['mon'] }, 'weekdays'), { ...base, cadence: 'weekdays' });
  // weekly -> monthly: the days go, the day is seeded as the 1st
  assert.deepEqual(sw({ ...base, cadence: 'weekly', cadence_days: ['mon'] }, 'monthly'), { ...base, cadence: 'monthly', month_day: 1 });
  // monthly -> weekly: the day goes, the days are seeded empty
  assert.deepEqual(sw({ ...base, cadence: 'monthly', month_day: 9 }, 'weekly'), { ...base, cadence: 'weekly', cadence_days: [] });
  // monthly -> daily: the day goes
  assert.deepEqual(sw({ ...base, cadence: 'monthly', month_day: 9 }, 'daily'), { ...base, cadence: 'daily' });
  // daily -> weekly: the days are seeded empty; a stale list is kept as days
  assert.deepEqual(sw({ ...base, cadence: 'daily' }, 'weekly'), { ...base, cadence: 'weekly', cadence_days: [] });
  assert.deepEqual(sw({ ...base, cadence: 'daily', cadence_days: 'sat, sun' }, 'weekly'), { ...base, cadence: 'weekly', cadence_days: ['sat', 'sun'] });
  // monthly keeps a valid day, clamps a large one
  assert.deepEqual(sw({ ...base, cadence: 'monthly', month_day: 31 }, 'monthly'), { ...base, cadence: 'monthly', month_day: 28 });
  // the alias and the unknown
  assert.equal(sw({ ...base, cadence: 'daily' }, 'weekday').cadence, 'weekdays');
  assert.equal(sw({ ...base, cadence: 'daily' }, 'never').cadence, 'weekly');
  // nothing else is touched, ever
  const extra = { ...base, cadence: 'weekly', cadence_days: ['mon'], goals: ['[[Get fit]]'], tags: ['x'], created: '2026-08-27' };
  const out = sw(extra, 'monthly');
  assert.deepEqual(out, { ...base, cadence: 'monthly', month_day: 1, goals: ['[[Get fit]]'], tags: ['x'], created: '2026-08-27' });
});

test('the dialog\'s checks speak in sentences; the move runs them lenient', () => {
  const v = (i, o) => T.validateHabitInput(i, o);
  assert.deepEqual(v({ name: '', cadence: 'daily' }), { ok: false, error: 'Give the habit a name.' });
  assert.deepEqual(v({ name: 'x', cadence: 'adhoc' }), { ok: false, error: 'Pick a cadence: daily, weekdays, weekly or monthly.' });
  assert.deepEqual(v({ name: 'x', cadence: 'weekly', cadenceDays: [] }), { ok: false, error: 'Pick at least one weekday.' });
  assert.deepEqual(v({ name: 'x', cadence: 'weekly', cadenceDays: [] }, { lenient: true }), { ok: true, error: null }, 'a moved adhoc habit');
  assert.deepEqual(v({ name: 'x', cadence: 'monthly', monthDay: '' }), { ok: false, error: 'The day of the month is 1 to 28.' });
  assert.deepEqual(v({ name: 'x', cadence: 'monthly', monthDay: 29 }), { ok: false, error: 'The day of the month is 1 to 28.' });
  assert.deepEqual(v({ name: 'x', cadence: 'monthly', monthDay: 28 }), { ok: true, error: null });
  assert.deepEqual(v({ name: 'x', cadence: 'daily', startedOn: 'soon' }), { ok: false, error: 'The start date is YYYY-MM-DD.' });
  assert.deepEqual(v({ name: 'x', cadence: 'daily', startedOn: '' }), { ok: true, error: null }, 'no date is today');
  assert.deepEqual(v({ name: 'x', cadence: 'weekdays' }), { ok: true, error: null });
  assert.deepEqual(v({ name: 'x', cadence: 'weekly', cadenceDays: ['sat'], startedOn: '2026-09-06' }), { ok: true, error: null });
});

test('THE ASK: the habit writes refuse the planner folder before any lookup, and a note that is not a habit after it', async () => {
  const files = {
    [`${ML}/Walk.md`]: { text: '', fm: { type: 'habit', name: 'Walk', cadence: 'weekly', cadence_days: ['mon'], status: 'active' } },
    'Notes/Idea.md': { text: '', fm: { type: 'note' } },
  };
  const { app, calls } = fakeApp(files);
  let lookups = 0;
  const inner = app.vault.getAbstractFileByPath;
  app.vault.getAbstractFileByPath = (p) => { lookups += 1; return inner(p); };
  const p = instance({}, app);
  for (const bad of ['07 Planner/Habits/Walk.md', '07 Planner/Todoist/x.md', `${ML}/Walk`, '', null]) {
    for (const call of [() => p.toggleHabit(bad, '2026-09-04', true), () => p.setHabitDays(bad, ['mon']), () => p.setHabitCadence(bad, 'daily'),
      () => p.setHabitMonthDay(bad, 3), () => p.setHabitStatus(bad, 'paused'), () => p.renameHabit(bad, 'Run')]) {
      await assert.rejects(call(), /not a My Life habit note/, String(bad));
    }
  }
  assert.equal(lookups, 0, 'a refused path is never looked up');
  await assert.rejects(p.setHabitStatus('Notes/Idea.md', 'paused'), /not a My Life habit note/, 'a note that is not type: habit');
  assert.deepEqual(calls.frontmatter, []);
  // the log write has its own boundary: <planner>/Habits/ only
  assert.throws(() => p.habitLogFileAt(`${ML}/Walk.md`), /outside the planner Habits folder/);
  assert.throws(() => p.habitLogFileAt('07 Planner/Habits2/x.md'), /outside the planner Habits folder/);
});

test('THE ASK: a check-in makes the log note on the first check and never writes the habit note', async () => {
  const files = { [`${ML}/Walk.md`]: { text: 'Why I walk.\n', fm: { type: 'habit', name: 'Walk', cadence: 'daily', status: 'active' } } };
  const { app, calls } = fakeApp(files);
  const p = instance({}, app);
  await p.refreshHabits();
  // an uncheck with no log makes nothing
  await p.toggleHabit(`${ML}/Walk.md`, '2026-09-04', false);
  assert.equal(calls.create.length, 0);
  await p.toggleHabit(`${ML}/Walk.md`, '2026-09-04', true);
  assert.equal(calls.create.length, 1);
  const logPath = `${LOGS}/Walk log.md`;
  assert.equal(calls.create[0].path, logPath);
  assert.deepEqual(calls.process, [logPath], 'only the log note is written');
  assert.equal(files[`${ML}/Walk.md`].text, 'Why I walk.\n', 'the habit note is untouched');
  assert.equal(T.logRowFor(T.parseLogTable(files[logPath].text, 'habit-log'), '2026-09-04').marker, 'Y');
  // the next check finds the same log, by its link
  await p.refreshHabits();
  assert.equal(p.habits[0].logPath, logPath);
  await p.toggleHabit(`${ML}/Walk.md`, '2026-09-05', true);
  assert.equal(calls.create.length, 1, 'no second log');
  assert.equal(T.parseLogTable(files[logPath].text, 'habit-log').rows.length, 2);
});

test('refresh: every type: habit note is a habit, nothing under the planner folder is, logs join by link', async () => {
  const files = {
    [`${ML}/Walk.md`]: { text: '', fm: { type: 'habit', cadence: 'daily', status: 'active' } },
    'Elsewhere/Read.md': { text: '', fm: { type: 'habit', status: 'active' } },
    [`${ML}/Habits.md`]: { text: '', fm: { type: 'note' } },
    [`${LOGS}/Walk log.md`]: { text: '<!-- habit-log: schema=streak -->\n| Date | Y/N | Note |\n|---|---|---|\n| 2026-09-04 | Y |  |\n', fm: { type: 'habit-log', habit: `[[${ML}/Walk]]` } },
    [`${LOGS}/Old.md`]: { text: '', fm: { type: 'planner-habit', name: 'Old', cadence: 'daily' } },
    '_System/Templates/habit.md': { text: '', fm: { type: 'habit', name: { '{{title}}': null } } },
    'Templates/Habit.md': { text: '', fm: { type: 'habit', name: 'Habit' } },
  };
  const { app } = fakeApp(files);
  const p = instance({}, app);
  p.templatesFolder = () => 'Templates';
  await p.refreshHabits();
  assert.deepEqual(p.habits.map((h) => h.path).sort(), ['02 My Life/Habits/Walk.md', 'Elsewhere/Read.md'], 'the templates are not habits');
  assert.equal(T.habitFromFrontmatter({ type: 'habit', name: { '{{title}}': null } }, 'X/Run.md', '', null).name, 'Run', 'a name that is not text is the file name');
  const walk = p.habits.find((h) => h.slug === 'Walk');
  assert.equal(walk.logPath, `${LOGS}/Walk log.md`);
  assert.equal(walk.log.rows.length, 1);
  assert.equal(p.habits.find((h) => h.slug === 'Read').cadence, null, 'no rhythm yet');
  assert.deepEqual(p.legacyHabits.map((f) => f.path), [`${LOGS}/Old.md`], 'the old planner habit is listed apart, for the move');
});

test('THE ASK: the writes touch their own field on the habit note only; the days need weekly, the day needs monthly', async () => {
  const walk = `${ML}/Walk.md`;
  const bills = `${ML}/Bills.md`;
  const files = {
    [walk]: { text: '', fm: { type: 'habit', name: 'Walk', cadence: 'weekly', cadence_days: ['mon'], status: 'active', goals: ['[[Get fit]]'], tags: ['x'] } },
    [bills]: { text: '', fm: { type: 'habit', name: 'Bills', cadence: 'monthly', month_day: 1, status: 'active' } },
  };
  const { app } = fakeApp(files);
  const p = instance({}, app);
  await p.setHabitDays(walk, ['fri', 'mon']);
  assert.deepEqual(files[walk].fm.cadence_days, ['mon', 'fri']);
  await assert.rejects(p.setHabitDays(bills, ['mon']), /only a weekly habit takes weekdays/);
  await p.setHabitMonthDay(bills, '31');
  assert.equal(files[bills].fm.month_day, 28, 'clamped');
  await assert.rejects(p.setHabitMonthDay(walk, 3), /only a monthly habit takes a day of the month/);
  await p.setHabitCadence(walk, 'monthly');
  assert.equal(files[walk].fm.cadence, 'monthly');
  assert.equal(files[walk].fm.cadence_days, undefined);
  for (const st of ['paused', 'abandoned', 'active']) {
    await p.setHabitStatus(walk, st);
    assert.equal(files[walk].fm.status, st);
  }
  await assert.rejects(p.setHabitStatus(walk, 'archived'), /unknown habit status/, 'the schema\'s values only');
  assert.deepEqual(files[walk].fm.goals, ['[[Get fit]]'], 'the person\'s other fields never move');
  assert.deepEqual(files[walk].fm.tags, ['x']);
});

test('THE ASK: rename renames the My Life note in its own folder, through Obsidian\'s rename so links follow', async () => {
  const files = {
    [`${ML}/Walk.md`]: { text: '', fm: { type: 'habit', name: 'Walk', cadence: 'daily', status: 'active' } },
    [`${ML}/Run.md`]: { text: '', fm: { type: 'habit', name: 'Run', cadence: 'daily', status: 'active' } },
    'Elsewhere/Read.md': { text: '', fm: { type: 'habit', name: 'Read', status: 'active' } },
  };
  const { app, calls } = fakeApp(files);
  const p = instance({}, app);
  assert.equal(await p.renameHabit(`${ML}/Walk.md`, 'Long walk'), `${ML}/Long walk.md`);
  assert.equal(files[`${ML}/Long walk.md`].fm.name, 'Long walk');
  assert.equal(await p.renameHabit(`${ML}/Long walk.md`, 'Run'), `${ML}/Run-2.md`, 'a taken name gets -2');
  assert.equal(await p.renameHabit('Elsewhere/Read.md', 'Read more'), 'Elsewhere/Read more.md', 'it stays where the person keeps it');
  assert.equal(await p.renameHabit(`${ML}/Run.md`, 'Run'), `${ML}/Run.md`);
  assert.equal(calls.rename.length, 3);
  await assert.rejects(p.renameHabit(`${ML}/Run.md`, '  '), /Give the habit a name/);
  const main = fs.readFileSync(T.__mainPath, 'utf8');
  const ren = main.slice(main.indexOf('async renameHabit('), main.indexOf('freeHabitPath(base, folder) {'));
  assert.ok(/await this\.app\.fileManager\.renameFile\(file, next\);/.test(ren));
  assert.ok(!/vault\.rename\(/.test(ren), 'the link-aware rename, not the raw one');
  assert.ok(!/async deleteHabit\(/.test(main), 'the planner never deletes a habit note');
});

test('create: the note lands in the My Life Habits folder with a safe name, is parsed at once, and a taken name gets -2', async () => {
  const files = { [`${ML}/Walk.md`]: { text: '', fm: { type: 'habit', name: 'Walk', cadence: 'daily', status: 'active' } } };
  const { app, calls } = fakeApp(files);
  const p = instance({}, app);
  const made = await p.createHabit({ name: 'Walk: the long/one?', cadence: 'weekly', cadenceDays: ['sat'], startedOn: '2026-09-01' });
  assert.equal(made, `${ML}/Walk the long one.md`);
  assert.match(calls.create[0].content, /^name: "Walk: the long\/one\?"$/m, 'the name keeps its characters; the file does not');
  assert.match(calls.create[0].content, /^type: habit$/m);
  assert.equal(p.habits.length, 1, 'in the cache before the metadata cache has seen it');
  assert.deepEqual(p.habits[0].cadenceDays, ['sat']);
  assert.equal(await p.createHabit({ name: 'Walk', cadence: 'daily' }), `${ML}/Walk-2.md`);
  await assert.rejects(p.createHabit({ name: '', cadence: 'daily' }), /Give the habit a name/);
  await assert.rejects(p.createHabit({ name: 'x', cadence: 'weekly', cadenceDays: [] }), /Pick at least one weekday/);
  // a vault without the folder gets it
  const empty = fakeApp({});
  const q = instance({ habitsImportFolder: 'Life/Habits' }, empty.app);
  assert.equal(await q.createHabit({ name: 'Read', cadence: 'daily' }), 'Life/Habits/Read.md');
  assert.ok(empty.calls.folders.includes('Life/Habits'));
});

test('THE MOVE: the patch fills what the My Life note lacks, takes the status, adds the Key Element once', () => {
  const legacy = { type: 'planner-habit', name: 'Ride', cadence: 'weekly', cadence_days: ['tue', 'sat'], status: 'archived', started_on: '2024-11-25', linked_note: '[[Health (Key Element)]]' };
  assert.deepEqual(T.habitMovePatch(legacy, { type: 'habit', name: 'Ride', status: 'active' }, { keyElement: 'Health (Key Element)' }), {
    cadence: 'weekly', cadence_days: ['tue', 'sat'], started_on: '2024-11-25', status: 'abandoned', key_elements: ['[[Health (Key Element)]]'],
  });
  // what the My Life note already says about its rhythm stays
  assert.deepEqual(T.habitMovePatch(legacy, { type: 'habit', name: 'Ride', cadence: 'daily', started_on: '2025-01-01', key_elements: ['[[Health (Key Element)]]'] }, { keyElement: 'Health (Key Element)' }),
    { status: 'abandoned' });
  // a note that is not typed yet becomes a habit; a monthly day comes over
  assert.deepEqual(T.habitMovePatch({ cadence: 'monthly', month_day: 31, status: 'active' }, {}, {}),
    { type: 'habit', cadence: 'monthly', month_day: 28, status: 'active' });
  // the pointer line goes; a line a person shaped stays
  const body = 'Know where every van is.\n\n## Related\n\n- [[Company]]\n\nSchedule and check-ins: [[07 Planner/Habits/Ride]]\n';
  assert.equal(T.withoutHabitPointer(body), 'Know where every van is.\n\n## Related\n\n- [[Company]]\n');
  assert.equal(T.withoutHabitPointer('Schedule and check-ins: [[Ride]] and more\n'), 'Schedule and check-ins: [[Ride]] and more\n');
  assert.equal(T.habitMoveSummaryText({ moved: 2, created: 1, failed: [] }), 'Moved 2 habits onto My Life, 1 of them new in My Life.');
});

test('THE MOVE: each planner habit lands on its My Life habit; the log moves, the old note goes to the trash', async () => {
  const LOG = '<!-- habit-log: schema=streak -->\n| Date | Y/N | Note |\n|---|---|---|\n| 2026-09-04 | Y |  |';
  const files = {
    // linked by name to a Key Element, matched to the My Life note by name
    [`${LOGS}/Ride.md`]: { text: `---\ntype: planner-habit\n---\n\n# Ride\n\n## Log\n${LOG}\n`, fm: { type: 'planner-habit', name: 'Ride', cadence: 'weekly', cadence_days: ['tue'], status: 'active', started_on: '2024-11-25', linked_note: '[[Health (Key Element)]]' } },
    [`${ML}/Ride.md`]: { text: 'Why I ride.\n\nSchedule and check-ins: [[07 Planner/Habits/Ride]]\n', fm: { type: 'habit', name: 'Ride', status: 'active', planner_habit: '[[07 Planner/Habits/Ride]]' } },
    '02 My Life/Key Elements/Health (Key Element).md': { text: '', fm: { type: 'key-element' } },
    // no My Life note at all: one is made
    [`${LOGS}/Stretch.md`]: { text: '---\ntype: planner-habit\n---\n## Log\n<!-- habit-log: schema=streak -->\n| Date | Y/N | Note |\n|---|---|---|\n', fm: { type: 'planner-habit', name: 'Stretch', cadence: 'daily', status: 'paused' } },
  };
  const { app, calls } = fakeApp(files);
  const p = instance({}, app);
  const r = await p.moveLegacyHabits();
  assert.deepEqual(r, { moved: 2, created: 1, failed: [] });
  const ride = files[`${ML}/Ride.md`];
  assert.equal(ride.fm.cadence, 'weekly');
  assert.deepEqual(ride.fm.cadence_days, ['tue']);
  assert.equal(ride.fm.started_on, '2024-11-25');
  assert.deepEqual(ride.fm.key_elements, ['[[Health (Key Element)]]']);
  assert.equal(ride.fm.planner_habit, undefined, 'the old back-link goes');
  assert.equal(ride.text, 'Why I ride.\n', 'the pointer line goes, the person\'s words stay');
  const rideLog = files[`${LOGS}/Ride log.md`];
  assert.ok(rideLog, 'the log moved into a log note');
  assert.equal(T.parseLogTable(rideLog.text, 'habit-log').rows.length, 1);
  assert.ok(!files[`${LOGS}/Stretch log.md`], 'an empty log makes no log note');
  assert.ok(files[`${ML}/Stretch.md`], 'a habit with no My Life note gets one');
  assert.equal(files[`${ML}/Stretch.md`].fm.status, 'paused');
  assert.deepEqual(calls.trash.sort(), [`${LOGS}/Ride.md`, `${LOGS}/Stretch.md`]);
  // a second press finds nothing to move
  const again = await p.moveLegacyHabits();
  assert.deepEqual(again, { moved: 0, created: 0, failed: [] });
});

test('SOURCE: the tab sets the rhythm in place, offers the move, and has no delete', () => {
  const main = fs.readFileSync(T.__mainPath, 'utf8');
  const tray = main.slice(main.indexOf('class PlannerTrayView'), main.indexOf('class IcorPlannerSettingTab'));
  const tab = tray.slice(tray.indexOf('renderHabits(el) {'), tray.indexOf('/* ---- AGENDA'));
  assert.ok(/'aria-label': 'New habit'/.test(tab));
  assert.ok(/newBtn\.addEventListener\('click', \(\) => this\.plugin\.openNewHabit\(\)\);/.test(tab));
  assert.ok(/if \(legacy\.length\) \{[\s\S]*?text: 'Move to My Life'[\s\S]*?await this\.plugin\.moveLegacyHabits\(\);/.test(tab), 'the move, only while there is something to move');
  assert.ok(/'aria-label': `Open \$\{h\.name\}`/.test(tab));
  assert.ok(/'aria-label': `Menu for \$\{h\.name\}`, 'aria-haspopup': 'menu'/.test(tab), 'the visible menu button');
  assert.ok(/wireLongPress\(row, \(pos\) => this\.habitMenu\(h, row\)\.showAtPosition\(pos\)\);/.test(tab), 'long-press');
  assert.ok(/if \(m\.noRhythm\) select\.createEl\('option', \{ value: '', text: 'Set a rhythm' \}\);/.test(tab), 'a habit with no rhythm is offered one');
  assert.ok(/this\.plugin\.setHabitCadence\(h\.path, select\.value\)/.test(tab));
  assert.ok(/\{ disabled: !m\.weekdaysEditable \}\);/.test(tab));
  assert.ok(/const shown = m\.monthDay === null \? '' : String\(m\.monthDay\);/.test(tab), 'an absent day shows empty, never 1');
  for (const item of ["setTitle('Rename')", "paused ? 'Resume' : 'Pause'", "setTitle('Abandon')", "setTitle('Restart')", "setTitle('Open habit')", "setTitle('Open check-ins')"]) {
    assert.ok(tab.includes(item), item);
  }
  assert.ok(!/setTitle\('Delete'\)|deleteHabit|armHabitDelete/.test(tab), 'the habit is the person\'s note: no delete here');
  assert.ok(!/window\.confirm|confirm\(/.test(main), 'no browser dialog');
  assert.ok(/ahead\.createSpan\(\{ text: 'ABANDONED' \}\);/.test(tab));
  const modals = main.slice(main.indexOf('class NewHabitModal'), main.indexOf('class PlannerBoardView'));
  assert.ok((modals.match(/'aria-live': 'polite'/g) || []).length >= 2, 'every modal has a live region');
  assert.ok(/classList\.toggle\('is-hidden', c !== 'weekly'\)/.test(modals));
  assert.ok(/t\.inputEl\.type = 'date';/.test(modals), 'the start date is a date field');
  assert.ok(!/ImportHabitsModal|linkableNotes/.test(main), 'the import is gone');
  const settings = main.slice(main.indexOf('class IcorPlannerSettingTab'));
  assert.ok(/importFolderSetting\.descEl\.setAttribute\('aria-live', 'polite'\);/.test(settings));
  assert.ok(/if \(!n\.ok\) \{ renderImportFolder\(v\); return; \}/.test(settings), 'an invalid folder is refused, not saved');
  assert.ok(/setName\('My Life Habits folder'\)/.test(settings));
  assert.ok(!/setName\('Import from My Life'\)/.test(settings));
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const block = css.slice(css.indexOf('0.10.0 ==='));
  assert.equal((block.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length, 0, 'no colour literal');
});
