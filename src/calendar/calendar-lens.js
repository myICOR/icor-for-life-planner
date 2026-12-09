/* ICOR Planner: The Calendar lens. */
import { Notice, TFile, setIcon, Menu, Platform } from '../obsidian.js';
import { feedUrl, DAY_NAMES } from '../core/secrets.js';
import { todayStr, mondayOf, addDays, fmtWeekLabel, fmtDayNum, fmtTimeHM, eventLaneOrder } from '../util/dates.js';
import { hmToMin, todayLongText, fmtDayLabelShown } from '../util/text.js';
import { hashStr, icsEventsForWeek, clampSwatch, calendarFeedFor } from '../sources/ics.js';
import { durationMinutesOf, isDone, setLocalDone } from '../model/items.js';
import { fmtDuration, visibleWeekDays, dayCapacityHoursOf } from '../model/quick-add.js';
import { capitalize, normalizeHM, routineCardState, routineTimeLabel } from '../model/routines.js';
import { isoWeekOf } from '../model/weeks.js';
import {
  showsSourceMark, taskBadgeKind, typeBadgeEl, sourceMarkEl, cardMenuKey, showCardMenu,
} from '../views/cards.js';
import { googleCalendarEventUrl, EventDetailModal } from '../views/modals.js';
import { plannerSeg, renderPlannerMasthead, PlannerBoardView } from '../views/board.js';
import { weeklyGoalsIn, highlightGoalOn } from '../projects/weekly-goals.js';
import { QuickAddModal } from '../views/quick-add-modals.js';
import {
  WEEKDAY_SHORT, WEEKDAY_LONG, dayIndexOf, halfWord, railFreeMinutes, calendarRailLayout, railHighlightMinPx,
  calendarRailWidthPx, railDropSlot, eventsDropAfter, dayLoadModel, weekRangeText,
} from '../interface/parts.js';
import { VIEW_HELP } from '../interface/draw.js';
import { plannerItems } from '../model/vault-index.js';

/** @typedef {import('../plugin.js').IcorPlannerPlugin} IcorPlannerPlugin */
/** @typedef {import('../views/board.js').PlannerBoardView} BoardView The board view; the lens's state lives on it. */
/** @typedef {import('../sources/ics.js').CalendarEvent} CalendarEvent */
/** @typedef {import('../model/completion.js').BoardItem} BoardItem */
/** @typedef {import('../model/routines.js').RoutineOccurrence} RoutineOccurrence */
/** @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {'am' | 'pm'} Half */
/** @typedef {'planner' | 'calendar'} LensName */
/** @typedef {{ range: string, start: string }} CalLensState The Calendar lens's place: its range ('day', '3', 'week') and first day. */
/** @typedef {{ mode: string, day: string, weekStart: string }} PlannerLensState The Planner lens's place. */
/** @typedef {{ to: LensName, key: string, snapshot: CalLensState | PlannerLensState }} LensBack Where V goes back to. */
/** @typedef {{ lens?: string, planner: PlannerLensState, cal: CalLensState, back?: LensBack | null }} LensSwitchInput */
/** @typedef {{ lens: LensName, planner: PlannerLensState, cal: CalLensState, back: LensBack }} LensSwitchResult */
/** @typedef {{ attr: string, value: string }} LensSelection The card the switch keeps selected: an attribute and its value. */
/**
 * @typedef {object} CalendarRoutineBlock A routine at its own clock time in the hours.
 * @property {'routine'} kind
 * @property {string} key
 * @property {string} path
 * @property {string} title
 * @property {number} start minutes since midnight
 * @property {number} end
 * @property {Half} half
 * @property {boolean} done
 * @property {RoutineOccurrence} occ
 * @property {number} top where its box starts (set once the day's model is made)
 * @property {number} height
 */
/**
 * @typedef {object} CalendarGapItem A task in a gap of the day: never a clock time, only where its box falls.
 * @property {'task'} kind
 * @property {string} path
 * @property {string} title
 * @property {number} order
 * @property {number} duration minutes, 0 when not set
 * @property {boolean} done
 * @property {BoardItem} item
 * @property {number} top
 * @property {number} height
 */
/**
 * @typedef {object} CalendarGap One gap of a half, cut by the events, with the tasks that share it.
 * @property {string} id
 * @property {string} day
 * @property {Half} half
 * @property {number} index
 * @property {number} start
 * @property {number} end
 * @property {string | null} after the key of the event it follows, or null at the start of the half
 * @property {CalendarGapItem[]} items
 * @property {number} free
 * @property {number} share
 * @property {number} need
 * @property {boolean} squeezed
 * @property {boolean} over
 */
/** @typedef {{ start: number, end: number, after: string | null }} CalendarGapSpan */
/** @typedef {ReturnType<typeof calendarTimedEvents>[number]} CalendarTimed One timed event of a day, in minutes. */
/** @typedef {ReturnType<typeof calendarDayModel>} CalendarDayModel A day as the Calendar draws it. */
/** @typedef {{ day: string, settings: Partial<PlannerSettings> | null | undefined, events: ReadonlyArray<CalendarEvent> | null | undefined, items: ReadonlyArray<BoardItem> | null | undefined, routines: ReadonlyArray<RoutineOccurrence> | null | undefined }} CalendarDayInput */
/** @typedef {{ sig: string, model: CalendarDayModel }} CalendarCacheEntry */
/** @typedef {{ plannedDay: string, plannedHalf: Half, plannedOrder: number, plannedAfter: string | null, at: number }} CalendarPatch A drop drawn before its write lands. */
/** @typedef {import('../interface/parts.js').RailTask & { duration: number, highlight: boolean, after: string | null, afterTitle: string, gap: CalendarGap, x: CalendarGapItem }} CalendarRailTask */
/** @typedef {{ layout: ReturnType<typeof calendarRailLayout>, tasks: CalendarRailTask[], half: Half, day: string }} CalendarRailInfo */
/** @typedef {HTMLElement & { _iplan?: CalendarRailInfo }} CalendarRailEl A rail, with what a drop on it reads. */
/** @typedef {ReturnType<typeof calendarPlanBefore>} CalendarPlanBefore A task's plan before a step. */
/** @typedef {CalendarPlanBefore & { weekly_goal?: boolean, linked_note?: string | null, done_local?: boolean }} CalendarUndoBefore What undo puts back: the plan, and the star, the link and done when the step changed them (undoSnapshotOf). */
/** @typedef {HTMLElement & { startViewTransition?: (update: () => void) => ViewTransition }} ViewTransitionHost An element with an element-scoped view transition. */
/** @typedef {{ day: string | null, model: CalendarDayModel, gap: CalendarGap, slot: number | undefined, half: Half }} CalendarDropSpot */

/* ========================================================================== *
 * The Calendar lens (1.11.0)
 *
 * The same days as the Planner, drawn in hours. Calendar events are the
 * anchors: they have clock times and are never moved here. Tasks never get a
 * clock time. A task keeps what it always had (its day, its half of the day
 * and its order in that half) plus, after a drop here, the event it comes
 * after (planned_after, an event key). The day model below turns that into
 * boxes:
 *
 *   - each half of the working day (morning: day start to the split, or to
 *     lunch; afternoon: the split, or the end of lunch, to the day's end) is
 *     cut by its timed events into gaps. Overlapping events leave no gap: a
 *     gap starts at the latest end so far;
 *   - a task sits in the gap after the event it comes after; with no event
 *     named (or the event gone, or moved to another day) the event before it
 *     in the half's order is its anchor, and with none, the start of the half;
 *   - a routine sits in the gap its start time falls in;
 *   - the items of a gap share it equally, in their order. Under 15 minutes
 *     each, the gap is squeezed ("no time left here"); when the items'
 *     durations add up to more than the gap, it is over.
 *
 * Pure functions first (tested headless), then the lens, then the switch.
 * Every name here starts with calendar or lens; the board is touched only at
 * a few hook points (render, getState and setState, onOpen, the masthead,
 * the lanes' order and the event chips' key).
 * ========================================================================== */

const CAL_PX_PER_HOUR = 52;
const CAL_PX_PER_MIN = CAL_PX_PER_HOUR / 60;
const CAL_OPEN_AT_MIN = 7 * 60 + 30;
const CAL_SQUEEZE_MIN = 15;
const CAL_NARROW_PX = 560;
const CAL_SWIPE_PX = 50;
const CAL_PATCH_MS = 5000;
const CAL_RANGES = Object.freeze([['Day', 'day'], ['3 days', '3'], ['Week', 'week']]);
const CAL_KIND_RANK = Object.freeze({ routine: 1, task: 2 });

/* ---- the day model (pure) ------------------------------------------------- */

// The key a task stores as the event it comes after. A series names its
// occurrence, so "after Monday's stand-up" never follows Tuesday's.
/** @param {Pick<CalendarEvent, 'masterUid' | 'uid' | 'title' | 'start' | 'recurring' | 'occStartUtc'> | null | undefined} ev @returns {string} */
function calendarEventKey(ev) {
  if (!ev) return '';
  const uid = String(ev.masterUid || ev.uid || '') || `${ev.title || ''}@${ev.start || ''}`;
  return ev.recurring && ev.occStartUtc ? `${uid}::${ev.occStartUtc}` : uid;
}

/** @param {string} day */
function calendarDayMidnight(day) {
  const [y, m, d] = String(day).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).getTime();
}

// The working day in minutes since midnight, from the Planner's settings.
/** @param {Partial<PlannerSettings> | null | undefined} settings */
function calendarDayBounds(settings) {
  /** @type {Partial<PlannerSettings>} */
  const s = settings || {};
  /** @param {string | undefined} raw @param {number} fallback @returns {number} */
  const at = (raw, fallback) => hmToMin(normalizeHM(raw) || '', fallback);
  let dayStart = at(s.dayStart, 480);
  let dayEnd = at(s.dayEnd, 1080);
  if (!(dayEnd > dayStart)) { dayStart = 480; dayEnd = 1080; }
  const lunch = !!s.lunchEnabled;
  /** @param {number} v @param {number} lo @param {number} hi */
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const split = clamp(at(lunch ? s.lunchStart : s.splitTime, 780), dayStart, dayEnd);
  const resume = lunch ? clamp(at(s.lunchEnd, split), split, dayEnd) : split;
  return { dayStart, dayEnd, split, resume, lunch };
}

// The day's timed events as minute spans. All-day events have no place in
// the hours and are left out.
/** @param {ReadonlyArray<CalendarEvent> | null | undefined} events @param {string} day */
function calendarTimedEvents(events, day) {
  const midnight = calendarDayMidnight(day);
  /** @type {Array<{ key: string, ev: CalendarEvent, start: number, end: number, half: Half, order: number }>} */
  const out = [];
  for (const ev of events || []) {
    if (!ev || ev.allDay || ev.day !== day) continue;
    const s = new Date(ev.start).getTime();
    const e = new Date(ev.end || ev.start).getTime();
    if (!Number.isFinite(s)) continue;
    const start = Math.max(0, Math.min(1440, (s - midnight) / 60000));
    const end = Math.max(start, Math.min(1440, ((Number.isFinite(e) ? e : s) - midnight) / 60000));
    out.push({ key: calendarEventKey(ev), ev, start, end, half: ev.half === 'pm' ? 'pm' : 'am', order: eventLaneOrder(ev) });
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end || a.key.localeCompare(b.key));
}

