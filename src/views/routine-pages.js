/* ICOR Planner: Routine and habit pages. */
import { TFile, setIcon, Menu } from '../obsidian.js';
import { ROUTINE_TYPE, HABIT_TYPE, HABIT_LOG_TYPE } from '../constants.js';
import { pad2, todayStr, datedPageOn, datedPageOff, mondayOf, addDays } from '../util/dates.js';
import { checklistModel, renderChecklist, logRowFor, markerState } from '../model/checklists.js';
import {
  WEEKDAY_CODES, WEEKDAY_NAMES, capitalize, dayCode, routineDefaultsOf, parseRoutineNote, routineRowState,
  routineOccurrence,
} from '../model/routines.js';
import {
  ISO_DAY_RE, isHabitLogFrontmatter, linkedFileOf, habitFromFrontmatter, habitLandsOn, habitScheduleOf, streakOf,
} from '../model/habits.js';
import { taskDayText, TaskDetail, detailsButton } from './task-detail.js';

/* ========================================================================== *
 * Routine and habit pages (0.23.0)
 *
 * A routine opens the way a task does: a page with its steps for the day in
 * the middle and its properties on the right, and under the steps a month
 * calendar of how the routine went, day by day, with arrows back in time,
 * the month's score and the streak. A habit's check-in note opens the same
 * way, with the same calendar. The calendar only draws the log table; the
 * table in the note stays the record, readable and writable by hand.
 * ========================================================================== */

function monthOf(day) { return String(day).slice(0, 7); }
function addMonths(month, n) {
  const [y, m] = String(month).split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1, 12);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}
function fmtMonthTitle(month) {
  const [y, m] = String(month).split('-').map(Number);
  return new Date(y, m - 1, 1, 12).toLocaleString('en-GB', { month: 'long', year: 'numeric' });
}

// The weeks of a month, Monday first, each day with whether it belongs to
// the month: four to six rows, the first and last padded with the days
// around it.
function monthGrid(month) {
  const first = `${month}-01`;
  const weeks = [];
  let d = mondayOf(first);
  for (let w = 0; w < 6; w++) {
    const row = [];
    for (let i = 0; i < 7; i++) { row.push({ day: d, inMonth: monthOf(d) === month }); d = addDays(d, 1); }
    weeks.push(row);
    if (monthOf(d) > month) break;
  }
  return weeks;
}

// The first day a routine or a habit can be counted against: when it was
// made, or its first log row if that is earlier (a history typed in by hand
// counts), or null when neither is known.
function firstCountedDay(createdIso, log) {
  const made = createdIso && ISO_DAY_RE.test(String(createdIso).slice(0, 10)) ? String(createdIso).slice(0, 10) : null;
  const dated = (log && log.rows ? log.rows : []).map((r) => r.date).filter(Boolean).sort();
  const firstRow = dated.length ? dated[0] : null;
  if (made && firstRow) return made < firstRow ? made : firstRow;
  return made || firstRow;
}

function routineScheduledOn(routine, day) {
  if (!routine || !routine.active || !Array.isArray(routine.weekdays) || !routine.weekdays.includes(dayCode(day))) return false;
  const from = firstCountedDay(routine.createdAt, routine.log);
  return !from || day >= from;
}

// One day of a routine: done (every step), partial (some), skipped,
// missed (a scheduled day that passed with nothing done), pending (today,
// nothing yet), future (scheduled, still ahead) or off (not scheduled). A
// row on a day off still counts as what it says: the routine was done.
function routineDayState(routine, day, today) {
  const total = routine.steps.length;
  const scheduled = routineScheduledOn(routine, day);
  const row = logRowFor(routine.log, day);
  if (row) {
    const st = routineRowState(row, total);
    if (st.skipped) return { state: 'skipped', done: 0, total, scheduled };
    const n = st.done.length;
    if (total > 0 && n === total) return { state: 'done', done: n, total, scheduled };
    if (n > 0) return { state: 'partial', done: n, total, scheduled };
  }
  if (!scheduled) return { state: 'off', done: 0, total, scheduled };
  if (day > today) return { state: 'future', done: 0, total, scheduled };
  if (day === today) return { state: 'pending', done: 0, total, scheduled };
  return { state: 'missed', done: 0, total, scheduled };
}

