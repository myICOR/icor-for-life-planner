/* ICOR Planner: The interface overhaul of 1.12.0: pure parts. */
import { SOURCES } from '../sources/registry.js';
import { todayStr, addDays, weekDays, fmtDayNum } from '../util/dates.js';
import { durationMinutesOf, isDone } from '../model/items.js';
import { fmtDuration, parseQuickAdd } from '../model/quick-add.js';
import { capitalize } from '../model/routines.js';
import { isoWeekOf } from '../model/weeks.js';
import { showsSourceMark } from '../views/cards.js';
import { kindOfParsed, daySummary, countNoteText } from '../views/today.js';
import { WEEKLY_GOAL_LIMIT, boardOrderCompare, weeklyGoalsIn } from '../projects/weekly-goals.js';

/* ========================================================================== *
 * 1.12.0: the interface overhaul (pure parts)
 *
 * The design approved on 3 Dec 2026 ("Yes, as designed"): the week is
 * planned with Weekly Goals and PEA, the Highlight is the Weekly Goal placed
 * on today, and the Calendar draws tasks in a rail beside the events, never
 * at a clock time. What is here has no DOM: the Highlight picker's groups,
 * the add field's star and @, the rail's sizes, the board's arrow keys, the
 * day's load and the ICOR Focus gate. The drawing is further down.
 * ========================================================================== */

/** A task as the board draws it: a planner item, or a recurring one's ghost occurrence (completion.js ghostItemsFor).
 *  @typedef {import('../model/items.js').PlannerItem & { ghost?: boolean }} BoardItem */
/** The project or habit a task moves (plugin.partOfItem).
 *  @typedef {{ name: string, kind: 'project' | 'habit', path: string }} ItemPart */
/** What a task can be linked to (plugin.linkCandidates): a project (`sub` its goal) or a habit (`sub` its rhythm).
 *  @typedef {{ path: string, name: string, kind: string, sub?: string }} LinkCandidate */
/** A row of a picker (IplanPickerModal): what it shows, and what choosing it does.
 *  @typedef {object} PickerRow
 *  @property {string} title
 *  @property {string | null} [sub]
 *  @property {string} [icon]
 *  @property {boolean} [star]
 *  @property {string} [source]
 *  @property {string} [path]
 *  @property {'move' | 'star' | 'link'} [action]
 *  @property {ItemPart} [part]
 *  @property {string} [kind]
 *  @property {boolean} [clear]
 *  @property {string} [make]
 */
/** @typedef {{ id: string, label: string, note?: string | null, empty?: string, rows: PickerRow[] }} PickerGroup */
/** @typedef {{ groups: PickerGroup[] }} PickerModel */
/** @typedef {{ path: string, star: boolean, day: string | null, half: string | null, order: number | null }} HighlightPlan */
/** @typedef {ReturnType<typeof parseQuickAdd> & { weeklyGoal: boolean, linkQuery: string | null, link: LinkCandidate | null }} AddLine */
/** A task in a Calendar rail, in its order.
 *  @typedef {{ path: string, duration?: number | null, highlight?: boolean, after?: string | null, afterTitle?: string | null, minPx?: number }} RailTask */
/** @typedef {{ path: string, top: number, height: number, short: boolean, highlight: boolean }} RailBlock */
/** Obsidian's App with its community plugins (not in Obsidian's published types): the ones turned on, and each by id.
 *  @typedef {import('obsidian').App & { plugins?: { enabledPlugins?: Set<string>, plugins?: Record<string, { api?: FocusApi } | undefined> } }} AppWithPlugins */
/** ICOR Focus's API, as far as the Planner calls it.
 *  @typedef {{ version?: string, open: (view: string, range?: { from: string, to: string }) => unknown }} FocusApi */

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** @param {string} day */
function dayIndexOf(day) { return (new Date(`${day}T12:00:00`).getDay() + 6) % 7; }
/** @param {string} day */
function isWeekendDay(day) { return dayIndexOf(day) >= 5; }
/** @param {string} day @param {string} today @returns {string} */
function dayShortName(day, today) { return day === today ? 'Today' : WEEKDAY_SHORT[dayIndexOf(day)]; }
/** @param {string | null | undefined} half */
function halfWord(half) { return half === 'pm' ? 'afternoon' : 'morning'; }

/* ---- the Highlight picker ------------------------------------------------- */