// The gaps of one half: [from, to) cut by the events. Each gap knows the
// event it follows (`after`, the latest-ending one so far, or null at the
// start of the half). A half with no room left keeps one empty gap at its
// end, so what is planned there still has a place (squeezed). Routines
// (`blocks`) have their own clock time: they cut the gaps like events, but
// the event a task comes after stays the event before them.
/**
 * @param {string} day @param {Half} half @param {number} from @param {number} to
 * @param {ReadonlyArray<CalendarTimed> | null | undefined} timed
 * @param {ReadonlyArray<{ start: number, end: number }> | null | undefined} [blocks]
 */
function calendarGaps(day, half, from, to, timed, blocks) {
  /** @type {Array<{ t: { start: number, end: number, key?: string }, anchor: boolean }>} */
  const evs = (timed || []).map((t) => ({ t, anchor: true }))
    .concat((blocks || []).map((t) => ({ t, anchor: false })))
    .filter(({ t }) => t.end > from && t.start < to)
    .sort((a, b) => a.t.start - b.t.start || a.t.end - b.t.end);
  /** @type {CalendarGapSpan[]} */
  const gaps = [];
  let cursor = from;
  /** @type {string | null} */
  let after = null;
  for (const { t, anchor } of evs) {
    if (t.start > cursor) gaps.push({ start: cursor, end: t.start, after });
    if (t.end > cursor) cursor = t.end;
    if (anchor && t.end >= cursor) after = /** @type {string} */ (t.key);
  }
  if (cursor < to) gaps.push({ start: cursor, end: to, after });
  if (!gaps.length) gaps.push({ start: to, end: to, after });
  return gaps.map((g, i) => ({ id: `${day}|${half}|${i}`, day, half, index: i, ...g }));
}

// A task's order on the board, with the event it comes after honoured: a
// task anchored to an event of its lane whose order lies outside that
// event's slot sorts just after the event. The board's lanes and the
// Calendar read the same orders (anchoredLaneCell).
/**
 * @param {ReadonlyArray<Pick<BoardItem, 'path' | 'plannedOrder' | 'plannedAfter'>> | null | undefined} tasks
 * @param {ReadonlyArray<CalendarEvent> | null | undefined} laneEvents
 * @returns {Map<string, number>}
 */
function calendarAnchoredOrders(tasks, laneEvents) {
  const lane = (laneEvents || []).map((ev) => ({ key: calendarEventKey(ev), order: eventLaneOrder(ev) }))
    .sort((a, b) => a.order - b.order);
  /** @type {Map<string, number>} */
  const out = new Map();
  /** @type {Map<string, number>} */
  const seen = new Map();
  const list = (tasks || []).slice().sort((a, b) => (a.plannedOrder || 0) - (b.plannedOrder || 0));
  for (const it of list) {
    let order = Number(it.plannedOrder) || 0;
    const at = it.plannedAfter ? lane.findIndex((e) => e.key === it.plannedAfter) : -1;
    if (at >= 0) {
      const lo = lane[at].order;
      const next = lane.find((e) => e.order > lo);
      const hi = next ? next.order : Infinity;
      if (!(order > lo && order < hi)) {
        const k = (seen.get(lane[at].key) || 0) + 1;
        seen.set(lane[at].key, k);
        order = lo + 0.001 * k;
      }
    }
    out.set(it.path, order);
  }
  return out;
}

// The board hook: the lane's tasks with the anchored orders, sorted. A task
// whose order already fits is the same object.
/**
 * @template {Pick<BoardItem, 'path' | 'plannedOrder' | 'plannedAfter'>} T
 * @param {T[] | null | undefined} cell @param {ReadonlyArray<CalendarEvent> | null | undefined} laneEvents
 * @returns {T[]}
 */
function anchoredLaneCell(cell, laneEvents) {
  if (!cell || !cell.length || !cell.some((it) => it.plannedAfter)) return cell || [];
  const orders = calendarAnchoredOrders(cell, laneEvents);
  return cell.map((it) => (orders.get(it.path) === it.plannedOrder ? it : /** @type {T} */ ({ ...it, plannedOrder: orders.get(it.path) })))
    .sort((a, b) => a.plannedOrder - b.plannedOrder);
}

// The event a task comes after: the one it names, when that event is on
// this day; else the last event of its lane at or before its order; else
// none (the start of its half).
/**
 * @param {Pick<BoardItem, 'plannedAfter' | 'plannedOrder'>} item @param {Map<string, CalendarTimed>} timedByKey
 * @param {ReadonlyArray<CalendarTimed> | null | undefined} laneTimed
 * @returns {CalendarTimed | null}
 */
function calendarAnchorOf(item, timedByKey, laneTimed) {
  if (item.plannedAfter && timedByKey.has(item.plannedAfter)) return /** @type {CalendarTimed} */ (timedByKey.get(item.plannedAfter));
  /** @type {CalendarTimed | null} */
  let best = null;
  for (const t of laneTimed || []) if (t.order <= (Number(item.plannedOrder) || 0)) best = t;
  return best;
}

/** @param {CalendarGap[]} gaps @param {CalendarTimed | null} anchor */
function calendarGapAfter(gaps, anchor) {
  if (!anchor) return gaps[0];
  return gaps.find((g) => g.start >= anchor.end) || gaps[gaps.length - 1];
}

/** @param {CalendarGap[]} gaps @param {number} minute */
function calendarGapAt(gaps, minute) {
  return gaps.find((g) => g.end > minute) || gaps[gaps.length - 1];
}

