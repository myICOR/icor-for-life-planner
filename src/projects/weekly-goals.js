/* ICOR Planner: Weekly Goals, which tasks are yours, projects from your apps. */
import { prepareFuzzySearch } from '../obsidian.js';
import { HABIT_TYPE } from '../constants.js';
import { SOURCES, SYNCED_SOURCES } from '../sources/registry.js';
import { todayStr, mondayOf } from '../util/dates.js';
import { isDone } from '../model/items.js';
import { ISO_DAY_RE, basenameOf } from '../model/habits.js';
import { isoWeekOf } from '../model/weeks.js';
import { PROJECT_TYPE, PROJECT_SOURCE_KINDS, PROJECT_SOURCE_WORD, normalizeProjectSources } from './projects.js';
import { CAL_RANGES } from '../calendar/calendar-lens.js';
import { isWeekendDay, versionAtLeast } from '../interface/parts.js';

/* ---- the shapes (2.0.4: JSDoc types, which the typed lint reads) ---- */
/** @typedef {import('../model/items.js').PlannerItem} PlannerItem */
/** @typedef {import('../model/weeks.js').WeekModel} WeekModel */
/** @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('../core/structure.js').AppProject} AppProject */
/** @typedef {import('../sources/results.js').SourceItem} SourceItem */
/** @typedef {import('./projects.js').ApiTask} ApiTask */
/** @typedef {Pick<PlannerItem, 'plannedDay' | 'title'> & Partial<Pick<PlannerItem, 'plannedHalf' | 'plannedOrder'>>} BoardOrdered What board
 *  order reads of a task (the API's Weekly Goals carry no half or order: they sort as morning, order 0). */
/** @typedef {'open' | 'quiet' | 'folded'} BoardColumnKind A column of the week: a day with room, a slim quiet day, a folded weekend day. */
/**
 * @typedef {object} BoardColumnOptions What decides each column's kind (boardColumnKinds).
 * @property {boolean} [isDay] the day view: every column is open
 * @property {(day: string) => boolean} [folded]
 * @property {string} [today]
 * @property {(day: string) => boolean} [quiet]
 * @property {boolean} [habitsOpen]
 * @property {(day: string) => boolean} [hasHabits]
 */
/** @typedef {{ lens?: string, cal?: { range: string } | null }} BoardLensState What boardShownOn reads of the board: its lens and the Calendar lens's range. */
/** @typedef {{ narrowDay: string, cal: { range: string, start: string } | null }} BoardShown What boardShownOn sets on the board. */
/** @typedef {'mine' | 'delegated' | 'out'} Ownership Whose a task is: mine, given to someone else (waiting-for), or not mine. */
/** @typedef {{ assignees?: ReadonlyArray<string | number | null | undefined>, creator?: string | number | null, projectShared?: boolean | null }} OwnershipFacts */
/** @typedef {{ includeDelegated?: boolean } | null | undefined} OwnershipOptions */
/** @typedef {{ teamId?: string | number | null }} AppProjectUrlExtra */
/** @typedef {AppProject & { source: string, linkedProject: string | null }} AppProjectListRow One app project for api.appProjects: with the vault project it is linked to. */
/**
 * @typedef {object} ProjectAddChoice One row under the project's add field.
 * @property {'here' | 'link' | 'create'} kind
 * @property {string} [path] the task's note (here, link)
 * @property {string} label
 * @property {string | null} sub what the row says under its label
 * @property {string} [does] what Enter does to it
 */
/** @typedef {{ name: string } | null | undefined} PartOfTask The project or habit a task is in (its name), or none. */
/** @typedef {{ text: string, mark: boolean }} MarkedPart */
/** @typedef {(query: string) => ((text: string) => import('obsidian').SearchResult | null) | null | undefined} FuzzySearch */
/** @typedef {import('obsidian').App & { embedRegistry?: { embedByExtension?: Record<string, EmbedMaker | undefined> } }} AppWithEmbeds Obsidian's App with its embed registry (internal: not in obsidian.d.ts). */
/**
 * @typedef {(ctx: { app: import('obsidian').App, containerEl: HTMLElement, state: Record<string, unknown> }, file: import('obsidian').TFile | null, subpath: string) => EmbeddedNote} EmbedMaker
 */
/**
 * @typedef {object} EmbeddedNote An embedded note as the md embed maker answers it (internal).
 * @property {() => void} load
 * @property {() => void} unload
 * @property {boolean} editable
 * @property {() => void} showEditor
 * @property {object | undefined} editMode its markdown editor, once showEditor ran
 */
/**
 * @typedef {object} EditorOwner What the embedded editor reads of the page it sits in.
 * @property {import('obsidian').App} app
 * @property {() => void} onMarkdownScroll
 * @property {() => string} getMode
 * @property {import('obsidian').TFile | null} file
 * @property {EmbeddedEditor} [editMode]
 * @property {EmbeddedEditor['editor']} [editor]
 */