// One day of a habit, from its log row and its rhythm, the same states.
function habitDayState(habit, day, today) {
  const row = logRowFor(habit.log, day);
  const m = markerState(row ? row.marker : '');
  const from = habit.startedOn || firstCountedDay(null, habit.log);
  const scheduled = habitLandsOn(habit, day) && (!from || day >= from);
  if (m === 'done') return { state: 'done', scheduled };
  if (m === 'skipped') return { state: 'skipped', scheduled };
  if (m === 'missed') return { state: 'missed', scheduled };
  if (!scheduled) return { state: 'off', scheduled };
  if (day > today) return { state: 'future', scheduled };
  if (day === today) return { state: 'pending', scheduled };
  return { state: 'missed', scheduled };
}

// The month so far: how many days it was due, and how they went. Days
// still ahead are not counted; a done day off the rhythm counts as done.
function monthStatsOf(month, today, stateOf) {
  const out = { due: 0, done: 0, partial: 0, missed: 0, skipped: 0 };
  for (let d = `${month}-01`; monthOf(d) === month && d <= today; d = addDays(d, 1)) {
    const s = stateOf(d);
    if (s.scheduled && s.state !== 'skipped') out.due++;
    if (s.state === 'done') out.done++;
    else if (s.state === 'partial') out.partial++;
    else if (s.state === 'missed') out.missed++;
    else if (s.state === 'skipped') out.skipped++;
  }
  return out;
}
function monthStatsText(stats, unit) {
  if (!stats.due && !stats.done) return 'Nothing due this month yet';
  const parts = [`${stats.done} of ${stats.due} ${unit || 'days'} done`];
  if (stats.partial) parts.push(`${stats.partial} partly`);
  if (stats.skipped) parts.push(`${stats.skipped} skipped`);
  return parts.join(' · ');
}

// Consecutive scheduled days done in full, back from today. Today not done
// yet does not break it (the day is not over), a skipped day neither breaks
// it nor counts, and a day off the rhythm is passed over.
function routineStreak(routine, today) {
  const from = firstCountedDay(routine.createdAt, routine.log);
  let n = 0;
  let d = today;
  for (let g = 0; g < 3660 && (!from || d >= from); g++, d = addDays(d, -1)) {
    if (!routineScheduledOn(routine, d)) continue;
    const s = routineDayState(routine, d, today);
    if (s.state === 'done') n++;
    else if (s.state === 'skipped') continue;
    else if (d === today) continue;
    else break;
  }
  return n;
}
function streakText(n) { return n === 1 ? '1 day' : `${n} days`; }

function routineRhythmText(routine) {
  const days = routine.weekdays || [];
  let when;
  if (days.length === 7) when = 'Every day';
  else if (days.length === 5 && WEEKDAY_CODES.slice(0, 5).every((c) => days.includes(c))) when = 'Weekdays';
  else if (days.length === 1) when = `${WEEKDAY_NAMES[days[0]]}s`;
  else when = days.map((c) => capitalize(c)).join(' · ');
  const time = routine.start && routine.end ? `${routine.start} - ${routine.end}` : null;
  return [when, time].filter(Boolean).join(', ');
}
function habitRhythmText(habit) {
  if (!habit.cadence) return 'No rhythm yet';
  if (habit.cadence === 'daily') return 'Every day';
  if (habit.cadence === 'weekdays') return 'Weekdays';
  if (habit.cadence === 'monthly') return `Monthly, on the ${habit.monthDay || 1}${ordinalSuffix(habit.monthDay || 1)}`;
  const days = habit.cadenceDays || [];
  return days.length ? days.map((c) => capitalize(c)).join(' · ') : 'Weekly';
}
function ordinalSuffix(n) {
  const k = n % 100;
  if (k >= 11 && k <= 13) return 'th';
  return ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th';
}

