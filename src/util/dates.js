/* ICOR Planner: Date helpers and display formats. */
import { moment } from '../obsidian.js';
import { BOARD_VIEW_TYPE, PROJECTS_VIEW_TYPE } from '../constants.js';

/* ========================================================================== *
 * Date helpers (all in the system-local timezone: the planner runs where the
 * user sits; the cockpit's fixed Berlin zone becomes "wherever this Mac is")
 * ========================================================================== */

/** @param {number | string} n */
function pad2(n) { return String(n).padStart(2, '0'); }

/** @param {Date} d */
function localDayStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function todayStr() { return localDayStr(new Date()); }

// 1.6.4 (R3-26): a new day while Obsidian stays open. How long until the
// next local midnight (a little after it, so the clock reads the new day),
// for the timer that rolls the views over; at least a second.
/** @param {Date} [now] */
function msUntilNextDay(now) {
  const d = now instanceof Date ? now : new Date();
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 1);
  return Math.max(1000, next.getTime() - d.getTime());
}
// The open task, routine and habit pages, told when the day turns.
/** @typedef {{ rollDay(prev: string, next: string): void }} DatedPage A page that follows the day (a task, routine or habit page). */
/** @typedef {{ _datedPages?: Set<DatedPage> }} DatedPageHost The plugin, as the dated pages know it. */
/** @param {DatedPageHost | null | undefined} plugin @param {DatedPage} page */
function datedPageOn(plugin, page) {
  if (!plugin) return;
  if (!plugin._datedPages) plugin._datedPages = new Set();
  plugin._datedPages.add(page);
}
/** @param {DatedPageHost | null | undefined} plugin @param {DatedPage} page */
function datedPageOff(plugin, page) { if (plugin && plugin._datedPages) plugin._datedPages.delete(page); }
// 1.6.4 (R3-27): whether opening Projects on a project puts the keyboard in
// its Add a task field: yes for a project opened by name, unless asked not to.
// 1.23.3 (validation week 2, m3): no longer by default. A project opened by
// name is selected in the list in the main area and has the keyboard there
// (S sets its status, N goes to its add line); only { focusAdd: true } goes
// straight to the add line in Context.
/** @param {string | null | undefined} path @param {{ focusAdd?: boolean } | null} [opts] */
function projectOpenFocusesAdd(path, opts) {
  if (!path) return false;
  return !!(opts && opts.focusAdd === true);
}
// 1.23.5 (validation week 3, "N after Open project... did not open the add line", once in four): after Open project...
// the keyboard is held on the project's row for a moment, because Obsidian can still move it (the closing palette,
// the tab made active, a first draw of Context) after the row took it. While held, these places count as nowhere and
// give the keyboard back to the row: the page itself, a tab header, the view's own frame and anything around it, an
// editor (nobody clicked into it: a pointer press ends the hold). A dialog, a menu or the palette opened meanwhile, or
// Context, keep it. Pure.
const KB_HOLD_MS = 2500;
const KB_HOLD_KEYS = new Set(['n', 's', 'g', 'x', 'j', 'k', 'ArrowUp', 'ArrowDown']);
/** @param {Element | null | undefined} active @param {Element | null | undefined} viewEl @param {Element | null | undefined} rowEl */
function keyboardAdriftFrom(active, viewEl, rowEl) {
  if (rowEl && active === rowEl) return false;
  if (!active || !active.closest) return true;
  if (active.closest('.modal-container, .menu, .prompt, .suggestion-container, .icor-context')) return false;
  if (viewEl && viewEl.contains(active) && active.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .iplan-pv-row, .ik-picker')) return false;
  return true;
}
// 1.23.3 (m6): a Planner tab's title, what it shows: Week, Day, Today, Projects. Pure.
/** @param {string} type @param {string} [mode] */
function plannerTabTitle(type, mode) {
  if (type === PROJECTS_VIEW_TYPE) return 'Projects';
  return mode === 'day' ? 'Day' : mode === 'today' ? 'Today' : 'Week';
}
// 1.23.3 (m6): which leaf a Planner visit reuses (see plannerTab). Pure.
/**
 * @template L
 * @param {{ active: L | null, activeType: string | null | undefined, same: L | null | undefined, other: L | null | undefined }} pick
 * @returns {L | null}
 */
function plannerTabPick({ active, activeType, same, other }) {
  if (active && (activeType === BOARD_VIEW_TYPE || activeType === PROJECTS_VIEW_TYPE)) return active;
  return same || other || null;
}
// Where the board goes when the day turns from `prev` to `next`: the Today
// list is always today; the day view that showed today shows the new today;
// the week view that showed today's week shows the new today's week. A day
// or a week you went to on purpose stays where it is.
/** @typedef {{ mode: string, day: string, weekStart: string }} BoardState Where the board is: its mode, its day and its week. */
/** @param {BoardState} state @param {string | null | undefined} prev @param {string | null | undefined} next @returns {BoardState} */
function boardStateAfterRollover(state, prev, next) {
  const st = { mode: state.mode, day: state.day, weekStart: state.weekStart };
  if (!prev || !next || prev === next) return st;
  if (st.mode === 'today' || st.day === prev) st.day = next;
  if (st.mode === 'week') {
    if (st.weekStart === mondayOf(prev)) st.weekStart = mondayOf(next);
  } else if (st.day === next) {
    st.weekStart = mondayOf(next);
  }
  return st;
}

// Monday of the week containing dayStr (ISO week anchor, matches the cockpit).
/** @param {string} dayStr */
function mondayOf(dayStr) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const shift = (dt.getDay() + 6) % 7; // Mon=0 .. Sun=6
  dt.setDate(dt.getDate() - shift);
  return localDayStr(dt);
}