/**
 * @typedef {import('obsidian').Component & {
 *   owner: EditorOwner,
 *   editor: { cm?: import('@codemirror/view').EditorView, getValue: () => string },
 *   set: (text: string, clear: boolean) => void,
 *   onUpdate: (update: unknown, changed: boolean) => void,
 *   buildLocalExtensions?: () => unknown,
 *   iplanOnChange?: () => void,
 * }} EmbeddedEditor Obsidian's markdown editor of an embedded note (internal: not in obsidian.d.ts).
 */
/** @typedef {new (app: import('obsidian').App, host: HTMLElement, owner: EditorOwner) => EmbeddedEditor} EmbeddedEditorClass */
/**
 * @typedef {object} BodyEditorOptions
 * @property {import('obsidian').TFile | null} [file] the note it belongs to, for links
 * @property {(text: string) => void} [onChange]
 * @property {() => void} [onFocus]
 * @property {(text: string) => void} [onBlur]
 * @property {() => void} [onEscape]
 */
/** @typedef {{ value: () => string, focus: () => void, destroy: () => void }} BodyEditor A mounted description editor. */

/* ==========================================================================
 * 1.10.0: Weekly Goals, no priority labels, which tasks are yours, and the
 * projects from your apps. The ICOR method (ICOR Journey lessons 29 and
 * 44): a Weekly Goal is a task, already linked to its project or habit, up
 * to five a week, one per workday; the Highlight of the Day is the Weekly
 * Goal planned on today. PEA (Plan, Execute, Align) replaces priority
 * labels. Pure shapes here; the plugin gathers the vault around them.
 * ========================================================================== */

// Up to five Weekly Goals a week, one per workday.
const WEEKLY_GOAL_LIMIT = 5;

// The ISO week a Weekly Goal counts in: the week of the day it is planned
// on; open and not planned yet, this week (it waits for its day); done and
// not planned, the week it was done in. Null when it is no Weekly Goal, or
// it counts in no week. Pure.
/** @param {PlannerItem | null | undefined} item @param {string} today @returns {string | null} */
function weeklyGoalWeekOf(item, today) {
  if (!item || item.weeklyGoal !== true) return null;
  if (item.plannedDay) return isoWeekOf(item.plannedDay);
  if (!isDone(item)) return isoWeekOf(today);
  return item.doneAt ? isoWeekOf(item.doneAt) : null;
}

// Board order: the day, the morning before the afternoon, then the order
// the cards stand in. A goal not planned yet comes last. Pure.
/** @param {BoardOrdered} a @param {BoardOrdered} b @returns {number} */
function boardOrderCompare(a, b) {
  const da = a.plannedDay || '9999-12-31';
  const db = b.plannedDay || '9999-12-31';
  if (da !== db) return da < db ? -1 : 1;
  const ha = a.plannedHalf === 'pm' ? 1 : 0;
  const hb = b.plannedHalf === 'pm' ? 1 : 0;
  if (ha !== hb) return ha - hb;
  if ((a.plannedOrder || 0) !== (b.plannedOrder || 0)) return (a.plannedOrder || 0) - (b.plannedOrder || 0);
  return String(a.title).localeCompare(String(b.title));
}

// The Weekly Goals of one ISO week, in board order. Pure.
/** @template {PlannerItem} T @param {ReadonlyArray<T> | null | undefined} items @param {string | null} iso @param {string} today @returns {T[]} */
function weeklyGoalsIn(items, iso, today) {
  return (items || []).filter((it) => weeklyGoalWeekOf(it, today) === iso).sort(boardOrderCompare);
}

// 1.12.1: the board's widths, measured against the pane (the view's own
// container, never the window). The CSS holds the same numbers: the
// view's 28px padding each side, the 12px gap, a folded weekend day's
// 48px, the 72px a day column may shrink to, and the 620px of content
// under which one day shows at a time with the seven-day strip: a view of
// 676px, which is a 700px pane inside Obsidian's 12px padding. Pure.
const BOARD_PAD_PX = 56;
const BOARD_NARROW_PX = 620;
const BOARD_COL_MIN_PX = 72;
const BOARD_GAP_PX = 12;
const BOARD_FOLD_PX = 48;
/** @param {number | null | undefined} paneWidthPx @param {number | null | undefined} openDays @param {number | null | undefined} foldedDays */
function boardLayoutFor(paneWidthPx, openDays, foldedDays) {
  const inner = Math.max(0, (Number(paneWidthPx) || 0) - BOARD_PAD_PX);
  const open = Math.max(1, Number(openDays) || 1);
  const folded = Math.max(0, Number(foldedDays) || 0);
  if (inner < BOARD_NARROW_PX) return { mode: 'one-day', columns: 1, colWidth: inner, fits: true };
  const colWidth = (inner - folded * BOARD_FOLD_PX - (open + folded - 1) * BOARD_GAP_PX) / open;
  return { mode: 'week', columns: open + folded, colWidth: Math.floor(colWidth), fits: colWidth >= BOARD_COL_MIN_PX };
}
// The day a narrow pane shows: the one picked on the strip, else today
// when it is in view, else the first workday shown. Pure.
// What "Open today" (and every open on a day) sets on the board so `day` is
// what shows (1.13.1, ICOR-52): the narrow pane's picked day, and the
// Calendar lens's range moved to the day (a week from its Monday). Pure.
/** @param {BoardLensState | null | undefined} view @param {string} day @returns {BoardShown} */
function boardShownOn(view, day) {
  /** @type {BoardShown} */
  const out = { narrowDay: day, cal: null };
  if (view && view.lens === 'calendar') {
    const range = view.cal && CAL_RANGES.some(([, r]) => r === view.cal.range) ? view.cal.range : 'week';
    out.cal = { range, start: range === 'week' ? mondayOf(day) : day };
  }
  return out;
}

