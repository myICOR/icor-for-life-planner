/* ICOR Planner: Speedies, the day's workload, shallow-work blocks and the Today list. */
import * as IcorKit from '../icor-kit/index.ts';
import { Menu, Modal, FuzzySuggestModal } from '../obsidian.js';
import { DEFAULT_SETTINGS } from '../core/structure.js';
import { pad2, todayStr, mondayOf, localDayStr, fmtDayNumNear } from '../util/dates.js';
import { hmToMin } from '../util/text.js';
import { durationMinutesOf, normalizeLinkedNote, isDone } from '../model/items.js';
import { qaDurationOf, fmtDuration } from '../model/quick-add.js';
import {
  normalizeWeekdays, routineTypeOf, normalizeHM, fmtMin, routineDefaultsOf, routineWeekdaysDefaultOf,
  validateRoutineInput,
} from '../model/routines.js';
import { isoWeekOf } from '../model/weeks.js';
import { markInkPlugin, markCheckState, statusGlyphEl } from './cards.js';
import { SPEEDY_BATCH_KEYS } from './board.js';
import { weeklyGoalsIn, highlightGoalOn } from '../projects/weekly-goals.js';
import { WEEKDAY_SHORT, dayIndexOf, weeklyGoalMissed } from '../interface/parts.js';
import { plannerItems } from '../model/vault-index.js';

/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {Frontmatter[string]} FmValue A frontmatter value as Obsidian read it. */
/** @typedef {import('../model/completion.js').BoardItem} BoardItem */
/** @typedef {import('../model/routines.js').RoutineOccurrence} RoutineOccurrence */
/** @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {'speedy' | 'task'} ItemKind */
/** @typedef {Record<string, FmValue>} ApiInput An object another plugin hands the API (plugin.js ApiInput): plain values, each checked before it is read. */
/** @typedef {{ id?: FmValue, name?: FmValue, start?: FmValue, minutes?: FmValue }} SpeedyBlockIn A block as data.json or a caller has it, before normalizeSpeedyBlocks. */
/** @typedef {import('../core/structure.js').SpeedyBlock} SpeedyBlock */
/**
 * @typedef {object} SpeedyDayBlock A shallow-work block of one day: a routine that holds Speedies, or a block of the settings.
 * @property {string} id `routine:<path>` or `block:<id>`
 * @property {string} name
 * @property {string} start HH:MM
 * @property {number} minutes
 * @property {'routine' | 'block'} kind
 */
/** @template {BoardItem} T @typedef {{ block: SpeedyDayBlock, items: T[], minutes: number, open: number }} SpeedyBucket A block's Speedies on a day. */
/** @typedef {ReturnType<typeof daySummary>} DaySummary */
/** @typedef {{ b: string } | { over: string }} StatusPart A bold amount, or the over-capacity words, in the Today status line. */
/** @typedef {{ cls: string, icon?: string, text?: string, title?: string }} RowMetaPart One piece of a Today row's meta. */

/* ========================================================================== *
 * Speedies (1.4.0): Tasks and Speedies, the day's workload, shallow-work blocks
 *
 * The ICOR rules (Journey Book, Task Management; lessons "Tasks vs Speedies
 * vs Reminders", "Workflow 5: Speedies", "Batching"):
 *   - a Speedy takes under 15 minutes, a Task 15 minutes or more;
 *   - a Speedy needs only its day: capture and plan in one go;
 *   - Speedies are done in batches, in the shallow-work blocks of the day
 *     (the morning and afternoon routines), never scattered through it;
 *   - a day holds 7 to 10 things, Speedies included; deep work is Tasks.
 * A task note says which it is in `kind` (task, speedy); a Todoist or
 * ClickUp label "speedy" is the same thing at the source, both ways. A
 * Speedy waits in a block in `speedy_block`: `routine:<routine note path>`
 * or `block:<id>` of a block from the settings (speedyBlocks).
 * ========================================================================== */

const SPEEDY_LABEL = 'speedy';
const SPEEDY_MAX_MINUTES = 15;
// The day's guideline: 7 to 10 things; more than 10 is said, quietly.
const DAY_ITEMS_MIN = 7;
const DAY_ITEMS_MAX = 10;