// The day as the Calendar draws it. `items` are this day's rows only (the
// lens buckets them by planned_day first); nothing here stores or returns a
// clock time for a task, only where its box falls today.
/** @param {CalendarDayInput} input */
function calendarDayModel({ day, settings, events, items, routines }) {
  const bounds = calendarDayBounds(settings);
  const timed = calendarTimedEvents(events, day);
  const byKey = new Map(timed.map((t) => [t.key, t]));
  const allDay = (events || []).filter((ev) => ev && ev.allDay && ev.day === day);
  /** @type {Array<[Half, number, number]>} */
  const halves = [['am', bounds.dayStart, bounds.split], ['pm', bounds.resume, bounds.dayEnd]];
  /** @type {CalendarGap[]} */
  const gaps = [];
  /** @type {Record<string, CalendarTimed[]>} */
  const lanes = {};
  // Routines keep their clock time (06:30 - 07:30 is drawn at 06:30), so
  // they sit in the hours like events and the tasks share what is left.
  const routineBlocks = (routines || [])
    .filter((occ) => occ && occ.routine && Number.isFinite(occ.startMin))
    .map((occ) => /** @type {CalendarRoutineBlock} */ ({
      kind: 'routine', key: `routine:${occ.routine.path}`, path: occ.routine.path, title: occ.routine.name || '',
      start: Math.max(0, Math.min(1440, occ.startMin)),
      end: Math.max(Math.max(0, Math.min(1440, occ.startMin)), Math.min(1440, Number.isFinite(occ.endMin) ? occ.endMin : occ.startMin)),
      half: occ.half === 'pm' ? 'pm' : 'am', done: routineCardState(occ).done, occ,
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end || a.path.localeCompare(b.path));
  for (const [half, from, to] of halves) {
    const laneTimed = timed.filter((t) => t.half === half).sort((a, b) => a.order - b.order || a.start - b.start);
    lanes[half] = laneTimed;
    const hg = calendarGaps(day, half, from, to, timed, routineBlocks);
    for (const g of hg) gaps.push(/** @type {CalendarGap} */ ({ ...g, items: [] }));
    const own = gaps.filter((g) => g.half === half);
    const tasks = (items || []).filter((it) => it && it.plannedDay === day && it.plannedHalf === half && !it.ghost);
    const orders = calendarAnchoredOrders(tasks, laneTimed.map((t) => t.ev));
    for (const it of tasks) {
      const gap = calendarGapAfter(own, calendarAnchorOf(it, byKey, laneTimed));
      gap.items.push(/** @type {CalendarGapItem} */ ({
        kind: 'task', path: it.path, title: it.title || '', order: orders.get(it.path),
        duration: durationMinutesOf(it.durationMinutes) || 0, done: isDone(it), item: it,
      }));
    }
  }
  for (const g of gaps) {
    g.items.sort((a, b) => a.order - b.order || CAL_KIND_RANK[a.kind] - CAL_KIND_RANK[b.kind] || a.title.localeCompare(b.title));
    const n = g.items.length;
    g.free = g.end - g.start;
    g.share = n ? g.free / n : g.free;
    g.need = g.items.reduce((sum, x) => sum + x.duration, 0);
    g.squeezed = n > 0 && g.share < CAL_SQUEEZE_MIN;
    g.over = n > 0 && g.need > g.free;
    g.items.forEach((x, i) => { x.top = g.start + i * g.share; x.height = g.share; });
  }
  for (const r of routineBlocks) { r.top = r.start; r.height = Math.max(r.end - r.start, 15); }
  return { day, bounds, timed, lanes, gaps, allDay, routines: routineBlocks };
}

// What makes a day's model what it is: the same inputs give the same model,
// so a day whose rows did not change is not built again.
/** @param {CalendarDayInput} input */
function calendarDaySignature({ day, settings, events, items, routines }) {
  const b = calendarDayBounds(settings);
  const parts = [day, b.dayStart, b.dayEnd, b.split, b.resume];
  for (const ev of events || []) if (ev && ev.day === day) parts.push(`e${calendarEventKey(ev)}@${ev.start}-${ev.end}${ev.allDay ? 'a' : ''}${ev.half}`);
  for (const it of items || []) parts.push(`t${it.path}|${it.plannedHalf}|${it.plannedOrder}|${it.plannedAfter || ''}|${it.durationMinutes || ''}|${isDone(it) ? 1 : 0}|${it.title}`);
  for (const o of routines || []) parts.push(`r${o.routine && o.routine.path}|${o.half}|${o.startMin}-${o.endMin}|${o.done}/${o.total}|${o.skipped ? 1 : 0}`);
  return parts.join('\n');
}

/** @param {Map<string, CalendarCacheEntry> | null | undefined} cache @param {CalendarDayInput} input @returns {CalendarDayModel} */
function calendarDayModelCached(cache, input) {
  const sig = calendarDaySignature(input);
  const hit = cache && cache.get(input.day);
  if (hit && hit.sig === sig) return hit.model;
  const model = calendarDayModel(input);
  if (cache) cache.set(input.day, { sig, model });
  return model;
}

// Side by side: events that overlap share the column in lanes, a cluster at
// a time (a cluster is a run of events that overlap one another in a chain).
/**
 * @template {{ start: number, end: number }} T
 * @param {ReadonlyArray<T> | null | undefined} timed
 * @returns {Map<T, { lane: number, lanes: number }>}
 */
function calendarEventLanes(timed) {
  /** @type {Map<T, { lane: number, lanes: number }>} */
  const out = new Map();
  const list = (timed || []).slice().sort((a, b) => a.start - b.start || b.end - a.end);
  /** @type {T[]} */
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    /** @type {number[]} */
    const ends = [];
    for (const t of cluster) {
      let lane = ends.findIndex((e) => e <= t.start);
      if (lane < 0) { lane = ends.length; ends.push(t.end); } else ends[lane] = t.end;
      out.set(t, /** @type {{ lane: number, lanes: number }} */ ({ lane }));
    }
    for (const t of cluster) /** @type {{ lane: number, lanes: number }} */ (out.get(t)).lanes = ends.length;
    cluster = [];
  };
  for (const t of list) {
    if (cluster.length && t.start >= clusterEnd) flush();
    cluster.push(t);
    clusterEnd = Math.max(clusterEnd, t.end);
  }
  if (cluster.length) flush();
  return out;
}

// The gap a drop lands in. On an event, the upper half means before it and
// the lower half after it; elsewhere the gap under the pointer, or the
// nearest one.
/** @param {Pick<CalendarDayModel, 'gaps' | 'timed'>} model @param {number} minute @param {string | null} eventKey @param {boolean} upper */
function calendarDropGap(model, minute, eventKey, upper) {
  const gaps = model.gaps;
  if (!gaps.length) return null;
  const t = eventKey ? model.timed.find((x) => x.key === eventKey) : null;
  if (t) {
    if (upper) {
      const before = gaps.filter((g) => g.end <= t.start);
      return before.length ? before[before.length - 1] : gaps[0];
    }
    return gaps.find((g) => g.start >= t.end) || gaps[gaps.length - 1];
  }
  const inside = gaps.find((g) => minute >= g.start && minute < g.end);
  if (inside) return inside;
  let best = gaps[0];
  let dist = Infinity;
  for (const g of gaps) {
    const d = minute < g.start ? g.start - minute : minute - g.end;
    if (d < dist) { dist = d; best = g; }
  }
  return best;
}

// The box a dragged task would get: exactly its share of the gap, in the
// slot under the pointer (the end of the gap when no minute is given).
/** @param {Pick<CalendarGap, 'items' | 'free' | 'start'>} gap @param {string | null | undefined} path @param {number} [minute] */
function calendarDropPreview(gap, path, minute) {
  const inGap = gap.items.some((x) => x.path === path);
  const n = inGap ? gap.items.length : gap.items.length + 1;
  const share = gap.free / n;
  let slot = n - 1;
  if (Number.isFinite(minute) && share > 0) slot = Math.max(0, Math.min(n - 1, Math.floor((minute - gap.start) / share)));
  return { slot, n, share, top: gap.start + slot * share, height: share, squeezed: share < CAL_SQUEEZE_MIN };
}

// What a drop writes, and nothing more: the day, the half, the event it
// follows (null at the start of a half) and an order that puts the task in
// the same place on the board's lanes (between the event and the next one of
// its lane, among the gap's other items).
/**
 * @param {Pick<CalendarDayModel, 'day' | 'lanes' | 'timed'>} model @param {Pick<CalendarGap, 'half' | 'after' | 'items'>} gap
 * @param {string} path @param {number} [slot]
 */
function calendarDropPlan(model, gap, path, slot) {
  const lane = (model.lanes && model.lanes[gap.half]) || [];
  const anchor = gap.after ? model.timed.find((t) => t.key === gap.after) : null;
  const low = anchor ? anchor.order : -Infinity;
  const nextEv = lane.find((t) => t.order > low);
  const high = nextEv ? nextEv.order : Infinity;
  const others = gap.items.filter((x) => x.path !== path);
  const at = Number.isFinite(slot) ? Math.max(0, Math.min(others.length, slot)) : others.length;
  /** @param {CalendarGapItem | undefined} x */
  const inRange = (x) => x && x.order > low && x.order < high;
  const prev = others[at - 1];
  const next = others[at];
  const lo = inRange(prev) ? prev.order : low;
  const hi = inRange(next) ? next.order : high;
  /** @type {number} */
  let order;
  if (Number.isFinite(lo) && Number.isFinite(hi)) order = (lo + hi) / 2;
  else if (Number.isFinite(lo)) order = lo + 10;
  else if (Number.isFinite(hi)) order = hi - 10;
  else order = 10;
  return { day: model.day, half: gap.half, after: gap.after || null, order };
}

// The link an event offers: its page in Google Calendar when the feed is a
// Google one, else the event's own link, else its meeting link.
/** @param {CalendarEvent} ev @param {string} icsUrl @returns {{ url: string, label: string } | null} */
function calendarEventLink(ev, icsUrl) {
  const g = googleCalendarEventUrl(ev, icsUrl);
  if (g) return { url: g, label: 'Open in Google Calendar' };
  if (ev && ev.url) return { url: ev.url, label: 'Open in your calendar' };
  if (ev && ev.conferenceUrl) return { url: ev.conferenceUrl, label: 'Join the meeting' };
  return null;
}

/* ---- the switch (pure) ---------------------------------------------------- */

/** @param {string} lens @param {Partial<CalLensState & PlannerLensState> | null | undefined} s */
function lensKey(lens, s) {
  if (!s) return '';
  return lens === 'calendar' ? `c|${s.range}|${s.start}` : `p|${s.mode}|${s.mode === 'week' ? s.weekStart : s.day}`;
}

/** @param {PlannerLensState} p @param {string} today @returns {CalLensState} */
function calendarFromPlanner(p, today) {
  if (p.mode === 'week') return { range: 'week', start: p.weekStart };
  if (p.mode === 'today') return { range: 'day', start: today };
  return { range: 'day', start: p.day || today };
}

/** @param {CalLensState} c @param {string} today @returns {PlannerLensState} */
function plannerFromCalendar(c, today) {
  if (c.range === 'day') return { mode: 'day', day: c.start, weekStart: mondayOf(c.start) };
  return { mode: 'week', day: c.start, weekStart: mondayOf(c.start) };
}

// One press of V. The same days on the other side; and when nothing moved
// on this side since the last press, exactly the place it came from (three
// days come back as three days).
/** @param {LensSwitchInput} state @param {string} today @returns {LensSwitchResult} */
function lensSwitchState(state, today) {
  const from = state.lens === 'calendar' ? 'calendar' : 'planner';
  const to = from === 'calendar' ? 'planner' : 'calendar';
  const cur = from === 'calendar' ? state.cal : state.planner;
  const back = state.back;
  /** @type {CalLensState | PlannerLensState} */
  let next;
  if (back && back.to === from && back.key === lensKey(from, cur) && back.snapshot) next = { ...back.snapshot };
  else next = to === 'calendar' ? calendarFromPlanner(state.planner, today) : plannerFromCalendar(state.cal, today);
  return {
    lens: to,
    planner: to === 'planner' ? next : state.planner,
    cal: to === 'calendar' ? next : state.cal,
    back: { to, key: lensKey(to, next), snapshot: { ...cur } },
  };
}

// The days a range shows. A narrow pane or a phone shows one day.
/** @param {CalLensState} cal @param {boolean} showWeekend @param {string} today @param {boolean} narrow @returns {string[]} */
function calendarRangeDays(cal, showWeekend, today, narrow) {
  const start = cal.start || today;
  if (narrow || cal.range === 'day') return [start];
  if (cal.range === '3') return [start, addDays(start, 1), addDays(start, 2)];
  return visibleWeekDays(mondayOf(start), showWeekend, today);
}

/** @param {string} range */
function calendarRangeStep(range) { return range === 'week' ? 7 : range === '3' ? 3 : 1; }

// V on the board: bare, never while typing or with a dialog open.
/** @param {KeyboardEvent | null | undefined} e */
function calendarLensKey(e) {
  if (!e || e.defaultPrevented || e.isComposing || e.repeat) return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  if (e.key !== 'v' && e.key !== 'V') return false;
  const t = /** @type {HTMLElement | null} */ (e.target);
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return false;
  if (t && typeof t.closest === 'function' && t.closest('.modal-container, .menu')) return false;
  return true;
}

/** @param {KeyboardEvent | null | undefined} e */
function calendarUndoKey(e) {
  if (!e || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey) return false;
  if (!(e.metaKey || e.ctrlKey) || (e.key !== 'z' && e.key !== 'Z')) return false;
  const t = /** @type {HTMLElement | null} */ (e.target);
  return !(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')));
}

/* ---- view transitions ----------------------------------------------------- */

let calendarVtSeq = 0;

/** @param {Pick<BoardView, 'containerEl' | 'contentEl'> | null | undefined} view @returns {Document} */
function calendarDocOf(view) {
  return (view && view.containerEl && view.containerEl.doc) || (view && view.contentEl && view.contentEl.ownerDocument) || document;
}

/** @param {Document | null | undefined} doc */
function calendarReducedMotion(doc) {
  const win = doc && doc.defaultView;
  try { return !!(win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}

// A view-transition-name for an id: an identifier, unique per view and per
// document (the view's number is in it, and a repeat is skipped).
/** @param {number | undefined} seq @param {string} id */
function calendarVtName(seq, id) { return `iplan${seq}-${(hashStr(String(id)) >>> 0).toString(36)}`; }

const CAL_VT_SELECTOR = '.iplan-card[data-path], .iplan-card[data-routine], .iplan-today-row[data-path], .iplan-event[data-event-key], .iplan-hours-item, .iplan-hours-squeeze, .iplan-hours-event, .iplan-rail-block';

// What a card is, the same on both sides: a task by its path, a routine and
// an event by theirs and the day they sit on.
/** @param {Element} node */
function calendarVtIdOf(node) {
  const dayOf = () => { const d = node.closest && node.closest('[data-day]'); return d ? d.getAttribute('data-day') : ''; };
  const path = node.getAttribute('data-path');
  if (path) return `t:${path}`;
  const routine = node.getAttribute('data-routine');
  if (routine) return `r:${routine}|${dayOf()}`;
  const ev = node.getAttribute('data-event-key');
  if (ev) return `e:${ev}|${dayOf()}`;
  return '';
}

const CAL_VT_CARD_MS = 300;
const CAL_VT_CARD_EASE = 'cubic-bezier(.2,.9,.25,1)';
const CAL_VT_REST_MS = 180;

// Sets one inline style through Obsidian's setCssProps (the directory's rule);
// plain elements without it (tests) fall back to style.setProperty.
/** @param {HTMLElement} node @param {string} prop @param {string} value */
function calendarSetCss(node, prop, value) {
  if (typeof node.setCssProps === 'function') node.setCssProps({ [prop]: value });
  else node.style.setProperty(prop, value);
}

/** @param {HTMLElement} node @param {string} prop */
function calendarStyleOff(node, prop) {
  if (node.style.removeProperty) node.style.removeProperty(prop);
  else calendarSetCss(node, prop, '');
}

// Names the cards on screen (and the pane, for the cross-fade). Inline, so
// the stylesheet needs no view-transition rules; returns what it named.
/** @param {BoardView} view */
function calendarVtNameCards(view) {
  const root = view.contentEl;
  if (!view._vtSeq) view._vtSeq = ++calendarVtSeq;
  const used = new Set();
  /** @type {string[]} */
  const named = [];
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll(CAL_VT_SELECTOR))) {
    const id = calendarVtIdOf(node);
    if (!id) continue;
    const name = calendarVtName(view._vtSeq, id);
    if (used.has(name)) continue;
    used.add(name);
    node.style.setProperty('view-transition-name', name);
    calendarSetCss(node, 'view-transition-class', 'tcard');
    node.classList.add('iplan-vt-item');
    named.push(name);
  }
  root.style.setProperty('view-transition-name', `iplan${view._vtSeq}-lens`);
  root.classList.add('iplan-vt-lens');
  return named;
}

/** @param {BoardView} view @param {Document | null | undefined} doc */
function calendarVtClear(view, doc) {
  const root = view.contentEl;
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('.iplan-vt-item'))) {
    calendarStyleOff(node, 'view-transition-name');
    calendarStyleOff(node, 'view-transition-class');
    node.classList.remove('iplan-vt-item');
  }
  calendarStyleOff(root, 'view-transition-name');
  root.classList.remove('iplan-vt-lens');
  if (doc && doc.documentElement) doc.documentElement.classList.remove('iplan-vt', 'iplan-doc');
}