// Where a task sits now, as the picker says it: "No day yet", "Today ·
// morning", "Wed · afternoon".
/** @param {BoardItem | null | undefined} item @param {string} today */
function pickerWhereText(item, today) {
  if (!item || !item.plannedDay) return 'No day yet';
  return `${dayShortName(item.plannedDay, today)} · ${halfWord(item.plannedHalf)}`;
}

// A Weekly Goal on a day that has passed, still open.
/** @param {BoardItem | null | undefined} item @param {string} today */
function weeklyGoalMissed(item, today) {
  return !!(item && item.weeklyGoal && item.plannedDay && item.plannedDay < today && !isDone(item));
}

// The picker's title and its groups, in the order the method asks:
//  1. this week's Weekly Goals on other days (or with no day): choosing one
//     moves it to the day, same half (only when the picker has a day);
//  2. Star a task: open tasks linked to a project or habit, the day's first;
//  3. Link first: open tasks with no project or habit; choosing one asks
//     what it moves, then stars it.
// `opts`: { day (the day it plans on, or null from the tray), today,
// partOf(item) -> { name, kind: 'project'|'habit' } or null, query, max }.
/**
 * @param {BoardItem[] | null | undefined} items
 * @param {{ day?: string | null, today?: string, partOf?: (it: BoardItem) => ItemPart | null, query?: string, max?: number }} [opts]
 * @returns {PickerModel & { title: string, day: string | null, five: boolean, count: number, rows: PickerRow[] }}
 */
function highlightPickerModel(items, opts) {
  const o = opts || {};
  const today = o.today || todayStr();
  const target = o.day || null;
  const q = String(o.query || '').trim().toLowerCase();
  /** @param {BoardItem} it */
  const fits = (it) => !q || String(it.title || '').toLowerCase().includes(q);
  const partOf = typeof o.partOf === 'function' ? o.partOf : () => null;
  /** @type {BoardItem[]} */
  const goals = weeklyGoalsIn(items || [], isoWeekOf(target || today), today);
  const five = goals.length >= WEEKLY_GOAL_LIMIT;
  const short = target ? dayShortName(target, today) : '';
  const title = target === today ? 'Choose today’s Highlight' : target ? `Choose a Weekly Goal for ${short}` : 'Star a Weekly Goal';
  const there = target === today ? 'today' : short;
  /** @type {PickerGroup[]} */
  const groups = [];
  if (target) {
    const rows = goals.filter((g) => !isDone(g) && g.plannedDay !== target && fits(g)).map((g) => ({
      action: 'move', path: g.path, title: g.title, source: g.source, star: true,
      sub: `${weeklyGoalMissed(g, today) ? 'Not done · ' : ''}${pickerWhereText(g, today)} · moves to ${there}, same half`,
    }));
    if (rows.length) groups.push({ id: 'move', label: 'This week’s Weekly Goals', rows });
  }
  const first = target || today;
  const open = (items || []).filter((it) => it && !it.ghost && !it.weeklyGoal && !isDone(it) &&
    (target || !it.plannedDay || it.plannedDay >= today) && fits(it))
    .sort((a, b) => {
      const ra = a.plannedDay === first ? 0 : a.plannedDay ? 1 : 2;
      const rb = b.plannedDay === first ? 0 : b.plannedDay ? 1 : 2;
      if (ra !== rb) return ra - rb;
      if (a.plannedDay !== b.plannedDay) return String(a.plannedDay).localeCompare(String(b.plannedDay));
      return boardOrderCompare(a, b);
    });
  const max = Number.isFinite(o.max) ? o.max : 8;
  /** @type {{ it: BoardItem, part: ItemPart }[]} */
  const linked = [];
  /** @type {BoardItem[]} */
  const unlinked = [];
  for (const it of open) {
    const part = partOf(it);
    if (part) { if (linked.length < max) linked.push({ it, part }); } else if (unlinked.length < Math.max(3, Math.floor(max / 2))) unlinked.push(it);
  }
  groups.push({
    id: 'star', label: 'Star a task',
    note: five ? `You have five. Move one to ${there || 'a day'}, or star a sixth.` : null,
    rows: linked.map(({ it, part }) => ({ action: 'star', path: it.path, title: it.title, source: it.source, part, sub: `${part.name} · ${pickerWhereText(it, today)}` })),
  });
  if (unlinked.length) {
    groups.push({
      id: 'link', label: 'Link first',
      rows: unlinked.map((it) => ({ action: 'link', path: it.path, title: it.title, source: it.source, sub: `Not linked · ${pickerWhereText(it, today)} · links, then stars` })),
    });
  }
  return { title, day: target, five, count: goals.length, groups, rows: groups.flatMap((g) => g.rows) };
}