// 1.18.0 (ICOR-59, 5 Dec: "the week view shows broken overlaps"): every column of the week has a floor it never
// shrinks under, so nothing in it runs into the next day; when the days do not fit the pane, the board scrolls
// sideways (it is its own scroller). A day with work: at least 180px, then a share of the room. A quiet day (nothing
// on it, not today, its habits folded): a slim 112px column whose head says the date and "0h" on one line. A folded
// weekend day: its 48px strip. Pure.
const BOARD_OPEN_MIN_PX = 180;
const BOARD_QUIET_PX = 112;
/** @param {ReadonlyArray<string> | null | undefined} days @param {BoardColumnOptions | null | undefined} o @returns {BoardColumnKind[]} */
function boardColumnKinds(days, o) {
  const opt = o || {};
  return (days || []).map((d) => {
    if (opt.isDay) return 'open';
    if (typeof opt.folded === 'function' && opt.folded(d)) return 'folded';
    if (d === opt.today) return 'open';
    const quiet = typeof opt.quiet === 'function' && opt.quiet(d);
    // An open habits list needs a real column: its rows are names to tick.
    const habitsOpen = opt.habitsOpen === true && typeof opt.hasHabits === 'function' && opt.hasHabits(d);
    return quiet && !habitsOpen ? 'quiet' : 'open';
  });
}
/** @param {ReadonlyArray<BoardColumnKind> | null | undefined} kinds @param {number} [gapPx] @returns {{ tracks: string, minWidth: number }} */
function boardColumnTracks(kinds, gapPx) {
  const gap = Number.isFinite(gapPx) ? gapPx : BOARD_GAP_PX;
  const ks = kinds || [];
  const px = { open: BOARD_OPEN_MIN_PX, quiet: BOARD_QUIET_PX, folded: BOARD_FOLD_PX };
  const track = { open: `minmax(${BOARD_OPEN_MIN_PX}px, 1fr)`, quiet: `${BOARD_QUIET_PX}px`, folded: `${BOARD_FOLD_PX}px` };
  const tracks = ks.map((k) => track[k] || track.open).join(' ');
  const minWidth = ks.reduce((n, k) => n + (px[k] || px.open), 0) + Math.max(0, ks.length - 1) * gap;
  return { tracks, minWidth };
}

// 1.14.0: a day with no task, ghost, event or routine on it: the week
// gives it a narrow column. Pure.
/**
 * @param {string} day
 * @param {ReadonlyArray<Pick<PlannerItem, 'plannedDay' | 'occurrences'> | null | undefined> | null | undefined} items
 * @param {ReadonlyArray<{ day: string } | null | undefined> | null | undefined} events
 * @param {ReadonlyArray<unknown> | null | undefined} routines
 * @returns {boolean}
 */
function boardDayIsQuiet(day, items, events, routines) {
  if ((routines || []).length) return false;
  if ((events || []).some((ev) => ev && ev.day === day)) return false;
  return !(items || []).some((it) => it && (it.plannedDay === day || (it.occurrences || []).some((o) => o && o.plannedDay === day)));
}

/** @param {ReadonlyArray<string> | null | undefined} visibleDays @param {string | null | undefined} picked @param {string} today @returns {string | null} */
function boardFocusDay(visibleDays, picked, today) {
  const days = visibleDays || [];
  if (picked && days.includes(picked)) return picked;
  if (days.includes(today)) return today;
  return days.find((d) => !isWeekendDay(d)) || days[0] || null;
}

// The Highlight of the Day: the Weekly Goal planned on `day`, the first by
// board order, or null. Pure.
/** @template {BoardOrdered} T @param {ReadonlyArray<T> | null | undefined} goals @param {string} day @returns {T | null} */
function highlightGoalOn(goals, day) {
  return (goals || []).filter((g) => g.plannedDay === day).sort(boardOrderCompare)[0] || null;
}

// Aligned: the task is linked to a project or a habit (and so to a goal).
// `type` is the linked note's type; `extendsOf(type)` names the type it is
// a kind of (the schema's `extends`), so a type that is a kind of project
// counts as one. Pure.
/** @param {string | null | undefined} type @param {((type: string) => string | null | undefined) | null | undefined} extendsOf @returns {boolean} */
function alignedType(type, extendsOf) {
  for (let t = type, depth = 0; t && depth < 10; depth++) {
    if (t === PROJECT_TYPE || t === HABIT_TYPE) return true;
    t = typeof extendsOf === 'function' ? extendsOf(t) : null;
  }
  return false;
}