// The timing, once the transition's animations exist: the cards move in
// 300ms on the Planner's curve, the pane cross-fades in 180ms, and the page
// itself (root) does not animate, so no other pane moves.
/** @param {Document | null | undefined} doc @param {number | undefined} seq */
function calendarVtTune(doc, seq) {
  const all = doc && typeof doc.getAnimations === 'function' ? doc.getAnimations() : [];
  const mine = `iplan${seq}-`;
  let tuned = 0;
  for (const anim of all) {
    const pseudo = anim && anim.effect && /** @type {KeyframeEffect} */ (anim.effect).pseudoElement;
    if (typeof pseudo !== 'string' || !pseudo.startsWith('::view-transition')) continue;
    const m = /\(([^)]*)\)/.exec(pseudo);
    const name = m ? m[1] : '';
    if (name === 'root') { anim.finish(); tuned++; continue; }
    if (!name.startsWith(mine)) continue;
    if (name === `${mine}lens`) anim.effect.updateTiming({ duration: CAL_VT_REST_MS });
    else if (pseudo.startsWith('::view-transition-old')) anim.effect.updateTiming({ duration: CAL_VT_CARD_MS * 0.4 });
    else anim.effect.updateTiming({ duration: CAL_VT_CARD_MS, easing: CAL_VT_CARD_EASE });
    tuned++;
  }
  return tuned;
}

// Every card glides to its place in the other lens; the rest cross-fades.
// The update renders the new lens in full, synchronously, inside the
// callback. Reduced motion, or no View Transitions, switches at once.
// Returns 'animated' or 'instant'.
/**
 * @param {BoardView} view @param {() => void} update
 * @returns {'animated' | 'instant'}
 */
function runLensTransition(view, update) {
  const doc = calendarDocOf(view);
  /** @returns {'instant'} */
  const instant = () => { update(); return 'instant'; };
  // 1.12.0: scoped to the Planner's pane. An element-scoped transition
  // when the app has one; else the document's, with only the pane named.
  const scope = /** @type {ViewTransitionHost | null} */ (view.contentEl && typeof /** @type {ViewTransitionHost} */ (view.contentEl).startViewTransition === 'function' ? view.contentEl : null);
  if (!doc || (!scope && typeof doc.startViewTransition !== 'function') || calendarReducedMotion(doc)) return instant();
  /** @type {Partial<Pick<ViewTransition, 'ready' | 'updateCallbackDone' | 'finished'>> | undefined} the engine's transition (each promise checked: an older engine may lack one) */
  let vt;
  try {
    calendarVtNameCards(view);
    if (!scope && doc.documentElement) doc.documentElement.classList.add('iplan-vt', 'iplan-doc');
    const run = () => {
      try { update(); } finally { calendarVtNameCards(view); }
    };
    vt = scope ? scope.startViewTransition(run) : doc.startViewTransition(run);
  } catch (err) {
    calendarVtClear(view, doc);
    console.warn('[icor-planner] view transition', err);
    return instant();
  }
  const done = () => calendarVtClear(view, doc);
  /** @param {Promise<unknown> | undefined} p @param {() => void} [then] */
  const quiet = (p, then) => {
    if (p && typeof p.then === 'function') p.then(then, () => { /* a skipped transition is not an error */ });
  };
  if (vt) {
    quiet(vt.ready, () => {
      try { calendarVtTune(doc, view._vtSeq); } catch (err) { console.warn('[icor-planner] view transition timing', err); }
    });
    quiet(vt.updateCallbackDone);
    if (vt.finished && typeof vt.finished.then === 'function') vt.finished.then(done, done);
    else done();
  }
  return 'animated';
}

/* ---- the lens's state on the board view ----------------------------------- */

/** @param {BoardView} view @returns {CalLensState} */
function calendarStateOf(view) {
  if (!view.cal || !CAL_RANGES.some(([, r]) => r === view.cal.range) || !/^\d{4}-\d{2}-\d{2}$/.test(view.cal.start || '')) {
    view.cal = calendarFromPlanner({ mode: view.mode, day: view.day, weekStart: view.weekStart }, todayStr());
  }
  return view.cal;
}

// Persisted with the board's own state; nothing is added while the Planner
// lens shows, so a saved layout from before 1.11.0 reads the same.
/** @param {BoardView} view @returns {{ lens?: 'calendar', calRange?: string, calStart?: string }} */
function calendarLensStateOf(view) {
  if (view.lens !== 'calendar') return {};
  const cal = calendarStateOf(view);
  return { lens: 'calendar', calRange: cal.range, calStart: cal.start };
}

/** @param {BoardView} view @param {{ lens?: unknown, calRange?: unknown, calStart?: unknown } | null | undefined} state */
function calendarLensSetState(view, state) {
  if (!state) return;
  if (state.lens === 'calendar') {
    view.lens = 'calendar';
    if (CAL_RANGES.some(([, r]) => r === state.calRange) && /^\d{4}-\d{2}-\d{2}$/.test(state.calStart || '')) {
      view.cal = { range: state.calRange, start: state.calStart };
    }
  } else if (state.lens === 'planner') view.lens = 'planner';
}

// The board's render asks first: the Calendar draws itself, and while a
// drag is over it nothing is drawn again (the drop or dragend draws once).
/** @param {BoardView} view */
function calendarLensTakesRender(view) {
  if (view.lens !== 'calendar') { view.contentEl.classList.remove('is-calendar'); return false; }
  if (view._calDragActive) { view._calRenderPending = true; return true; }
  calendarLensRender(view);
  return true;
}

/** @param {BoardView} view @returns {{ current: LensName, onSwitch: () => unknown }} */
function calendarLensOption(view) {
  return { current: view.lens === 'calendar' ? 'calendar' : 'planner', onSwitch: () => switchLens(view) };
}

/** @param {BoardView} view */
function calendarRememberSelection(view) {
  const doc = calendarDocOf(view);
  const active = doc && doc.activeElement;
  const root = view.contentEl;
  const node = active && root.contains(active) && active.closest ? active.closest('[data-path], [data-routine], [data-event-key]') : null;
  if (node) view._lensSel = calendarSelOf(node);
  else if (view.plugin._kbCard && view.plugin._kbCard.path && Date.now() - (view.plugin._kbCard.at || 0) < 10000) {
    view._lensSel = { attr: 'data-path', value: view.plugin._kbCard.path };
  }
}

/** @param {Element} node @returns {LensSelection | null} */
function calendarSelOf(node) {
  for (const attr of ['data-path', 'data-routine', 'data-event-key']) {
    const value = node.getAttribute(attr);
    if (value) return { attr, value };
  }
  return null;
}

/** @param {BoardView} view @returns {HTMLElement | null} */
function calendarRestoreSelection(view) {
  const sel = view._lensSel;
  if (!sel) return null;
  for (const node of /** @type {NodeListOf<HTMLElement>} */ (view.contentEl.querySelectorAll(`[${sel.attr}]`))) {
    if (node.getAttribute(sel.attr) !== sel.value) continue;
    try { node.focus({ preventScroll: false }); } catch { /* a node that takes no focus */ }
    if (sel.attr === 'data-path' && view.plugin.noteFocusedCard) view.plugin.noteFocusedCard(sel.value, node);
    return node;
  }
  return null;
}

// Planner | Calendar. Same days, same selected card; V again goes back.
/** @param {BoardView} view */
function switchLens(view) {
  calendarRememberSelection(view);
  const next = lensSwitchState({
    lens: view.lens,
    planner: { mode: view.mode, day: view.day, weekStart: view.weekStart },
    cal: calendarStateOf(view),
    back: view._lensBack,
  }, todayStr());
  const how = runLensTransition(view, () => {
    view.lens = next.lens;
    view.mode = next.planner.mode;
    view.day = next.planner.day;
    view.weekStart = next.planner.weekStart;
    view.cal = next.cal;
    view._lensBack = next.back;
    view.render();
    calendarRestoreSelection(view);
  });
  if (view.app && view.app.workspace && view.app.workspace.requestSaveLayout) view.app.workspace.requestSaveLayout();
  return how;
}

/* ---- plan writes from the Calendar ---------------------------------------- */

/** @param {Pick<BoardItem, 'plannedDay' | 'plannedHalf' | 'plannedOrder' | 'plannedAfter'> | null | undefined} item */
function calendarPlanBefore(item) {
  return {
    planned_day: item && item.plannedDay ? item.plannedDay : null,
    planned_half: item && item.plannedHalf ? item.plannedHalf : null,
    planned_order: item && Number.isFinite(item.plannedOrder) ? item.plannedOrder : 0,
    planned_after: item && item.plannedAfter ? item.plannedAfter : null,
  };
}

// One drop, one write (assignItem: the day, the half, the order and the
// event it follows), one step to undo.
/**
 * @param {IcorPlannerPlugin} plugin @param {string} path @param {ReturnType<typeof calendarDropPlan>} plan
 * @param {CalendarUndoBefore} before @param {string} [said]
 */
async function calendarPlanWrite(plugin, path, plan, before, said) {
  plugin._calUndo = { path, before, at: Date.now() };
  await plugin.assignItem(path, plan.day, plan.half, plan.order, plan.after || null);
  calendarUndoNotice(plugin, said);
}

/** @param {IcorPlannerPlugin} plugin @param {string} [said] */
function calendarUndoNotice(plugin, said) {
  const words = said || 'Moved.';
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc || !doc.createDocumentFragment) { new Notice(`${words} Undo with Cmd or Ctrl Z on the board.`); return; }
  const frag = doc.createDocumentFragment();
  const span = doc.createElement('span');
  span.textContent = `${words} `;
  frag.appendChild(span);
  const btn = doc.createElement('button');
  btn.className = 'iplan-undo-btn';
  btn.textContent = 'Undo';
  btn.addEventListener('click', () => { void calendarUndo(plugin); });
  frag.appendChild(btn);
  const cap = doc.createElement('span');
  cap.className = 'ik-key ik-key--quiet iplan-undo-cap';
  cap.setAttribute('aria-hidden', 'true');
  cap.textContent = Platform && Platform.isMacOS ? '⌘Z' : 'Ctrl+Z';
  frag.appendChild(cap);
  new Notice(frag, 6000);
}