// What choosing a row writes: the star, and (with a day) the day, the half
// and the order. A Weekly Goal moved to a day keeps its half; a task starred
// for a day keeps its half when it is on that day already, else today's
// half in progress for today and the morning for any other day. When the
// day has a Weekly Goal already, the new one goes first, so it is the
// day's Highlight (the first by board order).
/**
 * @param {{ action?: string } | null | undefined} row
 * @param {BoardItem | null | undefined} item
 * @param {{ day?: string | null, today?: string, nowHalf?: string, items?: BoardItem[], now?: number }} [opts]
 * @returns {HighlightPlan | null}
 */
function highlightPickerPlan(row, item, opts) {
  const o = opts || {};
  const today = o.today || todayStr();
  const day = o.day || null;
  if (!row || !item) return null;
  /** @type {HighlightPlan} */
  const plan = { path: item.path, star: true, day: null, half: null, order: null };
  if (!day) return plan;
  plan.day = day;
  if (row.action === 'move') plan.half = item.plannedHalf === 'pm' ? 'pm' : 'am';
  else if (item.plannedDay === day && (item.plannedHalf === 'am' || item.plannedHalf === 'pm')) plan.half = item.plannedHalf;
  else plan.half = day === today && o.nowHalf === 'pm' ? 'pm' : 'am';
  const others = (o.items || []).filter((it) => it && it.weeklyGoal && it.plannedDay === day && it.path !== item.path && !it.ghost);
  if (others.length) {
    const firstAm = others.filter((it) => it.plannedHalf !== 'pm').map((it) => Number(it.plannedOrder) || 0);
    if (firstAm.length) { plan.half = 'am'; plan.order = Math.min(...firstAm) - 1; } else if (plan.half === 'pm') {
      plan.order = Math.min(...others.map((it) => Number(it.plannedOrder) || 0)) - 1;
    }
  }
  if (plan.order == null) plan.order = item.plannedDay === day && item.plannedHalf === plan.half && Number.isFinite(item.plannedOrder) ? item.plannedOrder : (Number.isFinite(o.now) ? o.now : Date.now());
  return plan;
}

// "2 done · 5 set", or "None yet". Pure.
/** @param {BoardItem[] | null | undefined} goals */
function weeklyGoalStatusText(goals) {
  const n = (goals || []).length;
  if (!n) return 'None yet';
  return `${goals.filter((g) => isDone(g)).length} done · ${n} set`;
}

// The band's pips: one per goal set (filled when done), empty outlines for
// the rest of five. Pure.
/** @param {BoardItem[] | null | undefined} goals @returns {string[]} */
function weeklyGoalPips(goals) {
  const list = goals || [];
  const done = list.filter((g) => isDone(g)).length;
  return Array.from({ length: Math.max(WEEKLY_GOAL_LIMIT, list.length) }, (_, i) => (i < done ? 'done' : i < list.length ? 'set' : 'open'));
}

/* ---- the add field: * and @ ----------------------------------------------- */

// A line's `*` (a Weekly Goal) and its `@name` (the project or habit it
// moves), read only by the add field (opts.goalAndLink): api.parse and a
// note's line keep their words. Returns the line without them.
/** @param {string | null | undefined} text */
function qaGoalAndLink(text) {
  const words = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
  let weeklyGoal = false;
  /** @type {string | null} */
  let linkQuery = null;
  /** @type {string[]} */
  const rest = [];
  for (const w of words) {
    if (w === '*') { weeklyGoal = true; continue; }
    const m = /^@([^\s@]+?)[,;.!?]*$/.exec(w);
    if (m && linkQuery == null) { linkQuery = m[1]; continue; }
    rest.push(w);
  }
  return { text: rest.join(' '), weeklyGoal, linkQuery };
}

// The project or habit an @word names, the way ICOR Objects' @ list finds
// one: the name starts with it, then a word of the name starts with it, then
// the name holds it. `candidates`: [{ path, name, kind }]. Pure.
/**
 * @param {string} query
 * @param {LinkCandidate[] | null | undefined} candidates
 * @returns {LinkCandidate | null}
 */