// One Weekly Goal as the API hands it out. Pure.
/** @param {PlannerItem} item @param {string | null | undefined} linkedPath @param {unknown} aligned */
function apiWeeklyGoalOf(item, linkedPath, aligned) {
  return {
    path: item.path,
    title: item.title,
    done: isDone(item),
    plannedDay: item.plannedDay || null,
    plannedHalf: item.plannedHalf || null,
    plannedOrder: item.plannedOrder ?? null,
    linkedNote: linkedPath || item.linkedNoteTarget || null,
    aligned: !!aligned,
  };
}

// "2 of 5": the week's Weekly Goals against the five. Pure.
/** @param {number} n */
function weeklyGoalCountText(n) { return `${n} of ${WEEKLY_GOAL_LIMIT}`; }

// 1.14.0: past five, one quiet line, never red: "6 goals, one over five".
// Null at five or fewer. Pure.
/** @type {ReadonlyArray<string>} */
const COUNT_WORDS = Object.freeze(['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']);
/** @param {number | string | null | undefined} n @returns {string | null} */
function weeklyGoalOverText(n) {
  const count = Number(n) || 0;
  if (count <= WEEKLY_GOAL_LIMIT) return null;
  const over = count - WEEKLY_GOAL_LIMIT;
  return `${count} goals, ${COUNT_WORDS[over] || String(over)} over five`;
}

// A task the week cannot take as a Weekly Goal: its week has five already
// (the task itself not counted). Pure.
/** @param {ReadonlyArray<PlannerItem> | null | undefined} items @param {PlannerItem} item @param {string} today */
function weeklyGoalRoomFor(items, item, today) {
  const iso = item.plannedDay ? isoWeekOf(item.plannedDay) : isoWeekOf(today);
  const taken = weeklyGoalsIn(items, iso, today).filter((g) => g.path !== item.path).length;
  return { iso, taken, room: taken < WEEKLY_GOAL_LIMIT };
}

// The week note's own lines from before 1.10.0, read only: the priorities
// and the daily highlights as written. Nothing writes them any more. Pure.
/** @param {WeekModel | null | undefined} model */
function legacyWeekOf(model) {
  return {
    priorities: (model ? model.priorities : []).map((p) => ({ text: p.text, done: !!p.done })),
    highlights: (model ? model.highlights : []).map((h) => ({ date: h.date, text: h.text || '', done: h.done === 'Y' })),
  };
}

/* ---- which tasks are yours, the same rule for every source --------------
 * In: assigned to me; or unassigned and (created by me, or in a project only
 * I use). Out: assigned to someone else; unassigned in a shared project
 * created by someone else. With "Also tasks I gave to others" on, a task I
 * created that is assigned to someone else comes in as waiting-for.
 * `t` is { assignees: [ids], creator: id|null, projectShared: bool|null };
 * `me` the account's id. Answers 'mine', 'delegated' or 'out'. Pure. */
/** @param {OwnershipFacts | null | undefined} t @param {string | number | null | undefined} me @param {OwnershipOptions} [opts] @returns {Ownership} */
function taskOwnership(t, me, opts) {
  const o = opts || {};
  const id = me == null ? '' : String(me);
  const assignees = (t && Array.isArray(t.assignees) ? t.assignees : []).filter((x) => x != null && x !== '').map(String);
  const creator = t && t.creator != null && t.creator !== '' ? String(t.creator) : null;
  if (id && assignees.includes(id)) return 'mine';
  if (assignees.length) return o.includeDelegated && id && creator === id ? 'delegated' : 'out';
  if (id && creator === id) return 'mine';
  // Unassigned, made by someone else (or no one knows): only in a project
  // nobody else uses.
  return t && t.projectShared === false ? 'mine' : 'out';
}

// Todoist (API v1). A task names its assignee (`responsible_uid`, null when
// unassigned) and who added it (`added_by_uid`); a project says whether it
// is shared (`is_shared`). Verified against Todoist's v1 reference and its
// OpenAPI document (ItemSyncView, PersonalProjectSyncView,
// WorkspaceProjectSyncView, UserSyncView.id), 3 Dec 2026:
//   https://developer.todoist.com/api/v1/#tag/Tasks
//   https://developer.todoist.com/api/v1/#tag/Projects
//   https://developer.todoist.com/openapi.json
// A project the list does not name counts as shared: unknown is not "only
// mine". Pure.
/**
 * @param {import('../sources/todoist.js').TodoistTask | null | undefined} t
 * @param {string | number | null | undefined} me
 * @param {((projectId: string) => boolean | null | undefined) | null | undefined} sharedOf
 * @param {OwnershipOptions} [opts]
 * @returns {Ownership}
 */
function todoistOwnershipOf(t, me, sharedOf, opts) {
  const shared = t && t.project_id != null && typeof sharedOf === 'function' ? sharedOf(String(t.project_id)) : null;
  return taskOwnership({
    assignees: t && t.responsible_uid != null && t.responsible_uid !== '' ? [t.responsible_uid] : [],
    creator: t ? t.added_by_uid : null,
    projectShared: shared == null ? true : !!shared,
  }, me, opts);
}