/** @param {string} dayStr @param {number} n */
function addDays(dayStr, n) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return localDayStr(dt);
}

/** @param {string} weekStart */
function weekDays(weekStart) {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

// Lexical compare is correct for YYYY-MM-DD.
/** @param {string | null | undefined} day @param {string} weekStart */
function dayInWeek(day, weekStart) {
  return !!day && day >= weekStart && day < addDays(weekStart, 7);
}

/** @param {string | null | undefined} day @param {string} today */
function dueBucketOf(day, today) {
  if (!day) return 'none';
  if (day < today) return 'overdue';
  if (day === today) return 'today';
  return 'upcoming';
}

/** @param {string} weekStart */
function fmtWeekLabel(weekStart) {
  const end = addDays(weekStart, 6);
  const [sy, sm, sd] = weekStart.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  if (sm === em) return `${sd} - ${ed} ${months[sm - 1]} ${sy}`;
  if (sy === ey) return `${sd} ${months[sm - 1]} - ${ed} ${months[em - 1]} ${sy}`;
  return `${sd} ${months[sm - 1]} ${sy} - ${ed} ${months[em - 1]} ${ey}`;
}

/* ---- display formats (2026-09-07) ---------------------------------------
 * The board's dates and times follow the person's own format: the planner
 * settings "Date format" and "Time format" when filled, else Obsidian's
 * Templates plugin settings (the same moment tokens), else the compact
 * shapes every earlier release drew (7.09., MON 7.09.2026, 18:15). One
 * resolver decides; fmtDayNum, fmtDayLabel and fmtTimeHM consume it and
 * no call site builds a date or time string by hand (a gate asserts so).
 * The formats are read at render time through a source the plugin sets on
 * load, never cached: a change in either settings tab shows on the next
 * paint. Inputs (routine times, the HH:MM fields) and everything stored
 * in frontmatter or ISO strings stay as they are; only what is shown moves.
 */
/** @typedef {{ date: string, time: string }} DisplayFormats The moment formats dates and times are shown in ('' for the compact shape). */
/** @type {(() => DisplayFormats | null | undefined) | null} */
let displayFormatSource = null;
/** @param {(() => DisplayFormats | null | undefined) | null | undefined} fn */
function setDisplayFormatSource(fn) { displayFormatSource = typeof fn === 'function' ? fn : null; }
/** @returns {DisplayFormats} */
function displayFormats() {
  /** @type {DisplayFormats | null | undefined} */
  let f = null;
  try { f = displayFormatSource ? displayFormatSource() : null; } catch { f = null; }
  return {
    date: String((f && f.date) || '').trim(),
    time: String((f && f.time) || '').trim(),
  };
}
// The core Templates plugin's options: dateFormat and timeFormat are ''
// until the person types one. Read defensively. Obsidian keeps the
// options after the plugin is switched off, so a disabled Templates
// plugin counts as blank formats: what the person turned off must not
// keep shaping the board.
/** @typedef {{ internalPlugins?: { plugins?: Record<string, { enabled?: boolean, instance?: { options?: Record<string, unknown> } } | undefined> } }} AppInternalPlugins The core plugins, an internal of Obsidian's App. */
/** @param {import('obsidian').App | null | undefined} app @returns {DisplayFormats} */
function templatesFormats(app) {
  const plugins = app && /** @type {AppInternalPlugins} */ (/** @type {unknown} */ (app)).internalPlugins && /** @type {AppInternalPlugins} */ (/** @type {unknown} */ (app)).internalPlugins.plugins;
  const tpl = plugins && plugins.templates;
  if (!tpl || tpl.enabled === false) return { date: '', time: '' };
  const inst = tpl.instance;
  const opts = (inst && inst.options) || {};
  return {
    date: typeof opts.dateFormat === 'string' ? opts.dateFormat : '',
    time: typeof opts.timeFormat === 'string' ? opts.timeFormat : '',
  };
}
// The planner's own setting wins when filled; blank follows Templates.
/** @param {{ dateFormat?: string | null, timeFormat?: string | null } | null | undefined} settings @param {import('obsidian').App | null | undefined} app @returns {DisplayFormats} */
function resolveDisplayFormats(settings, app) {
  const s = settings || {};
  const t = templatesFormats(app);
  const own = (/** @type {string | null | undefined} */ v) => String(v == null ? '' : v).trim();
  return { date: own(s.dateFormat) || t.date, time: own(s.timeFormat) || t.time };
}
// moment never throws on a format, but it can answer with nothing (a
// bracket-only format) or with "Invalid date"; both fall back to compact.
/** @param {import('moment').Moment | null | undefined} m @param {string} fmt @param {string} compact */
function fmtWithMoment(m, fmt, compact) {
  if (!fmt || !moment || !m) return compact;
  const valid = typeof m.isValid === 'function' ? m.isValid() : true;
  const out = valid ? String(m.format(fmt) || '') : '';
  return out && out !== 'Invalid date' ? out : compact;
}
/** @param {number} m @param {number} d @param {number | null} [y] */
function compactDayText(m, d, y) { return `${d}.${pad2(m)}.${y == null ? '' : y}`; }
/** @param {Date} dt */
function compactTimeText(dt) { return `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`; }

/** @param {string} dayStr */
function fmtDayNum(dayStr) {
  const [, m, d] = dayStr.split('-').map(Number);
  const compact = compactDayText(m, d);
  const fmt = displayFormats().date;
  return fmt ? fmtWithMoment(moment(dayStr, 'YYYY-MM-DD', true), fmt, compact) : compact;
}

// 1.25.0 (ICOR-83, flow qualification F03-06): a day as fmtDayNum writes it, with its year when that is not the year of
// `today`: "Overdue · 20.12." was a task from 2021. A display format of the member's own that has no year gets one.
/** @param {string} dayStr @param {string | null | undefined} today */
function fmtDayNumNear(dayStr, today) {
  const y = Number(String(dayStr || '').slice(0, 4));
  const ty = Number(String(today || '').slice(0, 4));
  if (!y || !ty || y === ty) return fmtDayNum(dayStr);
  const [, m, d] = dayStr.split('-').map(Number);
  const compact = compactDayText(m, d, y);
  const fmt = displayFormats().date;
  if (!fmt) return compact;
  const withYear = /Y/.test(fmt.replace(/\[[^\]]*\]/g, '')) ? fmt : `${fmt} YYYY`;
  return fmtWithMoment(moment(dayStr, 'YYYY-MM-DD', true), withYear, compact);
}