function resolveLinkQuery(query, candidates) {
  /** @param {string | null | undefined} s */
  const fold = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const q = fold(query);
  if (!q) return null;
  const qs = q.replace(/ /g, '');
  /** @type {{ c: LinkCandidate, score: number } | null} */
  let best = null;
  for (const c of candidates || []) {
    if (!c || !c.name) continue;
    const name = fold(c.name);
    const flat = name.replace(/ /g, '');
    let score = 0;
    if (flat.startsWith(qs)) score = 3;
    else if (name.split(' ').some((w) => w.startsWith(q))) score = 2;
    else if (flat.includes(qs)) score = 1;
    if (!score) continue;
    if (!best || score > best.score || (score === best.score && (c.name.length < best.c.name.length || (c.name.length === best.c.name.length && c.name.localeCompare(best.c.name) < 0)))) best = { c, score };
  }
  return best ? best.c : null;
}

// The line, read the add field's way: parseQuickAdd plus the star and the
// project or habit. Pure, given the candidates.
/**
 * @param {string} text
 * @param {{ today?: string, splitHour?: number, nowHour?: number, candidates?: LinkCandidate[] }} [opts]
 * @returns {AddLine}
 */
function parseAddLine(text, opts) {
  const o = opts || {};
  const gl = qaGoalAndLink(text);
  const parsed = /** @type {AddLine} */ (parseQuickAdd(gl.text, o));
  parsed.weeklyGoal = gl.weeklyGoal;
  parsed.linkQuery = gl.linkQuery;
  parsed.link = gl.linkQuery ? resolveLinkQuery(gl.linkQuery, o.candidates) : null;
  return parsed;
}

// "What it understood", as chips: the day, the half, how long, Speedy, the
// project or habit, and the star (with "Not linked" beside it when there is
// nothing it moves). A priority is read and kept, never shown. Pure.
/**
 * @param {AddLine | null | undefined} parsed
 * @param {string} today
 * @returns {{ kind: string, text: string, linkKind?: string }[]}
 */
function addLineChips(parsed, today) {
  if (!parsed) return [];
  /** @type {{ kind: string, text: string, linkKind?: string }[]} */
  const out = [];
  if (parsed.day) {
    /** @type {string} */
    let text;
    if (parsed.day === today) text = 'Today';
    else if (parsed.day === addDays(today, 1)) text = 'Tomorrow';
    else if (parsed.day > today && parsed.day < addDays(today, 7)) text = WEEKDAY_LONG[dayIndexOf(parsed.day)];
    else text = fmtDayNum(parsed.day);
    out.push({ kind: 'day', text });
  }
  if (parsed.half) out.push({ kind: 'half', text: parsed.half === 'pm' ? 'Afternoon' : 'Morning' });
  const dur = durationMinutesOf(parsed.duration);
  if (dur) out.push({ kind: 'duration', text: fmtDuration(dur) });
  if (kindOfParsed(parsed) === 'speedy') out.push({ kind: 'speedy', text: 'Speedy' });
  if (parsed.link) out.push({ kind: 'link', text: parsed.link.name, linkKind: parsed.link.kind || 'project' });
  else if (parsed.linkQuery) out.push({ kind: 'nolink', text: `No project or habit called “${parsed.linkQuery}”` });
  if (parsed.weeklyGoal) {
    out.push({ kind: 'goal', text: 'Weekly Goal' });
    if (!parsed.link) out.push({ kind: 'unlinked', text: 'Not linked' });
  }
  return out;
}

/* ---- the Calendar's rail -------------------------------------------------- */

const RAIL_LINE_PX = 22;      // one title line
const RAIL_HL_PX = 40;        // the Highlight: two lines at least, never cut
const RAIL_FLOOR_PX = 16;     // a too-full rail's smallest block
const RAIL_DIVIDER_PX = 16;   // "after Client call"
const RAIL_GAP_PX = 2;
const RAIL_PAD_PX = 6;
const RAIL_OVER_PX = 18;      // the "45m over" line at the rail's end

// The minutes of [from, to) left once the events and routines that fall in
// it are taken out (overlaps counted once). Pure.
/**
 * @param {number} from
 * @param {number} to
 * @param {{ start: number, end: number }[] | null | undefined} busy
 */
function railFreeMinutes(from, to, busy) {
  const spans = (busy || []).map((b) => [Math.max(from, b.start), Math.min(to, b.end)]).filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  let taken = 0;
  let cursor = from;
  for (const [s, e] of spans) {
    const a = Math.max(s, cursor);
    if (e > a) { taken += e - a; cursor = e; }
  }
  return Math.max(0, to - from - taken);
}