// Put the task back: the plan, and (1.12.0) the star, the link and done
// when the step changed them.
/** @param {IcorPlannerPlugin} plugin */
async function calendarUndo(plugin) {
  const u = plugin._calUndo;
  if (!u) return false;
  plugin._calUndo = null;
  const file = plugin.app.vault.getAbstractFileByPath(u.path);
  if (!(file instanceof TFile)) return false;
  const b = u.before;
  await plugin.app.fileManager.processFrontMatter(file, /** @param {Frontmatter} fm */ (fm) => {
    fm.planned_day = b.planned_day;
    fm.planned_half = b.planned_half;
    fm.planned_order = b.planned_order;
    if (b.planned_after) fm.planned_after = b.planned_after;
    else delete fm.planned_after;
    if ('weekly_goal' in b) fm.weekly_goal = !!b.weekly_goal;
    if ('linked_note' in b) { if (b.linked_note) fm.linked_note = b.linked_note; else delete fm.linked_note; }
    if ('done_local' in b) setLocalDone(fm, !!b.done_local);
  });
  return true;
}

// Until the write lands, the lens draws the drop where it was let go.
/**
 * @template {Pick<BoardItem, 'path' | 'plannedDay' | 'plannedHalf' | 'plannedOrder' | 'plannedAfter'>} T
 * @param {ReadonlyArray<T>} items @param {Pick<BoardView, '_calPatch'>} view @returns {ReadonlyArray<T>}
 */
function calendarApplyPatch(items, view) {
  const patch = view._calPatch;
  if (!patch || !patch.size) return items;
  const now = Date.now();
  return items.map((it) => {
    const p = patch.get(it.path);
    if (!p) return it;
    const landed = it.plannedDay === p.plannedDay && it.plannedHalf === p.plannedHalf &&
      it.plannedOrder === p.plannedOrder && (it.plannedAfter || null) === (p.plannedAfter || null);
    if (landed || now - p.at > CAL_PATCH_MS) { patch.delete(it.path); return it; }
    return { ...it, plannedDay: p.plannedDay, plannedHalf: p.plannedHalf, plannedOrder: p.plannedOrder, plannedAfter: p.plannedAfter };
  });
}

/** @param {BoardView} view @param {string} path @param {string | null} day @param {CalendarGap} gap @param {number} [slot] */
function calendarDrop(view, path, day, gap, slot) {
  const item = view._calItems && view._calItems.get(path);
  const model = view._calModels && view._calModels.get(day);
  if (!item || !model || !gap || item.ghost) return null;
  const plan = calendarDropPlan(model, gap, path, slot);
  const before = calendarPlanBefore(item);
  if (!view._calPatch) view._calPatch = new Map();
  view._calPatch.set(path, { plannedDay: plan.day, plannedHalf: plan.half, plannedOrder: plan.order, plannedAfter: plan.after, at: Date.now() });
  view._calDragActive = false;
  view._calRenderPending = false;
  view._lensSel = { attr: 'data-path', value: path };
  // 1.12.0: a drop lands at once, without a transition.
  calendarLensRender(view);
  calendarRestoreSelection(view);
  const write = calendarPlanWrite(view.plugin, path, plan, before, calendarDropSaid(model, plan));
  write.catch((err) => {
    view._calPatch.delete(path);
    console.error('[icor-planner] calendar drop', err);
    new Notice('That move could not be saved.');
    view.render();
  });
  return { plan, write };
}

/* ---- drawing the lens ----------------------------------------------------- */

/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {HTMLElement} parent @param {K} tag @param {string | null} [cls] @param {string | null} [text]
 * @returns {HTMLElementTagNameMap[K]}
 */
function calendarMk(parent, tag, cls, text) {
  const doc = parent.ownerDocument || document;
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  parent.appendChild(node);
  return node;
}

/** @param {HTMLElement} node @param {number} top @param {number} height */
function calendarPlace(node, top, height) {
  node.style.setProperty('--iplan-hours-top', `${(top * CAL_PX_PER_MIN).toFixed(1)}px`);
  node.style.setProperty('--iplan-hours-h', `${Math.max(0, height * CAL_PX_PER_MIN).toFixed(1)}px`);
}

/** @param {Pick<BoardView, 'contentEl'>} view */
function calendarIsNarrow(view) {
  if (Platform && Platform.isPhone) return true;
  const w = view.contentEl && view.contentEl.clientWidth;
  return !!(w && w > 0 && w < CAL_NARROW_PX);
}

/** @param {IcorPlannerPlugin} plugin @param {string[]} days @returns {CalendarEvent[]} */
function calendarEventsFor(plugin, days) {
  if (!plugin.calendarDefs) return [];
  const want = new Set(days);
  const weeks = [...new Set(days.map((d) => mondayOf(d)))];
  /** @type {CalendarEvent[]} */
  const out = [];
  for (const wk of weeks) for (const ev of icsEventsForWeek(plugin.calendarDefs, wk, plugin.splitHour())) if (want.has(ev.day)) out.push(ev);
  return out;
}

// 1.12.1: the Calendar says what the board says: "This week" (another week
// by its range), "Thursday 3 December" for a day, "Today" on today's page.
// No full stops. Pure.
/** @param {CalLensState} cal @param {string[]} days @param {string} today @param {string} mode @returns {string} */
function calendarTitleOf(cal, days, today, mode) {
  if (cal.range === 'week' && days.length > 1) return mondayOf(cal.start) === mondayOf(today) ? 'This week' : weekRangeText(mondayOf(cal.start));
  if (days.length > 1) return `${calendarDayShort(days[0])} \u2013 ${calendarDayShort(days[days.length - 1])}`;
  if (mode === 'today' && days[0] === today) return 'Today';
  return todayLongText(days[0]);
}

// The range the status line starts with: the whole week as the board says
// it (Monday to Sunday, the weekend shown or not), the days, or for a
// single day the date only on Today's page (else the title is the date).
/** @param {CalLensState} cal @param {string[]} days @param {string} today @param {string} mode @returns {string} */
function calendarRangeOf(cal, days, today, mode) {
  if (cal.range === 'week' && days.length > 1) return weekRangeText(mondayOf(days[0]));
  if (days.length > 1) return `${calendarDayShort(days[0])} \u2013 ${calendarDayShort(days[days.length - 1])}`;
  return mode === 'today' && days[0] === today ? todayLongText(days[0]) : '';
}

/** @param {CalLensState} cal @param {string[]} days @returns {string} */
function calendarLabelOf(cal, days) {
  if (cal.range === 'week' && days.length > 1) return fmtWeekLabel(mondayOf(cal.start));
  if (days.length > 1) return `${fmtDayLabelShown(days[0])} - ${fmtDayLabelShown(days[days.length - 1])}`;
  return fmtDayLabelShown(days[0]);
}

/** @param {BoardView} view @param {string} range @param {string} [start] */
function calendarSetRange(view, range, start) {
  const cal = calendarStateOf(view);
  view.cal = { range, start: range === 'week' ? mondayOf(start || cal.start) : (start || cal.start) };
  view.render();
}

// The page switch in the Calendar picks a range: Today is today's day, Week
// the Planner's week, Day the day shown.
/** @param {BoardView} view @param {string} page */
function calendarOnPage(view, page) {
  const cal = calendarStateOf(view);
  if (page === 'projects') return view.plugin.showProjectsIn(view.leaf);
  if (page === 'today' || page === 'day' || page === 'week') view.mode = page;
  if (page === 'today') return calendarSetRange(view, 'day', todayStr());
  if (page === 'week') return calendarSetRange(view, 'week', cal.start);
  return calendarSetRange(view, 'day', cal.range === 'week' && mondayOf(todayStr()) === mondayOf(cal.start) ? todayStr() : cal.start);
}

/** @param {CalLensState} cal @param {string[]} days @param {string} today @param {string} mode @returns {'week' | 'today' | 'day'} */
function calendarActivePage(cal, days, today, mode) {
  if (cal.range === 'week' && days.length > 1) return 'week';
  return mode === 'today' && days.length === 1 && days[0] === today ? 'today' : 'day';
}

// The lens switch in the head, after the pages: two calm buttons. 1.13.2
// (ICOR-33): no V cap in the head (a header is no place for key hints);
// the key is in each button's tooltip and aria-keyshortcuts.
/** @param {HTMLElement} bar @param {{ current: string, onSwitch: () => unknown }} lens */
function renderLensSwitch(bar, lens) {
  const wrap = calendarMk(bar, 'div', 'iplan-lens');
  // 1.20.0: the kit's segmented control, a radiogroup; V (the Planner's key) is a quiet hint in the tooltip
  plannerSeg(wrap, {
    id: 'iplan-lens', label: 'Planner or Calendar', role: 'radiogroup', cls: 'iplan-lens-seg', value: lens.current,
    options: [['Planner', 'planner'], ['Calendar', 'calendar']].map(([label, value]) => ({ value, label, key: 'V' })),
    onChange: (value) => { if (value !== lens.current) lens.onSwitch(); },
  });
  return wrap;
}

/** @param {BoardView} view */
function calendarLensRender(view) {
  const plugin = view.plugin;
  const el = view.contentEl;
  const prevScroll = view._calScroll && view._calScroll.isConnected ? view._calScroll.scrollTop : null;
  el.empty();
  el.classList.add('is-calendar');
  view._todayCol = null;
  view._calLit = null;
  const today = todayStr();
  const narrow = calendarIsNarrow(view);
  const cal = calendarStateOf(view);
  const days = calendarRangeDays(cal, plugin.settings.showWeekend, today, narrow);
  const items = calendarApplyPatch(plannerItems(plugin), view);
  view._calItems = new Map(items.map((it) => [it.path, it]));
  const events = calendarEventsFor(plugin, days);
  // 1.12.0: the Weekly Goal of each day gets the Highlight's block (the
  // marker only on today's); a week of five or more days says "+45m".
  view._calHl = new Map();
  for (const d of days) {
    const g = highlightGoalOn(weeklyGoalsIn(items, isoWeekOf(d), today), d);
    if (g) view._calHl.set(d, g.path);
  }
  view._calWeekNarrow = days.length >= 5;
  view._calRails = new Map();

  // The board's own masthead (the Calendar is the board in hours). The
  // status is a fact: the days shown and the events left today.
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  // No calendar connected: no events to count, so the status says none.
  const left = plugin.calendarDefs && days.includes(today) ? calendarTimedEvents(events, today).filter((t) => t.end > nowMin).length : null;
  const range = calendarRangeOf(cal, days, today, view.mode);
  const mast = renderPlannerMasthead(el, {
    title: calendarTitleOf(cal, days, today, view.mode),
    active: calendarActivePage(cal, days, today, view.mode),
    onPage: (page) => calendarOnPage(view, page),
    lens: calendarLensOption(view),
    help: VIEW_HELP.calendar,
    status: left == null ? [range] : [range ? `${range} · ` : '', { b: String(left) }, ` event${left === 1 ? '' : 's'} left today`],
  });
  const { head, tools } = mast;
  if (!narrow) {
    const row = head.querySelector('.iplan-title-row') || head;
    plannerSeg(row, {
      id: 'iplan-hours-range', label: 'Days shown', role: 'radiogroup', cls: 'iplan-hours-range', value: cal.range,
      options: CAL_RANGES.map(([label, range]) => ({ value: range, label })),
      onChange: (range) => calendarSetRange(view, range, range === 'week' ? cal.start : (cal.range === 'week' && mondayOf(today) === mondayOf(cal.start) ? today : cal.start)),
    });
  }
  calendarRenderTools(view, tools, cal, days, narrow);

  const models = calendarBuildModels(view, days, items, events);
  calendarRenderGrid(view, el, models, { today, narrow, weekRange: cal.range === 'week' && days.length > 1 });
  const scroll = view._calScroll;
  if (scroll) scroll.scrollTop = prevScroll != null ? prevScroll : Math.round(CAL_OPEN_AT_MIN * CAL_PX_PER_MIN);
  return models;
}