// ClickUp (API v2). A task names its `assignees` ([{ id }]) and its
// `creator` ({ id }); ids are numbers. A list's members would cost a call
// per list, so "a list only I use" is not asked: an unassigned task made by
// someone else stays out. Pure.
/** @param {import('../sources/clickup.js').ClickUpTask | null | undefined} t @param {string | number | null | undefined} me @param {OwnershipOptions} [opts] @returns {Ownership} */
function clickupOwnershipOf(t, me, opts) {
  return taskOwnership({
    assignees: (t && Array.isArray(t.assignees) ? t.assignees : []).map((a) => (a && a.id != null ? a.id : null)),
    creator: t && t.creator && t.creator.id != null ? t.creator.id : null,
    projectShared: true,
  }, me, opts);
}

// Asana (API 1.0). The Planner asks for the tasks assigned to me
// (`assignee=me`), so every task it reads is mine; `assignee.gid` is read
// when it is there, so the rule is the same as everywhere. Unassigned tasks
// I created would need Asana's task search (created_by.any with
// assignee.any=null), which only paid workspaces have: not asked. Pure.
/** @param {import('../sources/asana.js').AsanaTask | null | undefined} t @param {string | number | null | undefined} me @returns {Ownership} */
function asanaOwnershipOf(t, me) {
  const a = t && t.assignee && t.assignee.gid != null && t.assignee.gid !== '' ? String(t.assignee.gid) : null;
  // The query asked for assignee=me: a task that names no one, or an
  // account whose id is unknown, is the answer to that question.
  if (!a || me == null || me === '') return 'mine';
  return taskOwnership({ assignees: [a], creator: null, projectShared: true }, me);
}

/* ---- projects from your apps --------------------------------------------- */

// Where a project of an app opens, per app: a Todoist project, a ClickUp
// list (its workspace id in front, when the task named it), an Asana
// project's list. Pure.
/** @type {Readonly<Record<string, (e: string, extra?: AppProjectUrlExtra | null) => string>>} */
const APP_PROJECT_URLS = Object.freeze({
  todoist: (e) => `https://app.todoist.com/app/project/${e}`,
  clickup: (e, extra) => (extra && extra.teamId ? `https://app.clickup.com/${encodeURIComponent(String(extra.teamId))}/v/li/${e}` : 'https://app.clickup.com/'),
  asana: (e) => `https://app.asana.com/0/${e}/list`,
});
/** @param {string} source @param {string | number} id @param {AppProjectUrlExtra | null} [extra] @returns {string | null} */
function appProjectUrl(source, id, extra) {
  const make = APP_PROJECT_URLS[source];
  return make ? make(encodeURIComponent(String(id)), extra) : null;
}

// The projects of one sync's answer that hold a task of mine, each once:
// [{ id, name, url, myTaskCount }], by name. `names` (id -> name) fills a
// name the tasks do not carry (Todoist's). Pure.
/**
 * @param {string} source
 * @param {ReadonlyArray<SourceItem | null | undefined> | null | undefined} items
 * @param {Record<string, string> | null | undefined} names
 * @returns {AppProject[]}
 */