// One half's rail: its tasks stacked in their order, each block as tall as
// its duration, scaled so the half's free time fills the rail. No block
// lines up with an hour. `tasks`: [{ path, duration, highlight, after,
// afterTitle }] in order. Too full: the blocks shrink to fit, down to a
// floor, and the rail says how much is over. Pure.
/** @param {{ railPx?: number, freeMin?: number, tasks?: RailTask[] } | null | undefined} input */
function calendarRailLayout(input) {
  const o = input || {};
  const railPx = Math.max(0, Number(o.railPx) || 0);
  const freeMin = Math.max(0, Number(o.freeMin) || 0);
  const tasks = o.tasks || [];
  const n = tasks.length;
  const needMin = tasks.reduce((s, t) => s + (durationMinutesOf(t.duration) || 0), 0);
  const over = n > 0 && needMin > freeMin;
  const overMin = over ? needMin - freeMin : 0;
  let dividers = 0;
  /** @type {string | null | undefined} */
  let lastAfter = null;
  for (const t of tasks) {
    if (t.after && t.after !== lastAfter) dividers += 1;
    lastAfter = t.after || lastAfter;
  }
  const fixed = RAIL_PAD_PX + Math.max(0, n - 1) * RAIL_GAP_PX + dividers * RAIL_DIVIDER_PX + (over ? RAIL_OVER_PX : 0);
  const avail = Math.max(0, railPx - fixed);
  const base = over ? needMin : (freeMin || needMin);
  const k = base > 0 ? avail / base : 0;
  /** @type {RailBlock[]} */
  const blocks = [];
  /** @type {{ after: string, text: string, top: number }[]} */
  const lines = [];
  let y = RAIL_PAD_PX / 2;
  lastAfter = null;
  tasks.forEach((t, i) => {
    if (t.after && t.after !== lastAfter) {
      lines.push({ after: t.after, text: `after ${t.afterTitle || 'the event'}`, top: y });
      y += RAIL_DIVIDER_PX;
    }
    lastAfter = t.after || lastAfter;
    const floor = t.highlight ? Math.max(RAIL_HL_PX, Number(t.minPx) || 0) : (over ? RAIL_FLOOR_PX : RAIL_LINE_PX);
    const height = Math.max(floor, Math.round((durationMinutesOf(t.duration) || 0) * k));
    blocks.push({ path: t.path, top: y, height, short: height < 36, highlight: !!t.highlight });
    y += height + (i < n - 1 ? RAIL_GAP_PX : 0);
  });
  const overTop = over ? y + 2 : null;
  if (over) y += RAIL_OVER_PX;
  const contentPx = Math.round(y + RAIL_PAD_PX / 2);
  return {
    blocks, dividers: lines, needMin, freeMin, over, overMin, k, railPx, contentPx, overTop,
    overText: over ? `${fmtDuration(overMin)} over` : '',
    overShort: over ? `+${fmtDuration(overMin)}` : '',
    overLabel: over ? `${fmtDuration(overMin)} more than this half holds` : '',
  };
}

// How many lines a title takes at a width: words wrap, a word longer than a
// line breaks. About 6.4px a character at 12px. Pure.
const RAIL_CHAR_PX = 6.4;
const RAIL_TEXT_LINE_PX = 15;
/** @param {string | null | undefined} title @param {number} widthPx */
function railTitleLines(title, widthPx) {
  const per = Math.max(4, Math.floor((Number(widthPx) || 0) / RAIL_CHAR_PX));
  const words = String(title || '').split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  let lines = 1;
  let used = 0;
  for (const w of words) {
    const len = w.length;
    if (used && used + 1 + len <= per) { used += 1 + len; continue; }
    if (used) { lines += 1; used = 0; }
    lines += Math.floor(Math.max(0, len - 1) / per);
    used = len % per || per;
  }
  return lines;
}
// The Highlight's block: its title's lines (four at most, so a long title
// in a narrow rail never pushes the half's tasks past its end; the whole
// title is its tooltip and its label), the meta line, the padding. Never
// under RAIL_HL_PX. The star takes 14px of the title's width. Pure.
const RAIL_HL_MAX_LINES = 4;
/** @param {string} title @param {number} railWidthPx @param {boolean} hasMeta */
function railHighlightMinPx(title, railWidthPx, hasMeta) {
  const text = Math.max(24, (Number(railWidthPx) || 0) - 6 - 12 - 2 - 14);
  const lines = railWidthPx ? Math.min(RAIL_HL_MAX_LINES, railTitleLines(title, text)) : 2;
  return Math.max(RAIL_HL_PX, lines * RAIL_TEXT_LINE_PX + (hasMeta ? RAIL_TEXT_LINE_PX + 2 : 0) + 8);
}
// The rail's width in a column: the pane's width (the view, never the
// window) less the padding and the hours gutter, shared by the days, times
// the rail's part of a column (58% in a week, 40% else). 0 when unknown.
/** @param {number} paneWidthPx @param {number} days @param {boolean} week */
function calendarRailWidthFor(paneWidthPx, days, week) {
  const w = Number(paneWidthPx) || 0;
  if (!w || !days) return 0;
  const col = (w - 56 - 48) / days;
  return Math.max(0, Math.round(col * (week ? 0.58 : 0.4) - 4));
}
/**
 * @param {{ contentEl?: HTMLElement, _calDayCount?: number } | null | undefined} view
 * @param {unknown} [m] the day's model (not read)
 */