/** @param {string} day */
function calendarDayShort(day) {
  const d = new Date(`${day}T12:00:00`);
  return `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })}`;
}

/** @param {BoardView} view @param {HTMLElement} tools @param {CalLensState} cal @param {string[]} days @param {boolean} narrow */
function calendarRenderTools(view, tools, cal, days, narrow) {
  const step = narrow ? 1 : calendarRangeStep(cal.range);
  /** @param {string} cls @param {string} label @param {() => void} fn @param {string} [icon] */
  const btn = (cls, label, fn, icon) => {
    const b = calendarMk(tools, 'button', cls, icon ? null : label);
    b.setAttribute('type', 'button');
    if (icon) { b.setAttribute('aria-label', label); setIcon(b, icon); }
    b.addEventListener('click', fn);
    return b;
  };
  /** @param {number} n */
  const shift = (n) => { view.cal = { range: cal.range, start: addDays(cal.start, n) }; view.render(); };
  const unit = step === 7 ? 'week' : step === 3 ? '3 days' : 'day';
  btn('iplan-nav-btn ik-icon-btn', `Previous ${unit}`, () => shift(-step), 'chevron-left');
  btn('iplan-nav-btn iplan-nav-today ik-btn ik-btn--sm ik-btn--ghost', 'Today', () => {
    view.cal = { range: cal.range, start: cal.range === 'week' ? mondayOf(todayStr()) : todayStr() };
    view.render();
  });
  btn('iplan-nav-btn ik-icon-btn', `Next ${unit}`, () => shift(step), 'chevron-right');
  calendarMk(tools, 'span', 'iplan-week-label', calendarLabelOf(cal, days));
  const add = calendarMk(tools, 'button', 'iplan-add-task iplan-primary ik-btn ik-btn--sm');
  add.setAttribute('type', 'button');
  add.setAttribute('aria-keyshortcuts', 'N');
  add.setAttribute('aria-label', 'Add a task (N)');
  calendarMk(add, 'span', null, 'Add task');
  calendarMk(add, 'span', 'ik-key', 'N').setAttribute('aria-hidden', 'true');
  add.addEventListener('click', () => new QuickAddModal(view.app, view.plugin).open());
}

// Each day's model from that day's rows only, cached while they are the same.
/** @param {BoardView} view @param {string[]} days @param {ReadonlyArray<BoardItem>} items @param {CalendarEvent[]} events */
function calendarBuildModels(view, days, items, events) {
  const plugin = view.plugin;
  if (!view._calCache) view._calCache = new Map();
  /** @type {Map<string, BoardItem[]>} */
  const byDay = new Map(days.map((d) => [d, []]));
  for (const it of items) if (it.plannedDay && byDay.has(it.plannedDay)) byDay.get(it.plannedDay).push(it);
  /** @type {Map<string, CalendarEvent[]>} */
  const evByDay = new Map(days.map((d) => [d, []]));
  for (const ev of events) if (evByDay.has(ev.day)) evByDay.get(ev.day).push(ev);
  view._calModels = new Map();
  /** @type {CalendarDayModel[]} */
  const out = [];
  for (const day of days) {
    const model = calendarDayModelCached(view._calCache, {
      day, settings: plugin.settings, events: evByDay.get(day), items: byDay.get(day),
      routines: plugin.routinesFor ? plugin.routinesFor(day) : [],
    });
    view._calModels.set(day, model);
    out.push(model);
  }
  for (const key of [...view._calCache.keys()]) if (!byDay.has(key)) view._calCache.delete(key);
  return out;
}

/** @param {BoardView} view @param {HTMLElement} el @param {CalendarDayModel[]} models @param {{ today: string, narrow: boolean, weekRange: boolean }} opts */
function calendarRenderGrid(view, el, models, opts) {
  const plugin = view.plugin;
  const { today, narrow } = opts;
  const wrap = calendarMk(el, 'div', 'iplan-hours');
  const cols = models.map((m) => {
    const dow = (new Date(m.day + 'T12:00:00').getDay() + 6) % 7;
    return opts.weekRange && dow >= 5 ? '.74fr' : '1fr';
  }).join(' ');
  wrap.style.setProperty('--iplan-hours-cols', cols);
  if (narrow) wrap.classList.add('is-narrow');
  if (models.length >= 5) wrap.classList.add('is-week');
  view._calDayCount = models.length;
  const scroll = calendarMk(wrap, 'div', 'iplan-hours-scroll');
  view._calScroll = scroll;

  // the day heads, with what has no time: all-day events and the habits
  const head = calendarMk(scroll, 'div', 'iplan-hours-head');
  calendarMk(head, 'div', 'iplan-hours-gutter');
  for (const m of models) {
    const dh = calendarMk(head, 'div', 'iplan-hours-dayhead');
    dh.setAttribute('data-day', m.day);
    if (m.day === today) dh.classList.add('is-today');
    const dow = (new Date(m.day + 'T12:00:00').getDay() + 6) % 7;
    const line = calendarMk(dh, 'div', 'iplan-hours-dayline');
    calendarMk(line, 'span', 'iplan-day-name', capitalize(DAY_NAMES[dow].toLowerCase()));
    calendarMk(line, 'span', 'iplan-day-date', fmtDayNum(m.day));
    if (m.day === today) calendarMk(line, 'span', 'iplan-day-now ik-chip', 'Today');
    // 1.12.1: the day's load, as on the board: one neutral meter, amber
    // only for the part over, with its triangle and words.
    if (view._calItems && plugin.settings) {
      const L = dayLoadModel([...view._calItems.values()], m.day, dayCapacityHoursOf(plugin.settings));
      const load = calendarMk(dh, 'div', `iplan-load${L.over ? ' is-over' : ''}${L.weekend ? ' is-weekend' : ''}`);
      load.setAttribute('title', L.label);
      if (!L.weekend) {
        const meter = calendarMk(load, 'div', 'iplan-load-meter');
        meter.setAttribute('aria-hidden', 'true');
        calendarMk(meter, 'i', 'iplan-load-fill').style.width = `${L.fill}%`;
        if (L.over) calendarMk(meter, 'i', 'iplan-load-ov').style.width = `${L.overFill}%`;
      }
      const tx = calendarMk(load, 'span', `iplan-load-text${L.over ? ' iplan-over' : ''}`);
      if (L.over) { const ic = calendarMk(tx, 'span', 'iplan-over-icon'); ic.setAttribute('aria-hidden', 'true'); setIcon(ic, 'triangle-alert'); }
      calendarMk(tx, 'span', null, L.over ? L.overText : L.text);
    }
    const allDay = calendarMk(dh, 'div', 'iplan-hours-allday');
    for (const ev of m.allDay) {
      const chip = calendarMk(allDay, 'button', 'iplan-hours-allday-chip', ev.title);
      chip.setAttribute('type', 'button');
      if (ev.feedColor) chip.classList.add(`iplan-cal-${clampSwatch(ev.feedColor)}`);
      chip.addEventListener('click', (e) => showCalendarEventMenu(plugin, ev, e, chip));
    }
    const habits = plugin.habitsFor ? plugin.habitsFor(m.day, today) : [];
    if (habits.length) {
      const done = habits.filter((h) => h.checked).length;
      const pill = calendarMk(allDay, 'span', 'iplan-hours-habits', `Habits ${done} of ${habits.length}`);
      pill.setAttribute('aria-label', `Habits: ${done} of ${habits.length} done. Habits have no time: they sit on the day.`);
    }
  }

  const body = calendarMk(scroll, 'div', 'iplan-hours-body');
  const gutter = calendarMk(body, 'div', 'iplan-hours-gutter');
  for (let h = 1; h < 24; h++) {
    const label = calendarMk(gutter, 'span', 'iplan-hours-hour', fmtTimeHM(new Date(2000, 0, 1, h, 0)));
    calendarPlace(label, h * 60, 0);
  }
  for (const m of models) calendarRenderColumn(view, body, m, m.day === today);
  calendarWireDrops(view, body);
  if (narrow) calendarWireSwipe(view, scroll);

}