function appProjectsOf(source, items, names) {
  /** @type {Map<string, AppProject>} */
  const by = new Map();
  for (const t of items || []) {
    if (!t || t.projectId == null || t.projectId === '' || t.waitingFor) continue;
    const id = String(t.projectId);
    const row = by.get(id) || { id, name: '', url: null, myTaskCount: 0 };
    row.myTaskCount += 1;
    if (!row.name) row.name = String(t.projectName || (names && names[id]) || '');
    if (!row.url) row.url = t.projectUrl || appProjectUrl(source, id, t);
    by.set(id, row);
  }
  const label = (SOURCES[source] || { label: source }).label;
  const word = PROJECT_SOURCE_WORD[source] || 'project';
  return [...by.values()]
    .map((r) => ({ ...r, name: r.name || `${label} ${word} ${r.id}` }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

// The stored appProjects after one sync of `source`: that source's list
// replaced, the others kept. Pure.
/**
 * @param {Record<string, AppProject[]> | null | undefined} prev
 * @param {string} source
 * @param {ReadonlyArray<SourceItem | null | undefined> | null | undefined} items
 * @param {Record<string, string> | null | undefined} names
 * @returns {Record<string, AppProject[]>}
 */
function appProjectsAfter(prev, source, items, names) {
  const base = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : {};
  return { ...base, [source]: appProjectsOf(source, items, names) };
}

// api.appProjects, from what the last syncs saw: every app project with a
// task of mine, with the vault project it is linked to (projectSources), or
// null. Pure.
/**
 * @param {Record<string, AppProject[]> | null | undefined} seen
 * @param {unknown} mappings settings.projectSources
 * @param {ReadonlyArray<string> | null | undefined} kinds
 * @returns {AppProjectListRow[]}
 */
function appProjectsList(seen, mappings, kinds) {
  /** @type {AppProjectListRow[]} */
  const out = [];
  const maps = normalizeProjectSources(mappings);
  for (const source of PROJECT_SOURCE_KINDS) {
    if (kinds && !kinds.includes(source)) continue;
    const list = seen && Array.isArray(seen[source]) ? seen[source] : [];
    for (const p of list) {
      if (!p || p.id == null) continue;
      const m = maps.find((x) => x.source === source && x.id === String(p.id));
      out.push({ source, id: String(p.id), name: String(p.name || ''), url: p.url || null, myTaskCount: Number(p.myTaskCount) || 0, linkedProject: m ? m.project : null });
    }
  }
  return out;
}

// The note a project from an app starts as: a Draft with the app's link,
// the project type's fields from the vault's template (project.md), no
// title heading (Obsidian shows the file name). Pure.
/** @param {string | null | undefined} url @param {string | null | undefined} today @returns {string} */
function projectFromAppText(url, today) {
  const day = ISO_DAY_RE.test(String(today || '')) ? today : todayStr();
  return [
    '---',
    'type: project',
    'status: draft',
    'goal: ',
    `created: ${day}`,
    'start_date: ',
    'end_date: ',
    `external_links: [${url ? JSON.stringify(String(url)) : ''}]`,
    'key_elements: []',
    'tags: []',
    '---',
    '',
  ].join('\n');
}

/* ---- search for the Projects field --------------------------------------- */

// The rows under the project's add field: each matching task to link
// ({ kind: 'link', path, label, sub }), then "Create “…”" for the typed line.
// Only the create row when nothing matches. Pure.
// 1.12.0: each row says what Enter does to it: "No project · Link", "In
// Flat move · Move here", "Comes from Todoist · Atlas"; "Create “x”" last.
// `appProjectOf(task)`: the app project's name, or null. Pure.
// 1.12.1: `opts.projectPath` marks this project's own tasks "Already in
// this project"; `opts.partOf(task)` says whether a task's linked note is a
// real project or habit ("In Flat move · Move here"); a task linked to any
// other note (a daily note) counts as having no project.
/**
 * @param {ReadonlyArray<ApiTask> | null | undefined} matches
 * @param {string | null | undefined} typed
 * @param {((task: ApiTask) => string | null) | null | undefined} appProjectOf
 * @param {{ projectPath?: string, partOf?: (task: ApiTask) => PartOfTask } | null | undefined} opts
 * @returns {ProjectAddChoice[]}
 */
function projectAddChoices(matches, typed, appProjectOf, opts) {
  const text = String(typed == null ? '' : typed).trim();
  if (!text) return [];
  const o = opts || {};
  /** @type {ProjectAddChoice[]} */
  const rows = (matches || []).map((t) => {
    if (o.projectPath && t.linkedNote === o.projectPath) {
      return { kind: 'here', path: t.path, label: t.title, sub: 'Already in this project', does: 'Open' };
    }
    const app = typeof appProjectOf === 'function' ? appProjectOf(t) : null;
    const part = t.linkedNote ? (typeof o.partOf === 'function' ? o.partOf(t) : { name: basenameOf(t.linkedNote) }) : null;
    let sub;
    let does = 'Link';
    if (part && part.name) { sub = `In ${part.name}`; does = 'Move here'; }
    else if (app && SYNCED_SOURCES.includes(t.source)) sub = `Comes from ${SOURCES[t.source].label} · ${app}`;
    else sub = 'No project';
    return { kind: 'link', path: t.path, label: t.title, sub: `${sub} · ${does}`, does };
  });
  rows.push({ kind: 'create', label: `Create “${text}”`, sub: null });
  return rows;
}

// The ranges of `text` that `query` matched, by Obsidian's fuzzy search
// (the same that found the row); none without it.
/** @param {string | null | undefined} query @param {string | null | undefined} text @returns {import('obsidian').SearchMatches} */
function fuzzyRanges(query, text) {
  const q = String(query || '').trim();
  if (!q || typeof prepareFuzzySearch !== 'function') return [];
  try {
    const r = prepareFuzzySearch(q)(String(text || ''));
    return r && Array.isArray(r.matches) ? r.matches : [];
  } catch { return []; }
}

// Text cut into marked and plain parts by [start, end) ranges. Pure.
/** @param {string | null | undefined} text @param {ReadonlyArray<[number, number]> | null | undefined} ranges @returns {MarkedPart[]} */
function markedParts(text, ranges) {
  const t = String(text == null ? '' : text);
  const rs = (ranges || []).map(([a, b]) => [Math.max(0, a), Math.min(t.length, b)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  /** @type {MarkedPart[]} */
  const out = [];
  let at = 0;
  for (const [a, b] of rs) {
    if (a < at) continue;
    if (a > at) out.push({ text: t.slice(at, a), mark: false });
    out.push({ text: t.slice(a, b), mark: true });
    at = b;
  }
  if (at < t.length || !out.length) out.push({ text: t.slice(at), mark: false });
  return out;
}

// An app project's name as the app calls it, from what the syncs saw.
/** @param {{ settings: Pick<PlannerSettings, 'sourceProjectsSeen'> }} plugin @param {string} source @param {string} id @returns {string | null} */
function appProjectNameOf(plugin, source, id) {
  const seen = (plugin.settings.sourceProjectsSeen || {})[source] || {};
  return seen[id] || null;
}

// The app projects the sidebar offers: the ones linked to no project note
// yet, the busiest first. Pure.
/** @template {{ linkedProject: string | null, myTaskCount: number, name: string }} T @param {ReadonlyArray<T> | null | undefined} list @returns {T[]} */
function appProjectsOffered(list) {
  return (list || []).filter((p) => !p.linkedProject && p.myTaskCount > 0)
    .sort((a, b) => (b.myTaskCount - a.myTaskCount) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

// "Todoist · 3 of your tasks". Pure.
/** @param {{ source: string, myTaskCount: number }} p @returns {string} */
function appProjectSubText(p) {
  const label = (SOURCES[p.source] || { label: p.source }).label;
  return `${label} · ${p.myTaskCount} of your task${p.myTaskCount === 1 ? '' : 's'}`;
}

// Open tasks from every source whose title matches `query`, best first,
// leaving out the ones already linked to `notInProject`. `fuzzy(query)` is
// Obsidian's prepareFuzzySearch: it answers { score } or null for a text.
// `linkedOf(item)` resolves the item's linked note to a path. Pure.
/**
 * @template {PlannerItem} T
 * @param {ReadonlyArray<T> | null | undefined} items
 * @param {string | null | undefined} query
 * @param {{ limit?: number, notInProject?: string | null } | null | undefined} opts
 * @param {FuzzySearch | null | undefined} fuzzy
 * @param {((item: T) => string | null) | null | undefined} linkedOf
 * @returns {Array<{ item: T, score: number }>}
 */
function searchTaskMatches(items, query, opts, fuzzy, linkedOf) {
  const o = opts || {};
  const q = String(query == null ? '' : query).trim();
  if (!q || typeof fuzzy !== 'function') return [];
  const match = fuzzy(q);
  if (typeof match !== 'function') return [];
  const limit = Number.isFinite(o.limit) && o.limit > 0 ? Math.floor(o.limit) : 8;
  /** @type {Array<{ item: T, score: number }>} */
  const out = [];
  for (const it of items || []) {
    if (!it || isDone(it)) continue;
    if (o.notInProject && typeof linkedOf === 'function' && linkedOf(it) === o.notInProject) continue;
    const r = match(String(it.title || ''));
    if (!r) continue;
    out.push({ item: it, score: Number(r.score) || 0 });
  }
  out.sort((a, b) => (b.score - a.score) || String(a.item.title).localeCompare(String(b.item.title)));
  return out.slice(0, limit);
}

/* ---- the description editor ---------------------------------------------- *
 * An Obsidian editor in a page of our own: live preview, [[ to link a note,
 * and whatever other plugins add to the editor (ICOR Objects' @ mentions).
 * Obsidian has no public constructor for one, so the editor class is taken
 * from the editor of an embedded note, once, the way the community's
 * embeddable editors do. On an Obsidian where that is not there, the task
 * page keeps its plain field: nothing breaks, it is only less.
 * ------------------------------------------------------------------------- */

// 2.0.6 (Tom, 11 Dec 2026: "I cannot create objects inside Task descriptions"):
// ICOR Objects' editor kit. The description is Obsidian's own editor, so it
// already has what Objects registers (@ to link or create, # and "Make this an
// object…", typed links, hover cards) once Objects 2.4.1 lets a task's note
// in; the kit adds what a description field needs on top: quiet block ids.
// Asked by plugin id and api.version; without Objects (or an older one) the
// editor stays Obsidian's, exactly as before.
const OBJECTS_PLUGIN_ID = 'icor-for-life-objects';
const OBJECTS_KIT_VERSION = [2, 4, 1].join('.'); // a quoted version literal is kept out of the source
/**
 * @param {AppWithEmbeds | null | undefined} app
 * @returns {unknown[]} CodeMirror extensions, or none
 */
function objectsEditorKit(app) {
  try {
    const plugins = /** @type {{ plugins?: { plugins?: Record<string, { api?: { version?: string, editorExtensions?: (o: { kind: string }) => unknown } } | undefined> } } | null | undefined} */ (app);
    const api = plugins && plugins.plugins && plugins.plugins.plugins ? (plugins.plugins.plugins[OBJECTS_PLUGIN_ID] || {}).api : null;
    if (!api || typeof api.editorExtensions !== 'function' || !versionAtLeast(api.version, OBJECTS_KIT_VERSION)) return [];
    const ext = api.editorExtensions({ kind: 'description' });
    return Array.isArray(ext) ? ext : [];
  } catch (e) {
    void e; // an Objects that answers otherwise: the editor without its kit
    return [];
  }
}

/** @type {EmbeddedEditorClass | null | undefined} */
let bodyEditorClass;   // undefined: not looked for yet; null: not available
/** @param {AppWithEmbeds | null | undefined} app @returns {EmbeddedEditorClass | null} */
function resolveBodyEditorClass(app) {
  if (bodyEditorClass !== undefined) return bodyEditorClass;
  bodyEditorClass = null;
  try {
    const reg = app && app.embedRegistry && app.embedRegistry.embedByExtension;
    if (!reg || typeof reg.md !== 'function' || typeof document === 'undefined') return null;
    const probe = reg.md({ app, containerEl: document.createElement('div'), state: {} }, null, '');
    probe.load();
    probe.editable = true;
    probe.showEditor();
    const Base = /** @type {EmbeddedEditorClass | null} */ (probe.editMode ? /** @type {{ constructor: unknown }} */ (Object.getPrototypeOf(Object.getPrototypeOf(probe.editMode))).constructor : null);
    probe.unload();
    if (typeof Base !== 'function') return null;
    bodyEditorClass = class extends Base {
      // 2.0.6: ICOR Objects' editor kit on top of Obsidian's own extensions
      /** @returns {unknown[]} */
      buildLocalExtensions() {
        /** @type {unknown} */
        const own = typeof super.buildLocalExtensions === 'function' ? super.buildLocalExtensions() : [];
        /** @type {unknown[]} */
        const list = Array.isArray(own) ? own : [own];
        return [...list, ...objectsEditorKit(app)];
      }
      /** @param {unknown} update @param {boolean} changed */
      onUpdate(update, changed) {
        super.onUpdate(update, changed);
        if (changed && typeof this.iplanOnChange === 'function') this.iplanOnChange();
      }
    };
  } catch (e) {
    void e; // an Obsidian without the embedded editor: the plain field takes over
    bodyEditorClass = null;
  }
  return bodyEditorClass;
}

// Mount an editor of `text` in `host`. Returns { value(), focus(), destroy() }
// or null when this Obsidian has none. `opts`: file (the note it belongs to,
// for links), onChange(text), onFocus(), onBlur(text), onEscape().
/**
 * @param {AppWithEmbeds} app
 * @param {HTMLElement} host
 * @param {import('obsidian').Component} component
 * @param {string | null | undefined} text
 * @param {BodyEditorOptions | null | undefined} opts
 * @returns {BodyEditor | null}
 */
function mountBodyEditor(app, host, component, text, opts) {
  const Editor = resolveBodyEditorClass(app);
  if (!Editor) return null;
  const o = opts || {};
  /** @type {EmbeddedEditor} */
  let ed;
  /** @type {EditorOwner} */
  const owner = { app, onMarkdownScroll: () => { }, getMode: () => 'source', file: o.file || null };
  try {
    ed = new Editor(app, host, owner);
    ed.owner.editMode = ed;
    ed.owner.editor = ed.editor;
    ed.set(String(text || ''), false);
    component.addChild(ed);
  } catch (e) {
    void e; // a constructor that changed under us: the plain field takes over
    host.empty();
    return null;
  }
  const cm = ed.editor && ed.editor.cm;
  const value = () => (cm ? cm.state.doc.toString() : ed.editor.getValue());
  ed.iplanOnChange = () => { if (o.onChange) o.onChange(value()); };
  if (cm && cm.contentDOM) {
    cm.contentDOM.addEventListener('focusin', () => {
      try { app.workspace.activeEditor = owner; } catch (e) { void e; /* older API: links still work, suggestions may not */ }
      if (o.onFocus) o.onFocus();
    });
    cm.contentDOM.addEventListener('blur', () => { if (o.onBlur) o.onBlur(value()); });
    cm.contentDOM.addEventListener('keydown', (e) => {
      // Escape leaves the editor (a second Escape closes what holds it),
      // unless a suggestion list is open: that Escape is the list's. 2.0.6:
      // an Escape in an object open inside the description (ICOR Objects'
      // box, its own editor) is that box's: it goes back to the description.
      const inBox = !!(e.target && /** @type {HTMLElement} */ (e.target).closest && /** @type {HTMLElement} */ (e.target).closest('.iio-portal'));
      if (e.key === 'Escape' && !inBox && !cm.contentDOM.ownerDocument.querySelector('.suggestion-container')) {
        e.preventDefault();
        e.stopPropagation();
        cm.contentDOM.blur();
        if (o.onEscape) o.onEscape();
      }
    }, true);
  }
  return {
    value,
    focus: () => { if (cm) cm.focus(); },
    destroy: () => {
      try { if (app.workspace.activeEditor === owner) app.workspace.activeEditor = null; } catch (e) { void e; /* nothing to hand back */ }
      try { component.removeChild(ed); } catch (e) { void e; /* already gone with its component */ }
    },
  };
}

export {
  WEEKLY_GOAL_LIMIT, weeklyGoalWeekOf, boardOrderCompare, weeklyGoalsIn, BOARD_PAD_PX, BOARD_NARROW_PX,
  BOARD_COL_MIN_PX, BOARD_GAP_PX, BOARD_FOLD_PX, boardLayoutFor, boardShownOn, BOARD_OPEN_MIN_PX, BOARD_QUIET_PX,
  boardColumnKinds, boardColumnTracks, boardDayIsQuiet, boardFocusDay, highlightGoalOn, alignedType, apiWeeklyGoalOf,
  weeklyGoalCountText, weeklyGoalOverText, weeklyGoalRoomFor, legacyWeekOf, taskOwnership, todoistOwnershipOf,
  clickupOwnershipOf, asanaOwnershipOf, appProjectUrl, appProjectsOf, appProjectsAfter, appProjectsList,
  projectFromAppText, projectAddChoices, fuzzyRanges, markedParts, appProjectNameOf, appProjectsOffered,
  appProjectSubText, searchTaskMatches, resolveBodyEditorClass, mountBodyEditor, objectsEditorKit,
};