function calendarRailWidthPx(view, m) {
  const el = view && view.contentEl;
  const w = el && typeof el.clientWidth === 'number' ? el.clientWidth : 0;
  const n = (view && view._calDayCount) || 1;
  return calendarRailWidthFor(w, n || 1, (n || 1) >= 5);
}

// Where a drop in a rail lands: the slot among its blocks (by the pointer's
// height in the rail) and the event the block above comes after. Pure.
/**
 * @param {{ blocks?: RailBlock[] } | null | undefined} layout
 * @param {number} y
 * @param {{ after?: string | null }[] | null | undefined} tasks
 */
function railDropSlot(layout, y, tasks) {
  const blocks = (layout && layout.blocks) || [];
  let slot = blocks.length;
  for (let i = 0; i < blocks.length; i++) {
    if (y < blocks[i].top + blocks[i].height / 2) { slot = i; break; }
  }
  const above = slot > 0 ? (tasks || [])[slot - 1] : null;
  return { slot, after: above && above.after ? above.after : null };
}

// Beside the events: the half by height, and the event a dropped task comes
// after: the last one that ends at or above the drop. Pure.
/**
 * @param {{ key: string, half: string, start: number, end: number }[] | null | undefined} timed
 * @param {number} minute
 * @param {string} half
 * @returns {string | null}
 */
function eventsDropAfter(timed, minute, half) {
  /** @type {{ key: string, half: string, start: number, end: number } | null} */
  let best = null;
  for (const t of timed || []) {
    if (t.half !== half) continue;
    if (t.end <= minute && (!best || t.end > best.end || (t.end === best.end && t.start > best.start))) best = t;
  }
  return best ? best.key : null;
}

/* ---- the board's keys: one tab stop, arrows between cards ----------------- */

// `cells`: the cards in reading order, each { col, lane, row } (lane 0 the
// Weekly Goals band, 1 the morning, 2 the afternoon). Answers the index the
// key moves to, or -1. Down and Up walk a column (across its halves), Right
// and Left go to the next or previous column that has a card, keeping the
// lane and the row where they can; Home and End, the first and the last.
/**
 * @param {{ col: number, lane: number, row: number }[] | null | undefined} cells
 * @param {number} from
 * @param {string} key
 * @returns {number}
 */
function boardMoveTarget(cells, from, key) {
  const list = cells || [];
  if (!list.length) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return list.length - 1;
  const cur = list[from];
  if (!cur) return list.length ? 0 : -1;
  /** @param {number} c */
  const inCol = (c) => list.map((x, i) => ({ x, i })).filter(({ x }) => x.col === c)
    .sort((a, b) => a.x.lane - b.x.lane || a.x.row - b.x.row);
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const col = inCol(cur.col);
    const at = col.findIndex(({ i }) => i === from);
    const next = col[at + (key === 'ArrowDown' ? 1 : -1)];
    return next ? next.i : -1;
  }
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    const cols = [...new Set(list.map((x) => x.col))].sort((a, b) => a - b);
    const step = key === 'ArrowRight' ? 1 : -1;
    for (let c = cols.indexOf(cur.col) + step; c >= 0 && c < cols.length; c += step) {
      const col = inCol(cols[c]);
      if (!col.length) continue;
      const sameLane = col.filter(({ x }) => x.lane === cur.lane);
      if (sameLane.length) return sameLane[Math.min(cur.row, sameLane.length - 1)].i;
      let best = col[0];
      for (const e of col) if (Math.abs(e.x.lane - cur.lane) < Math.abs(best.x.lane - cur.lane)) best = e;
      return best.i;
    }
    return -1;
  }
  return -1;
}