/** @param {BoardView} view @param {HTMLElement} body @param {CalendarDayModel} m @param {boolean} isToday */
function calendarRenderColumn(view, body, m, isToday) {
  const plugin = view.plugin;
  const col = calendarMk(body, 'div', 'iplan-hours-col');
  col.setAttribute('data-day', m.day);
  if (isToday) col.classList.add('is-today');
  const b = m.bounds;
  // the working hours, lifted: the morning and the afternoon (lunch, and
  // the hours outside the day, stay darker)
  /** @param {number} from @param {number} to */
  const work = (from, to) => { if (to > from) calendarPlace(calendarMk(col, 'div', 'iplan-hours-work'), from, to - from); };
  work(b.dayStart, b.split);
  work(b.resume, b.dayEnd);
  calendarMk(col, 'div', 'iplan-hours-lines').setAttribute('aria-hidden', 'true');
  const split = calendarMk(col, 'div', 'iplan-hours-split');
  calendarPlace(split, b.split, 0);
  split.setAttribute('aria-hidden', 'true');

  // events: their calendar's colour, side by side when they overlap
  const lanes = calendarEventLanes([...m.timed, ...(m.routines || [])]);
  for (const t of m.timed) {
    const box = calendarMk(col, 'div', 'iplan-hours-event');
    calendarPlace(box, t.start, Math.max(t.end - t.start, 15));
    const lane = lanes.get(t) || { lane: 0, lanes: 1 };
    box.style.setProperty('--iplan-hours-lane', String(lane.lane));
    box.style.setProperty('--iplan-hours-lanes', String(lane.lanes));
    box.setAttribute('data-event-key', t.key);
    box.setAttribute('tabindex', '0');
    box.setAttribute('role', 'button');
    if (t.ev.feedColor) box.classList.add(`iplan-cal-${clampSwatch(t.ev.feedColor)}`);
    if ((t.end - t.start) * CAL_PX_PER_MIN < 30) box.classList.add('is-short');
    box.setAttribute('aria-label', `${t.ev.title}, ${fmtTimeHM(t.ev.start)} to ${fmtTimeHM(t.ev.end || t.ev.start)}${t.ev.feedName ? ', ' + t.ev.feedName : ''}`);
    calendarMk(box, 'span', 'iplan-hours-title', t.ev.title);
    calendarMk(box, 'span', 'iplan-hours-meta', `${fmtTimeHM(t.ev.start)} - ${fmtTimeHM(t.ev.end || t.ev.start)}`);
    box.addEventListener('click', (e) => showCalendarEventMenu(plugin, t.ev, e, box));
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      showCalendarEventMenu(plugin, t.ev, null, box);
    });
  }

  // routines at their own time, beside an event they overlap
  for (const r of m.routines || []) {
    const box = calendarRenderItem(view, col, r);
    const lane = lanes.get(r) || { lane: 0, lanes: 1 };
    if (lane.lanes > 1) {
      box.classList.add('is-laned');
      box.style.setProperty('--iplan-hours-lane', String(lane.lane));
      box.style.setProperty('--iplan-hours-lanes', String(lane.lanes));
    }
  }

  // 1.12.0: the tasks stack in a rail beside the events, one rail per
  // half, in their order, sized by how long they take; never at a clock
  // time. Events and routines keep the left part of the column.
  // 1.12.1: a day with no tasks keeps its whole width for the events;
  // its (empty) rails show only while a task is dragged.
  view._calRails = view._calRails || new Map();
  for (const [half, from, to] of /** @type {Array<[Half, number, number]>} */ ([['am', b.dayStart, b.split], ['pm', b.resume, b.dayEnd]])) {
    if (to <= from) continue;
    const rail = calendarRenderRail(view, col, m, half, from, to);
    view._calRails.set(`${m.day}|${half}`, rail);
    if (!rail.classList.contains('is-empty')) col.classList.add('has-rail');
  }

  if (isToday) {
    const now = calendarMk(col, 'div', 'iplan-hours-now');
    now.setAttribute('aria-hidden', 'true');
    view._calNow = now;
    calendarUpdateNow(view);
  }
  return col;
}

// The tasks of one half, in the order the rail draws them, each with the
// gap it sits in and the event it comes after (only when it says so).
/** @param {CalendarDayModel} m @param {Half} half @param {string | null} hlPath @returns {CalendarRailTask[]} */
function calendarRailTasks(m, half, hlPath) {
  /** @type {CalendarRailTask[]} */
  const out = [];
  for (const g of m.gaps) {
    if (g.half !== half) continue;
    const ev = g.after ? m.timed.find((t) => t.key === g.after) : null;
    for (const x of g.items) {
      if (x.kind !== 'task') continue;
      const after = x.item && x.item.plannedAfter ? (g.after || null) : null;
      out.push({ path: x.path, duration: x.duration, highlight: x.path === hlPath, after, afterTitle: after && ev ? ev.ev.title : '', gap: g, x });
    }
  }
  return out;
}

/** @param {BoardView} view @param {HTMLElement} col @param {CalendarDayModel} m @param {Half} half @param {number} from @param {number} to @returns {CalendarRailEl} */
function calendarRenderRail(view, col, m, half, from, to) {
  const plugin = view.plugin;
  const today = todayStr();
  const hlPath = view._calHl ? view._calHl.get(m.day) || null : null;
  const tasks = calendarRailTasks(m, half, hlPath);
  // 1.12.1: the Highlight is never cut: its block is as tall as its title
  // needs at the rail's width (read from the pane, never the window).
  const railW = calendarRailWidthPx(view, m);
  for (const t of tasks) if (t.highlight) t.minPx = railHighlightMinPx(t.x.title, railW, !!t.duration);
  const busy = [...m.timed.filter((t) => t.half === half), ...(m.routines || []).filter((r) => r.half === half)];
  const freeMin = railFreeMinutes(from, to, busy);
  const railPx = (to - from) * CAL_PX_PER_MIN;
  const layout = calendarRailLayout({ railPx, freeMin, tasks });
  /** @type {CalendarRailEl} */
  const rail = calendarMk(col, 'div', 'iplan-rail');
  calendarPlace(rail, from, to - from);
  rail.setAttribute('data-half', half);
  // A half with no tasks draws no rail; it shows only while a task is
  // dragged, as the place to drop it.
  if (!tasks.length) rail.classList.add('is-empty');
  rail.setAttribute('role', 'group');
  const need = tasks.reduce((s, t) => s + (durationMinutesOf(t.duration) || 0), 0);
  rail.setAttribute('aria-label', `${WEEKDAY_LONG[dayIndexOf(m.day)]} ${halfWord(half)}: ${tasks.length} task${tasks.length === 1 ? '' : 's'}${need ? `, ${fmtDuration(need)}` : ''}${layout.over ? `, ${fmtDuration(layout.overMin)} more than the free time` : ''}. No clock time.`);
  if (layout.contentPx > railPx) rail.style.minHeight = `${layout.contentPx}px`;
  for (const d of layout.dividers) {
    const line = calendarMk(rail, 'div', 'iplan-rail-after', d.text);
    line.style.top = `${d.top}px`;
    line.setAttribute('aria-hidden', 'true');
  }
  tasks.forEach((t, i) => {
    const blk = layout.blocks[i];
    /** @type {Partial<BoardItem>} */
    const it = t.x.item || {};
    const box = calendarMk(rail, 'div', 'iplan-rail-block');
    box.style.top = `${blk.top}px`;
    box.style.height = `${blk.height}px`;
    box.setAttribute('data-path', t.path);
    box.setAttribute('tabindex', '0');
    box.setAttribute('role', 'button');
    if (t.x.done) box.classList.add('is-done');
    if (blk.short) box.classList.add('is-short');
    if (blk.highlight) box.classList.add('is-highlight');
    if (blk.highlight && m.day === today) {
      box.classList.add('is-today');
      const star = calendarMk(box, 'span', 'iplan-rail-star');
      star.setAttribute('aria-hidden', 'true');
      setIcon(star, 'star');
    } else {
      // 1.12.4: every other task wears its badge in the rail: Weekly Goal,
      // Speedy or Task.
      box.appendChild(typeBadgeEl(box.ownerDocument, taskBadgeKind(it), 'iplan-rail-star'));
    }
    const railTitle = calendarMk(box, 'span', 'iplan-rail-title', t.x.title);
    if (blk.highlight) railTitle.setAttribute('title', t.x.title);
    const part = plugin.partOfItem ? plugin.partOfItem(it) : null;
    const meta = [t.duration ? fmtDuration(t.duration) : '', part ? part.name : ''].filter(Boolean).join(' · ');
    if (meta) calendarMk(box, 'span', 'iplan-rail-meta', meta);
    if (showsSourceMark(it.source)) { const sm = sourceMarkEl(it.source); sm.classList.add('iplan-rail-source'); box.appendChild(sm); }
    box.setAttribute('aria-label', `${blk.highlight && m.day === today ? 'Highlight: ' : ''}${t.x.title}${meta ? `, ${meta}` : ''}${t.after ? `, after ${t.afterTitle}` : ''}`);
    const open = () => { if (plugin.noteFocusedCard) plugin.noteFocusedCard(t.path, box); plugin.openTask(t.path); };
    box.addEventListener('click', open);
    box.addEventListener('keydown', (e) => {
      if (cardMenuKey(e)) { e.preventDefault(); const r = box.getBoundingClientRect(); showCardMenu(plugin, it, view, { x: r.left, y: r.bottom + 2 }); return; }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      open();
    });
    box.addEventListener('contextmenu', (e) => { e.preventDefault(); showCardMenu(plugin, it, view, { x: e.clientX, y: e.clientY }); });
    calendarMakeDraggable(view, box, t.path);
  });
  if (layout.over) {
    rail.classList.add('is-over');
    const narrow = view._calWeekNarrow;
    const o = calendarMk(rail, 'div', 'iplan-rail-over');
    o.style.top = `${layout.overTop}px`;
    o.setAttribute('title', layout.overLabel);
    // over always wears its triangle and its words: never a ring or a star,
    // so it is never taken for the Highlight's gold
    const ic = calendarMk(o, 'span', 'iplan-over-icon'); ic.setAttribute('aria-hidden', 'true'); setIcon(ic, 'triangle-alert');
    calendarMk(o, 'span', null, narrow ? layout.overShort : layout.overText);
  }
  rail._iplan = { layout, tasks, half, day: m.day };
  return rail;
}

// Where a drop lands in the hours. Into a rail: its half, the place among
// its blocks and that place's gap. Beside the events: the half by height
// and the gap after the last event that ends above the drop, at its end.
/** @param {BoardView} view @param {HTMLElement} col @param {number} clientY @param {CalendarRailEl | null} railEl @returns {CalendarDropSpot | null} */
function calendarDropAt(view, col, clientY, railEl) {
  const day = col.getAttribute('data-day');
  const model = view._calModels && view._calModels.get(day);
  if (!model) return null;
  const path = view._dragPath;
  if (railEl && railEl._iplan) {
    const { layout, tasks, half } = railEl._iplan;
    const y = clientY - railEl.getBoundingClientRect().top;
    const { slot } = railDropSlot(layout, y, tasks);
    const target = tasks[slot] && tasks[slot].path === path ? tasks[slot + 1] : tasks[slot];
    if (target) {
      const others = target.gap.items.filter((x) => x.path !== path);
      return { day, model, gap: target.gap, slot: others.findIndex((x) => x.path === target.path), half };
    }
    const lastOther = [...tasks].reverse().find((t) => t.path !== path);
    const gap = lastOther ? lastOther.gap : model.gaps.find((g) => g.half === half);
    return gap ? { day, model, gap, slot: undefined, half } : null;
  }
  const minute = (clientY - col.getBoundingClientRect().top) / CAL_PX_PER_MIN;
  const b = model.bounds;
  const half = minute < (b.split + b.resume) / 2 ? 'am' : 'pm';
  const after = eventsDropAfter(model.timed, minute, half);
  const own = model.gaps.filter((g) => g.half === half);
  const gap = own.find((g) => (g.after || null) === after) || own[own.length - 1] || null;
  return gap ? { day, model, gap, slot: undefined, half } : null;
}

// The words a drop says: "Fri afternoon, after Client call. No clock time."
/** @param {CalendarDayModel} model @param {ReturnType<typeof calendarDropPlan>} plan */
function calendarDropSaid(model, plan) {
  const ev = plan.after ? model.timed.find((t) => t.key === plan.after) : null;
  return `${WEEKDAY_SHORT[dayIndexOf(plan.day)]} ${halfWord(plan.half)}${ev ? `, after ${ev.ev.title}` : ''}. No clock time.`;
}