const DAY_STATE_WORDS = {
  done: 'done', partial: 'partly done', skipped: 'skipped', missed: 'missed',
  pending: 'not done yet', future: 'still ahead', off: 'not scheduled',
};

// The month calendar: arrows, the month, the weekday letters, and one
// button per day carrying its state as a class and in its label. A press
// picks the day; the arrows move a month.
function renderMonthCalendar(el, o) {
  const cal = el.createDiv({ cls: 'iplan-cal' });
  const head = cal.createDiv({ cls: 'iplan-cal-head' });
  const nav = (icon, label, month) => {
    const b = head.createEl('button', { cls: 'iplan-cal-nav ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
    setIcon(b, icon);
    b.addEventListener('click', () => o.onMonth(month));
    return b;
  };
  nav('chevron-left', 'Previous month', addMonths(o.month, -1));
  head.createDiv({ cls: 'iplan-cal-title', text: fmtMonthTitle(o.month) });
  nav('chevron-right', 'Next month', addMonths(o.month, 1));
  if (o.month !== monthOf(o.today)) {
    const back = head.createEl('button', { cls: 'iplan-cal-today ik-btn ik-btn--sm ik-btn--ghost', text: 'Today', attr: { type: 'button' } });
    back.addEventListener('click', () => o.onMonth(monthOf(o.today), o.today));
  }
  const grid = cal.createDiv({ cls: 'iplan-cal-grid', attr: { role: 'grid', 'aria-label': fmtMonthTitle(o.month) } });
  const names = grid.createDiv({ cls: 'iplan-cal-row iplan-cal-names', attr: { role: 'row' } });
  for (const c of WEEKDAY_CODES) names.createDiv({ cls: 'iplan-cal-name', text: capitalize(c).slice(0, 2), attr: { role: 'columnheader', 'aria-label': WEEKDAY_NAMES[c] } });
  for (const week of monthGrid(o.month)) {
    const row = grid.createDiv({ cls: 'iplan-cal-row', attr: { role: 'row' } });
    for (const cell of week) {
      const s = o.stateOf(cell.day);
      const b = row.createEl('button', {
        cls: `iplan-cal-day is-${s.state}`,
        attr: { type: 'button', role: 'gridcell', 'aria-label': `${taskDayText(cell.day, o.today)}, ${s.label || DAY_STATE_WORDS[s.state] || s.state}` },
      });
      if (!cell.inMonth) b.addClass('is-out');
      if (cell.day === o.today) b.addClass('is-today');
      if (cell.day === o.selected) { b.addClass('is-selected'); b.setAttribute('aria-selected', 'true'); }
      b.createSpan({ cls: 'iplan-cal-num', text: String(Number(cell.day.slice(8, 10))) });
      if (s.state === 'partial' && s.total) {
        const bar = b.createSpan({ cls: 'iplan-cal-part', attr: { 'aria-hidden': 'true' } });
        bar.style.setProperty('--iplan-part', String(s.done / s.total));
      }
      b.addEventListener('click', () => o.onPick(cell.day));
    }
  }
  const legend = cal.createDiv({ cls: 'iplan-cal-legend', attr: { 'aria-hidden': 'true' } });
  for (const [k, t] of [['done', 'Done'], ['partial', 'Partly'], ['missed', 'Missed'], ['skipped', 'Skipped']]) {
    if (k === 'partial' && !o.partial) continue;
    const item = legend.createSpan({ cls: 'iplan-cal-key' });
    item.createSpan({ cls: `iplan-cal-swatch is-${k}` });
    item.createSpan({ text: t });
  }
  return cal;
}

// The shared frame of a routine or habit page: the bar, then the middle
// and the properties column. Returns the parts the page fills in.
// 1.26.0: in a tab there is no properties column: `prop` and `made` keep the
// rows on the page (`page.partProps`, `page.partMade`), and Context's Task
// part draws them (daily-side.js drawPageProps); the bar has a Details button.
// In the dialog the column stays.
function renderPageFrame(host, plugin, path, ctx, crumbIcon, crumbText, page) {
  host.empty();
  host.addClass('iplan-task');
  const bar = host.createDiv({ cls: 'iplan-task-bar' });
  const crumb = bar.createDiv({ cls: 'iplan-task-crumb' });
  const ic = crumb.createSpan({ cls: 'iplan-task-crumb-icon' });
  setIcon(ic, crumbIcon);
  crumb.createSpan({ text: crumbText });
  const tools = bar.createDiv({ cls: 'iplan-task-tools' });
  const tool = (icon, label, fn) => {
    const b = tools.createEl('button', { cls: 'iplan-task-tool ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
    setIcon(b, icon);
    b.addEventListener('click', (e) => { e.preventDefault(); fn(b); });
    return b;
  };
  const inTab = ctx.mode === 'tab';
  if (inTab) detailsButton(tools);
  const body = host.createDiv({ cls: 'iplan-task-body' });
  const main = body.createDiv({ cls: 'iplan-task-main' });
  const side = inTab ? null : body.createDiv({ cls: 'iplan-task-side' });
  if (inTab) body.addClass('is-single');
  if (page) { page.partProps = inTab ? [] : null; page.partMade = null; page.partGone = null; }
  const drawn = () => { if (inTab && typeof plugin.refreshPagePart === 'function') plugin.refreshPagePart(); };
  return {
    bar, tools, tool, main, side,
    prop: (key, label, icon, text, opts) => {
      if (side) return pageProp(side, key, label, icon, text, opts);
      if (page) page.partProps.push({ key, label, icon, text, opts: opts || {} });
      drawn();
      return null;
    },
    made: (text) => {
      if (side) { side.createDiv({ cls: 'iplan-task-made', text }); return; }
      if (page) page.partMade = text;
      drawn();
    },
    finishTools: () => {
      if (ctx.mode === 'modal' && ctx.close) tool('x', 'Close', () => ctx.close());
    },
  };
}

// One row of the properties column, the task page's look.
function pageProp(side, key, label, icon, text, opts) {
  const o = opts || {};
  const row = side.createDiv({ cls: `iplan-task-prop iplan-task-prop-${key}` });
  row.createDiv({ cls: 'iplan-task-prop-label', text: label });
  const value = o.onClick
    ? row.createEl('button', { cls: 'iplan-task-prop-value', attr: { type: 'button', 'aria-label': `${label}: ${text}. ${o.actionWord || 'Change'}` } })
    : row.createDiv({ cls: 'iplan-task-prop-value' });
  if (o.empty) value.addClass('is-empty');
  if (o.tone) value.addClass(`is-${o.tone}`);
  const ic = value.createSpan({ cls: 'iplan-task-prop-icon' });
  setIcon(ic, icon);
  if (o.chips) {
    const chips = value.createSpan({ cls: 'iplan-task-chips' });
    for (const t of o.chips) chips.createSpan({ cls: 'iplan-chip ik-chip', text: t });
  } else {
    value.createSpan({ cls: 'iplan-task-prop-text', text });
  }
  if (o.onClick) value.addEventListener('click', () => o.onClick(value));
  return row;
}

// A page that reads its note and re-renders when the note changes: the
// part the routine page and the habit page share with each other.
class NotePage {
  /**
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(plugin, host, path, ctx) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.host = host;
    this.path = path;
    this.ctx = ctx || {};
    this.refs = [];
    this.token = 0;
    this.today = todayStr();
    this.selected = this.today;
    this.month = monthOf(this.today);
  }
  watched(file) { return file && file.path === this.path; }
  attach() {
    const mc = this.app.metadataCache;
    const vault = this.app.vault;
    this.refs.push([mc, mc.on('changed', (file) => { if (this.watched(file)) this.render(); })]);
    this.refs.push([vault, vault.on('rename', (file, oldPath) => {
      if (oldPath !== this.path) return;
      this.path = file.path;
      if (this.ctx.onPath) this.ctx.onPath(file.path);
      this.render();
    })]);
    this.refs.push([vault, vault.on('delete', (file) => { if (file && file.path === this.path) this.render(); })]);
    datedPageOn(this.plugin, this);
    this.render();
  }
  // 1.6.4 (R3-26): the day turned with the page open: today is the new
  // day, and a page that showed today shows the new today.
  rollDay(prev, next) {
    this.today = next;
    if (this.selected === prev) { this.selected = next; this.month = monthOf(next); }
    this.render();
  }
  // The day a page opens on: today when the routine or habit is on today,
  // else the last day it was on (what happened last time), else today.
  // `onDay` answers whether a day counts.
  startDay(onDay) {
    if (this.started) return;
    this.started = true;
    let d = this.today;
    for (let g = 0; g < 31; g++, d = addDays(d, -1)) {
      if (onDay(d)) { this.selected = d; this.month = monthOf(d); return; }
    }
  }
  detach() {
    for (const [src, ref] of this.refs) src.offref(ref);
    this.refs = [];
    datedPageOff(this.plugin, this);
  }
  pick(day) { this.selected = day; this.month = monthOf(day); this.render(); }
  goMonth(month, day) { this.month = month; if (day) this.selected = day; this.render(); }
  gone(what) {
    this.host.empty();
    // Context's part follows: nothing of the page before stays there
    if (this.ctx.mode === 'tab') { this.partProps = []; this.partMade = null; this.partGone = what; if (typeof this.plugin.refreshPagePart === 'function') this.plugin.refreshPagePart(); }
    const g = this.host.createDiv({ cls: 'iplan-task-gone' });
    g.createDiv({ cls: 'iplan-kicker ik-meta', text: capitalize(what) });
    g.createDiv({ text: `This ${what} is no longer here. It was deleted, or moved out of the planner.` });
    if (this.ctx.close) {
      const b = g.createEl('button', { cls: 'ik-btn', text: 'Close' });
      b.addEventListener('click', () => this.ctx.close());
    }
  }
  async read() {
    const my = ++this.token;
    const file = this.app.vault.getAbstractFileByPath(this.path);
    if (!(file instanceof TFile)) return null;
    const text = await this.app.vault.cachedRead(file);
    if (my !== this.token) return null;
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter || null;
    return { file, text, fm };
  }
  dayHead(main, extra) {
    const head = main.createDiv({ cls: 'iplan-task-section-head ik-section-head iplan-page-dayhead' });
    const word = this.selected === this.today ? 'Today' : taskDayText(this.selected, this.today);
    head.createSpan({ text: word });
    if (extra) head.createSpan({ cls: 'iplan-task-section-count', text: extra });
    if (this.selected !== this.today) {
      const back = head.createEl('button', { cls: 'iplan-cal-today ik-btn ik-btn--sm ik-btn--ghost', text: 'Back to today', attr: { type: 'button' } });
      back.addEventListener('click', () => this.pick(this.today));
    }
    return head;
  }
}

class RoutineDetail extends NotePage {
  async render() {
    const got = await this.read();
    if (!got) { if (!(this.app.vault.getAbstractFileByPath(this.path) instanceof TFile)) this.gone('routine'); return; }
    const routine = parseRoutineNote(got.fm, got.text, this.path);
    if (!routine) { this.gone('routine'); return; }
    this.today = todayStr();
    this.startDay((d) => routineScheduledOn(routine, d) || !!logRowFor(routine.log, d));
    const plugin = this.plugin;
    const today = this.today;
    const path = this.path;
    if (this.ctx.onTitle) this.ctx.onTitle(routine.name);
    const f = renderPageFrame(this.host, plugin, path, this.ctx, 'list-checks', `${capitalize(routine.routineType)} routine`, this);
    if (this.ctx.mode === 'modal' && this.ctx.expand) f.tool('maximize-2', 'Open full size in a tab', () => this.ctx.expand(path));
    f.tool('file-text', 'Open as note', () => plugin.openTaskNote(path));
    const day = this.selected;
    const st = routineDayState(routine, day, today);
    f.tool('more-horizontal', 'More', (b) => {
      const r = b.getBoundingClientRect();
      const menu = new Menu();
      if (st.state === 'skipped') menu.addItem((mi) => mi.setTitle('Unskip this day').setIcon('rotate-ccw').onClick(() => plugin.unskipRoutine(path, day)));
      else menu.addItem((mi) => mi.setTitle('Skip this day').setIcon('skip-forward').onClick(() => plugin.skipRoutine(path, day)));
      menu.addItem((mi) => mi.setTitle('Clear this day').setIcon('eraser').onClick(() => plugin.resetRoutineDay(path, day)));
      menu.addSeparator();
      menu.addItem((mi) => mi.setTitle(routine.active ? 'Pause the routine' : 'Resume the routine')
        .setIcon(routine.active ? 'pause' : 'play').onClick(() => plugin.setRoutineActive(path, !routine.active)));
      menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
    });
    f.finishTools();

    /* the middle: the name, the rhythm, the day's steps, the calendar */
    const head = f.main.createDiv({ cls: 'iplan-task-head' });
    head.createEl('h2', { cls: 'iplan-task-title', text: routine.name });
    f.main.createDiv({ cls: 'iplan-page-rhythm', text: routine.active ? routineRhythmText(routine) : `Paused. ${routineRhythmText(routine)}` });

    const daySec = f.main.createDiv({ cls: 'iplan-page-section' });
    const count = st.state === 'skipped' ? 'skipped' : `${st.done} of ${st.total}`;
    this.dayHead(daySec, count);
    const embed = daySec.createDiv({ cls: 'iplan-root iplan-page-embed' });
    const occ = routineOccurrence(routine, day, plugin.splitHM(), routineDefaultsOf(plugin.settings));
    const ahead = day > today;
    renderChecklist(embed, checklistModel({
      rows: occ.steps.map((s) => ({ id: s.index, label: s.label, checked: s.done, disabled: ahead || st.state === 'skipped' })),
    }), {
      ariaLabel: `${routine.name}, steps for ${taskDayText(day, today)}`,
      progress: false,
      onToggle: (id, next) => plugin.toggleRoutineStep(path, day, Number(id), next, occ.total),
    });
    if (!routine.steps.length) daySec.createDiv({ cls: 'iplan-page-hint', text: 'No steps yet. Add them under "## Steps" in the note.' });
    if (ahead) daySec.createDiv({ cls: 'iplan-page-hint', text: 'A day still ahead: its steps can be ticked when it comes.' });

    const hist = f.main.createDiv({ cls: 'iplan-page-section' });
    const hh = hist.createDiv({ cls: 'iplan-task-section-head ik-section-head' });
    hh.createSpan({ text: 'History' });
    const stats = monthStatsOf(this.month, today, (d) => routineDayState(routine, d, today));
    hh.createSpan({ cls: 'iplan-task-section-count', text: monthStatsText(stats) });
    renderMonthCalendar(hist, {
      month: this.month, today, selected: day, partial: true,
      stateOf: (d) => {
        const s = routineDayState(routine, d, today);
        return { ...s, label: s.state === 'partial' ? `${s.done} of ${s.total} steps` : DAY_STATE_WORDS[s.state] };
      },
      onPick: (d) => this.pick(d),
      onMonth: (m, d) => this.goMonth(m, d),
    });
    const edit = f.main.createDiv({ cls: 'iplan-page-hint' });
    edit.appendText('The steps and the log live in the note. ');
    const a = edit.createEl('a', { text: 'Edit the steps', href: '#' });
    a.addEventListener('click', (e) => { e.preventDefault(); plugin.openTaskNote(path); });

    /* the properties */
    const streak = routineStreak(routine, today);
    f.prop('type', 'Type', 'sunrise', `${capitalize(routine.routineType)} routine`);
    f.prop('time', 'Time', 'clock', routine.start && routine.end ? `${routine.start} - ${routine.end}` : 'The type\'s default time', { empty: !(routine.start && routine.end) });
    f.prop('days', 'Days', 'calendar-days', routineRhythmText(routine), { chips: (routine.weekdays || []).map((c) => capitalize(c)) });
    f.prop('active', 'Active', routine.active ? 'play' : 'pause', routine.active ? 'On the board' : 'Paused', {
      empty: !routine.active, actionWord: routine.active ? 'Pause' : 'Resume',
      onClick: () => plugin.setRoutineActive(path, !routine.active),
    });
    f.prop('streak', 'Streak', 'flame', streak ? streakText(streak) : 'No streak yet', { empty: !streak });
    f.prop('steps', 'Steps', 'list-checks', routine.steps.length === 1 ? '1 step' : `${routine.steps.length} steps`);
    if (routine.createdAt && ISO_DAY_RE.test(routine.createdAt.slice(0, 10))) {
      f.made(`Made ${taskDayText(routine.createdAt.slice(0, 10), today)}`);
    }
  }
}

// A habit's page (1.9.0: the habit note itself, its check-ins read from its
// "## Check-ins" table). An old log note (before 1.9.0) opens as its habit.
class HabitDetail extends NotePage {
  async render() {
    const got = await this.read();
    if (!got) { if (!(this.app.vault.getAbstractFileByPath(this.path) instanceof TFile)) this.gone('habit'); return; }
    if (isHabitLogFrontmatter(got.fm)) {
      const to = linkedFileOf(this.app, got.fm.habit, this.path);
      if (!to || to.path === this.path) { this.gone('habit'); return; }
      this.path = to.path;
      if (this.ctx.onPath) this.ctx.onPath(to.path);
      this.render();
      return;
    }
    const plugin = this.plugin;
    const habitFile = got.file;
    let habit = habitFromFrontmatter(got.fm, this.path, got.text);
    if (!habit) { this.gone('habit'); return; }
    // An old log not merged yet is read beside the note (refreshHabits).
    const known = (plugin.habits || []).find((h) => h.path === this.path);
    if (known && known.oldLogPaths && known.oldLogPaths.length) habit = { ...habit, log: known.log, logSchema: known.logSchema };
    this.today = todayStr();
    this.startDay((d) => habitLandsOn(habit, d) || !!logRowFor(habit.log, d));
    const today = this.today;
    if (this.ctx.onTitle) this.ctx.onTitle(habit.name);
    const f = renderPageFrame(this.host, plugin, this.path, this.ctx, 'repeat', 'Habit check-ins', this);
    if (this.ctx.mode === 'modal' && this.ctx.expand) f.tool('maximize-2', 'Open full size in a tab', () => this.ctx.expand(this.path));
    f.tool('file-text', 'Open as note', () => plugin.openTaskNote(this.path));
    f.finishTools();

    const head = f.main.createDiv({ cls: 'iplan-task-head' });
    head.createEl('h2', { cls: 'iplan-task-title', text: habit.name });
    f.main.createDiv({ cls: 'iplan-page-rhythm', text: habit.status === 'active' ? habitRhythmText(habit) : `${capitalize(habit.status)}. ${habitRhythmText(habit)}` });

    const day = this.selected;
    const st = habitDayState(habit, day, today);
    const daySec = f.main.createDiv({ cls: 'iplan-page-section' });
    this.dayHead(daySec, DAY_STATE_WORDS[st.state]);
    const embed = daySec.createDiv({ cls: 'iplan-root iplan-page-embed' });
    renderChecklist(embed, checklistModel({
      rows: [{ id: 'done', label: habit.name, checked: st.state === 'done', disabled: day > today, missed: st.state === 'missed' }],
    }), {
      ariaLabel: `${habit.name} on ${taskDayText(day, today)}`,
      progress: false,
      onToggle: (_id, next) => plugin.toggleHabit(habit.path, day, next),
    });

    const hist = f.main.createDiv({ cls: 'iplan-page-section' });
    const hh = hist.createDiv({ cls: 'iplan-task-section-head ik-section-head' });
    hh.createSpan({ text: 'History' });
    const stats = monthStatsOf(this.month, today, (d) => habitDayState(habit, d, today));
    hh.createSpan({ cls: 'iplan-task-section-count', text: monthStatsText(stats) });
    renderMonthCalendar(hist, {
      month: this.month, today, selected: day, partial: false,
      stateOf: (d) => habitDayState(habit, d, today),
      onPick: (d) => this.pick(d),
      onMonth: (m, d) => this.goMonth(m, d),
    });

    const edit = f.main.createDiv({ cls: 'iplan-page-hint' });
    edit.appendText('The check-ins live in the habit note, in a table at its end. ');
    const a = edit.createEl('a', { text: 'Open the habit note', href: '#' });
    a.addEventListener('click', (e) => { e.preventDefault(); if (this.ctx.close) this.ctx.close(); this.app.workspace.getLeaf('tab').openFile(habitFile); });

    const streak = streakOf(habit.log, habitScheduleOf(habit), today);
    f.prop('rhythm', 'Rhythm', 'calendar-days', habitRhythmText(habit), { empty: !habit.cadence });
    f.prop('status', 'Status', habit.status === 'active' ? 'play' : 'pause', capitalize(habit.status), { empty: habit.status !== 'active' });
    f.prop('streak', 'Streak', 'flame', streak ? streakText(streak) : 'No streak yet', { empty: !streak });
    if (habit.startedOn) f.made(`Started ${taskDayText(habit.startedOn, today)}`);
  }
}

// Which page a planner note opens as, by its type; null for any other note.
const PAGE_TYPES = {
  'planner-item': { detail: () => TaskDetail, icon: 'square-check' },
  [ROUTINE_TYPE]: { detail: () => RoutineDetail, icon: 'list-checks' },
  [HABIT_TYPE]: { detail: () => HabitDetail, icon: 'repeat' },
  [HABIT_LOG_TYPE]: { detail: () => HabitDetail, icon: 'repeat' },
};
function pageKindOf(fm) { return fm && PAGE_TYPES[fm.type] ? fm.type : null; }

// Tidies a routine note or a habit log note the planner wrote before
// 0.23.0: a blank line between the log sentinel and its table, so Obsidian
// renders the table instead of hiding it in the comment's block; and on a
// routine, no "# Name" heading repeating the note's title. Anything else in
// the note is kept as written. Returns the text unchanged when there is
// nothing to do.
function tidyPlannerNoteText(text, opts) {
  const o = opts || {};
  let s = String(text == null ? '' : text);
  const eol = s.includes('\r\n') ? '\r\n' : '\n';
  if (o.sentinel) {
    const re = new RegExp(`(<!--\\s*${o.sentinel}:[^\\n]*-->)\\r?\\n(\\|)`);
    s = s.replace(re, `$1${eol}${eol}$2`);
  }
  if (o.name) {
    const m = /^(---\r?\n[\s\S]*?\r?\n---\r?\n)((?:[ \t]*\r?\n)*)# ([^\r\n]+)\r?\n(?:[ \t]*\r?\n)?/.exec(s);
    if (m && m[3].trim().toLowerCase() === String(o.name).trim().toLowerCase()) {
      s = m[1] + m[2] + s.slice(m[0].length);
    }
  }
  return s;
}

export {
  monthOf, addMonths, monthGrid, firstCountedDay, routineScheduledOn, routineDayState, habitDayState, monthStatsOf,
  monthStatsText, routineStreak, routineRhythmText, habitRhythmText, RoutineDetail, HabitDetail, PAGE_TYPES,
  pageKindOf, tidyPlannerNoteText,
};