/** @param {string | number | Date} iso */
function fmtTimeHM(iso) {
  const d = new Date(iso);
  const compact = compactTimeText(d);
  const fmt = displayFormats().time;
  return fmt ? fmtWithMoment(moment(d), fmt, compact) : compact;
}

// Synthetic lane order for a timed calendar event: minutes since local
// midnight of its start (09:30 -> 570). Events are read-only and always sort
// by this; tasks sort by their planned_order and can be dropped around them.
/** @param {{ start: string | number | Date }} ev */
function eventLaneOrder(ev) {
  const d = new Date(ev.start);
  return d.getHours() * 60 + d.getMinutes();
}

// One lane = ONE sequence: timed events (order = start minutes), routine
// blocks (order = start minutes, 2026-09-04) and task cards (order =
// plannedOrder), ascending; a tie goes event, routine, task, so a task
// dropped "at 09:00" lands below the 09:00 chip and below a 09:00 routine.
// Every entry kind exposes `plannedOrder` so orderForInsert can rank over
// the mixed list. Known and accepted: tap-menu planning assigns order =
// Date.now() (huge), so those tasks land after every event; legacy hand
// orders like 10/20 render above a 09:00 (540) event until the next drag
// renormalizes them.
/**
 * One entry of a lane: a calendar event, a routine block or a task card, each with the order it sorts by.
 * @template E, T, R
 * @typedef {{ kind: 'event', ev: E, plannedOrder: number, occ?: undefined, it?: undefined, path?: undefined }
 *   | { kind: 'routine', occ: R, path: string, plannedOrder: number, ev?: undefined, it?: undefined }
 *   | { kind: 'task', it: T, path: string, plannedOrder: number, ev?: undefined, occ?: undefined }} LaneEntry
 */