/** @param {BoardView} view @param {HTMLElement} col @param {CalendarRoutineBlock | CalendarGapItem} x */
function calendarRenderItem(view, col, x) {
  const plugin = view.plugin;
  const box = calendarMk(col, 'div', `iplan-hours-item ${x.kind === 'routine' ? 'is-routine' : 'is-task'}`);
  calendarPlace(box, x.top, x.height);
  box.setAttribute(x.kind === 'routine' ? 'data-routine' : 'data-path', x.path);
  box.setAttribute('tabindex', '0');
  box.setAttribute('role', 'button');
  if (x.done) box.classList.add('is-done');
  if (x.height * CAL_PX_PER_MIN < 40) box.classList.add('is-short');
  const hx = x.kind === 'routine' ? null : (typeof plugin.itemAt === 'function' ? plugin.itemAt(x.path) : null);
  box.appendChild(typeBadgeEl(box.ownerDocument, x.kind === 'routine' ? 'routine' : taskBadgeKind(hx), 'iplan-hours-badge'));
  calendarMk(box, 'span', 'iplan-hours-title', x.title);
  const meta = x.kind === 'routine' ? routineTimeLabel(x.occ) : (x.duration ? fmtDuration(x.duration) : '');
  if (meta) calendarMk(box, 'span', 'iplan-hours-meta', meta);
  box.setAttribute('aria-label', `${x.title}${meta ? ', ' + meta : ''}${x.kind === 'routine' ? ', routine' : ''}`);
  const open = () => { if (x.kind === 'task' && plugin.noteFocusedCard) plugin.noteFocusedCard(x.path, box); plugin.openTask(x.path); };
  box.addEventListener('click', open);
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    open();
  });
  if (x.kind === 'task') calendarMakeDraggable(view, box, x.path);
  return box;
}

// A box drags like a card: the path as text, so the tray takes it back off
// its day (the tray's own drop) and the hours take it into a gap.
/** @param {BoardView} view @param {HTMLElement} node @param {string} path */
function calendarMakeDraggable(view, node, path) {
  node.setAttribute('draggable', 'true');
  node.draggable = true;
  node.addEventListener('dragstart', (e) => {
    if (e.dataTransfer) { e.dataTransfer.setData('text/plain', path); e.dataTransfer.effectAllowed = 'move'; }
    view._dragPath = path;
    node.classList.add('is-dragging');
    if (node.ownerDocument && node.ownerDocument.body) node.ownerDocument.body.classList.add('iplan-dragging');
  });
  node.addEventListener('dragend', () => {
    node.classList.remove('is-dragging');
    if (node.ownerDocument && node.ownerDocument.body) node.ownerDocument.body.classList.remove('iplan-dragging');
  });
}

// Where a pointer over a column would drop: the day's model, the gap and the
// slot. Pure apart from reading the column's box.
/** @param {BoardView} view @param {HTMLElement} col @param {number} clientY @param {HTMLElement | null} [eventEl] */
function calendarDropTarget(view, col, clientY, eventEl) {
  const day = col.getAttribute('data-day');
  const model = view._calModels && view._calModels.get(day);
  if (!model) return null;
  const rect = col.getBoundingClientRect();
  const minute = (clientY - rect.top) / CAL_PX_PER_MIN;
  /** @type {string | null} */
  let key = null;
  let upper = false;
  if (eventEl) {
    key = eventEl.getAttribute('data-event-key');
    const r = eventEl.getBoundingClientRect();
    upper = clientY < r.top + r.height / 2;
  }
  const gap = calendarDropGap(model, minute, key, upper);
  if (!gap) return null;
  const preview = calendarDropPreview(gap, view._dragPath, key ? (upper ? gap.end : gap.start) : minute);
  return { day, model, gap, minute, preview };
}

/** @param {BoardView} view */
function calendarClearDropLight(view) {
  if (view._calLit) view._calLit.classList.remove('is-drop');
  view._calLit = null;
  if (view._calGhost) view._calGhost.remove();
}

/** @param {BoardView} view @param {HTMLElement} body */
function calendarWireDrops(view, body) {
  /** @param {DragEvent} e @returns {CalendarRailEl | null} */
  const railOf = (e) => (e.target && /** @type {Element} */ (e.target).closest ? /** @type {Element} */ (e.target).closest('.iplan-rail') : null);
  body.addEventListener('dragover', (e) => {
    const col = e.target && /** @type {Element} */ (e.target).closest ? /** @type {Element} */ (e.target).closest('.iplan-hours-col') : null;
    if (!col) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    view._calDragActive = true;
    const target = calendarDropAt(view, col, e.clientY, railOf(e));
    const lit = target ? [.../** @type {NodeListOf<HTMLElement>} */ (col.querySelectorAll('.iplan-rail'))].find((r) => r.getAttribute('data-half') === target.half) || null : null;
    if (lit !== view._calLit) {
      if (view._calLit) view._calLit.classList.remove('is-drop');
      if (lit) lit.classList.add('is-drop');
      view._calLit = lit;
    }
  });
  body.addEventListener('dragleave', (e) => {
    if (e.relatedTarget && body.contains(/** @type {Node} */ (e.relatedTarget))) return;
    calendarClearDropLight(view);
  });
  body.addEventListener('drop', (e) => {
    const col = e.target && /** @type {Element} */ (e.target).closest ? /** @type {Element} */ (e.target).closest('.iplan-hours-col') : null;
    if (!col) return;
    e.preventDefault();
    const path = e.dataTransfer ? e.dataTransfer.getData('text/plain') : view._dragPath;
    if (path && !view._dragPath) view._dragPath = path;
    const target = calendarDropAt(view, col, e.clientY, railOf(e));
    calendarClearDropLight(view);
    view._calDragActive = false;
    if (!path || !target) { calendarFlushRender(view); return; }
    calendarDrop(view, path, target.day, target.gap, target.slot);
  });
}

/** @param {BoardView} view */
function calendarFlushRender(view) {
  view._calDragActive = false;
  view._dragPath = null;
  calendarClearDropLight(view);
  if (view._calRenderPending) { view._calRenderPending = false; view.render(); }
}

// A phone or a narrow pane shows one day; a sideways swipe goes to the next
// or the previous one.
/** @param {BoardView} view @param {HTMLElement} scroll */
function calendarWireSwipe(view, scroll) {
  /** @type {{ x: number, y: number } | null} */
  let start = null;
  scroll.addEventListener('pointerdown', (e) => { start = { x: e.clientX, y: e.clientY }; });
  scroll.addEventListener('pointerup', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) < CAL_SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const cal = calendarStateOf(view);
    view.cal = { range: cal.range, start: addDays(cal.start, dx < 0 ? 1 : -1) };
    view.render();
  });
}

/** @param {BoardView} view */
function calendarUpdateNow(view) {
  const now = view._calNow;
  if (!now || !now.isConnected) return;
  const d = new Date();
  calendarPlace(now, d.getHours() * 60 + d.getMinutes(), 0);
}

// Events are read-only here: a click says where they change, and offers the
// event's own link.
/** @param {IcorPlannerPlugin} plugin @param {CalendarEvent} ev @param {MouseEvent | null} mouse @param {HTMLElement | null} [anchorEl] */
function showCalendarEventMenu(plugin, ev, mouse, anchorEl) {
  const menu = new Menu();
  menu.addItem((mi) => mi.setTitle('You change it in your calendar').setIcon('calendar').setDisabled(true));
  const feed = calendarFeedFor(plugin.withSecrets(), ev);
  const link = calendarEventLink(ev, feed ? feedUrl(feed) : '');
  if (link) menu.addItem((mi) => mi.setTitle(link.label).setIcon('external-link').onClick(() => window.open(link.url, '_external')));
  menu.addItem((mi) => mi.setTitle('Details').setIcon('info').onClick(() => new EventDetailModal(plugin.app, ev, feed, plugin.manifest.id).open()));
  if (mouse && Number.isFinite(mouse.clientX)) menu.showAtMouseEvent(mouse);
  else if (anchorEl && anchorEl.getBoundingClientRect) {
    const r = anchorEl.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom });
  }
  return { menu, link };
}

/* ---- wiring --------------------------------------------------------------- */

// From the board's onOpen: the V key, undo, the drag bookkeeping, the
// selection the switch keeps, and the now line's minute.
/** @param {BoardView} view */
function calendarLensWire(view) {
  const doc = calendarDocOf(view);
  // 1.12.0: V and Cmd/Ctrl Z only while the focus is in the Planner's view
  // (never while typing); Undo in both lenses, while its notice is up.
  view.registerDomEvent(view.containerEl || view.contentEl, 'keydown', (e) => {
    if (calendarLensKey(e)) { e.preventDefault(); switchLens(view); return; }
    const u = view.plugin._calUndo;
    if (u && Date.now() - (u.at || 0) < 6000 && calendarUndoKey(e)) { e.preventDefault(); void calendarUndo(view.plugin); }
  });
  view.registerDomEvent(doc, 'dragend', () => { if (view.lens === 'calendar') calendarFlushRender(view); });
  view.registerDomEvent(view.contentEl, 'focusin', (e) => {
    const node = e.target && /** @type {Element} */ (e.target).closest ? /** @type {Element} */ (e.target).closest('[data-path], [data-routine], [data-event-key]') : null;
    if (node) view._lensSel = calendarSelOf(node);
  });
  view.registerDomEvent(view.contentEl, 'dragstart', (e) => {
    const node = e.target && /** @type {Element} */ (e.target).closest ? /** @type {Element} */ (e.target).closest('[data-path]') : null;
    view._dragPath = node ? node.getAttribute('data-path') : null;
  });
  view.registerInterval(window.setInterval(() => calendarUpdateNow(view), 60000));
}

/** @param {IcorPlannerPlugin} plugin */
function registerCalendarLensCommands(plugin) {
  plugin.addCommand({
    id: 'switch-planner-calendar',
    name: 'Switch Planner and Calendar',
    checkCallback: (checking) => {
      const view = plugin.app.workspace.getActiveViewOfType(PlannerBoardView);
      if (!view) return false;
      if (!checking) switchLens(view);
      return true;
    },
  });
}

export {
  CAL_PX_PER_HOUR, CAL_OPEN_AT_MIN, CAL_SQUEEZE_MIN, CAL_RANGES, calendarEventKey, calendarDayBounds,
  calendarTimedEvents, calendarGaps, calendarAnchoredOrders, anchoredLaneCell, calendarAnchorOf, calendarGapAfter,
  calendarGapAt, calendarDayModel, calendarDaySignature, calendarDayModelCached, calendarEventLanes, calendarDropGap,
  calendarDropPreview, calendarDropPlan, calendarEventLink, lensKey, calendarFromPlanner, plannerFromCalendar,
  lensSwitchState, calendarRangeDays, calendarRangeStep, calendarLensKey, calendarUndoKey, calendarVtName,
  calendarVtIdOf, calendarVtNameCards, calendarVtTune, runLensTransition, calendarStateOf, calendarLensStateOf,
  calendarLensSetState, calendarLensTakesRender, calendarLensOption, calendarRestoreSelection, switchLens,
  calendarPlanBefore, calendarPlanWrite, calendarUndoNotice, calendarUndo, calendarApplyPatch, calendarDrop,
  calendarTitleOf, calendarRangeOf, calendarActivePage, renderLensSwitch, calendarLensRender, calendarDayShort,
  calendarBuildModels, calendarRenderGrid, calendarDropTarget, showCalendarEventMenu, calendarLensWire,
  registerCalendarLensCommands,
};