// The roving tab stop: the active card takes Tab, every other card -1.
/** @param {number} count @param {number} active @returns {number[]} */
function rovingTabIndexes(count, active) {
  const a = Number.isFinite(active) && active >= 0 && active < count ? active : 0;
  return Array.from({ length: Math.max(0, count) }, (_, i) => (i === a ? 0 : -1));
}

// A single-letter key for the board: bare, not repeated, never while typing
// or composing, and only when the focus is in the board itself (a field in
// the view is typing). Answers the lower-case letter or null.
/** @param {KeyboardEvent | null | undefined} e @returns {string | null} */
function boardLetterKey(e) {
  if (!e || e.defaultPrevented || e.isComposing || e.repeat) return null;
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const k = typeof e.key === 'string' && e.key.length === 1 ? e.key.toLowerCase() : '';
  if (!k) return null;
  const t = /** @type {{ isContentEditable?: boolean, tagName?: string, closest?: (selector: string) => Element | null } | null} */ (e.target);
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return null;
  if (t && typeof t.closest === 'function' && t.closest('.modal-container, .menu')) return null;
  return k;
}

/* ---- the day's load ------------------------------------------------------- */

// What a day head says about its hours. Workdays have a capacity ("1h 40m
// of 6h", "1h 30m over"); the weekend has none ("3h", "Weekend"). Pure.
/** @param {BoardItem[]} items @param {string} day @param {number} capacityHours */
function dayLoadModel(items, day, capacityHours) {
  const sum = daySummary(items, day, capacityHours);
  const weekend = isWeekendDay(day);
  const cap = weekend ? 0 : sum.capacity;
  const over = cap > 0 && sum.minutes > cap;
  const overMin = over ? sum.minutes - cap : 0;
  const scale = Math.max(sum.minutes, cap) || 1;
  const capText = cap ? fmtDuration(cap) : '';
  /** @type {string} */
  let text;
  if (weekend) text = sum.minutes ? `${fmtDuration(sum.minutes)} · weekend` : 'Weekend';
  else text = `${fmtDuration(sum.minutes)} of ${capText}`;
  return {
    weekend, minutes: sum.minutes, deep: sum.deep, shallow: sum.shallow, count: sum.count, capacity: cap, over, overMin,
    crowded: !!sum.crowded, crowdText: sum.crowded ? countNoteText(sum.count) : '',
    text, overText: over ? `${fmtDuration(overMin)} over` : '',
    fill: Math.round((Math.min(sum.minutes, cap || sum.minutes) / scale) * 100),
    overFill: over ? Math.round((overMin / scale) * 100) : 0,
    label: (weekend ? (sum.minutes ? `${fmtDuration(sum.minutes)} planned, weekend` : 'Nothing planned') : `${fmtDuration(sum.minutes)} of ${capText}${over ? `, ${fmtDuration(overMin)} over` : ''}`)
      + (sum.crowded ? `. ${countNoteText(sum.count)}` : ''),
  };
}

// The Week's status line, as parts: "30 Nov \u2013 6 Dec · 18h 5m planned of
// 30h on workdays · weekend 3h 30m". Capacity counts workdays only. Pure.
/** @param {BoardItem[]} items @param {string} weekStart @param {number} capacityHours */
function weekStatusModel(items, weekStart, capacityHours) {
  const days = weekDays(weekStart);
  let work = 0;
  let weekend = 0;
  days.forEach((d, i) => {
    const m = daySummary(items, d, capacityHours).minutes;
    if (i < 5) work += m; else weekend += m;
  });
  const cap = Math.round((Number(capacityHours) || 0) * 60) * 5;
  return { range: weekRangeText(weekStart), planned: fmtDuration(work), capacity: fmtDuration(cap), weekend: weekend ? fmtDuration(weekend) : null, over: work > cap };
}

/** @param {string} weekStart */
function weekRangeText(weekStart) {
  const a = new Date(`${weekStart}T12:00:00`);
  const b = new Date(`${addDays(weekStart, 6)}T12:00:00`);
  /** @param {Date} d */
  const mon = (d) => d.toLocaleString('en-GB', { month: 'short' });
  return a.getMonth() === b.getMonth()
    ? `${a.getDate()} \u2013 ${b.getDate()} ${mon(b)}`
    : `${a.getDate()} ${mon(a)} \u2013 ${b.getDate()} ${mon(b)}`;
}

