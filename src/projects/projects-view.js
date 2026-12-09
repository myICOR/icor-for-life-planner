/* ICOR Planner: The Projects view. */
import * as IcorKit from '../icor-kit/index.ts';
import {
  ItemView, Setting, Notice, TFile, setIcon, normalizePath, Menu, Platform, setTooltip, Scope, Modal,
  FuzzySuggestModal,
} from '../obsidian.js';
import { BOARD_VIEW_TYPE, PROJECTS_VIEW_TYPE } from '../constants.js';
import { SOURCES } from '../sources/registry.js';
import { typeIconOf, typeColourOf } from '../core/structure.js';
import {
  localDayStr, todayStr, KB_HOLD_MS, KB_HOLD_KEYS, keyboardAdriftFrom, plannerTabTitle, addDays,
} from '../util/dates.js';
import { safeBasename, fmtDayLabelShown } from '../util/text.js';
import { durationMinutesOf, isDone } from '../model/items.js';
import {
  fmtDuration, parseQuickAdd, parseWhen, parseTaskLine, quickAddSummary, showsPriority,
} from '../model/quick-add.js';
import { ISO_DAY_RE, basenameOf, inlineNameEdit, projectInstantArgs, projectInstantText } from '../model/habits.js';
import { isoWeekOf } from '../model/weeks.js';
import { inkFooter, markInkPlugin, taskStatusOf, statusGlyphEl } from '../views/cards.js';
import { plannerSeg, plannerPagesSeg, PLANNER_CHANGE_EVENT } from '../views/board.js';
import { kindOfParsed, pvEmptyFields, pvFieldLabel } from '../views/today.js';
import {
  PROJECT_TYPE, GOAL_TYPE, orList, projectStatusOf, projectStatusesOf, projectStatusLabel, projectFromNote,
  goalFromNote, projectTaskIndex, projectTaskGroups, projectSourcesFor, projectSourceLabel, inDraftProject,
} from './projects.js';
import {
  weeklyGoalWeekOf, weeklyGoalsIn, highlightGoalOn, weeklyGoalRoomFor, projectAddChoices, fuzzyRanges, markedParts,
  appProjectNameOf, appProjectsOffered, appProjectSubText,
} from './weekly-goals.js';
import { fillStatus } from '../interface/draw.js';
import {
  selectionAction, cxStateOf, cxStateWord, contextDetailsHint, cxTreeItem, clickRow,
} from '../context/daily-side.js';
import { plannerItems } from '../model/vault-index.js';

/** @typedef {import('../plugin.js').IcorPlannerPlugin} IcorPlannerPlugin */
/** @typedef {import('../model/items.js').PlannerItem} PlannerItem */
/** @typedef {import('../icor-kit/index.ts').KitSchema} KitSchema */
/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {import('../types/planner').FrontmatterValue} FrontmatterValue */
/** @typedef {import('./projects.js').Project} Project */
/** @typedef {import('./projects.js').Goal} Goal */
/** @typedef {import('./projects.js').SourceProjectChoice} SourceProjectChoice */
/** @typedef {import('../model/quick-add.js').QuickAddOptions} QuickAddOptions */
/** @typedef {ReturnType<typeof projectRowOf>} ProjectRow A project as a row of the list (projectRowOf). */
/** @typedef {{ path: string, ops: true, name: string, open: number }} OpsRow The Operations row: the open tasks of no project. */
/** @typedef {(ProjectRow & { ops?: undefined }) | OpsRow} BoardRow */
/** @typedef {Pick<Goal, 'name' | 'keyElements' | 'targetDate'> & { path: string | null, status?: string }} GroupGoal A goal as a group head shows it: a known goal note, or a link that names one. */
/**
 * @typedef {object} ProjectGroup One group of the list (projectsBoard).
 * @property {string} key `status:<status>`, `goal:<path or ?name>`, `goal:none` or `ops`
 * @property {'status' | 'goal' | 'ops'} kind
 * @property {string} [status] a status group's status
 * @property {GroupGoal | null} [goal] a goal group's goal (null: no goal yet)
 * @property {string} label
 * @property {string} sub
 * @property {string | null} glyph
 * @property {number | null} count
 * @property {boolean} folded
 * @property {boolean} canAdd
 * @property {BoardRow[]} rows
 */
/**
 * @typedef {object} BoardInput What projectsBoard draws the list from.
 * @property {ReadonlyArray<Project> | null} [projects]
 * @property {Map<string, Goal> | null} [goals] goal path -> the goal
 * @property {Map<string, PlannerItem[]> | null} [tasksOf] project path -> its tasks
 * @property {number} [opsOpen] the open tasks with no project or habit
 * @property {string} today
 * @property {string} [groupBy] 'status' or 'goal'
 * @property {Set<string> | null} [folded] the folded group keys
 * @property {((path: string) => string | null) | null} [updatedOf] the day a project last moved
 * @property {string | null} [highlightPath] today's Highlight
 */
/** @typedef {ReturnType<typeof projectsBoard>} ProjectsBoard */
/** @typedef {{ kind: 'none' | 'label' | 'goal', label: string, path?: string | null, quiet?: boolean, sub?: string }} GoalPickerRow */
/** @typedef {{ day: string | null, half: 'am' | 'pm' | null, minutes: number | null, weeklyGoal: boolean }} AddChips The add line's chips. */
/** @typedef {{ started?: number, today?: number }} NavCounts */
/** @typedef {import('../model/quick-add.js').QuickAddParse} QuickAddParse */
/** @typedef {ReturnType<PlannerProjectsView['model']>} ProjectsModel What the view draws, read fresh at every paint. */
/** @typedef {Record<string, () => void>} RowKeys A Context row's keys: key name -> what it does. */
/**
 * @typedef {object} PickerItem One row of the floating picker.
 * @property {string | null} [value] the status or the goal path it sets
 * @property {string} [label]
 * @property {string} [glyph] a status glyph
 * @property {string} [icon]
 * @property {string} [key] its number key
 * @property {boolean} [checked]
 * @property {boolean} [quiet]
 * @property {string} [sub]
 * @property {boolean} [sep] a rule before it
 * @property {string} [labelRow] a label, not a choice
 */
/** @typedef {{ placeholder: string, filter?: boolean, items: (query: string) => PickerItem[], choose: (item: PickerItem) => Promise<void> }} PickerSpec */
/** @typedef {{ path: string | null, until: number, timer: number | null, onDown?: () => void, onKey?: (e: KeyboardEvent) => void }} KeyboardHold */
/** @typedef {{ key: string | null, start: number | null | undefined, end: number | null | undefined }} FocusMark */
/** @typedef {{ raf?: number, timer?: number }} FrameHandle */
/** @typedef {import('obsidian').App & { plugins?: { plugins?: Record<string, { api?: { createInstant?: (type: string, args: ReturnType<typeof projectInstantArgs>) => Promise<string | null | undefined> } } | undefined> } }} AppWithObjects Obsidian's App with its community plugins (unpublished), as far as ICOR Objects' api.createInstant goes. */
/**
 * @typedef {object} ViewKey A key as onKey reads it: a KeyboardEvent, or one routed to the list by the keyboard hold.
 * @property {string} key
 * @property {boolean} shiftKey
 * @property {boolean} metaKey
 * @property {boolean} ctrlKey
 * @property {boolean} altKey
 * @property {boolean} isComposing
 * @property {boolean} defaultPrevented
 * @property {EventTarget | null} target
 * @property {() => void} preventDefault
 * @property {() => void} stopPropagation
 */

/* ==========================================================================
 * 1.16.0: the Projects view, the INKLINERL way (Linear's list)
 *
 * Projects as dense rows in groups, by status (Started, Draft, Paused, then
 * Finished and Dropped folded) or by the Goal each serves, with "Not in a
 * project · Operations" last so a task with no project is never lost. A
 * click or J/K selects; the selected project shows in the pane beside the
 * list at once: its properties, an add line with property chips, its open
 * tasks. X picks several; S and G set the status or the Goal of what is
 * picked through one floating picker. Keys act only while the view has the
 * focus and no field is typed in; none is a default hotkey, each is also a
 * command. The ICOR method: projects serve Goals; a task belongs to a
 * project (or a habit) or to nothing, which is Operations; habits are not
 * projects and are not listed here. Pure shapes first; the view draws them.
 * ========================================================================== */