/** @type {Record<string, number>} */
const LANE_KIND_RANK = { event: 0, routine: 1, task: 2 };
/**
 * @template {{ start: string | number | Date }} E
 * @template {{ path: string, plannedOrder: number }} T
 * @template {{ routine: { path: string }, startMin: number }} R
 * @param {E[]} laneEvents @param {T[]} cell @param {R[] | null} [routines]
 * @returns {LaneEntry<E, T, R>[]}
 */
function laneSequence(laneEvents, cell, routines) {
  const seq = /** @type {LaneEntry<E, T, R>[]} */ (laneEvents
    .map((ev) => ({ kind: 'event', ev, plannedOrder: eventLaneOrder(ev) })))
    .concat((routines || []).map((occ) => ({ kind: 'routine', occ, path: occ.routine.path, plannedOrder: occ.startMin })))
    .concat(cell.map((it) => ({ kind: 'task', it, path: it.path, plannedOrder: it.plannedOrder })));
  return seq.sort((a, b) => (a.plannedOrder - b.plannedOrder) || (LANE_KIND_RANK[a.kind] - LANE_KIND_RANK[b.kind]));
}

// 1.12.1: a Weekly Goal sits at the top of its half, above the routine,
// the events and the other tasks, in its own order. Pure.
/**
 * @template {{ kind: string, it?: { weeklyGoal?: boolean } }} S
 * @param {S[]} seq
 * @returns {S[]}
 */
function goalsFirst(seq) {
  const goal = (/** @type {S} */ e) => e.kind === 'task' && e.it && e.it.weeklyGoal === true;
  return [...seq.filter(goal), ...seq.filter((e) => !goal(e))];
}

// Minutes that `tz` is ahead of UTC at the given instant (cockpit types.js port).
/** @param {Date} date @param {string} tz */
function tzOffsetMinutes(date, tz) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  /** @type {Record<string, string>} */
  const parts = {};
  for (const p of dtf.formatToParts(date)) parts[p.type] = p.value;
  const asUtc = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour === '24' ? '0' : parts.hour), Number(parts.minute), Number(parts.second)
  );
  return Math.round((asUtc - date.getTime()) / 60000);
}

// The UTC instant of local wall-clock time (y,m,d,hh,mm,ss) in IANA zone tz.
// Two-pass offset probe: guess with the offset at the UTC-interpreted instant,
// then re-probe at the corrected instant (handles DST boundaries).
/** @param {number} y @param {number} m @param {number} d @param {number} hh @param {number} mm @param {number} ss @param {string} tz */
function zonedToUtc(y, m, d, hh, mm, ss, tz) {
  const guess = Date.UTC(y, m - 1, d, hh, mm, ss);
  let off = tzOffsetMinutes(new Date(guess), tz);
  let inst = guess - off * 60000;
  off = tzOffsetMinutes(new Date(inst), tz);
  return new Date(guess - off * 60000);
}

export {
  pad2, localDayStr, todayStr, msUntilNextDay, datedPageOn, datedPageOff, projectOpenFocusesAdd, KB_HOLD_MS,
  KB_HOLD_KEYS, keyboardAdriftFrom, plannerTabTitle, plannerTabPick, boardStateAfterRollover, mondayOf, addDays,
  weekDays, dayInWeek, dueBucketOf, fmtWeekLabel, setDisplayFormatSource, displayFormats, templatesFormats,
  resolveDisplayFormats, fmtWithMoment, compactDayText, fmtDayNum, fmtDayNumNear, fmtTimeHM, eventLaneOrder, LANE_KIND_RANK,
  laneSequence, goalsFirst, tzOffsetMinutes, zonedToUtc,
};