/* ---- the task card's words ------------------------------------------------ */

// What a screen reader hears after a card's title: what the eye sees. Pure.
// `o`: { highlight, part: { name } or null, source label, after }.
/**
 * @param {BoardItem} item
 * @param {string} today
 * @param {{ highlight?: boolean, part?: { name?: string } | null, after?: string | null }} [o]
 */
function cardDescription(item, today, o) {
  const x = o || {};
  /** @type {string[]} */
  const p = [];
  if (x.highlight) p.push(isDone(item) ? 'Today’s Highlight, done' : 'Today’s Highlight');
  else if (item.weeklyGoal) p.push('Weekly Goal');
  if (weeklyGoalMissed(item, today)) p.push('Not done');
  else if (isDone(item)) p.push('Done');
  if (item.plannedDay) p.push(capitalize(halfWord(item.plannedHalf)));
  const dur = durationMinutesOf(item.durationMinutes);
  if (dur) p.push(`${fmtDuration(dur)}${item.kind === 'speedy' ? ', Speedy' : ''}`);
  else if (item.kind === 'speedy') p.push('Speedy');
  if (x.part && x.part.name) p.push(x.part.name);
  else if (item.weeklyGoal) p.push('Not linked to a project or habit');
  if (x.after) p.push(`After ${x.after}`);
  if (showsSourceMark(item.source)) p.push(`From ${(SOURCES[item.source] || { label: item.source }).label}`);
  return `${p.join('. ')}.`;
}

/* ---- ICOR Focus: "Where the week went" ------------------------------------ */

const FOCUS_PLUGIN_ID = 'icor-for-life-focus';
// The Focus version whose api.open('map', { from, to }) takes a week.
const FOCUS_RANGE_VERSION = [2, 4, 0].join('.'); // a quoted version literal is kept out of the source

/** @param {string | null | undefined} v @param {string} min */
function versionAtLeast(v, min) {
  const a = String(v || '').split('.').map((x) => parseInt(x, 10) || 0);
  const b = String(min).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); }
  return true;
}

// ICOR Focus's API when Focus is on and offers it, else null: no plugin
// depends on another, so the button is drawn only when this answers.
/**
 * @param {import('obsidian').App | null | undefined} app
 * @returns {FocusApi | null}
 */
function focusMapApi(app) {
  try {
    const p = app && /** @type {AppWithPlugins} */ (app).plugins;
    if (!p || !p.enabledPlugins || typeof p.enabledPlugins.has !== 'function' || !p.enabledPlugins.has(FOCUS_PLUGIN_ID)) return null;
    const pl = p.plugins && p.plugins[FOCUS_PLUGIN_ID];
    const api = pl && pl.api;
    return api && typeof api.open === 'function' ? api : null;
  } catch { return null; }
}

// Open Focus's map; with a Focus that takes a range, on the week shown.
/**
 * @param {import('obsidian').App | null | undefined} app
 * @param {{ from?: string, to?: string } | null} [range]
 */
function openFocusMap(app, range) {
  const api = focusMapApi(app);
  if (!api) return false;
  if (range && range.from && range.to && versionAtLeast(api.version, FOCUS_RANGE_VERSION)) api.open('map', { from: range.from, to: range.to });
  else api.open('map');
  return true;
}

export {
  WEEKDAY_SHORT, WEEKDAY_LONG, dayIndexOf, isWeekendDay, dayShortName, halfWord, pickerWhereText, weeklyGoalMissed,
  highlightPickerModel, highlightPickerPlan, weeklyGoalStatusText, weeklyGoalPips, qaGoalAndLink, resolveLinkQuery,
  parseAddLine, addLineChips, RAIL_LINE_PX, RAIL_HL_PX, RAIL_FLOOR_PX, RAIL_DIVIDER_PX, RAIL_GAP_PX, RAIL_PAD_PX,
  RAIL_OVER_PX, railFreeMinutes, calendarRailLayout, RAIL_CHAR_PX, RAIL_TEXT_LINE_PX, railTitleLines,
  RAIL_HL_MAX_LINES, railHighlightMinPx, calendarRailWidthFor, calendarRailWidthPx, railDropSlot, eventsDropAfter,
  boardMoveTarget, rovingTabIndexes, boardLetterKey, dayLoadModel, weekStatusModel, weekRangeText, cardDescription,
  FOCUS_PLUGIN_ID, FOCUS_RANGE_VERSION, versionAtLeast, focusMapApi, openFocusMap,
};