/** @param {FmValue} tags */
function hasSpeedyLabel(tags) {
  return Array.isArray(tags) && tags.some((t) => String(t == null ? '' : t).trim().toLowerCase().replace(/^#/, '') === SPEEDY_LABEL);
}
// What a note says it is: its `kind`, else the source's label, else a Task.
/** @param {FmValue} raw @param {FmValue} tags @returns {ItemKind} */
function itemKindOf(raw, tags) {
  const k = String(raw == null ? '' : raw).trim().toLowerCase();
  if (k === 'speedy' || k === 'task') return k;
  return hasSpeedyLabel(tags) ? 'speedy' : 'task';
}
// What a typed line makes: a Speedy when it says "speedy" or takes under 15
// minutes, else a Task.
/** @param {{ kind?: string | null, duration?: FmValue, durationMinutes?: FmValue } | null | undefined} p @returns {ItemKind} */
function kindOfParsed(p) {
  if (!p) return 'task';
  if (p.kind === 'speedy') return 'speedy';
  // 1.5.2: a line that says "task" is a Task, however short.
  if (p.kind === 'task') return 'task';
  const d = durationMinutesOf(p.duration != null ? p.duration : p.durationMinutes);
  return d != null && d < SPEEDY_MAX_MINUTES ? 'speedy' : 'task';
}
// After a sync: the kind the source's label now says, when the label was
// added or taken off there since the note's last pull; null when unchanged.
/** @param {FmValue} priorTags @param {FmValue} sourceTags @returns {ItemKind | null} */
function kindAfterSync(priorTags, sourceTags) {
  const before = hasSpeedyLabel(priorTags);
  const after = hasSpeedyLabel(sourceTags);
  if (before === after) return null;
  return after ? 'speedy' : 'task';
}
// The source's labels with the speedy label on or off, the rest as they were.
/** @param {FmValue} tags @param {boolean} on */
function tagsWithSpeedy(tags, on) {
  const rest = (Array.isArray(tags) ? tags : []).filter((t) => !hasSpeedyLabel([t]));
  return on ? [...rest, SPEEDY_LABEL] : rest;
}

/* ---- the day's workload ---- */

// "5 h 05 min", "45 min", "2 h": the time card's long form.
/** @param {number | string | null | undefined} min */
function fmtDurationLong(min) {
  const n = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${pad2(m)} min` : `${h} h`;
}
// A day's work: the minutes of its Tasks (deep) and Speedies (shallow), the
// number of things on it, against what a day holds.
/** @param {ReadonlyArray<BoardItem | null | undefined> | null | undefined} items @param {string} day @param {number | null | undefined} capacityHours */
function daySummary(items, day, capacityHours) {
  let deep = 0;
  let shallow = 0;
  let count = 0;
  for (const it of items || []) {
    if (!it || it.ghost === true || it.plannedDay !== day) continue;
    count += 1;
    const m = durationMinutesOf(it.durationMinutes) || 0;
    if (it.kind === 'speedy') shallow += m; else deep += m;
  }
  const capacity = Math.round((Number(capacityHours) || 0) * 60);
  const minutes = deep + shallow;
  return { minutes, deep, shallow, count, capacity, over: capacity > 0 && minutes > capacity, crowded: count > DAY_ITEMS_MAX };
}
// The same for a set of tasks without a day (a project's open tasks).
/** @param {ReadonlyArray<BoardItem | null | undefined> | null | undefined} items */
function workSummary(items) {
  let deep = 0;
  let shallow = 0;
  let count = 0;
  for (const it of items || []) {
    if (!it || isDone(it)) continue;
    count += 1;
    const m = durationMinutesOf(it.durationMinutes) || 0;
    if (it.kind === 'speedy') shallow += m; else deep += m;
  }
  return { minutes: deep + shallow, deep, shallow, count };
}
/** @param {import('../model/quick-add.js').DaySplitSummary} sum */
function summarySplitText(sum) {
  return `Deep work ${fmtDuration(sum.deep)} in Tasks, shallow work ${fmtDuration(sum.shallow)} in Speedies, ${sum.count} thing${sum.count === 1 ? '' : 's'} (a day holds ${DAY_ITEMS_MIN} to ${DAY_ITEMS_MAX})`;
}
/** @param {number} n */
function countNoteText(n) {
  return `${n} things on one day. A day holds ${DAY_ITEMS_MIN} to ${DAY_ITEMS_MAX}, Speedies included: move some to another day.`;
}
// The time card of the Today list, as data.
/** @param {DaySummary} sum */
function timeCardModel(sum) {
  const fill = sum.capacity > 0 ? Math.min(100, Math.round((sum.minutes / sum.capacity) * 100)) : 0;
  return {
    planned: fmtDurationLong(sum.minutes),
    of: sum.capacity > 0 ? `planned of ${fmtDurationLong(sum.capacity)}` : 'planned',
    fill,
    over: sum.over,
    split: `Deep ${fmtDuration(sum.deep)} · Shallow ${fmtDuration(sum.shallow)} · ${sum.count} of ${DAY_ITEMS_MAX} things`,
    note: sum.crowded ? countNoteText(sum.count) : null,
  };
}

/* ---- shallow-work blocks ---- */

// A routine holds Speedies when its note says `speedies: true`; without
// it, a morning or an afternoon routine does (the two shallow-work blocks
// of the ICOR day) and an evening one does not.
/** @param {{ speedies?: FmValue } | null | undefined} fm @param {string | null | undefined} routineType @returns {boolean} */
function routineHoldsSpeedies(fm, routineType) {
  if (fm && fm.speedies === true) return true;
  if (fm && fm.speedies === false) return false;
  return routineType === 'morning' || routineType === 'afternoon';
}
// The blocks of the settings (speedyBlocks): { id, name, start, minutes }.
/** @param {Array<SpeedyBlockIn | null | undefined> | null | undefined} raw @returns {SpeedyBlock[]} */
function normalizeSpeedyBlocks(raw) {
  /** @type {SpeedyBlock[]} */
  const out = [];
  const seen = new Set();
  for (const b of Array.isArray(raw) ? raw : []) {
    if (!b || typeof b !== 'object') continue;
    const id = String(b.id == null ? '' : b.id).trim();
    const start = normalizeHM(b.start);
    const minutes = Math.round(Number(b.minutes));
    if (!/^[a-z0-9-]{1,40}$/i.test(id) || !start || !Number.isFinite(minutes) || minutes < 5 || minutes > 240 || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: String(b.name == null ? '' : b.name).trim(), start, minutes });
  }
  return out;
}
// A new block from one typed line: "16:30 30m", "Speedies after lunch 13:30 45m".
// The length is 30 minutes when the line names none.
/** @param {string | null | undefined} text @param {string} [id] @returns {SpeedyBlock | null} */
function speedyBlockFromText(text, id) {
  const words = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
  /** @type {string | null} */
  let start = null;
  /** @type {number | null} */
  let minutes = null;
  /** @type {string[]} */
  const rest = [];
  for (const w of words) {
    /** @type {string | null} */
    const hm = start == null ? normalizeHM(w.replace(/[.,]$/, '')) : null;
    if (hm) { start = hm; continue; }
    /** @type {number | null} */
    const d = minutes == null ? qaDurationOf(w.toLowerCase()) : null;
    if (d != null) { minutes = d; continue; }
    rest.push(w);
  }
  if (!start) return null;
  return { id: id || `b-${Date.now().toString(36)}`, name: rest.join(' '), start, minutes: minutes || 30 };
}
// The shallow-work blocks of a day: its routines that hold Speedies (not
// skipped), and the blocks of the settings, in time order.
/** @param {ReadonlyArray<RoutineOccurrence | null | undefined> | null | undefined} routineOccs @param {Array<SpeedyBlockIn | null | undefined> | null | undefined} custom @returns {SpeedyDayBlock[]} */
function speedyBlocksFor(routineOccs, custom) {
  /** @type {SpeedyDayBlock[]} */
  const out = [];
  for (const o of routineOccs || []) {
    if (!o || !o.routine || o.skipped) continue;
    const holds = typeof o.routine.holdsSpeedies === 'boolean' ? o.routine.holdsSpeedies : routineHoldsSpeedies(null, o.routine.routineType);
    if (!holds) continue;
    out.push({ id: `routine:${o.routine.path}`, name: o.routine.name, start: fmtMin(o.startMin), minutes: Math.max(0, o.endMin - o.startMin), kind: 'routine' });
  }
  for (const b of normalizeSpeedyBlocks(custom)) {
    out.push({ id: `block:${b.id}`, name: b.name || `Speedies ${b.start}`, start: b.start, minutes: b.minutes, kind: 'block' });
  }
  return out.sort((a, b) => hmToMin(a.start, 0) - hmToMin(b.start, 0) || a.name.localeCompare(b.name));
}
// 1.6.1: a block named by a caller (api.setTask's speedyBlock): its id
// ("block:…", "routine:…"), its name (any case, when one block has it),
// its start ("16:30") or both ("Speedies, 16:30", "Speedies 16:30").
// Null when no block of the day answers, or the name is not one block's.
/** @template {{ id: string | null, name: string, start: string }} B @param {ReadonlyArray<B> | null | undefined} blocks @param {FmValue} want @returns {B | null} */
function speedyBlockMatch(blocks, want) {
  const list = blocks || [];
  const w = String(want == null ? '' : want).trim();
  if (!w) return null;
  const byId = list.find((b) => b.id === w);
  if (byId) return byId;
  const norm = (/** @type {string | null | undefined} */ x) => String(x || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const hm = (/** @type {string} */ x) => { const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(x).trim()); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null; };
  const one = (/** @type {B[]} */ hits) => (hits.length === 1 ? hits[0] : null);
  const at = hm(w);
  if (at) return one(list.filter((b) => b.start === at));
  const both = /^(.*?)[,\s]+(\d{1,2}[:.]\d{2})$/.exec(w);
  if (both) {
    const t = hm(both[2]);
    const hit = one(list.filter((b) => b.start === t && norm(b.name) === norm(both[1])));
    if (hit) return hit;
  }
  return one(list.filter((b) => norm(b.name) === norm(w)));
}
// 1.6.1: a block as Do my Speedies heads it: "Speedies, 16:30" for a block
// that is itself called Speedies (never "Speedies · Speedies, 16:30"),
// "Speedies · Morning routine, 07:00" for a routine that holds Speedies.
/** @param {{ name?: string | null, start?: string | null } | null | undefined} block */
function speedyBatchHeading(block) {
  if (!block) return 'Speedies, not in a block yet';
  const name = String(block.name || '').trim();
  const where = block.start && !name.includes(block.start) ? `${name}, ${block.start}` : name;
  return /^speedies\b/i.test(name) ? where : `Speedies · ${where}`;
}
// 1.6.3 (R6): a block with the default name ("Speedies", "Speedies 16:30",
// what New Speedy block gives one without a name of its own).
/** @param {{ name?: string | null, kind?: string } | null | undefined} block */
function speedyBlockDefaultName(block) {
  return !!block && block.kind !== 'routine' && /^speedies(\s+\d{1,2}[:.]\d{2})?$/i.test(String(block.name || '').trim());
}
// The head of a block inside the Today list's Speedies section: a block
// with the default name goes by its time ("16:30 block", "15m of 30m");
// a block of your own name and a routine keep their name and show their
// start ("Morning routine", "07:00 · 15m of 60m"). `label` names the block
// for a screen reader.
/** @param {SpeedyDayBlock} block @param {number} minutes */
function speedyBucketHead(block, minutes) {
  const amount = `${minutes ? fmtDuration(minutes) : '0m'} of ${fmtDuration(block.minutes)}`;
  if (speedyBlockDefaultName(block)) return { name: `${block.start} block`, when: `\u00b7 ${amount}`, label: `${block.start} block` };
  return { name: block.name, when: `${block.start} \u00b7 ${amount}`, label: `${block.name}, ${block.start}` };
}

// 1.6.1: where Do my Speedies starts: the first open Speedy, never a done one.
/** @param {ReadonlyArray<BoardItem> | null | undefined} items */
function speedyBatchStart(items) {
  const i = (items || []).findIndex((it) => !isDone(it));
  return i >= 0 ? i : 0;
}

// The day's Speedies in their blocks, and the ones not in a block yet. A
// Speedy whose block is not there today waits with the loose ones.
/**
 * @template {BoardItem} T
 * @param {ReadonlyArray<T | null | undefined> | null | undefined} items @param {string} day @param {ReadonlyArray<SpeedyDayBlock> | null | undefined} blocks
 * @returns {{ buckets: SpeedyBucket<T>[], loose: T[] }}
 */
function speedyBuckets(items, day, blocks) {
  const buckets = (blocks || []).map((block) => /** @type {SpeedyBucket<T>} */ ({ block, items: [], minutes: 0, open: 0 }));
  /** @type {T[]} */
  const loose = [];
  const order = (/** @type {T} */ a, /** @type {T} */ b) => (a.plannedOrder || 0) - (b.plannedOrder || 0) || String(a.title).localeCompare(String(b.title));
  for (const it of items || []) {
    if (!it || it.ghost === true || it.kind !== 'speedy' || it.plannedDay !== day) continue;
    const b = buckets.find((x) => x.block.id === it.speedyBlock);
    if (b) b.items.push(it); else loose.push(it);
  }
  for (const b of buckets) {
    b.items.sort(order);
    b.minutes = b.items.reduce((n, it) => n + (durationMinutesOf(it.durationMinutes) || 0), 0);
    b.open = b.items.filter((it) => !isDone(it)).length;
  }
  return { buckets, loose: loose.sort(order) };
}
// The block "Do my Speedies" opens: the one we are in, else the next with
// open Speedies, else the first with open Speedies; null for none.
/** @template {BoardItem} T @param {ReadonlyArray<SpeedyBucket<T>> | null | undefined} buckets @param {number} nowMin @returns {SpeedyBucket<T> | null} */
function speedyBlockNow(buckets, nowMin) {
  const open = (buckets || []).filter((b) => b.open > 0);
  if (!open.length) return null;
  const inside = open.find((b) => nowMin >= hmToMin(b.block.start, 0) && nowMin < hmToMin(b.block.start, 0) + b.block.minutes);
  return inside || open.find((b) => hmToMin(b.block.start, 0) >= nowMin) || open[0];
}
// What Do my Speedies (its command, the Today list's S) opens: the block we
// are in or the next with open Speedies ({ id }), else the Speedies not in
// a block yet ({ id: null }) when one is open, else nothing (null).
/** @template {BoardItem} T @param {ReadonlyArray<SpeedyBucket<T>> | null | undefined} buckets @param {ReadonlyArray<T> | null | undefined} loose @param {number} nowMin @returns {{ id: string | null } | null} */
function speedyBatchTarget(buckets, loose, nowMin) {
  const b = speedyBlockNow(buckets, nowMin);
  if (b) return { id: b.block.id };
  return (loose || []).some((it) => !isDone(it)) ? { id: null } : null;
}
// The half of the day a block sits in, for the Speedy's card on the board.
/** @param {{ start: string }} block @param {string | null | undefined} splitHM @returns {'am' | 'pm'} */
function halfOfBlock(block, splitHM) {
  return hmToMin(block.start, 0) < hmToMin(splitHM, 13 * 60) ? 'am' : 'pm';
}

/* ---- the Today list ---- */

// Is this task the day's highlight? The highlight is a sentence in the week
// note; a task whose title it names (or that names it) wears the badge.
/** @param {string | null | undefined} highlight @param {string | null | undefined} title */
function highlightMatches(highlight, title) {
  const norm = (/** @type {string | null | undefined} */ x) => String(x == null ? '' : x).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const h = norm(highlight);
  const t = norm(title);
  if (!h || !t) return false;
  if (h === t) return true;
  const shorter = h.length < t.length ? h : t;
  return shorter.length >= 8 && (h.includes(t) || t.includes(h));
}
// The day's Tasks (not Speedies) in the Today list: the morning first, then
// the board's order.
/** @template {BoardItem} T @param {ReadonlyArray<T | null | undefined> | null | undefined} items @param {string} day @returns {T[]} */
function todayTasks(items, day) {
  return (items || [])
    .filter(/** @param {T | null | undefined} it @returns {it is T} */ (it) => it && it.ghost !== true && it.plannedDay === day && it.kind !== 'speedy')
    .sort((a, b) => ((a.plannedHalf === 'pm') - (b.plannedHalf === 'pm')) || ((b.weeklyGoal === true) - (a.weeklyGoal === true)) || ((a.plannedOrder || 0) - (b.plannedOrder || 0)));
}

// 1.18.0: the Today masthead's status, said once: "10m planned of 6h · 1 task · 31 left over" (a weekend has no
// capacity: "planned · weekend"). Pure.
/** @param {{ minutes: number, capacity: number, weekend?: boolean, over?: boolean, overText?: string }} L @param {number} tasks @param {number} leftOver */
function todayStatusParts(L, tasks, leftOver) {
  /** @type {Array<string | StatusPart>} */
  const out = [{ b: fmtDuration(L.minutes) || '0h' }, L.weekend ? ' planned · weekend' : ` planned of ${fmtDuration(L.capacity)}`];
  if (L.over) out.push(' · ', { over: L.overText });
  out.push(` · ${tasks} task${tasks === 1 ? '' : 's'}`);
  if (leftOver) out.push(` · ${leftOver} left over`);
  return out;
}
// 1.18.0: the Today page's two groups, as the Day mockup has them: the morning's Tasks and the afternoon's (a task
// planned on the day with no half reads as the morning, as the board puts it). Speedies have their own group. Pure.
/** @template {BoardItem} T @param {ReadonlyArray<T | null | undefined> | null | undefined} items @param {string} day */
function todayGroups(items, day) {
  /** @type {{ am: T[], pm: T[] }} */
  const out = { am: [], pm: [] };
  for (const it of todayTasks(items, day)) out[it.plannedHalf === 'pm' ? 'pm' : 'am'].push(it);
  return out;
}
// Left over, in the order the Today page lists it: a Weekly Goal that was not done first, then the rest as planned.
// Pure.
/** @template {BoardItem} T @param {ReadonlyArray<T> | null | undefined} left @param {string} today @returns {T[]} */
function leftOverOrder(left, today) {
  const all = left || [];
  return [...all.filter((i) => weeklyGoalMissed(i, today)), ...all.filter((i) => !weeklyGoalMissed(i, today))];
}
// What a Today row says at its right, in order, on its one line (1.18.0): the Highlight's gold star and word, else
// a Weekly Goal's star or a Speedy's bolt (bare glyphs, never an empty square); on a left-over row "Not done · Thu"
// for a missed Weekly Goal, else the day it was planned; then how long. The project and the source follow. Pure.
/** @param {BoardItem | null | undefined} it @param {{ highlight?: boolean, leftToday?: string | null, overdueOn?: string | null } | null | undefined} o */
function todayRowMeta(it, o) {
  const opt = o || {};
  /** @type {RowMetaPart[]} */
  const out = [];
  if (!it) return out;
  if (opt.highlight) {
    out.push({ cls: 'iplan-today-hl-star', icon: 'star' });
    out.push({ cls: 'iplan-today-hl-word', text: isDone(it) ? 'Highlight · done' : 'Highlight' });
  } else if (it.weeklyGoal) out.push({ cls: 'iplan-today-kind is-goal', icon: 'star', title: 'Weekly Goal' });
  else if (it.kind === 'speedy') out.push({ cls: 'iplan-today-kind is-speedy', icon: 'zap', title: 'Speedy' });
  if (opt.leftToday && it.plannedDay) {
    const sameWeek = mondayOf(it.plannedDay) === mondayOf(opt.leftToday);
    const when = sameWeek ? WEEKDAY_SHORT[dayIndexOf(it.plannedDay)] : fmtDayNumNear(it.plannedDay, opt.leftToday);
    if (weeklyGoalMissed(it, opt.leftToday)) out.push({ cls: 'iplan-today-missed', text: `Not done · ${when}` });
    else out.push({ cls: 'iplan-today-day', text: when });
  }
  // 1.23.0: on an Overdue row, the word and the day it was planned (or due), in warning red.
  if (opt.overdueOn) {
    const day = it.plannedDay && it.plannedDay < opt.overdueOn ? it.plannedDay : it.due;
    if (day) {
      const sameWeek = mondayOf(day) === mondayOf(opt.overdueOn);
      out.push({ cls: 'iplan-today-overdue-when', text: `Overdue · ${sameWeek ? WEEKDAY_SHORT[dayIndexOf(day)] : fmtDayNumNear(day, opt.overdueOn)}` });
    }
  }
  const mins = durationMinutesOf(it.durationMinutes);
  if (mins) out.push({ cls: 'iplan-today-dur', text: fmtDuration(mins) });
  return out;
}

// 1.23.0 (flow qualification F04-05): a project's empty fields to fold, in the schema's order: not required or quick
// (those stay as invitations), not shown above, not made by the plugin. Pure.
/**
 * @param {{ required?: string[], quick?: string[], fields?: string[] } | null | undefined} spec @param {Frontmatter | null | undefined} fm
 * @param {Set<string>} keep @param {Set<string>} shown @param {(value: FmValue) => boolean} blank @returns {string[]}
 */
function pvEmptyFields(spec, fm, keep, shown, blank) {
  if (!spec) return [];
  const order = [...(spec.required || []), ...(spec.quick || []), ...(spec.fields || [])].filter((x, i, a) => a.indexOf(x) === i);
  return order.filter((f) => !keep.has(f) && !shown.has(f) && blank((fm || {})[f]));
}
// A field's words: start_date is "Start date". Pure.
/** @param {string | null | undefined} field */
function pvFieldLabel(field) {
  const t = String(field || '').replace(/_/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

// 1.23.0 (flow qualification F03-06): open work that is overdue on `today`: planned on a day before it, or with no day
// planned and due before it. Ghosts are history, done work is done. Pure.
// 1.25.0 (ICOR-83): newest first. With 300 overdue tasks over five years, oldest first put 2021 on top and hid the task
// planned for last Monday behind "Show 295 more"; what slipped this week is what a member can still act on.
/** @template {BoardItem} T @param {ReadonlyArray<T | null | undefined> | null | undefined} items @param {string} today @returns {T[]} */
function overdueItems(items, today) {
  const late = (/** @type {T} */ i) => (i.plannedDay ? i.plannedDay < today : !!(i.due && i.due < today));
  const dayOf = (/** @type {T} */ i) => i.plannedDay || i.due || '';
  return (items || [])
    .filter(/** @param {T | null | undefined} i @returns {i is T} */ (i) => i && !isDone(i) && i.ghost !== true && late(i))
    .sort((a, b) => (dayOf(a) === dayOf(b) ? (a.plannedOrder || 0) - (b.plannedOrder || 0) : dayOf(b).localeCompare(dayOf(a))));
}

// The same day a month before `today` (the 31st falls on the month's last day). Pure.
/** @param {string} today */
function monthBefore(today) {
  const [y, m, d] = String(today).split('-').map(Number);
  const last = new Date(y, m - 1, 0).getDate();
  return localDayStr(new Date(y, m - 2, Math.min(d, last)));
}

// 1.25.0 (ICOR-83): the Overdue group in two: what slipped within the last month (shown), and what is older (folded
// under "N older than a month"). `list` is overdueItems' (newest first), so the split keeps its order. Pure.
/** @template {BoardItem} T @param {ReadonlyArray<T> | null | undefined} list @param {string} today */
function overdueSplit(list, today) {
  const cut = monthBefore(today);
  const dayOf = (/** @type {T} */ i) => i.plannedDay || i.due || '';
  /** @type {T[]} */
  const recent = [];
  /** @type {T[]} */
  const older = [];
  for (const it of list || []) (dayOf(it) < cut ? older : recent).push(it);
  return { recent, older, cut };
}

// Today's Highlight: the Weekly Goal planned on today (the first by board
// order), or null. Pure.
/** @template {BoardItem} T @param {ReadonlyArray<T> | null | undefined} items @param {string} today @returns {T | null} */
function todayHighlightOf(items, today) {
  return highlightGoalOn(weeklyGoalsIn(items, isoWeekOf(today), today), today) || null;
}

/* ---- the plain-Obsidian view of the tasks (1.4.0) ---- */

// `07 Planner/Tasks.base`: the open tasks in a table of Obsidian's own Bases,
// with their day, time, project and a done box to tick, so tasks can be
// listed and ticked with the Planner off. Written once, never over a file
// that is there.
/** @param {string | null | undefined} plannerRoot */
function tasksBaseText(plannerRoot) {
  const root = String(plannerRoot || DEFAULT_SETTINGS.plannerFolder).replace(/"/g, '');
  return [
    '# Your tasks, in plain Obsidian (Bases). Made by ICOR Planner; edit freely.',
    '# Tick "Done" to finish a task; the Planner reads the same field.',
    'filters:',
    '  and:',
    `    - file.inFolder("${root}")`,
    '    - file.ext == "md"',
    '    - note.type == "planner-item"',
    'properties:',
    '  note.title:',
    '    displayName: Task',
    '  note.done_local:',
    '    displayName: Done',
    '  note.planned_day:',
    '    displayName: Day',
    '  note.duration_minutes:',
    '    displayName: Minutes',
    '  note.linked_note:',
    '    displayName: Project',
    '  note.kind:',
    '    displayName: Kind',
    '  note.due:',
    '    displayName: Due',
    'views:',
    '  - type: table',
    '    name: Open tasks',
    '    filters:',
    '      and:',
    '        - note.done_local != true',
    '        - note.status != "done"',
    '    order:',
    '      - note.done_local',
    '      - note.title',
    '      - note.planned_day',
    '      - note.duration_minutes',
    '      - note.linked_note',
    '      - note.kind',
    '      - note.due',
    '    sort:',
    '      - property: note.planned_day',
    '        direction: ASC',
    '  - type: table',
    '    name: Done',
    '    filters:',
    '      or:',
    '        - note.done_local == true',
    '        - note.status == "done"',
    '    order:',
    '      - note.done_local',
    '      - note.title',
    '      - note.planned_day',
    '      - note.linked_note',
    '',
  ].join('\n');
}

/* ---- the API's input shapes (1.4.1) ---- */

// The name a caller gives: `name`, or `title` (ICOR Canvases), trimmed.
/** @param {ApiInput | null | undefined} o */
function apiNameOf(o) {
  const raw = o && typeof o === 'object' ? (o.name != null && String(o.name).trim() ? o.name : o.title) : null;
  return String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
}
// api.addRoutine's spec as createRoutine's input, with New routine's
// defaults for what is not given. { ok, input, speedies, linkedNote, error }.
/** @param {ApiInput | null | undefined} spec @param {PlannerSettings} settings */
function apiRoutineInput(spec, settings) {
  const s = /** @type {ApiInput} */ (spec && typeof spec === 'object' ? spec : {});
  const name = apiNameOf(s);
  if (!name) return { ok: false, error: 'a routine needs a name.' };
  const type = routineTypeOf(s.routineType != null ? s.routineType : s.type);
  const times = routineDefaultsOf(settings)[type];
  const start = s.start != null ? normalizeHM(s.start) : times.start;
  const end = s.end != null ? normalizeHM(s.end) : times.end;
  const given = normalizeWeekdays(s.weekdays);
  const weekdays = given.length ? given : routineWeekdaysDefaultOf(settings);
  const steps = (Array.isArray(s.steps) ? s.steps : []).map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
  const input = { name, type, start, end, weekdays, steps };
  const v = validateRoutineInput(input);
  if (!v.ok) return { ok: false, error: v.error.charAt(0).toLowerCase() + v.error.slice(1) };
  const linkedNote = typeof s.linkedNote === 'string' && s.linkedNote.trim() ? normalizeLinkedNote(s.linkedNote) : null;
  return { ok: true, input, speedies: typeof s.speedies === 'boolean' ? s.speedies : null, linkedNote, error: null };
}

/* ---- menus and dialogs ---- */

// Move a Speedy to a block of its day (today when it has none).
/** @param {import('../plugin.js').IcorPlannerPlugin} plugin @param {BoardItem} item @param {{ x: number, y: number }} pos */
function showSpeedyBlockMenu(plugin, item, pos) {
  const day = item.plannedDay || todayStr();
  const blocks = plugin.speedyBlocksOn(day);
  const menu = new Menu();
  for (const b of blocks) {
    menu.addItem((mi) => mi.setTitle(`${b.name}, ${b.start}`).setIcon('layers').setChecked(item.speedyBlock === b.id)
      .onClick(() => plugin.setSpeedyBlock(item.path, day, b.id)));
  }
  if (blocks.length) menu.addSeparator();
  if (item.speedyBlock) menu.addItem((mi) => mi.setTitle('Not in a block').setIcon('x').onClick(() => plugin.setSpeedyBlock(item.path, day, null)));
  menu.addItem((mi) => mi.setTitle('New Speedy block...').setIcon('plus').onClick(() => plugin.promptSpeedyBlock()));
  menu.showAtPosition(pos);
}

// The same by keyboard: which block?
class SpeedyBlockSuggestModal extends FuzzySuggestModal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {string} path the Speedy's note
   * @param {string} day
   */
  constructor(app, plugin, path, day) {
    super(app);
    this.plugin = plugin;
    this.path = path;
    this.day = day;
    this.setPlaceholder('Which Speedy block?');
  }
  /** @returns {Array<{ id: string | null, name: string, start: string }>} */
  getItems() { return [...this.plugin.speedyBlocksOn(this.day), { id: null, name: 'Not in a block', start: '' }]; }
  /** @param {{ id: string | null, name: string, start: string }} b */
  getItemText(b) { return b.start ? `${b.name}, ${b.start}` : b.name; }
  /** @param {{ id: string | null, name: string, start: string }} b */
  onChooseItem(b) { void this.plugin.setSpeedyBlock(this.path, this.day, b.id); }
}

// "Do my Speedies": a block's Speedies as a quick checklist. Space or Enter
// ticks and goes on, the arrows move, Escape leaves; at the end it says
// what is left today.
class SpeedyBatchModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {string} day
   * @param {string | null} blockId the block to do; null: the Speedies not in a block yet
   */
  constructor(app, plugin, day, blockId) {
    super(app);
    this.plugin = plugin;
    this.day = day;
    this.blockId = blockId;
    this.at = 0;
    this.started = false;
  }
  onOpen() {
    this.modalEl.addClass('iplan-batch-modal');
    this.contentEl.addClass('iplan-quick-add');
    this.contentEl.addClass('iplan-batch');
    markInkPlugin(this.contentEl, this.plugin.manifest.id);
    this.modalEl.addEventListener('keydown', (e) => this.onKey(e));
    this.render();
  }
  bucket() {
    const items = plannerItems(this.plugin);
    const { buckets, loose } = speedyBuckets(items, this.day, this.plugin.speedyBlocksOn(this.day));
    const b = this.blockId ? buckets.find((x) => x.block.id === this.blockId) : null;
    const elsewhere = [...buckets.filter((x) => x !== b).flatMap((x) => x.items), ...(b ? loose : [])].filter((it) => !isDone(it)).length;
    return { block: b ? b.block : null, items: b ? b.items : loose, elsewhere };
  }
  render() {
    const el = this.contentEl;
    el.empty();
    const m = this.bucket();
    this.items = m.items;
    // 1.6.1 (R3-22): the run starts on the first open Speedy.
    if (!this.started) { this.at = speedyBatchStart(m.items); this.started = true; }
    const open = m.items.filter((it) => !isDone(it)).length;
    el.createDiv({ cls: 'iplan-kicker ik-meta', text: speedyBatchHeading(m.block) });
    el.createDiv({ cls: 'iplan-batch-count', text: open ? `${open} to do` : 'All done here.', attr: { 'aria-live': 'polite' } });
    const list = el.createDiv({ cls: 'iplan-batch-list', attr: { role: 'listbox', 'aria-label': 'Speedies' } });
    if (this.at >= m.items.length) this.at = Math.max(0, m.items.length - 1);
    m.items.forEach((it, i) => {
      const row = list.createDiv({ cls: 'iplan-batch-row', attr: { role: 'option', 'aria-selected': String(i === this.at), tabindex: i === this.at ? '0' : '-1' } });
      if (isDone(it)) row.addClass('is-done');
      const check = row.createEl('button', { cls: 'iplan-check', attr: { type: 'button', tabindex: '-1', 'aria-label': `${isDone(it) ? 'Reopen' : 'Done'}: ${it.title}` } });
      if (isDone(it)) { check.setAttribute('data-status', 'done'); markCheckState(check, 'done'); check.appendChild(statusGlyphEl(check.ownerDocument, 'done')); }
      check.addEventListener('click', () => { this.at = i; void this.tick(); });
      row.createSpan({ cls: 'iplan-batch-title', text: it.title });
      if (it.durationMinutes) row.createSpan({ cls: 'iplan-batch-time', text: fmtDuration(it.durationMinutes) });
      row.addEventListener('click', () => { this.at = i; this.render(); });
    });
    if (!open) {
      el.createDiv({ cls: 'iplan-quick-add-said', text: m.elsewhere ? `${m.elsewhere} Speed${m.elsewhere === 1 ? 'y' : 'ies'} left today in other blocks.` : 'No Speedies left today.' });
    }
    // 1.6.0 (review #14): the keys as key caps, not prose; 1.13.2 (ICOR-33):
    // the kit's quiet foot.
    IcorKit.keyHints(el, { hints: SPEEDY_BATCH_KEYS, bar: true, cls: 'iplan-batch-keys' });
    window.setTimeout(() => {
      const cur = /** @type {HTMLElement | null} */ (list.querySelector('[aria-selected="true"]'));
      if (cur) cur.focus({ preventScroll: false });
    }, 0);
  }
  async tick() {
    const it = this.items && this.items[this.at];
    if (!it) return;
    await this.plugin.toggleDoneLocal(it.path);
    // the next open one, after this
    const next = this.items.findIndex((x, i) => i > this.at && !isDone(x));
    if (next >= 0) this.at = next;
    window.setTimeout(() => this.render(), 120);
  }
  /** @param {KeyboardEvent} e */
  onKey(e) {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); this.at = Math.min((this.items || []).length - 1, this.at + 1); this.render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.at = Math.max(0, this.at - 1); this.render(); }
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); void this.tick(); }
  }
  onClose() {
    this.contentEl.empty();
    if (this.plugin._batchModal === this) this.plugin._batchModal = null;
  }
}

export {
  SPEEDY_LABEL, SPEEDY_MAX_MINUTES, DAY_ITEMS_MIN, DAY_ITEMS_MAX, hasSpeedyLabel, itemKindOf, kindOfParsed,
  kindAfterSync, tagsWithSpeedy, fmtDurationLong, daySummary, workSummary, summarySplitText, countNoteText,
  timeCardModel, routineHoldsSpeedies, normalizeSpeedyBlocks, speedyBlockFromText, speedyBlocksFor, speedyBlockMatch,
  speedyBatchHeading, speedyBlockDefaultName, speedyBucketHead, speedyBatchStart, speedyBuckets, speedyBlockNow,
  speedyBatchTarget, halfOfBlock, highlightMatches, todayTasks, todayStatusParts, todayGroups, leftOverOrder,
  todayRowMeta, pvEmptyFields, pvFieldLabel, overdueItems, overdueSplit, monthBefore, todayHighlightOf, tasksBaseText, apiNameOf,
  apiRoutineInput, showSpeedyBlockMenu, SpeedyBlockSuggestModal, SpeedyBatchModal,
};