// Status groups in this order; Finished and Dropped start folded.
/** @type {ReadonlyArray<string>} */
const PROJECT_GROUP_ORDER = Object.freeze(['active', 'draft', 'paused', 'done', 'dropped']);
const PROJECT_GROUPS_FOLDED = Object.freeze(['status:done', 'status:dropped']);
/** @type {ReadonlyArray<string>} */
const PROJECT_CLOSED = Object.freeze(['done', 'dropped']);
// State by shape: open ring Draft, half ring Started, dashed ring Paused,
// filled tick Finished, filled x Dropped (the status glyphs of 1.14.0).
/** @type {Readonly<Record<string, string>>} */
const PROJECT_STATUS_GLYPH = Object.freeze({ draft: 'open', active: 'started', paused: 'waiting', done: 'done', dropped: 'dropped' });
// The status picker's keys, 1 to 5, Dropped last after a rule.
const PROJECT_STATUS_PICK = Object.freeze(['draft', 'active', 'paused', 'done', 'dropped']);
/** @type {ReadonlyArray<string>} */
const PROJECT_GROUP_BYS = Object.freeze(['status', 'goal']);
const OPERATIONS_PATH = 'operations';
const PV_MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);
const PV_WEEKDAYS = Object.freeze(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

// 1.19.0: a project's status as the kit's work state in Context (INKLINERL rule 22: by shape, only done green). Pure.
/** @type {Readonly<Record<string, string>>} */
const PROJECT_WORK_STATE = Object.freeze({ draft: 'open', active: 'started', paused: 'paused', done: 'done', dropped: 'dropped' });
/** @param {FrontmatterValue} status @returns {string} */
function projectWorkState(status) { return PROJECT_WORK_STATE[projectStatusOf(status)] || 'open'; }
/** @param {FrontmatterValue} status @returns {string} */
function projectGlyphOf(status) { return PROJECT_STATUS_GLYPH[projectStatusOf(status)] || 'open'; }

// "3 Dec" for a day, '' for none. Pure.
/** @param {FrontmatterValue} day @returns {string} */
function pvDayText(day) {
  const d = String(day == null ? '' : day).slice(0, 10);
  if (!ISO_DAY_RE.test(d)) return '';
  const [, m, n] = d.split('-').map(Number);
  return `${n} ${PV_MONTHS[m - 1]}`;
}
// "Thu 3" for a day. Pure.
/** @param {string | null | undefined} day @returns {string} */
function pvWeekdayText(day) {
  if (!ISO_DAY_RE.test(String(day || ''))) return '';
  const [y, m, n] = day.split('-').map(Number);
  return `${PV_WEEKDAYS[new Date(y, m - 1, n).getDay()]} ${n}`;
}
// A task's day in a project's list: "Today", "Tomorrow", "Thu 3", with
// "left over" when its day has passed and it is still open; "Due Thu 3"
// when it only has a due date; "No day". Pure.
/** @param {PlannerItem} item @param {string} today @returns {string} */
function projectTaskDayText(item, today) {
  const day = item.plannedDay || null;
  if (day) {
    const word = day === today ? 'Today' : (day === addDays(today, 1) ? 'Tomorrow' : pvWeekdayText(day));
    return !isDone(item) && day < today ? `${word} · left over` : word;
  }
  if (item.due) return `Due ${item.due === today ? 'today' : pvWeekdayText(item.due)}`;
  return 'No day';
}

// One project as a row of the list: its counts (all its tasks; done and
// open), the next thing to do (the first open task in the project's own
// order), whether it carries a Weekly Goal this week, whether that is
// today's Highlight (`highlightPath`), and the day it last changed. Pure.
/**
 * @param {Project} project
 * @param {ReadonlyArray<PlannerItem> | null | undefined} tasks
 * @param {string} today
 * @param {string | null | undefined} updated
 * @param {string | null | undefined} highlightPath
 */
function projectRowOf(project, tasks, today, updated, highlightPath) {
  const list = tasks || [];
  const iso = isoWeekOf(today);
  const open = list.filter((it) => !isDone(it));
  const next = projectTaskGroups(open, today).find((g) => g.key !== 'done' && g.items.length);
  const goals = list.filter((it) => weeklyGoalWeekOf(it, today) === iso);
  return {
    path: project.path,
    name: project.name,
    status: projectStatusOf(project.status),
    goal: project.goal || null,
    keyElements: project.keyElements || [],
    total: list.length,
    done: list.length - open.length,
    open: open.length,
    next: next ? next.items[0] : null,
    weeklyGoal: goals.length > 0,
    highlight: !!highlightPath && list.some((it) => it.path === highlightPath),
    updated: updated || null,
  };
}

// The status line under the bar, as parts: the first part strong. Pure.
/**
 * @param {Record<string, number>} counts
 * @param {number} weeklyGoalProjects
 * @param {number} opsOpen
 * @param {number} total
 * @returns {Array<string | { b: string }>}
 */
function projectsStatusParts(counts, weeklyGoalProjects, opsOpen, total) {
  const n = (/** @type {string} */ k) => counts[k] || 0;
  /** @type {Array<string | { b: string }>} */
  const out = [];
  if (!total) out.push({ b: 'No projects yet' });
  else out.push(n('active') ? { b: `${n('active')} started` } : { b: 'Nothing started' });
  if (n('paused')) out.push(`${n('paused')} paused`);
  if (n('draft')) out.push(`${n('draft')} draft${n('draft') === 1 ? '' : 's'}`);
  if (weeklyGoalProjects) out.push(`${weeklyGoalProjects} carr${weeklyGoalProjects === 1 ? 'ies' : 'y'} a Weekly Goal this week`);
  out.push(`${opsOpen} task${opsOpen === 1 ? '' : 's'} in Operations`);
  return out;
}

// The goal group's small print: its Key Elements and its day, or "past its
// day" once that day has gone by. Pure.
/** @param {GroupGoal | null | undefined} goal @param {string} today @returns {string} */
function goalGroupSub(goal, today) {
  /** @type {string[]} */
  const parts = [];
  const kes = goal && goal.keyElements ? goal.keyElements.map((k) => k.name).filter(Boolean) : [];
  if (kes.length) parts.push(kes.join(', '));
  if (goal && goal.targetDate) parts.push(goal.targetDate < today ? 'past its date' : pvDayText(goal.targetDate));
  return parts.join(' · ');
}

// The whole list, as data. `o`: { projects (projectFromNote shapes), goals
// (Map path -> goalFromNote), tasksOf (Map project path -> its tasks),
// opsOpen (open tasks with no project or habit), today, groupBy ('status'
// or 'goal'), folded (Set of group keys; Finished and Dropped by default),
// updatedOf(path) -> day, highlightPath }. Answers { groupBy, groups,
// order, rows, counts, weeklyGoalProjects, opsOpen, status }: each group
// { key, kind, label, sub, glyph, count, folded, canAdd, rows }; `order`
// the rows a keyboard walks (folded groups left out), Operations last.
// Every count is taken from the same rows, so the status line, the group
// heads and the App navigation say the same numbers. Pure.
/** @param {BoardInput} o */
function projectsBoard(o) {
  const today = o.today;
  const by = PROJECT_GROUP_BYS.includes(o.groupBy) ? o.groupBy : 'status';
  const folded = o.folded instanceof Set ? o.folded : new Set(PROJECT_GROUPS_FOLDED);
  const tasksOf = o.tasksOf instanceof Map ? o.tasksOf : /** @type {Map<string, PlannerItem[]>} */ (new Map());
  const rows = /** @type {ReadonlyArray<Project>} */ (o.projects || []).map((p) => projectRowOf(p, tasksOf.get(p.path) || [], today, typeof o.updatedOf === 'function' ? o.updatedOf(p.path) : null, o.highlightPath));
  const byName = (/** @type {{ name: string }} */ a, /** @type {{ name: string }} */ b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  // The most recently moved first: what is under way comes up.
  const byUpdated = (/** @type {ProjectRow} */ a, /** @type {ProjectRow} */ b) => String(b.updated || '').localeCompare(String(a.updated || '')) || byName(a, b);
  /** @type {ProjectGroup[]} */
  const groups = [];
  if (by === 'status') {
    const extra = [...new Set(rows.map((r) => r.status))].filter((s) => !PROJECT_GROUP_ORDER.includes(s)).sort();
    for (const s of [...PROJECT_GROUP_ORDER, ...extra]) {
      const rs = rows.filter((r) => r.status === s).sort(byUpdated);
      if (!rs.length) continue;
      const key = `status:${s}`;
      groups.push({ key, kind: 'status', status: s, label: projectStatusLabel(s), sub: '', glyph: projectGlyphOf(s), count: rs.length, folded: folded.has(key), canAdd: !PROJECT_CLOSED.includes(s), rows: rs });
    }
  } else {
    // By Goal: the work under way (Finished and Dropped stay in the status
    // grouping); a row drops its Goal, the head says it.
    const goals = o.goals instanceof Map ? o.goals : /** @type {Map<string, Goal>} */ (new Map());
    /** @type {Map<string, { goal: GroupGoal, rows: ProjectRow[] }>} */
    const byGoal = new Map();
    /** @type {ProjectRow[]} */
    const none = [];
    for (const r of rows) {
      if (PROJECT_CLOSED.includes(r.status)) continue;
      if (!r.goal) { none.push(r); continue; }
      const k = r.goal.path || `?${r.goal.name}`;
      if (!byGoal.has(k)) {
        const known = r.goal.path ? goals.get(r.goal.path) : null;
        byGoal.set(k, { goal: known || { path: r.goal.path, name: r.goal.name, keyElements: [], targetDate: null }, rows: [] });
      }
      byGoal.get(k).rows.push(r);
    }
    const list = [...byGoal.entries()].sort(([, a], [, b]) => {
      const da = a.goal.targetDate || '9999-12-31';
      const db = b.goal.targetDate || '9999-12-31';
      return da !== db ? (da < db ? -1 : 1) : byName(a.goal, b.goal);
    });
    for (const [k, g] of list) {
      const key = `goal:${k}`;
      groups.push({ key, kind: 'goal', goal: g.goal, label: g.goal.name, sub: goalGroupSub(g.goal, today), glyph: null, count: g.rows.length, folded: folded.has(key), canAdd: true, rows: g.rows.sort(byUpdated) });
    }
    if (none.length) groups.push({ key: 'goal:none', kind: 'goal', goal: null, label: 'No goal yet', sub: 'Link each to the goal it serves', glyph: null, count: none.length, folded: folded.has('goal:none'), canAdd: true, rows: none.sort(byUpdated) });
  }
  const opsOpen = Math.max(0, Number(o.opsOpen) || 0);
  if (rows.length) {
    groups.push({ key: 'ops', kind: 'ops', label: 'Not in a project', sub: '', glyph: null, count: null, folded: folded.has('ops'), canAdd: false, rows: [{ path: OPERATIONS_PATH, ops: true, name: 'Operations', open: opsOpen }] });
  }
  /** @type {Record<string, number>} */
  const counts = {};
  for (const r of rows) counts[r.status] = (counts[r.status] || 0) + 1;
  const weeklyGoalProjects = rows.filter((r) => r.weeklyGoal).length;
  return {
    groupBy: by,
    groups,
    order: groups.filter((g) => !g.folded).flatMap((g) => g.rows.map((r) => r.path)),
    rows,
    counts,
    weeklyGoalProjects,
    opsOpen,
    status: projectsStatusParts(counts, weeklyGoalProjects, opsOpen, rows.length),
  };
}

// "2 / 7": where a project stands among the projects the list shows (what
// J and K walk); Operations stands apart. Pure.
/** @param {ProjectsBoard | null | undefined} board @param {string | null | undefined} path @returns {{ at: number, of: number } | null} */
function projectStepOf(board, path) {
  if (!board) return null;
  if (path === OPERATIONS_PATH) return board.order.includes(path) ? { at: 1, of: 1 } : null;
  const list = (board.order || []).filter((p) => p !== OPERATIONS_PATH);
  const i = list.indexOf(path);
  return i >= 0 ? { at: i + 1, of: list.length } : null;
}

// The Goal picker's rows: "No goal" first, then the goals of the project's
// Key Elements, then the others, each by its day, finished goals left out
// (unless one is the project's own). `query` narrows by name. Pure.
/**
 * @param {Iterable<Goal> | null | undefined} goals
 * @param {Project | null | undefined} project
 * @param {string | null | undefined} query
 * @returns {GoalPickerRow[]}
 */
function goalPickerRows(goals, project, query) {
  const q = String(query == null ? '' : query).trim().toLowerCase();
  const own = project && project.goal ? project.goal.path : null;
  const kes = new Set(((project && project.keyElements) || []).map((k) => k.path || k.name));
  const live = [...(goals || [])].filter((g) => g.path === own || !['done', 'achieved', 'dropped', 'abandoned'].includes(g.status || ''))
    .filter((g) => !q || g.name.toLowerCase().includes(q))
    .sort((a, b) => {
      const da = a.targetDate || '9999-12-31';
      const db = b.targetDate || '9999-12-31';
      return da !== db ? (da < db ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  const near = live.filter((g) => (g.keyElements || []).some((k) => kes.has(k.path || k.name)));
  const far = live.filter((g) => !near.includes(g));
  /** @type {GoalPickerRow[]} */
  const out = [];
  if (!q || 'no goal'.includes(q)) out.push({ kind: 'none', label: 'No goal', path: null, quiet: true });
  if (near.length) {
    out.push({ kind: 'label', label: `In ${[...new Set(near.flatMap((g) => g.keyElements.filter((k) => kes.has(k.path || k.name)).map((k) => k.name)))].join(', ')}` });
    for (const g of near) out.push({ kind: 'goal', label: g.name, path: g.path, sub: goalGroupSub(g, todayStr()) });
  }
  if (far.length) {
    if (near.length) out.push({ kind: 'label', label: 'Other goals' });
    for (const g of far) out.push({ kind: 'goal', label: g.name, path: g.path, sub: goalGroupSub(g, todayStr()) });
  }
  return out;
}

// The add line's chips, as the task they make: the typed line read the way
// Add a task reads it, then each chip set wins over what the words said.
// `chips`: { day (YYYY-MM-DD or null), half ('am' | 'pm' | null), minutes,
// weeklyGoal }. Null for an empty line. Pure.
/**
 * @param {string | null | undefined} text
 * @param {Partial<AddChips> | null | undefined} chips
 * @param {QuickAddOptions} [opts]
 */
function projectAddSpec(text, chips, opts) {
  const parsed = parseTaskLine(text, opts);
  if (!parsed.title) return null;
  const c = chips || {};
  const w = parsed.when ? parseWhen(parsed.when, opts) : /** @type {Partial<QuickAddParse>} */ ({});
  const day = c.day || w.day || null;
  const half = c.half || w.half || null;
  return {
    title: parsed.title,
    day,
    half: day ? (half || 'am') : null,
    minutes: c.minutes || (parsed.durationMinutes == null ? (w.duration || null) : parsed.durationMinutes),
    priority: w.priority == null ? undefined : w.priority,
    due: w.due || undefined,
    weeklyGoal: !!c.weeklyGoal,
  };
}

// The Planner's place in the App navigation (the ICOR kit's nav contract):
// { meta, metaLabel, state, children, open(newTab) }. `place` 'projects' is
// the Projects row (meta: the projects started, the number the view's
// status line shows); anything else the Planner row (meta: the tasks
// planned today and still open). A count of 0 says nothing. Pure.
/**
 * @param {string} place
 * @param {NavCounts} counts
 * @param {(view: string, newTab: boolean) => unknown} open
 */
function plannerNavItemOf(place, counts, open) {
  const n = place === 'projects' ? (counts.started || 0) : (counts.today || 0);
  const label = place === 'projects' ? `${n} project${n === 1 ? '' : 's'} started` : `${n} task${n === 1 ? '' : 's'} planned today`;
  return {
    meta: n ? String(n) : '',
    metaLabel: n ? label : '',
    state: null,
    children: [],
    open: (/** @type {boolean | undefined} */ newTab) => open(place === 'projects' ? 'projects' : 'week', !!newTab),
  };
}

/* ---- the view ------------------------------------------------------------ */

class PlannerProjectsView extends ItemView {
  /**
   * @param {import('obsidian').WorkspaceLeaf} leaf
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    /** @type {string | null} */
    this.sel = null;              // the project the pane shows (a path, or OPERATIONS_PATH)
    /** @type {Set<string>} */
    this.picked = new Set();      // X: the projects picked for one action
    /** @type {Set<string>} */
    this.folded = new Set(PROJECT_GROUPS_FOLDED);
    this.doneOpen = false;
    this.draft = '';
    /** @type {AddChips} */
    this.chips = { day: null, half: null, minutes: null, weeklyGoal: false };
    /** @type {{ box: HTMLDivElement, returnTo: HTMLElement | null, away: (e: MouseEvent) => void, doc: Document } | null} */
    this.picker = null;
    /** @type {number | null} */
    this._renderTimer = null;
  }

  getViewType() { return PROJECTS_VIEW_TYPE; }
  // 1.23.3 (m6): the tab says Projects, what it shows (it said Planner, like every Planner tab).
  getDisplayText() { return plannerTabTitle(PROJECTS_VIEW_TYPE); }
  getIcon() { return 'calendar-range'; }
  get shown() { return this.sel && this.sel !== OPERATIONS_PATH ? this.sel : null; }
  groupBy() { return PROJECT_GROUP_BYS.includes(this.plugin.settings.projectsGroupBy) ? this.plugin.settings.projectsGroupBy : 'status'; }
  getState() { return { project: this.shown, folded: [...this.folded] }; }
  /**
   * @param {{ folded?: unknown, project?: unknown, focusAdd?: unknown } | null | undefined} state
   * @param {import('obsidian').ViewStateResult} result
   */
  async setState(state, result) {
    if (state) {
      if (Array.isArray(state.folded)) this.folded = new Set(/** @type {unknown[]} */ (state.folded).filter((k) => typeof k === 'string'));
      if (typeof state.project === 'string' && state.project) {
        if (state.project !== this.sel) { this.draft = ''; this.chips = { day: null, half: null, minutes: null, weeklyGoal: false }; this.doneOpen = false; this.picked.clear(); }
        this.sel = state.project;
        this.unfoldFor(state.project);
        if (state.focusAdd) this._focusAdd = true;
      }
      if (this._built) this.render();
    }
    return super.setState(state, result);
  }

  async onOpen() {
    const el = this.contentEl;
    el.empty();
    el.addClass('iplan-root');
    el.addClass('iplan-pv-root');
    markInkPlugin(el, this.plugin.manifest.id);
    this._built = true;
    this.registerEvent(this.app.metadataCache.on('changed', () => this.scheduleRender()));
    this.registerEvent(this.app.vault.on('delete', (f) => {
      if (f && f.path === this.sel) this.sel = null;
      if (f) this.picked.delete(f.path);
      this.scheduleRender();
    }));
    this.registerEvent(this.app.vault.on('rename', (f, oldPath) => {
      if (oldPath === this.sel) this.sel = f.path;
      if (this.picked.delete(oldPath)) this.picked.add(f.path);
      this.scheduleRender();
    }));
    this.register(this.plugin.kit().onChange(() => this.render()));
    this.registerDomEvent(el, 'keydown', (e) => this.onKey(e));
    // 1.23.3 (m3): Esc in Context goes back to this view (Context's way back); the keyboard lands on the selected
    // project's row, not on the page switch at the top.
    this.registerDomEvent(el, 'pointerdown', () => { this._pointerAt = Date.now(); }, true);
    this.registerDomEvent(el, 'focusin', (e) => {
      const from = /** @type {Element | null} */ (e.relatedTarget);
      const t = /** @type {Element | null} */ (e.target);
      if (Date.now() - (this._pointerAt || 0) < 400) return;
      if (from && el.contains(from)) return;
      if (from && !(from.closest && from.closest('.icor-context'))) return;
      // Only the landing spots of a way back: the view itself or its page switch.
      if (!(t === el || (t && t.closest && t.closest('.iplan-pages')))) return;
      if (this.sel) this.focusRow(this.sel);
    });
    // 1.19.0 (ICOR-71): no pane beside the list or in its place; the list is
    // the whole view and the selected project shows in Context.
    await this.plugin.vaultSchema();
    this.render();
  }

  async onClose() {
    if (this._renderTimer) window.clearTimeout(this._renderTimer);
    if (this._partFrame) { cancelFrame(this._partFrame); this._partFrame = null; }
    if (this._fitRO) { this._fitRO.disconnect(); this._fitRO = null; }
    this.closePicker(false);
    this.popAddScope();
    this.releaseKeyboard();
    if (this.plugin._projectsView === this) this.plugin._projectsView = null;
    this.contentEl.empty();
  }

  scheduleRender() {
    if (this._renderTimer) window.clearTimeout(this._renderTimer);
    this._renderTimer = window.setTimeout(() => { this._renderTimer = null; this.render(); }, 150);
  }

  /* ---- the model, read fresh at every paint ---- */
  model() {
    const plugin = this.plugin;
    const today = todayStr();
    const schema = plugin.schema();
    const notes = plugin.myLifeNotes();
    // 1.25.0 (ICOR-83): links resolved through the index (kept until a note comes, goes or is renamed).
    /** @type {import('./projects.js').LinkResolver} */
    const resolve = (target, from) => plugin.resolveNotePath(target, from);
    const projects = notes.filter((n) => n.type === PROJECT_TYPE).map((n) => projectFromNote(n, resolve));
    const goals = new Map(notes.filter((n) => n.type === GOAL_TYPE).map((n) => [n.path, goalFromNote(n, resolve)]));
    const items = plannerItems(plugin);
    const tasksOf = projectTaskIndex(items, new Set(projects.map((p) => p.path)), resolve);
    // Operations: the open tasks that move no project and no habit.
    const ops = items.filter((it) => !isDone(it) && !it.ghost && !plugin.partOfItem(it));
    const iso = isoWeekOf(today);
    const hl = highlightGoalOn(weeklyGoalsIn(items, iso, today).filter((it) => !isDone(it)), today);
    const mtime = (/** @type {string} */ p) => { const f = this.app.vault.getAbstractFileByPath(p); return f instanceof TFile && f.stat ? f.stat.mtime : 0; };
    // 1.17.1 (final pass): "last moved", from what the work says, not from when a task file was last written. A sync, a
    // rename or a migration rewrites every task file at once, so every row read the same day ("4 Dec"). The project
    // note's own change, then each task's creation and the day it was planned (up to today) count.
    const updatedOf = (/** @type {string} */ path) => lastMovedDay(mtime(path), tasksOf.get(path) || [], today);
    this._boardInput = { projects, goals, tasksOf, opsOpen: ops.length, today, groupBy: this.groupBy(), folded: this.folded, updatedOf, highlightPath: hl ? hl.path : null };
    const board = projectsBoard(this._boardInput);
    return { today, schema, projects, goals, tasksOf, ops, board, highlightPath: hl ? hl.path : null, byPath: new Map(projects.map((p) => [p.path, p])) };
  }

  render() {
    if (!this._built) return;
    // The kit's type badge draws its icon through Obsidian's setIcon.
    try { IcorKit.useObsidian({ Setting, Modal, setIcon, setTooltip, FuzzySuggestModal, Menu, Platform, Scope, ItemView }); } catch (e) { void e; /* the badge stays a plain square */ }
    const focus = this.captureFocus();
    const m = this.model();
    this.m = m;
    const el = this.contentEl;
    // The colours of the vault's goal and project types (the colour contract).
    for (const [type, ink] of [[PROJECT_TYPE, '--iplan-project-ink'], [GOAL_TYPE, '--iplan-goalnote-ink'], [KEY_ELEMENT_TYPE_PV, '--iplan-ke-ink']]) {
      const c = typeColourOf(m.schema, type);
      el.style.setProperty(ink, c.key ? `var(--ik-place-${c.key}, ${c.colour})` : c.colour);
    }
    // The selection: still there, else the first row.
    let order = m.board.order;
    if (this.sel && this.sel !== OPERATIONS_PATH && !m.byPath.has(this.sel)) this.sel = null;
    if (!this.sel || (!order.includes(this.sel) && !m.board.rows.some((r) => r.path === this.sel))) this.sel = order[0] || null;
    for (const p of [...this.picked]) if (!m.byPath.has(p)) this.picked.delete(p);
    // The selected project moved into a folded group by a status or goal
    // set here (Finished, Dropped): its group opens, so the row and the
    // keyboard stay with it. A group folded by hand stays folded.
    const unfold = this._unfoldSel;
    this._unfoldSel = false;
    if (unfold && this.sel && !order.includes(this.sel)) {
      const g = m.board.groups.find((x) => x.folded && x.rows.some((r) => r.path === this.sel));
      if (g) { this.folded.delete(g.key); m.board = projectsBoard({ ...this._boardInput, folded: this.folded }); order = m.board.order; }
    }
    // An open picker goes with its document listener before the repaint.
    this.closePicker(false);
    el.empty();
    this.plugin._projectsView = this;
    if (!m.projects.length) { this.renderEmpty(m); this.restoreFocus(focus); this.refreshPartSoon(); return; }
    this.renderBar(m);
    const status = el.createDiv({ cls: 'iplan-pv-status', attr: { 'aria-live': 'polite' } });
    fillStatus(status, m.board.status.flatMap((p, i) => (i ? [' · ', p] : [p])));
    // 1.19.0 (ICOR-71, decision 6): the list takes the whole view (the next-task column comes back); the selected
    // project is the Planner's part in Context.
    this.listEl = el.createDiv({ cls: 'iplan-pv-list is-full', attr: { role: 'listbox', 'aria-label': 'Projects', 'aria-multiselectable': 'true' } });
    this.renderList(m);
    const hint = contextDetailsHint(el, this.app);
    if (hint) hint.classList.add('iplan-pv-ctxhint');
    this.restoreFocus(focus);
    this.refreshPartSoon();
    if (this._focusAdd) {
      this._focusAdd = false;
      window.setTimeout(() => this.focusAddField(), 0);
    }
  }

  /* ---- the bar: the page switch; Group by, New project, more ---- */
  /** @param {ProjectsModel} m */
  renderBar(m) {
    const bar = this.contentEl.createDiv({ cls: 'iplan-pv-bar' });
    plannerPagesSeg(bar, 'projects', (/** @type {string} */ page) => { if (page !== 'projects') void this.plugin.showBoardIn(this.leaf, page); });
    bar.createDiv({ cls: 'iplan-pv-spacer' });
    const by = bar.createDiv({ cls: 'iplan-pv-groupby' });
    by.createSpan({ cls: 'iplan-pv-groupby-label', text: 'Group by', attr: { id: 'iplan-pv-groupby-label' } });
    const gseg = plannerSeg(by, {
      id: 'iplan-pv-groupby', label: 'Group by', role: 'radiogroup', cls: 'iplan-pv-groupby-seg', value: m.board.groupBy,
      options: [['Status', 'status'], ['Goal', 'goal']].map(([label, value]) => ({ value, label })),
      onChange: (/** @type {string} */ value) => this.setGroupBy(value),
    }).el;
    gseg.removeAttribute('aria-label');
    gseg.setAttribute('aria-labelledby', 'iplan-pv-groupby-label');
    for (const b of gseg.querySelectorAll(/** @type {'button'} */ ('.ik-seg__opt'))) b.setAttribute('data-fk', `groupby:${b.dataset.value}`);
    const add = bar.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--ghost iplan-pv-new', attr: { type: 'button', 'data-fk': 'new-project' } });
    setIcon(add.createSpan({ cls: 'iplan-pv-btn-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
    add.createSpan({ text: 'New project' });
    add.addEventListener('click', () => { void this.newProject(); });
    const more = bar.createEl('button', { cls: 'ik-icon-btn iplan-pv-more', attr: { type: 'button', 'aria-label': 'More', 'aria-haspopup': 'menu', 'data-fk': 'more' } });
    setIcon(more, 'more-horizontal');
    more.addEventListener('click', () => this.moreMenu(more, m));
  }

  /** @param {string} value */
  setGroupBy(value) {
    if (!PROJECT_GROUP_BYS.includes(value) || this.groupBy() === value) return;
    this.plugin.settings.projectsGroupBy = value;
    void this.plugin.saveSettings();
    this.render();
  }

  // The bar's more: Group by and New project when the bar is narrow, the
  // projects of your apps (link one, or make a Draft project from it), the
  // keys.
  /** @param {HTMLElement} anchor @param {ProjectsModel} m */
  moreMenu(anchor, m) {
    const plugin = this.plugin;
    const menu = new Menu();
    menu.addItem((mi) => { mi.setTitle('Group by status').setIcon('circle-dashed').onClick(() => this.setGroupBy('status')); if (typeof mi.setChecked === 'function') mi.setChecked(m.board.groupBy === 'status'); });
    menu.addItem((mi) => { mi.setTitle('Group by goal').setIcon('target').onClick(() => this.setGroupBy('goal')); if (typeof mi.setChecked === 'function') mi.setChecked(m.board.groupBy === 'goal'); });
    menu.addItem((mi) => mi.setTitle('New project').setIcon('plus').onClick(() => { void this.newProject(); }));
    const apps = plugin.settings.offerAppProjects === false ? [] : appProjectsOffered(plugin.apiAppProjects());
    if (apps.length) {
      menu.addSeparator();
      for (const p of apps) {
        menu.addItem((mi) => mi.setTitle(`Make "${p.name}" a project (${appProjectSubText(p)})`).setIcon('folder-plus').onClick(async () => {
          try { const path = await plugin.makeProjectFromApp(p.source, p.id); this.select(path); } catch (e) { new Notice(`Planner: ${e.message}`); }
        }));
        menu.addItem((mi) => mi.setTitle(`Link "${p.name}" to a project...`).setIcon('link').onClick(() => plugin.pickProject(async (proj) => {
          const n = await plugin.linkAppProject(p.source, p.id, proj.path);
          new Notice(`Planner: ${p.name} is linked to ${proj.name}${n ? `, with ${n} task${n === 1 ? '' : 's'}` : ''}.`);
          this.render();
        }, `Link ${p.name} to which project?`)));
      }
    }
    menu.addSeparator();
    menu.addItem((mi) => mi.setTitle('Keys').setIcon('keyboard').onClick(() => new ProjectsKeysModal(this.app, plugin).open()));
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom + 2 });
  }

  /* ---- the list ---- */
  /** @param {ProjectsModel} m */
  renderList(m) {
    const list = this.listEl;
    const icon = (/** @type {HTMLElement} */ host, /** @type {string} */ name) => setIcon(host, name);
    for (const g of m.board.groups) {
      const sec = list.createDiv({ cls: `iplan-pv-group is-${g.kind}`, attr: { role: 'group', 'aria-label': g.label } });
      const head = sec.createDiv({ cls: `ik-group ik-group--head iplan-pv-head${g.folded ? ' is-folded' : ''}` });
      const fold = head.createEl('button', { cls: 'iplan-pv-fold', attr: { type: 'button', 'aria-expanded': String(!g.folded), 'data-fk': `fold:${g.key}` } });
      icon(fold.createSpan({ cls: 'ik-group__caret', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
      if (g.glyph) fold.createSpan({ cls: `iplan-pv-glyph is-${g.status}`, attr: { 'aria-hidden': 'true' } }).appendChild(statusGlyphEl(list.ownerDocument, g.glyph));
      else if (g.kind === 'goal') icon(fold.createSpan({ cls: `iplan-pv-goal-icon${g.goal ? '' : ' is-none'}`, attr: { 'aria-hidden': 'true' } }), 'target');
      fold.createSpan({ cls: 'iplan-pv-head-name', text: g.label });
      if (g.count != null) fold.createSpan({ cls: 'ik-group__count', text: String(g.count) });
      if (g.sub) fold.createSpan({ cls: 'iplan-pv-head-sub', text: g.sub });
      fold.addEventListener('click', () => this.toggleFold(g.key));
      if (g.canAdd) {
        const add = head.createEl('button', { cls: 'ik-icon-btn ik-group__add iplan-pv-head-add', attr: { type: 'button', 'aria-label': g.kind === 'status' ? `New ${g.label.toLowerCase()} project` : 'New project for this goal' } });
        icon(add, 'plus');
        add.addEventListener('click', () => { void this.newProject(g); });
      }
      if (g.folded) continue;
      for (const r of g.rows) this.renderRow(sec, r, g, m);
    }
  }

  /** @param {HTMLElement} parent @param {BoardRow} r @param {ProjectGroup} g @param {ProjectsModel} m */
  renderRow(parent, r, g, m) {
    const selected = r.path === this.sel;
    const picked = this.picked.has(r.path);
    const row = parent.createDiv({
      cls: `iplan-pv-row${r.ops ? ' is-ops' : ''}${picked ? ' is-picked' : ''}${g.kind === 'goal' ? ' is-under-goal' : ''}`,
      attr: { role: 'option', tabindex: selected ? '0' : '-1', 'aria-selected': String(selected || picked), 'data-path': r.path, 'data-fk': `row:${r.path}` },
    });
    const lead = row.createSpan({ cls: 'iplan-pv-lead', attr: { 'aria-hidden': 'true' } });
    if (r.ops) setIcon(lead, 'inbox');
    else if (picked) setIcon(lead.createSpan({ cls: 'iplan-pv-check' }), 'check');
    else lead.appendChild(statusGlyphEl(row.ownerDocument, projectGlyphOf(r.status)));
    if (!r.ops) lead.addClass(`is-${r.status}`);
    const nameEl = row.createSpan({ cls: 'iplan-pv-name', text: r.name });
    if (!r.ops && this.editName === r.path) {
      const path = r.path;
      inlineNameEdit(nameEl, {
        value: r.name, label: 'Project name', draft: this.editDraft,
        onInput: (/** @type {string} */ v) => { this.editDraft = v; },
        onCommit: async (/** @type {string} */ typed) => {
          if (this.editName !== path) return;
          this.editName = null;
          this.editDraft = null;
          const to = typed ? await this.plugin.renameProjectNote(path, typed) : path;
          this.sel = to;
          this.render();
          this.focusRow(to);
          this.showPart({ show: true });
        },
      });
    }
    if (r.ops) {
      row.createSpan({ cls: 'iplan-pv-goal is-quiet', text: 'Tasks that belong to no project' });
      row.createSpan({ cls: 'iplan-pv-prog iplan-pv-ops-count', text: `${r.open} open` });
    } else {
      const goal = row.createSpan({ cls: `iplan-pv-goal${r.goal ? '' : ' is-quiet'}` });
      if (r.goal) {
        setIcon(goal.createSpan({ cls: 'iplan-pv-goal-icon', attr: { 'aria-hidden': 'true' } }), 'target');
        goal.createSpan({ text: r.goal.name });
      } else goal.createSpan({ text: 'No goal' });
      const next = row.createSpan({ cls: 'iplan-pv-next' });
      if (r.next) {
        next.createSpan({ cls: 'iplan-pv-next-glyph', attr: { 'aria-hidden': 'true' } }).appendChild(statusGlyphEl(row.ownerDocument, 'open'));
        next.createSpan({ text: r.next.title });
      }
      const prog = row.createSpan({ cls: 'iplan-pv-prog', attr: { title: `${r.done} of ${r.total} done` } });
      const bar = prog.createSpan({ cls: 'iplan-pv-meter', attr: { 'aria-hidden': 'true' } });
      bar.createEl('i', { attr: { style: `width: ${r.total ? Math.round((r.done / r.total) * 100) : 0}%` } });
      prog.createSpan({ cls: 'iplan-pv-frac', text: `${r.done}/${r.total}` });
      const wg = row.createSpan({ cls: `iplan-pv-wg${r.highlight ? ' is-highlight' : ''}` });
      if (r.weeklyGoal) {
        setIcon(wg, 'star');
        wg.setAttribute('title', r.highlight ? "Carries today's Highlight" : 'Carries a Weekly Goal this week');
      }
      const upd = row.createSpan({ cls: 'iplan-pv-upd', text: pvDayText(r.updated) });
      if (r.updated) upd.setAttribute('title', `Last moved ${pvDayText(r.updated)}`);
    }
    row.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey) { this.togglePick(r.path, 'click'); return; }
      if (e.shiftKey) { this.extendTo(r.path); return; }
      this.select(r.path, { trigger: 'click' });
    });
  }

  /** @param {string} key */
  toggleFold(key) {
    if (this.folded.has(key)) this.folded.delete(key); else this.folded.add(key);
    this.app.workspace.requestSaveLayout();
    this.render();
  }

  // A project opened by name unfolds its group.
  /** @param {string} path */
  unfoldFor(path) {
    if (!this.m) return;
    for (const g of this.m.board.groups) if (g.rows.some((r) => r.path === path)) this.folded.delete(g.key);
  }

  /* ---- the selection ---- */
  // `opts.trigger` (1.19.0, decision 5): 'click' or 'key' shows the project in Context and may open the sidebar,
  // 'arrow' only follows where Context is showing; on a phone a tap opens the project note.
  /** @param {string | null} path @param {{ trigger?: string, show?: boolean }} [opts] */
  select(path, opts) {
    const o = opts || {};
    const a = selectionAction({ trigger: o.trigger || (o.show ? 'click' : 'arrow'), mobile: !!Platform.isMobile });
    if (a.page && path && path !== OPERATIONS_PATH) { this.sel = path; void this.openNote(path, basenameOf(path), false); return; }
    if (path !== this.sel) { this.draft = ''; this.chips = { day: null, half: null, minutes: null, weeklyGoal: false }; this.doneOpen = false; this.closePicker(false); }
    this.sel = path;
    this.app.workspace.requestSaveLayout();
    this.render();
    this.focusRow(path);
    this.showPart(a.page ? { open: true, noPage: true } : a);
  }
  /** @param {{ show?: boolean, open?: boolean, noPage?: boolean, page?: boolean } | null | undefined} a */
  showPart(a) {
    const h = this.plugin._ctx && this.plugin._ctx.projects;
    if (h && a && (a.show || a.noPage)) h.show({ open: !!a.open, title: this.partTitle(), noPage: !!a.noPage });
  }
  refreshPart() {
    if (this._partFrame) { cancelFrame(this._partFrame); this._partFrame = null; }
    const h = this.plugin._ctx && this.plugin._ctx.projects;
    if (h) h.refresh();
  }
  // 1.25.0 (ICOR-83): after a paint of the list, Context's project part draws on the next frame, once, so the list
  // shows first (at 20,000 notes Context's redraw took 40 ms of every Projects open).
  refreshPartSoon() {
    if (this._partFrame) return;
    /** @type {FrameHandle | null} */
    this._partFrame = nextFrame(() => { this._partFrame = null; this.refreshPart(); });
  }
  partTitle() {
    if (this.picked && this.picked.size >= 2) return `${this.picked.size} projects selected`;
    if (this.sel === OPERATIONS_PATH) return 'Operations';
    const p = this.m && this.sel ? this.m.byPath.get(this.sel) : null;
    return p ? p.name : '';
  }
  /** @param {number} step @param {boolean} [extend] */
  move(step, extend) {
    const order = (this.m && this.m.board.order) || [];
    if (!order.length) return;
    const at = order.indexOf(this.sel);
    const next = order[Math.max(0, Math.min(order.length - 1, at < 0 ? 0 : at + step))];
    if (extend) {
      if (this.sel && this.sel !== OPERATIONS_PATH) this.picked.add(this.sel);
      if (next !== OPERATIONS_PATH) this.picked.add(next);
    }
    this.select(next, { trigger: 'arrow' });
  }
  /** @param {string | null} path @param {string} [how] */
  togglePick(path, how) {
    if (!path || path === OPERATIONS_PATH) return;
    if (this.picked.has(path)) this.picked.delete(path); else this.picked.add(path);
    this.sel = path;
    this.render();
    this.focusRow(path);
    this.showPart(selectionAction({ trigger: how || 'arrow', mobile: !!Platform.isMobile }));
  }
  /** @param {string} path */
  extendTo(path) {
    const order = (this.m && this.m.board.order) || [];
    const a = order.indexOf(this.sel);
    const b = order.indexOf(path);
    if (a < 0 || b < 0) { this.togglePick(path); return; }
    for (const p of order.slice(Math.min(a, b), Math.max(a, b) + 1)) if (p !== OPERATIONS_PATH) this.picked.add(p);
    this.sel = path;
    this.render();
    this.focusRow(path);
    this.showPart(selectionAction({ trigger: 'click', mobile: !!Platform.isMobile }));
  }
  // What S and G act on: two or more picked, else the one the pane shows.
  targets() {
    if (this.picked.size >= 2) return [...this.picked];
    return this.shown ? [this.shown] : [];
  }
  // The add line's Esc scope (renderAdd), off when the field loses the focus, at a repaint and when the view closes.
  popAddScope() {
    const scope = this._addScope;
    this._addScope = null;
    if (scope) { try { this.app.keymap.popScope(scope); } catch (e) { void e; /* already off */ } }
  }
  // 1.23.3 (m3): from Context back to the selected project's row: the Projects tab is the active one again, so its
  // keys and the palette's Projects commands act on it.
  backToRow() {
    const ws = this.app.workspace;
    try { if (ws.activeLeaf !== this.leaf) ws.setActiveLeaf(this.leaf, { focus: false }); } catch (e) { void e; /* older API */ }
    if (!this.focusRow(this.sel)) { const r = /** @type {HTMLElement | null} */ (this.listEl && this.listEl.querySelector('.iplan-pv-row')); if (r) r.focus({ preventScroll: true }); }
  }
  /** @param {string | null | undefined} path @returns {HTMLElement | null} */
  rowEl(path) {
    return path && this.listEl ? this.listEl.querySelector(`.iplan-pv-row[data-path="${cssEscape(path)}"]`) : null;
  }
  // 1.23.5: the keyboard stays on the project's row for KB_HOLD_MS after Open project... (keyboardAdriftFrom says
  // when it is lost), and a plain key of the list's own (N, S, G, X, J, K, the arrows) that lands elsewhere in that
  // time is the list's. A pointer press, any other key, a dialog or menu, or the view closing ends the hold.
  /** @param {string | null} path */
  holdKeyboardOnRow(path) {
    this.releaseKeyboard();
    const doc = this.contentEl.ownerDocument;
    const win = doc.defaultView || window;
    /** @type {KeyboardHold} */
    const hold = { path, until: Date.now() + KB_HOLD_MS, timer: null };
    this._kbHold = hold;
    const adrift = () => keyboardAdriftFrom(doc.activeElement, this.containerEl, this.rowEl(this.sel));
    hold.onDown = () => this.releaseKeyboard();
    hold.onKey = (/** @type {KeyboardEvent} */ e) => {
      if (this._kbHold !== hold) return;
      if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) { this.releaseKeyboard(); return; }
      if (this.contentEl.contains(e.target) && !adrift()) { this.releaseKeyboard(); return; } // the list's own listener has it
      const routed = KB_HOLD_KEYS.has(e.key.length === 1 ? e.key.toLowerCase() : e.key) && !e.shiftKey && adrift();
      this.releaseKeyboard();
      if (!routed || !this.focusRow(this.sel)) return;
      // As if pressed on the row: the key's own target (an editor, the page) is not the list's to judge it by.
      this.onKey({
        key: e.key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, defaultPrevented: false,
        target: this.rowEl(this.sel),
        preventDefault: () => e.preventDefault(),
        stopPropagation: () => { e.stopPropagation(); if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation(); },
      });
    };
    doc.addEventListener('pointerdown', hold.onDown, true);
    doc.addEventListener('keydown', hold.onKey, true);
    const tick = () => {
      if (this._kbHold !== hold) return;
      if (Date.now() > hold.until || !this.contentEl.isConnected) { this.releaseKeyboard(); return; }
      if (adrift()) this.focusRow(this.sel);
      else if (doc.activeElement !== this.rowEl(this.sel)) { this.releaseKeyboard(); return; }
      hold.timer = win.setTimeout(tick, 50);
    };
    tick();
  }
  releaseKeyboard() {
    const hold = this._kbHold;
    if (!hold) return;
    this._kbHold = null;
    const doc = this.contentEl.ownerDocument;
    const win = doc.defaultView || window;
    if (hold.timer) win.clearTimeout(hold.timer);
    doc.removeEventListener('pointerdown', hold.onDown, true);
    doc.removeEventListener('keydown', hold.onKey, true);
  }
  /** @param {string | null | undefined} path @returns {boolean} */
  focusRow(path) {
    const row = this.rowEl(path);
    if (row && row.isConnected && row.offsetParent) { row.focus({ preventScroll: false }); row.scrollIntoView({ block: 'nearest' }); return true; }
    return false;
  }

  /* ---- the selected project, as the Planner's part in Context (1.19.0, ICOR-71) ----
   * The pane's renderer, drawn into Context's tree: the stepper 1 / 6 (K and
   * J through the part's keys), open the note, the title, the properties,
   * Open tasks with the add line. Two or more picked: "2 projects selected"
   * and the shared actions. Rows are treeitems, so Context's keys reach them. */
  /** @param {HTMLElement} el */
  renderPart(el) {
    this.plugin._projectsView = this;
    el.classList.add('iplan-cx', 'iplan-pv-cx');
    this.paneEl = el;
    const m = this.m;
    if (!m || !m.projects.length) { IcorKit.kitNote(el, 'No projects yet. Start one in the Projects view.'); return; }
    if (this.picked.size >= 2) { this.renderMulti(m); return; }
    const sel = this.sel;
    if (!sel) return;
    const isOps = sel === OPERATIONS_PATH;
    const project = isOps ? null : m.byPath.get(sel);
    if (!isOps && !project) return;
    const pane = el;
    const row = isOps ? null : m.board.rows.find((r) => r.path === sel);
    const step = projectStepOf(m.board, sel);
    /* the top line: the stepper, open the note, more */
    const top = pane.createDiv({ cls: 'iplan-pv-top' });
    if (step) top.createSpan({ cls: 'iplan-pv-step', text: `${step.at} / ${step.of}` });
    for (const [ic, label, k, d] of [['chevron-up', 'Previous project', 'K', -1], ['chevron-down', 'Next project', 'J', 1]]) {
      const b = top.createEl('button', { cls: 'clickable-icon iplan-pv-stepbtn', attr: { type: 'button', tabindex: '-1', 'aria-label': `${label} (${k})`, 'data-fk': `step:${d}` } });
      setIcon(b, ic);
      b.addEventListener('click', () => this.move(d, false));
    }
    top.createDiv({ cls: 'iplan-pv-spacer' });
    if (!isOps) {
      const open = top.createEl('button', { cls: 'clickable-icon iplan-pv-open', attr: { type: 'button', tabindex: '-1', 'aria-label': 'Open the project note', 'data-fk': 'open-note' } });
      setIcon(open, 'file-text');
      open.addEventListener('click', (e) => { void this.openNote(project.path, project.name, e.metaKey || e.ctrlKey); });
      const more = top.createEl('button', { cls: 'clickable-icon iplan-pv-part-more', attr: { type: 'button', tabindex: '-1', 'aria-label': 'More', 'aria-haspopup': 'menu', 'data-fk': 'pane-more' } });
      setIcon(more, 'more-horizontal');
      more.addEventListener('click', () => this.paneMenu(more, project));
    }
    const body = pane;
    const stepKeys = { k: () => this.move(-1, false), j: () => this.move(1, false), n: () => this.focusAddField() };
    /* the name, with its type badge */
    const h = cxTreeItem(body.createEl('div', { cls: 'iplan-pv-title iplan-cx-title' }), {
      id: 'title', landing: true, hints: isOps ? 'J K:step;N:add a task;esc:back' : '↵:open the note;J K:step;esc:back',
      keys: { ...stepKeys, ...(isOps ? {} : { enter: () => { void this.openNote(project.path, project.name, false); } }) },
    });
    if (isOps) {
      setIcon(h.createSpan({ cls: 'iplan-pv-ops-icon', attr: { 'aria-hidden': 'true' } }), 'inbox');
      h.createSpan({ text: 'Operations' });
      body.createDiv({ cls: 'iplan-pv-lede', text: 'The tasks that belong to no project. They keep things running; Operations is never finished.' });
    } else {
      IcorKit.typeBadge(h, { type: PROJECT_TYPE, size: 20, schema: m.schema, label: false });
      h.createSpan({ text: project.name });
      this.renderProps(body, m, project, row, stepKeys);
    }
    /* open tasks: the add line first, then the tasks in their order */
    const tasks = isOps ? m.ops : (m.tasksOf.get(project.path) || []);
    const open = projectTaskGroups(tasks.filter((it) => !isDone(it)), m.today).filter((g) => g.key !== 'done').flatMap((g) => g.items);
    const done = tasks.filter((it) => isDone(it));
    const g = IcorKit.kitGroup(body, { id: 'planner-project-open', title: 'Open tasks', count: open.length, store: this.plugin._foldStore });
    this.renderAdd(g.rows, m, project);
    if (!open.length) IcorKit.kitNote(g.rows, isOps ? 'Nothing in Operations. Every task moves a project or a habit.' : 'No next task. Add one so this project moves.');
    for (const it of open) this.renderTask(g.rows, it, m, stepKeys);
    if (done.length) {
      clickRow(IcorKit.kitRow, g.rows, {
        id: 'done-fold', kind: 'more', glyph: { icon: this.doneOpen ? 'chevron-down' : 'chevron-right' }, title: `${done.length} done`,
        keys: stepKeys, onOpen: () => { this.doneOpen = !this.doneOpen; this.refreshPart(); }, hints: this.doneOpen ? '↵:hide them;esc:back' : '↵:show them;esc:back',
      });
      if (this.doneOpen) for (const it of done.sort((a, b) => String(b.doneAt || '').localeCompare(String(a.doneAt || '')))) this.renderTask(g.rows, it, m, stepKeys);
    }
    this.fitTaskRows(g.rows);
  }

  /** @param {HTMLElement} body @param {ProjectsModel} m @param {Project} project @param {ProjectRow | null | undefined} row @param {RowKeys} [keys] */
  renderProps(body, m, project, row, keys) {
    const props = body.createDiv({ cls: 'ik-props iplan-pv-props' });
    // 1.19.0: each property a treeitem of Context's tree; Enter or a click runs it.
    const prop = (/** @type {string} */ key, /** @type {{ onClick?: ((anchor: HTMLElement) => unknown) | null, empty?: boolean }} */ opts) => {
      const o = opts || {};
      const r = props.createDiv({ cls: `ik-prop${o.onClick ? ' is-clickable' : ''}`, attr: { 'data-fk': `prop:${key}` } });
      r.createSpan({ cls: 'ik-prop__k', text: key });
      const v = r.createSpan({ cls: `ik-prop__v${o.empty ? ' is-empty' : ''}` });
      cxTreeItem(r, { id: `prop:${key}`, keys: { ...(keys || {}), ...(o.onClick ? { enter: () => o.onClick(r) } : {}) }, hints: o.onClick ? '↵:change;J K:step;esc:back' : 'J K:step;esc:back' });
      return v;
    };
    const st = prop('Status', { onClick: (anchor) => this.openStatusPicker(anchor, [project.path]) });
    const sst = projectWorkState(project.status);
    IcorKit.kitStatus(st.createSpan({ cls: `ids-st is-${sst}`, attr: { 'aria-hidden': 'true' } }), sst);
    st.createSpan({ text: projectStatusLabel(project.status) });
    const goal = prop('Goal', { empty: !project.goal, onClick: (anchor) => this.openGoalPicker(anchor, [project.path]) });
    if (project.goal) {
      setIcon(goal.createSpan({ cls: 'iplan-pv-goal-icon', attr: { 'aria-hidden': 'true' } }), 'target');
      goal.createSpan({ text: project.goal.name });
    } else goal.createSpan({ text: 'Set goal' });
    // Key Element: the project's own, else the goal's.
    const goalNote = project.goal && project.goal.path ? m.goals.get(project.goal.path) : null;
    const kes = project.keyElements.length ? project.keyElements : (goalNote ? goalNote.keyElements : []);
    const ke = prop('Key Element', { empty: !kes.length, onClick: kes.length ? null : () => this.openNote(project.path, project.name) });
    if (kes.length) {
      setIcon(ke.createSpan({ cls: 'iplan-pv-ke-icon', attr: { 'aria-hidden': 'true' } }), typeIconOf(m.schema, KEY_ELEMENT_TYPE_PV, 'diamond'));
      ke.createSpan({ text: kes.map((k) => k.name).join(', ') });
    } else ke.createSpan({ text: 'Set Key Element' });
    const fm = this.fmOf(project.path);
    const start = fm.start_date != null ? String(fm.start_date).slice(0, 10) : '';
    const end = fm.end_date != null ? String(fm.end_date).slice(0, 10) : '';
    const has = ISO_DAY_RE.test(start) || ISO_DAY_RE.test(end);
    if (has) {
      const dates = prop('Dates');
      dates.createSpan({ text: `${pvDayText(start) || 'No start'} → ${pvDayText(end) || 'no end'}` });
    }
    const pr = prop('Progress');
    const bar = pr.createSpan({ cls: 'iplan-pv-meter', attr: { 'aria-hidden': 'true' } });
    bar.createEl('i', { attr: { style: `width: ${row && row.total ? Math.round((row.done / row.total) * 100) : 0}%` } });
    pr.createSpan({ text: row && row.total ? `${row.done} of ${row.total} done` : 'No tasks yet' });
    // 1.23.0 (flow qualification F04-05): empty fields fold as in the note's own Context (ICOR Objects): the type's
    // required and quick fields stay as invitations (Goal, Key Element above); every other empty field of the schema
    // goes behind one quiet row, "+ N empty fields". A click shows them at once, in place; it stays open for this
    // project while Context shows it. Each folded field opens the note to fill it.
    const spec = /** @type {(import('../icor-kit/index.ts').KitType & { quick?: string[] }) | null} */ ((m.schema && m.schema.types && m.schema.types[PROJECT_TYPE]) || null);
    const keep = new Set([.../** @type {string[]} */ ((spec && spec.required) || []), .../** @type {string[]} */ ((spec && spec.quick) || [])]);
    const shown = new Set(['status', 'goal', 'key_elements', 'type', 'tags', 'created', 'date', 'name', 'title', ...(has ? ['start_date', 'end_date'] : [])]);
    const blank = (/** @type {FrontmatterValue} */ v) => v == null || v === '' || (Array.isArray(v) && !v.length);
    const empties = pvEmptyFields(spec, fm, keep, shown, blank);
    if (!empties.length) return;
    /** @type {HTMLElement[]} */
    const folded = [];
    for (const field of empties) {
      const v = prop(pvFieldLabel(field), { empty: true, onClick: () => this.openNote(project.path, project.name) });
      v.createSpan({ text: 'Set' });
      const r = v.parentElement;
      r.classList.add('iplan-pv-folded');
      r.setAttribute('data-field', field);
      folded.push(r);
    }
    const open = this.plugin._pvEmptyOpen || (this.plugin._pvEmptyOpen = new Set());
    const more = props.createEl('button', { cls: 'ik-invite iplan-pv-more', attr: { type: 'button', 'aria-expanded': 'false', 'data-fk': 'empty-fields' } });
    setIcon(more.createSpan({ attr: { 'aria-hidden': 'true' } }), 'plus');
    more.createSpan({ text: `${folded.length} empty ${folded.length === 1 ? 'field' : 'fields'}` });
    const set = (/** @type {boolean} */ on) => {
      props.classList.toggle('is-showing-empty', on);
      more.setAttribute('aria-expanded', String(on));
      more.hidden = on;
    };
    const show = () => { open.add(project.path); set(true); if (folded[0]) folded[0].focus(); };
    cxTreeItem(more, { id: 'empty-fields', keys: { ...(keys || {}), enter: show }, hints: '↵:show them;J K:step;esc:back' });
    // On the press, not only the click: a press in the sidebar can make Context draw again before the click lands
    // (the click would then hit a row that is gone). The open state is remembered first, so any redraw keeps it open.
    more.addEventListener('pointerdown', (e) => { if (e.button === 0) { e.stopPropagation(); show(); } });
    more.addEventListener('click', (e) => { e.stopPropagation(); show(); });
    set(open.has(project.path));
  }

  /** @param {string | null | undefined} path @returns {Frontmatter} */
  fmOf(path) {
    const f = path ? this.app.vault.getAbstractFileByPath(path) : null;
    return f instanceof TFile ? ((this.app.metadataCache.getFileCache(f) || {}).frontmatter || {}) : {};
  }

  // The add line: one field, then the chips (When, Morning or afternoon,
  // Length, Weekly Goal), each opening its menu. Enter adds; as you type,
  // matching open tasks from every source can be linked here instead.
  /** @param {HTMLElement} body @param {ProjectsModel} m @param {Project | null | undefined} project */
  renderAdd(body, m, project) {
    const plugin = this.plugin;
    const today = m.today;
    const box = body.createDiv({ cls: 'iplan-pv-add' });
    const line = box.createDiv({ cls: 'iplan-pv-add-line' });
    setIcon(line.createSpan({ cls: 'iplan-pv-add-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
    const input = line.createEl('input', {
      cls: 'iplan-pv-add-input',
      attr: {
        type: 'text', placeholder: project ? 'Add a task to this project…' : 'Add a task to Operations…',
        'aria-label': project ? `Add a task to ${project.name}` : 'Add a task to Operations',
        enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false', 'data-fk': 'add',
      },
    });
    input.value = this.draft;
    const chips = box.createDiv({ cls: 'ik-propchips iplan-pv-chips' });
    const c = this.chips;
    const chip = (/** @type {string} */ key, /** @type {string | null} */ icon, /** @type {string} */ text, /** @type {boolean} */ isSet, /** @type {(b: HTMLButtonElement) => void} */ onClick) => {
      const b = chips.createEl('button', { cls: `ik-propchip${isSet ? ' is-set' : ''}`, attr: { type: 'button', 'data-fk': `chip:${key}`, 'aria-pressed': String(!!isSet) } });
      if (icon) setIcon(b.createSpan({ attr: { 'aria-hidden': 'true' } }), icon);
      b.createSpan({ text });
      b.addEventListener('click', () => onClick(b));
      return b;
    };
    const menuAt = (/** @type {HTMLElement} */ anchor, /** @type {Array<[string, boolean, () => void]>} */ items) => {
      const menu = new Menu();
      for (const [label, on, run] of items) menu.addItem((mi) => { mi.setTitle(label).onClick(run); if (typeof mi.setChecked === 'function') mi.setChecked(!!on); });
      const r = anchor.getBoundingClientRect();
      menu.showAtPosition({ x: r.left, y: r.bottom + 2 });
    };
    const dayWord = (/** @type {string} */ d) => (d === today ? 'Today' : (d === addDays(today, 1) ? 'Tomorrow' : pvWeekdayText(d)));
    const repaint = () => { this.render(); this.focusAddField(); };
    chip('when', 'calendar', c.day ? dayWord(c.day) : 'When', !!c.day, (b) => {
      const days = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(today, n));
      menuAt(b, [...days.map((d) => /** @type {[string, boolean, () => void]} */ ([dayWord(d), c.day === d, () => { c.day = d; repaint(); }])), ['No day', !c.day, () => { c.day = null; repaint(); }]]);
    });
    chip('half', null, c.half === 'pm' ? 'Afternoon' : (c.half === 'am' ? 'Morning' : 'Morning or afternoon'), !!c.half, (b) => menuAt(b, [
      ['Morning', c.half === 'am', () => { c.half = 'am'; repaint(); }],
      ['Afternoon', c.half === 'pm', () => { c.half = 'pm'; repaint(); }],
      ['Either', !c.half, () => { c.half = null; repaint(); }],
    ]));
    chip('length', 'clock', c.minutes ? fmtDuration(c.minutes) : 'Length', !!c.minutes, (b) => menuAt(b, [
      ...[15, 30, 60, 90, 120].map((n) => /** @type {[string, boolean, () => void]} */ ([fmtDuration(n), c.minutes === n, () => { c.minutes = n; repaint(); }])),
      ['No length', !c.minutes, () => { c.minutes = null; repaint(); }],
    ]));
    if (project) chip('wg', 'star', 'Weekly Goal', c.weeklyGoal, () => { c.weeklyGoal = !c.weeklyGoal; repaint(); });
    // Matching tasks to link (1.10.0, kept): a list under the box.
    const suggest = body.createDiv({ cls: 'iplan-pv-suggest is-hidden', attr: { role: 'listbox', id: 'iplan-pv-suggest', 'aria-label': 'Matching tasks' } });
    input.setAttribute('aria-controls', 'iplan-pv-suggest');
    /** @type {import('./weekly-goals.js').ProjectAddChoice[]} */
    let choices = [];
    let sel = 0;
    const drawSuggest = () => {
      suggest.empty();
      suggest.classList.toggle('is-hidden', choices.length < 2);
      if (choices.length < 2) { input.removeAttribute('aria-activedescendant'); return; }
      choices.forEach((ch, i) => {
        const row = suggest.createDiv({ cls: `iplan-pv-suggest-row${i === sel ? ' is-selected' : ''}`, attr: { role: 'option', id: `iplan-pv-suggest-${i}`, 'aria-selected': String(i === sel) } });
        setIcon(row.createSpan({ cls: 'iplan-pv-suggest-icon', attr: { 'aria-hidden': 'true' } }), ch.kind === 'create' ? 'plus' : ch.kind === 'here' ? 'folder' : 'link');
        const main = row.createSpan({ cls: 'iplan-pv-suggest-main' });
        const tl = main.createSpan({ cls: 'iplan-pv-suggest-title' });
        for (const part of markedParts(ch.label, ch.kind === 'create' ? [] : fuzzyRanges(this._suggestQuery, ch.label))) {
          if (part.mark) tl.createEl('mark', { cls: 'iplan-match', text: part.text });
          else tl.appendChild(tl.ownerDocument.createTextNode(part.text));
        }
        if (ch.sub) main.createSpan({ cls: 'iplan-pv-suggest-sub', text: ch.sub });
        row.addEventListener('mousedown', (e) => { e.preventDefault(); sel = i; void choose(); });
      });
      const k = choices[sel] ? choices[sel].kind : 'create';
      IcorKit.keyHints(suggest, { hints: [['↑↓', 'choose'], ['↵', k === 'link' ? 'link it' : k === 'here' ? 'open it' : 'create'], ['esc', 'close']], bar: true, cls: 'iplan-proj-suggest-foot' });
      input.setAttribute('aria-activedescendant', `iplan-pv-suggest-${sel}`);
    };
    const update = () => {
      this.draft = input.value;
      if (!project) { choices = []; drawSuggest(); return; }
      const parsed = parseQuickAdd(input.value, { today, splitHour: plugin.splitHour() });
      const query = parsed && parsed.title ? parsed.title : input.value;
      choices = projectAddChoices(String(query).trim().length >= 2 ? plugin.searchTasks(query, { limit: 6 }) : [], input.value,
        (t) => { const id = plugin.sourceProjectOf(t); return id ? appProjectNameOf(plugin, t.source, id) : null; },
        { projectPath: project.path, partOf: (t) => plugin.partOfNotePath(t.linkedNote) });
      this._suggestQuery = String(query).trim();
      sel = 0;
      drawSuggest();
    };
    const submit = async () => {
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      const path = await plugin.addProjectTaskWith(project ? project.path : null, text, this.chips);
      if (!path) return;
      this.draft = '';
      this.chips = { day: null, half: null, minutes: null, weeklyGoal: false };
      input.value = '';
      this.render();
      this.focusAddField();
    };
    const choose = async () => {
      const ch = choices[sel];
      if (!ch || ch.kind === 'create') { await submit(); return; }
      if (ch.kind === 'here') { plugin.openTask(ch.path); return; }
      await plugin.withUndo(ch.path, ch.does === 'Move here' ? `Moved to ${project.name}.` : `Linked to ${project.name}.`, () => plugin.linkTask(ch.path, project.path));
      this.draft = '';
      input.value = '';
      update();
      input.focus();
    };
    input.addEventListener('input', update);
    // 1.23.3 (validation week 3, m3): Esc in the add line is the add line's own, before Context's keys (which put the
    // keyboard on Context's first row): a scope on top while the field has the focus. Esc closes the matches, then
    // clears the line, then goes back to the project's row in the main area.
    const esc = () => {
      if (choices.length > 1) { choices = []; drawSuggest(); }
      else if (input.value) { input.value = ''; update(); }
      else this.backToRow();
    };
    this.popAddScope();
    // Pushed a tick after the focus, so it sits above the scope Context pushes when the focus enters it.
    input.addEventListener('focus', () => window.setTimeout(() => {
      if (this._addScope || input.ownerDocument.activeElement !== input) return;
      if (typeof Scope !== 'function' || !this.app.keymap || typeof this.app.keymap.pushScope !== 'function') return;
      const scope = new Scope(this.app.scope);
        scope.register([], 'Escape', (/** @type {KeyboardEvent} */ e) => {
        // The field gone (Context drew something else) without a blur: the scope goes, the key is not ours.
        if (!input.isConnected) { this.popAddScope(); return true; }
        if (e && e.isComposing) return true;
        esc();
        return false;
      });
      this.app.keymap.pushScope(scope);
      this._addScope = scope;
    }, 0));
    input.addEventListener('blur', () => this.popAddScope());
    input.addEventListener('keydown', (e) => {
      const open = choices.length > 1;
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); void (open ? choose() : submit()); }
      else if (e.key === 'ArrowDown' && open) { e.preventDefault(); sel = (sel + 1) % choices.length; drawSuggest(); }
      else if (e.key === 'ArrowUp' && open) { e.preventDefault(); sel = (sel - 1 + choices.length) % choices.length; drawSuggest(); }
      else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!this._addScope) esc();
      }
    });
    if (input.value) update();
  }

  // One task of the project: a kit row (its state by shape, the star of a Weekly Goal, the day); ↵ opens it,
  // ⌘↵ or its glyph ticks it.
  /** @param {HTMLElement} parent @param {PlannerItem} it @param {ProjectsModel} m @param {RowKeys} [keys] */
  renderTask(parent, it, m, keys) {
    const plugin = this.plugin;
    const state = cxStateOf(taskStatusOf(it, typeof plugin.waitingForOf === 'function' ? plugin.waitingForOf(it) : null));
    const wg = !!it.weeklyGoal && weeklyGoalWeekOf(it, m.today) === isoWeekOf(m.today);
    const mins = durationMinutesOf(it.durationMinutes);
    const day = projectTaskDayText(it, m.today);
    const tick = () => { void plugin.tickWithUndo(it.path); };
    const row = clickRow(IcorKit.kitRow, parent, {
      id: `task:${it.path}`, title: it.title, glyph: state, done: isDone(it),
      meta: [mins ? fmtDuration(mins) : '', day].filter(Boolean).join(' · ') || undefined,
      metaIcon: wg ? 'star' : undefined,
      path: it.path, keys: { ...(keys || {}), 'mod+enter': tick },
      onOpen: () => plugin.openTask(it.path), onGlyph: tick,
      hints: '↵:open;⌘↵:done;esc:back',
      description: [cxStateWord(state, it), wg ? (it.path === m.highlightPath ? 'Today’s Highlight' : 'Weekly Goal') : '', day].filter(Boolean).join(', '),
    });
    row.setAttribute('data-fk', `task:${it.path}`);
    // 1.23.1 (6 Dec 2026: "Working-capital peg with Cl…" while there is room): the title has the room up to
    // the meta. " · left over" is its own part of the meta, and it gives way first: fitTaskRows hides it on a row
    // whose title is cut (the day stays; the state is still in the row's description).
    row.classList.add('iplan-pv-task');
    const lateAt = day.indexOf(' · left over');
    const metaEl = lateAt > 0 ? row.querySelector('.ids-row__m') : null;
    const text = metaEl ? [...metaEl.childNodes].find((n) => n.nodeType === 3) : null;
    if (text) {
      text.textContent = text.textContent.replace(' · left over', '');
      metaEl.createSpan({ cls: 'iplan-pv-late', text: ' · left over' });
    }
    return row;
  }

  // The tasks' titles first: on a row whose title is cut, the meta's " · left over" goes (1.23.1). Again whenever
  // Context changes width.
  /** @param {HTMLElement} el */
  fitTaskRows(el) {
    const fit = () => {
      if (!el.isConnected) return;
      for (const row of el.querySelectorAll('.iplan-pv-task')) {
        const late = row.querySelector('.iplan-pv-late');
        if (!late) continue;
        row.classList.remove('is-tight');
        const t = row.querySelector('.ids-row__t');
        if (t && t.scrollWidth > t.clientWidth + 1) row.classList.add('is-tight');
      }
    };
    fit();
    if (this._fitRO) this._fitRO.disconnect();
    const RO = /** @type {{ ResizeObserver?: typeof ResizeObserver }} */ (el.ownerDocument.defaultView || {}).ResizeObserver;
    if (RO) { this._fitRO = new RO(() => fit()); this._fitRO.observe(el); }
  }

  // Two or more picked: their names and the three actions (rows of Context's tree).
  /** @param {ProjectsModel} m */
  renderMulti(m) {
    const el = this.paneEl;
    const names = [...this.picked].map((p) => (m.byPath.get(p) || { name: basenameOf(p) }).name);
    cxTreeItem(el.createEl('div', { cls: 'iplan-pv-title iplan-cx-title', text: `${names.length} projects selected` }), { id: 'title', landing: true, keys: { s: () => this.openStatusPicker(this.anchorForPicker('S'), this.targets()), g: () => this.openGoalPicker(this.anchorForPicker('G'), this.targets()) }, hints: 'S:status;G:goal;esc:back' });
    el.createDiv({ cls: 'iplan-pv-lede', text: names.join(' · ') });
    const keys = { s: () => this.openStatusPicker(this.anchorForPicker('S'), this.targets()), g: () => this.openGoalPicker(this.anchorForPicker('G'), this.targets()) };
    const act = (/** @type {string} */ icon, /** @type {string} */ label, /** @type {string} */ key, /** @type {() => void} */ run) => clickRow(IcorKit.kitRow, el, { id: `act:${key}`, kind: 'line', glyph: { icon }, title: label, meta: key, keys, onOpen: () => run(), hints: '↵:run;↑↓:move;esc:back' });
    const st = act('circle-dot', 'Set status', 'S', () => this.openStatusPicker(st, this.targets()));
    const go = act('target', 'Set goal', 'G', () => this.openGoalPicker(go, this.targets()));
    act('x', 'Clear the selection', 'esc', () => this.clearPicked());
  }

  clearPicked() {
    this.picked.clear();
    this.render();
    this.focusRow(this.sel);
  }

  // The pane's more: open in a new tab, the tasks of your apps that land
  // here (1.3.0, kept).
  /** @param {HTMLElement} anchor @param {Project} project */
  paneMenu(anchor, project) {
    const plugin = this.plugin;
    const menu = new Menu();
    menu.addItem((mi) => mi.setTitle('Open the project note in a new tab').setIcon('file-plus').onClick(() => this.openNote(project.path, project.name, true)));
    menu.addItem((mi) => mi.setTitle('Set status').setIcon('circle-dot').onClick(() => this.openStatusPicker(anchor, [project.path])));
    menu.addItem((mi) => mi.setTitle('Set goal').setIcon('target').onClick(() => this.openGoalPicker(anchor, [project.path])));
    const kinds = plugin.projectSourceKinds();
    const feeds = projectSourcesFor(plugin.settings.projectSources, project.path);
    if (kinds.length || feeds.length) menu.addSeparator();
    for (const f of feeds) menu.addItem((mi) => mi.setTitle(`Stop: new tasks from ${projectSourceLabel(f)}`).setIcon('unlink').onClick(() => plugin.removeProjectSource(f.source, f.id)));
    if (kinds.length) menu.addItem((mi) => mi.setTitle(`Tasks from ${orList(kinds.map((k) => SOURCES[k].label))} land here...`).setIcon('download').onClick(() => plugin.pickProjectSource(project.path)));
    const r = anchor.getBoundingClientRect();
    menu.showAtPosition({ x: r.left, y: r.bottom + 2 });
  }

  /* ---- the pickers: one floating .ik-picker, under what it acts on ---- */
  /** @param {HTMLElement} anchor @param {ReadonlyArray<string> | null | undefined} paths */
  openStatusPicker(anchor, paths) {
    const list = (paths || []).filter((p) => this.m && this.m.byPath.has(p));
    if (!list.length) return;
    const statuses = projectStatusesOf(this.m.schema);
    const pick = PROJECT_STATUS_PICK.filter((s) => statuses.includes(s));
    const current = list.length === 1 ? this.m.byPath.get(list[0]).status : null;
    /** @type {PickerItem[]} */
    const items = [];
    pick.forEach((s, i) => {
      if (s === 'dropped' && items.length) items.push({ sep: true });
      items.push({ value: s, label: projectStatusLabel(s), glyph: projectGlyphOf(s), key: String(i + 1), checked: s === current });
    });
    for (const s of statuses.filter((x) => !pick.includes(x))) items.push({ value: s, label: projectStatusLabel(s), glyph: 'open', checked: s === current });
    this.showPicker(anchor, {
      placeholder: 'Set status…',
      items: () => items,
      choose: (it) => this.applyToProjects(list, 'status', it.value),
    });
  }

  /** @param {HTMLElement} anchor @param {ReadonlyArray<string> | null | undefined} paths */
  openGoalPicker(anchor, paths) {
    const list = (paths || []).filter((p) => this.m && this.m.byPath.has(p));
    if (!list.length) return;
    const project = this.m.byPath.get(list[0]);
    const goals = [...this.m.goals.values()];
    const current = list.length === 1 && project.goal ? project.goal.path : (list.length === 1 ? null : undefined);
    this.showPicker(anchor, {
      placeholder: 'Set goal…',
      filter: true,
      items: (q) => goalPickerRows(goals, project, q).map((r) => (r.kind === 'label'
        ? { labelRow: r.label }
        : { value: r.path, label: r.label, icon: 'target', quiet: !!r.quiet, sub: r.sub || '', checked: current !== undefined && r.path === current })),
      choose: (it) => this.applyToProjects(list, 'goal', it.value),
    });
  }

  /** @param {HTMLElement} anchor @param {PickerSpec} spec */
  showPicker(anchor, spec) {
    this.closePicker(false);
    // Under what it acts on: in Context when the anchor is there, else in the view.
    const root = (anchor && anchor.closest && anchor.closest('.icor-context')) || this.contentEl;
    const doc = root.ownerDocument;
    const returnTo = /** @type {HTMLElement | null} */ (doc.activeElement);
    const box = root.createDiv({ cls: 'ik-picker iplan-pv-picker', attr: { role: 'dialog', 'aria-label': spec.placeholder } });
    const filter = box.createDiv({ cls: 'ik-picker__filter' });
    setIcon(filter.createSpan({ attr: { 'aria-hidden': 'true' } }), 'search');
    const input = filter.createEl('input', { cls: 'ik-picker__input', attr: { type: 'text', placeholder: spec.placeholder, 'aria-label': spec.placeholder, autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'iplan-pv-picker-list' } });
    const listEl = box.createDiv({ cls: 'ik-picker__list', attr: { role: 'listbox', id: 'iplan-pv-picker-list' } });
    /** @type {Array<{ it: PickerItem, el: HTMLDivElement }>} */
    let rows = [];
    let at = 0;
    const draw = () => {
      listEl.empty();
      const q = input.value.trim().toLowerCase();
      const all = spec.items(input.value) || [];
      const shown = spec.filter ? all : all.filter((it) => it.sep || !q || String(it.label).toLowerCase().includes(q));
      rows = [];
      for (const it of shown) {
        if (it.sep) { if (!q) listEl.createDiv({ cls: 'ik-picker__sep', attr: { role: 'separator' } }); continue; }
        if (it.labelRow) { listEl.createDiv({ cls: 'ik-picker__label-row', text: it.labelRow }); continue; }
        const i = rows.length;
        const el = listEl.createDiv({ cls: `ik-picker__item${it.quiet ? ' is-quiet' : ''}`, attr: { role: 'option', id: `iplan-pv-pick-${i}`, 'aria-selected': 'false' } });
        const ic = el.createSpan({ cls: 'ik-picker__icon', attr: { 'aria-hidden': 'true' } });
        if (it.glyph) { ic.addClass(`is-${it.value}`); ic.appendChild(statusGlyphEl(doc, it.glyph)); } else if (it.icon) { ic.addClass(it.quiet ? 'is-none' : 'is-goal'); setIcon(ic, it.icon); }
        const lab = el.createSpan({ cls: 'ik-picker__label', text: it.label });
        if (it.sub) lab.setAttribute('title', `${it.label} · ${it.sub}`);
        if (it.checked) setIcon(el.createSpan({ cls: 'ik-picker__check', attr: { 'aria-label': 'Now' } }), 'check');
        else if (it.key) el.createSpan({ cls: 'ik-key ik-key--bare iplan-pv-pick-key', text: it.key });
        el.addEventListener('mousemove', () => { if (at !== i) { at = i; mark(); } });
        el.addEventListener('mousedown', (e) => e.preventDefault());
        el.addEventListener('click', () => done(it));
        rows.push({ it, el });
      }
      if (!rows.length) listEl.createDiv({ cls: 'ik-picker__empty', text: 'Nothing matches.' });
      if (at >= rows.length) at = 0;
      mark();
    };
    const mark = () => {
      rows.forEach((r, i) => { r.el.toggleClass('is-sel', i === at); r.el.setAttribute('aria-selected', String(i === at)); });
      if (rows[at]) { input.setAttribute('aria-activedescendant', rows[at].el.id); rows[at].el.scrollIntoView({ block: 'nearest' }); }
    };
    const done = (/** @type {PickerItem} */ it) => { this.closePicker(true); void spec.choose(it); };
    input.addEventListener('input', () => { at = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (rows[at]) done(rows[at].it); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.closePicker(true); }
      else if (!input.value && /^[1-9]$/.test(e.key)) {
        const hit = rows.find((r) => r.it.key === e.key);
        if (hit) { e.preventDefault(); done(hit.it); }
      }
    });
    draw();
    // Under what it acts on, never over it; above when there is no room below.
    const rr = root.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    const w = 260;
    const inList = !!(anchor.classList && anchor.classList.contains('iplan-pv-row'));
    const left = Math.max(8, Math.min(rr.width - w - 8, (ar.left - rr.left) + (inList ? Math.min(ar.width * 0.38, 360) : 24)));
    const h = box.offsetHeight || 260;
    let top = ar.bottom - rr.top + 4;
    if (top + h > rr.height - 8 && ar.top - rr.top - h - 4 > 8) top = ar.top - rr.top - h - 4;
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;
    const away = (/** @type {MouseEvent} */ e) => { if (!box.contains(/** @type {Node | null} */ (e.target))) this.closePicker(false); };
    doc.addEventListener('mousedown', away, true);
    this.picker = { box, returnTo, away, doc };
    window.setTimeout(() => input.focus(), 0);
  }

  /** @param {boolean} refocus */
  closePicker(refocus) {
    const p = this.picker;
    if (!p) return;
    this.picker = null;
    p.doc.removeEventListener('mousedown', p.away, true);
    p.box.remove();
    if (refocus && p.returnTo && p.returnTo.isConnected) p.returnTo.focus({ preventScroll: true });
    else if (refocus) this.focusRow(this.sel);
  }

  // Set the status or the goal of these projects, with one Undo.
  /** @param {ReadonlyArray<string>} paths @param {'status' | 'goal'} field @param {string | null | undefined} value */
  async applyToProjects(paths, field, value) {
    const plugin = this.plugin;
    const before = new Map(paths.map((p) => [p, this.fmOf(p)[field]]));
    const names = paths.map((p) => (this.m.byPath.get(p) || { name: basenameOf(p) }).name);
    if (field === 'status') for (const p of paths) await plugin.setProjectStatus(p, value);
    else for (const p of paths) await plugin.setProjectGoal(p, value);
    // After every write: the selected project's group opens if it folded.
    this._unfoldSel = true;
    if (this._built) this.render();
    const what = field === 'status' ? projectStatusLabel(value) : (value ? `serving ${basenameOf(value)}` : 'without a goal');
    const said = paths.length === 1 ? `${names[0]} is ${field === 'status' ? what : what}.` : `${paths.length} projects are ${what}.`;
    projectsUndoNotice(said, async () => {
      for (const [p, v] of before) {
        const f = this.app.vault.getAbstractFileByPath(p);
        if (f instanceof TFile) await this.app.fileManager.processFrontMatter(f, (/** @type {Frontmatter} */ fm) => { fm[field] = v === undefined ? null : v; });
      }
    });
  }

  // 1.21.0 (ICOR-77): no dialog. Through ICOR Objects the note opens in a
  // new tab and its row is selected here; made by the Planner, its row shows
  // with the name in edit.
  /** @param {ProjectGroup} [group] */
  async newProject(group) {
    const made = await this.plugin.newProjectNote(group && group.kind === 'status' ? group.status : null, group && group.kind === 'goal' && group.goal ? group.goal.path : null);
    if (!made || !made.path) return;
    if (made.own) { this.editName = made.path; this.editDraft = null; }
    this.unfoldFor(made.path);
    this.select(made.path, { show: !made.own, trigger: made.own ? 'arrow' : undefined });
  }

  /* ---- the empty view: an invitation ---- */
  /** @param {ProjectsModel} m */
  renderEmpty(m) {
    const el = this.contentEl;
    const bar = el.createDiv({ cls: 'iplan-pv-bar' });
    plannerPagesSeg(bar, 'projects', (/** @type {string} */ page) => { if (page !== 'projects') void this.plugin.showBoardIn(this.leaf, page); });
    const status = el.createDiv({ cls: 'iplan-pv-status' });
    fillStatus(status, m.board.status.flatMap((p, i) => (i ? [' · ', p] : [p])));
    const box = el.createDiv({ cls: 'iplan-pv-empty' });
    const ns = 'http://www.w3.org/2000/svg';
    const svg = el.ownerDocument.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'iplan-pv-empty-draw');
    svg.setAttribute('viewBox', '0 0 64 64');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of ['M12 20h40v32a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3z', 'M10 12h44v8H10z', 'M27 30h10']) {
      const p = el.ownerDocument.createElementNS(ns, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    box.appendChild(svg);
    box.createDiv({ cls: 'iplan-pv-empty-title', text: 'A project is work that serves one of your Goals' });
    box.createDiv({ cls: 'iplan-pv-empty-text', text: 'Start one for something you want done in the next weeks. Its tasks get days in the Planner; the Goal it serves gets closer.' });
    const go = box.createEl('button', { cls: 'ik-btn ik-btn--marker iplan-pv-start', attr: { type: 'button', 'data-fk': 'start' } });
    setIcon(go.createSpan({ cls: 'iplan-pv-btn-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
    go.createSpan({ text: 'Start a project' });
    go.addEventListener('click', () => { void this.newProject(); });
    if (m.ops.length) box.createDiv({ cls: 'iplan-pv-empty-foot', text: `Your ${m.ops.length} task${m.ops.length === 1 ? '' : 's'} without a project stay in Operations.` });
  }

  /* ---- keys: only while the view has the focus and no field is typed in ---- */
  /** @param {ViewKey} e */
  onKey(e) {
    if (e.defaultPrevented || e.isComposing) return;
    const t = /** @type {HTMLElement | null} */ (e.target);
    if (t && t.closest && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor, .menu, .ik-picker')) return;
    const k = e.key;
    const mod = e.metaKey || e.ctrlKey;
    if (e.altKey) return;
    // A key in Context's part (the add line, a property) is Context's own.
    if (t && t.closest && t.closest('.icor-context')) return;
    if (mod) {
      if (k === 'Enter' && this.shown) { e.preventDefault(); void this.openNote(this.shown, basenameOf(this.shown), true); }
      return;
    }
    const lower = k.length === 1 ? k.toLowerCase() : k;
    const act = (/** @type {() => void} */ fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (!this.m || !this.m.projects.length) return;
    if (lower === 'ArrowDown' || (lower === 'j' && !e.shiftKey)) act(() => this.move(1, e.shiftKey && k === 'ArrowDown'));
    else if (lower === 'ArrowUp' || (lower === 'k' && !e.shiftKey)) act(() => this.move(-1, e.shiftKey && k === 'ArrowUp'));
    else if (k === 'Home') act(() => this.select(this.m.board.order[0], { trigger: 'arrow' }));
    else if (k === 'End') act(() => this.select(this.m.board.order[this.m.board.order.length - 1], { trigger: 'arrow' }));
    else if (k === 'Enter') {
      if (t && t.closest && t.closest('button, [role="button"]') && !t.classList.contains('iplan-pv-row')) return;
      // ↵ opens the project note (Context already shows the project); on Operations, Context comes to the front.
      act(() => {
        if (this.shown) void this.openNote(this.shown, basenameOf(this.shown), false);
        else this.showPart(selectionAction({ trigger: 'key', mobile: false }));
      });
    } else if (k === ' ') act(() => this.showPart(selectionAction({ trigger: 'key', mobile: !!Platform.isMobile })));
    else if (lower === 'x' && !e.shiftKey) act(() => this.togglePick(this.sel, 'arrow'));
    else if (lower === 's' && !e.shiftKey) act(() => this.openStatusPicker(this.anchorForPicker('S'), this.targets()));
    else if (lower === 'g' && !e.shiftKey) act(() => this.openGoalPicker(this.anchorForPicker('G'), this.targets()));
    else if (lower === 'n' && !e.shiftKey) act(() => this.focusAddField());
    else if (k === '?') act(() => new ProjectsKeysModal(this.app, this.plugin).open());
    else if (k === 'Escape') {
      if (this.picked.size) act(() => this.clearPicked());
    }
  }

  /** @param {string} [key] @returns {HTMLElement} */
  anchorForPicker(key) {
    // Several picked: under the pane's own action, never over a picked row.
    const act = this.picked.size >= 2 && this.paneEl ? this.paneEl.querySelector(/** @type {'div'} */ (`[data-row-id="act:${key || 'S'}"]`)) : null;
    if (act && act.offsetParent) return act;
    const row = this.listEl && this.sel ? this.listEl.querySelector(/** @type {'div'} */ (`.iplan-pv-row[data-path="${cssEscape(this.sel)}"]`)) : null;
    return row && row.offsetParent ? row : (this.paneEl || this.contentEl);
  }

  // N: the add line takes the keyboard (1.6.4, R3-27; the selected project,
  // or Operations). 1.19.0: the add line is in Context, which comes to the
  // front first (a key that asks for it, like a click).
  focusAddField() {
    const find = () => { const i = this.paneEl && this.paneEl.isConnected ? this.paneEl.querySelector(/** @type {'input'} */ ('input.iplan-pv-add-input')) : null; return i && i.offsetParent !== null ? i : null; };
    const now = find();
    if (now) { now.focus(); return true; }
    this.showPart({ show: true, open: true });
    // 1.23.5: Context's first draw of the day can take longer than the 500 ms this waited; it waits up to 3 s now,
    // as long as nobody has put the keyboard somewhere else (a pointer press, a field or editor of their own).
    this.releaseKeyboard();
    const doc = (this.contentEl && this.contentEl.ownerDocument) || (typeof document !== 'undefined' ? document : null);
    let pressed = false;
    const onDown = () => { pressed = true; };
    if (doc) doc.addEventListener('pointerdown', onDown, true);
    const until = Date.now() + 3000;
    const again = () => {
      const i = find();
      const a = doc ? doc.activeElement : null;
      const ours = !pressed && !(a && a.closest && a.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), .modal-container, .menu, .prompt'));
      if (i && ours) i.focus();
      if (i || !ours || Date.now() > until) { if (doc) doc.removeEventListener('pointerdown', onDown, true); return; }
      window.setTimeout(again, 50);
    };
    window.setTimeout(again, 0);
    return false;
  }

  /** @param {string | null | undefined} path @param {string} name @param {boolean} [newTab] */
  async openNote(path, name, newTab) {
    const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
    if (file instanceof TFile) await this.app.workspace.getLeaf(newTab ? 'tab' : false).openFile(file);
    else new Notice(`No note named ${name} in this vault.`);
  }

  // The element with the focus, by its data-fk key, and an input's caret,
  // so a repaint (a sync landing, a task added) keeps where you were.
  /** @returns {FocusMark | null} */
  captureFocus() {
    try {
      const a = /** @type {HTMLInputElement | null} */ (this.contentEl.ownerDocument.activeElement);
      if (!a || !this.contentEl.contains(a)) return null;
      const keyed = a.closest('[data-fk]');
      return keyed ? { key: keyed.getAttribute('data-fk'), start: a.selectionStart, end: a.selectionEnd } : null;
    } catch (e) { void e; return null; /* no document in a headless context */ }
  }
  /** @param {FocusMark | null} f */
  restoreFocus(f) {
    if (!f) return;
    let key = f.key;
    // A row that moved keeps the focus on the selected row.
    if (/^row:/.test(key) && this.sel) key = `row:${this.sel}`;
    const el = [...this.contentEl.querySelectorAll(/** @type {'input'} */ ('[data-fk]'))].find((x) => x.getAttribute('data-fk') === key);
    if (!el || !el.offsetParent) { if (/^row:/.test(key)) this.focusRow(this.sel); return; }
    el.focus({ preventScroll: true });
    if (typeof f.start === 'number' && typeof el.setSelectionRange === 'function') {
      try { el.setSelectionRange(f.start, f.end); } catch (e) { void e; /* not a text field */ }
    }
  }
}

// The Key Element type, for its icon and colour in the pane.
const KEY_ELEMENT_TYPE_PV = 'key-element';

// A quiet notice that says what changed, with Undo in the text colour.
/** @param {string} said @param {() => unknown} undo */
function projectsUndoNotice(said, undo) {
  const doc = typeof document !== 'undefined' ? document : null;
  if (!doc || typeof doc.createDocumentFragment !== 'function') { new Notice(said); return; }
  const frag = doc.createDocumentFragment();
  const span = doc.createElement('span');
  span.textContent = `${said} `;
  frag.appendChild(span);
  const b = doc.createElement('button');
  b.className = 'iplan-undo-btn ik-btn ik-btn--sm ik-btn--ghost';
  b.type = 'button';
  b.textContent = 'Undo';
  let used = false;
  b.addEventListener('click', () => { if (used) return; used = true; void undo(); b.disabled = true; });
  frag.appendChild(b);
  new Notice(frag, 6000);
}

// ?: the Projects view's keys, as one sheet.
const PROJECTS_KEYS = Object.freeze([
  ['↑ ↓  or  K J', 'Move the selection; Context follows when it shows'],
  ['↵', 'Open the project note'],
  ['Space', 'Show the project in Context'],
  ['⌘↵', 'Open the project note in a new tab'],
  ['X', 'Add or remove the project from the selection'],
  ['⇧↑ ⇧↓', 'Extend the selection'],
  ['S', 'Set status (1 to 5 inside the picker)'],
  ['G', 'Set goal'],
  ['N', 'Add a task to the selected project'],
  ['esc', 'Clear the selection, then go back'],
  ['?', 'These keys'],
]);
class ProjectsKeysModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(app, plugin) { super(app); this.plugin = plugin; }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-pv-keysheet');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    if (this.titleEl && typeof this.titleEl.setText === 'function') this.titleEl.setText('Keys in Projects');
    const list = contentEl.createDiv({ cls: 'iplan-pv-keysheet-list', attr: { role: 'list' } });
    for (const [keys, what] of PROJECTS_KEYS) {
      const row = list.createDiv({ cls: 'iplan-pv-keysheet-row', attr: { role: 'listitem' } });
      const caps = row.createSpan({ cls: 'iplan-pv-keysheet-keys' });
      for (const part of keys.split(/\s{2,}/)) {
        if (part === 'or') { caps.createSpan({ cls: 'iplan-pv-keysheet-or', text: 'or' }); continue; }
        for (const cap of part.split(' ')) caps.createSpan({ cls: 'ik-key ik-key--quiet', text: Platform && !Platform.isMacOS ? cap.replace('⌘', 'Ctrl ') : cap });
      }
      row.createSpan({ cls: 'iplan-pv-keysheet-what', text: what });
    }
    contentEl.createDiv({ cls: 'iplan-pv-keysheet-foot', text: 'They act only while Projects has the focus. Each is also a command you can give a key in Obsidian.' });
  }
  onClose() { this.contentEl.empty(); }
}

/* ---- the plugin's half (1.16.0): the writes the view asks for, the nav
 * contract, the commands ---- */
// Added to IcorPlannerPlugin.prototype by src/main.js, once every module has run (1.24.1).
/** @satisfies {ThisType<import('../plugin.js').IcorPlannerPlugin>} */
const projectsViewPluginHalf = {
  // Link a project to a goal (or to none: the field stays, empty).
  /** @param {string} path @param {string | null | undefined} goalPath */
  async setProjectGoal(path, goalPath) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const goal = goalPath ? this.app.vault.getAbstractFileByPath(goalPath) : null;
    const value = goal instanceof TFile ? this.linkTo(goal, path) : null;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.goal = value; });
  },

  // The add line's task: the typed line, the chips over it; linked to the
  // project (none for Operations); a Weekly Goal when its chip is set.
  /** @param {string | null} projectPath @param {string} text @param {Partial<AddChips> | null | undefined} chips @returns {Promise<string | null>} */
  async addProjectTaskWith(projectPath, text, chips) {
    const file = projectPath ? this.app.vault.getAbstractFileByPath(projectPath) : null;
    if (projectPath && !(file instanceof TFile)) { new Notice('Planner: that project note is no longer there.'); return null; }
    const spec = projectAddSpec(text, chips, { today: todayStr(), splitHour: this.splitHour() });
    if (!spec) return null;
    // Five Weekly Goals a week is the start, not a wall: a sixth is starred
    // and said calmly, as everywhere in the Planner.
    const sixth = !!(spec.weeklyGoal && file) && !weeklyGoalRoomFor(this.allItems(), { path: '', plannedDay: spec.day }, todayStr()).room;
    try {
      const path = await this.addManualItem(spec.title, {
        day: spec.day, half: spec.half, priority: spec.priority, due: spec.due,
        duration: spec.minutes || undefined,
        linkedNote: file ? this.projectLinkOf(file) : undefined,
        kind: kindOfParsed({ duration: spec.minutes }),
        weeklyGoal: !!(spec.weeklyGoal && file),
      });
      if (!path) return null;
      const today = todayStr();
      const when = spec.day ? `, planned ${spec.day === today ? 'today' : (spec.day === addDays(today, 1) ? 'tomorrow' : fmtDayLabelShown(spec.day))} ${spec.half === 'pm' ? 'afternoon' : 'morning'}` : '';
      new Notice(`Added to ${file ? file.basename : 'Operations'}${when}.${sixth ? ' It is a Weekly Goal, more than five this week. Five done beat ten started.' : ''}`);
      return path;
    } catch (e) {
      const err = /** @type {Error | string | null | undefined} */ (e);
      new Notice(`Planner: the task could not be added (${(err && /** @type {Error} */ (err).message) || err}).`);
      return null;
    }
  },

  // New project (1.21.0, ICOR-77): no dialog. With ICOR Objects 1.18.0 on,
  // its instant project note (api.createInstant) opens in a new tab, with the
  // group's status and goal filled in. Without it (or with an older Objects),
  // the Planner makes "Untitled project" itself from the vault's project
  // template, as a Draft, and the Projects view shows its row with the name
  // in edit; the details are in Context. Answers { path, own }.
  /** @param {string | null | undefined} status @param {string | null | undefined} goalPath @returns {Promise<{ path: string, own: boolean } | null>} */
  async newProjectNote(status, goalPath) {
    const objects = /** @type {AppWithObjects} */ (this.app).plugins && /** @type {AppWithObjects} */ (this.app).plugins.plugins ? /** @type {AppWithObjects} */ (this.app).plugins.plugins['icor-for-life-objects'] : null;
    const api = objects && objects.api;
    if (api && typeof api.createInstant === 'function') {
      try {
        const path = await api.createInstant(PROJECT_TYPE, projectInstantArgs(status, goalPath));
        if (path) return { path: String(path), own: false };
      } catch (e) { const err = /** @type {Error | string | null | undefined} */ (e); new Notice(`Planner: ICOR Objects could not make the project (${(err && /** @type {Error} */ (err).message) || err}).`); return null; }
    }
    const path = await this.makeProjectNote(null, goalPath, status);
    if (path && status && status !== 'draft') await this.setProjectStatus(path, status);
    return path ? { path, own: true } : null;
  },

  // The project template the vault names (schema `template`, in the core
  // Templates folder or _System/Templates), or null.
  async projectTemplateText() {
    const spec = (this.kit().schema() && this.kit().schema().types && this.kit().schema().types[PROJECT_TYPE]) || (IcorKit.defaultSchema().types[PROJECT_TYPE] || {});
    const name = spec && spec.template ? String(spec.template) : 'project.md';
    for (const dir of [this.templatesFolder(), '_System/Templates']) {
      if (!dir) continue;
      const f = this.app.vault.getAbstractFileByPath(normalizePath(`${dir}/${name}`));
      if (f instanceof TFile) { try { return await this.app.vault.read(f); } catch { return null; } }
    }
    return null;
  },

  // A Draft project note in the schema's project folder: `name`, or
  // "Untitled project" (counted up) when none is given. The Projects row holds
  // its path, so it never goes on the fresh list (spec decision 5).
  /** @param {string | null} name @param {string | null | undefined} goalPath @param {string | null | undefined} status @returns {Promise<string | null>} */
  async makeProjectNote(name, goalPath, status) {
    const folder = this.schemaFolderOf(PROJECT_TYPE) || this.kit().folderOf(PROJECT_TYPE) || (IcorKit.defaultSchema().types[PROJECT_TYPE] || {}).folder || '';
    if (!folder) { new Notice('Planner: the vault names no folder for projects.'); return null; }
    if (!this.app.vault.getAbstractFileByPath(folder)) {
      try { await this.app.vault.createFolder(folder); } catch { /* made meanwhile */ }
    }
    const at = (n) => normalizePath(`${folder}/${n}.md`);
    const path = name ? this.freeHabitPath(safeBasename(name), folder) : at(IcorKit.untitledName('project', (n) => !!this.app.vault.getAbstractFileByPath(at(n))));
    const goal = goalPath ? this.app.vault.getAbstractFileByPath(goalPath) : null;
    const goalLink = goal instanceof TFile ? this.linkTo(goal, path) : '';
    const text = projectInstantText(await this.projectTemplateText(), { today: todayStr(), title: basenameOf(path), goalLink });
    await this.app.vault.create(path, text);
    // the Projects row holds this note's path (it is renamed in the row): never on the fresh list (ICOR-77 spec, decision 5)
    return path;
  },

  // The name typed in a new project's row: renamed through Obsidian, so
  // every link follows. Empty keeps "Untitled project". Answers the path.
  /** @param {string} path @param {string} typed @returns {Promise<string>} */
  async renameProjectNote(path, typed) {
    const file = this.app.vault.getAbstractFileByPath(path);
    const name = IcorKit.safeName(typed || '');
    if (!(file instanceof TFile) || !name || name === file.basename) return path;
    const dir = file.parent ? file.parent.path : '';
    const target = normalizePath(dir && dir !== '/' ? `${dir}/${name}.md` : `${name}.md`);
    if (this.app.vault.getAbstractFileByPath(target) || IcorKit.takenName((file.parent && file.parent.children || []).map((c) => /** @type {import('obsidian').TAbstractFile & { basename?: string }} */ (c).basename || c.name), name, file.basename)) {
      // the typed words are never lost: they go into the note as its first body line (the spec's taken-name rule)
      await this.app.vault.process(file, (md) => { const m = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(md); const head = m ? m[0] : ''; return `${head}${typed.trim()}\n${md.slice(head.length)}`; });
      new Notice(`Planner: a project called ${name} exists already. Your words are in the new project's note.`);
      return path;
    }
    await this.app.fileManager.renameFile(file, target);
    return target;
  },

  // The nav contract (ICOR kit, App navigation): the Planner's row, or with
  // 'projects' the Projects row; fresh numbers at every call.
  // 1.25.0 (ICOR-83): the numbers from the index's context, kept per change and per day: a call that finds both
  // unchanged answers from what it counted last (the 20,000-note vault asked this twice per redraw, 20 ms each).
  /** @param {string} place */
  apiNavItem(place) {
    const counts = this.navCounts();
    // What the navigation was last given: navChanged tells it only when the counts differ from this.
    this._navSaid = `${counts.started}|${counts.today}`;
    return plannerNavItemOf(place === 'projects' ? 'projects' : 'planner', counts, (view, newTab) => this.openPlace(view, newTab));
  },
  navCounts() {
    const today = todayStr();
    const ctx = this.apiContext();
    const was = this._navCounts;
    if (was && was.ctx === ctx && was.today === today) return was.counts;
    const started = ctx.projects.filter((p) => p.status === 'active').length;
    let todayOpen = 0;
    for (const it of ctx.items) if (it.plannedDay === today && !isDone(it) && !inDraftProject(ctx.linked.get(it.path), ctx.drafts)) todayOpen += 1;
    const counts = { started, today: todayOpen };
    this._navCounts = { ctx, today, counts };
    return counts;
  },
  /** @param {string} view @param {boolean} [newTab] */
  async openPlace(view, newTab) {
    if (view === 'projects') {
      if (newTab) {
        const leaf = this.app.workspace.getLeaf('tab');
        await leaf.setViewState({ type: PROJECTS_VIEW_TYPE, active: true });
        void this.app.workspace.revealLeaf(leaf);
        return;
      }
      await this.openProjects();
      return;
    }
    if (newTab) {
      const leaf = this.app.workspace.getLeaf('tab');
      await leaf.setViewState({ type: BOARD_VIEW_TYPE, active: true, state: { mode: 'week', day: todayStr() } });
      void this.app.workspace.revealLeaf(leaf);
      return;
    }
    await this.openBoard();
  },
  // icor:nav-changed, once a change has settled (the App navigation reads
  // navItem again).
  // 1.25.0 (ICOR-83): only when a number the rows show moved (the index heard of a task, project or goal change, a
  // Planner change went out, or the day turned). Up to 1.24 every note saved anywhere told the navigation to ask
  // again, so typing in a daily note redrew it every two seconds.
  navChanged() {
    if (this._navTimer) window.clearTimeout(this._navTimer);
    this._navTimer = window.setTimeout(() => {
      this._navTimer = null;
      let sig = null;
      try { const c = this.navCounts(); sig = `${c.started}|${c.today}`; } catch (e) { void e; }
      // Unchanged from what the navigation last read (apiNavItem keeps it): nothing to say.
      if (sig !== null && sig === this._navSaid) return;
      try { this.app.workspace.trigger('icor:nav-changed', this.manifest.id); } catch (e) { void e; }
    }, 300);
  },

  // The Projects view's keys as commands (none with a default hotkey): each
  // acts when Projects is the active view.
  registerProjectsCommands() {
    // 1.23.3 (validation week 3, m3): the Projects view in front, or the one whose selected project Context shows
    // while the keyboard is in Context (a sidebar is the active leaf then).
    const view = () => {
      const ws = this.app.workspace;
      const active = typeof ws.getActiveViewOfType === 'function' ? ws.getActiveViewOfType(PlannerProjectsView) : null;
      if (active) return active;
      const v = this._projectsView;
      const leaf = ws.activeLeaf;
      const inSide = !!(leaf && typeof leaf.getRoot === 'function' && leaf.getRoot() !== ws.rootSplit
        && leaf.view && typeof leaf.view.getViewType === 'function' && leaf.view.getViewType() === 'icor-context');
      return inSide && v instanceof PlannerProjectsView && v.contentEl && v.contentEl.isConnected && v.contentEl.offsetParent !== null ? v : null;
    };
    // A project note in front (no Projects view): the commands that make sense on one note act on it.
    const note = () => { const p = view() ? null : this.commandProjectPath(); return p && this.projectNotes().some((x) => x.path === p) ? p : null; };
    const cmd = (/** @type {string} */ id, /** @type {string} */ name, /** @type {(v: PlannerProjectsView) => unknown} */ run, /** @type {((path: string) => unknown) | undefined} */ onNote) => this.addCommand({ id, name, checkCallback: (checking) => {
      const v = view();
      const p = !v && onNote ? note() : null;
      if (!v && !p) return false;
      if (!checking) { if (v) run(v); else onNote(p); }
      return true;
    } });
    cmd('projects-next', 'Projects: select the next project', (v) => v.move(1, false));
    cmd('projects-previous', 'Projects: select the previous project', (v) => v.move(-1, false));
    cmd('projects-pick', 'Projects: add or remove the project from the selection', (v) => v.togglePick(v.sel));
    cmd('projects-set-status', 'Projects: set status', (v) => v.openStatusPicker(v.anchorForPicker('S'), v.targets()), (p) => this.pickProjectStatus(p));
    cmd('projects-set-goal', 'Projects: set goal', (v) => v.openGoalPicker(v.anchorForPicker('G'), v.targets()), (p) => this.pickProjectGoal(p));
    cmd('projects-add-task', 'Projects: add a task to the selected project', (v) => v.focusAddField(), (p) => this.promptProjectTask(p));
    cmd('projects-open-note', 'Projects: open the project note', (v) => { if (v.shown) void v.openNote(v.shown, basenameOf(v.shown), false); });
    cmd('projects-open-note-tab', 'Projects: open the project note in a new tab', (v) => { if (v.shown) void v.openNote(v.shown, basenameOf(v.shown), true); });
    cmd('projects-clear', 'Projects: clear the selection', (v) => v.clearPicked());
    cmd('projects-keys', 'Projects: show the keys', () => new ProjectsKeysModal(this.app, this).open());
    // 1.25.0: the index tells navChanged of a task, project or goal change (vaultIndex's onChange); a Planner change
    // (the day turning, a routine) through its event.
    this.registerEvent(this.app.workspace.on(PLANNER_CHANGE_EVENT, () => this.navChanged()));
  },
};

// The next animation frame (a timer where there is none), and its cancel.
/** @param {() => void} fn @returns {FrameHandle} */
function nextFrame(fn) {
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') return { raf: window.requestAnimationFrame(fn) };
  return { timer: window.setTimeout(fn, 0) };
}
/** @param {FrameHandle | null | undefined} h */
function cancelFrame(h) {
  if (!h) return;
  if (h.raf != null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(h.raf);
  if (h.timer != null) window.clearTimeout(h.timer);
}

// A path as a CSS attribute value.
/** @param {string} s */
function cssEscape(s) {
  return String(s).replace(/["\\]/g, '\\$&');
}

/* ---- pickers ---- */

// Open project... and the second step of a source mapping: the vault's
// projects by name, the goal under each.
/** @extends {FuzzySuggestModal<Project>} */
class ProjectSuggestModal extends FuzzySuggestModal {
  /**
   * @param {import('obsidian').App} app
   * @param {Project[]} projects
   * @param {(project: Project) => unknown} onChoose
   * @param {string} [placeholder]
   */
  constructor(app, projects, onChoose, placeholder) {
    super(app);
    this.projects = projects;
    this.onChoose = onChoose;
    this.setPlaceholder(placeholder || 'Which project?');
  }
  getItems() { return this.projects; }
  /** @param {Project} p */
  getItemText(p) { return p.name; }
  /** @param {import('obsidian').FuzzyMatch<Project>} match @param {HTMLElement} el */
  renderSuggestion(match, el) {
    super.renderSuggestion(match, el);
    const p = match.item;
    const sub = [p.goal ? p.goal.name : 'No goal', p.status !== 'active' ? projectStatusLabel(p.status) : null].filter(Boolean).join(' · ');
    el.createDiv({ cls: 'iplan-suggest-sub', text: sub });
  }
  /** @param {Project} p */
  onChooseItem(p) { this.onChoose(p); }
}

// 1.23.3 (m3): one choice from a short list, palette-style ({ value, label, sub }).
/** @typedef {{ value: string, label: string, sub?: string }} Choice One choice of ChoiceSuggestModal. */
/** @extends {FuzzySuggestModal<Choice>} */
class ChoiceSuggestModal extends FuzzySuggestModal {
  /**
   * @param {import('obsidian').App} app
   * @param {Choice[]} items
   * @param {string} placeholder
   * @param {(choice: Choice) => unknown} onChoose
   */
  constructor(app, items, placeholder, onChoose) {
    super(app);
    this.items = items;
    this.onChoose = onChoose;
    this.setPlaceholder(placeholder);
  }
  getItems() { return this.items; }
  /** @param {Choice} it */
  getItemText(it) { return it.label; }
  /** @param {import('obsidian').FuzzyMatch<Choice>} match @param {HTMLElement} el */
  renderSuggestion(match, el) {
    super.renderSuggestion(match, el);
    if (match.item.sub) el.createDiv({ cls: 'iplan-suggest-sub', text: match.item.sub });
  }
  /** @param {Choice} it */
  onChooseItem(it) { void this.onChoose(it); }
}

// A Todoist project or a ClickUp list, for "tasks from there land here".
/** @extends {FuzzySuggestModal<SourceProjectChoice>} */
class SourceProjectSuggestModal extends FuzzySuggestModal {
  /**
   * @param {import('obsidian').App} app
   * @param {SourceProjectChoice[]} choices
   * @param {(choice: SourceProjectChoice) => unknown} onChoose
   */
  constructor(app, choices, onChoose) {
    super(app);
    this.choices = choices;
    this.onChoose = onChoose;
    this.setPlaceholder('Which Todoist project, ClickUp list or Asana project? Its new tasks will land in the project');
  }
  getItems() { return this.choices; }
  /** @param {SourceProjectChoice} c */
  getItemText(c) { return `${c.name} (${SOURCES[c.source].label})`; }
  /** @param {SourceProjectChoice} c */
  onChooseItem(c) { this.onChoose(c); }
}

// Add a task to this project, from the command palette: one line, the same
// reader as Add a task, linked to the project.
class ProjectQuickAddModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {Pick<Project, 'path' | 'name'>} project
   */
  constructor(app, plugin, project) {
    super(app);
    this.plugin = plugin;
    this.project = project;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-quick-add');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    contentEl.createDiv({ cls: 'iplan-kicker ik-meta', text: `Add a task to ${this.project.name}` });
    const input = contentEl.createDiv({ cls: 'ik-field iplan-add-field' }).createEl('input', {
      cls: 'iplan-add-input iplan-quick-add-input',
      attr: { type: 'text', placeholder: showsPriority(this.plugin.settings) ? 'e.g. Order timber tomorrow morning 1h p2' : 'e.g. Order timber tomorrow morning 1h', 'aria-label': `New task for ${this.project.name}`, enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false' },
    });
    const said = contentEl.createDiv({ cls: 'iplan-quick-add-said', attr: { 'aria-live': 'polite' } });
    const update = () => {
      const parsed = parseQuickAdd(input.value, { today: todayStr(), splitHour: this.plugin.splitHour() });
      const text = input.value.trim() ? quickAddSummary(parsed, todayStr(), { showPriority: showsPriority(this.plugin.settings) }) : '';
      said.setText(text || `Linked to ${this.project.name}.`);
      said.toggleClass('is-read', !!text);
    };
    input.addEventListener('input', update);
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      void this.submit(input.value);
    });
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => {
      b.setButtonText('Add task').setCta().onClick(() => this.submit(input.value));
      b.buttonEl.createSpan({ cls: 'ik-key', text: '\u21b5', attr: { 'aria-hidden': 'true' } });
    });
    inkFooter(actions);
    update();
    window.setTimeout(() => input.focus(), 0);
  }
  /** @param {string} value */
  async submit(value) {
    const text = String(value || '').trim();
    if (!text) return;
    const path = await this.plugin.addProjectTask(this.project.path, text);
    if (path) this.close();
  }
  onClose() { this.contentEl.empty(); }
}

/**
 * A project's "last moved" day (2.0.5): the latest of its note's own change, the day each of its tasks was made, and the
 * day each was planned, up to today. A date alone counts as that day; a time counts on its local day.
 * @param {number} noteMtime @param {ReadonlyArray<{ createdAt?: string | null, plannedDay?: string | null }>} tasks
 * @param {string} today @returns {string | null}
 */
function lastMovedDay(noteMtime, tasks, today) {
  /** @param {string} v */
  const dayOf = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : localDayStr(new Date(v)));
  const days = [noteMtime ? localDayStr(new Date(noteMtime)) : ''];
  for (const it of tasks) {
    if (it.createdAt) days.push(dayOf(it.createdAt));
    if (it.plannedDay && it.plannedDay <= today) days.push(it.plannedDay);
  }
  return days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() || null;
}

export {
  lastMovedDay, PROJECT_GROUPS_FOLDED, PROJECT_STATUS_GLYPH, PROJECT_STATUS_PICK, OPERATIONS_PATH, projectWorkState, pvDayText,
  projectTaskDayText, projectRowOf, projectsStatusParts, goalGroupSub, projectsBoard, projectStepOf, goalPickerRows,
  projectAddSpec, plannerNavItemOf, PlannerProjectsView, projectsUndoNotice, ProjectsKeysModal,
  projectsViewPluginHalf, ProjectSuggestModal, ChoiceSuggestModal, SourceProjectSuggestModal, ProjectQuickAddModal,
};
