/* ICOR Planner: The daily page's side and the Planner's Context parts. */
import * as IcorKit from '../icor-kit/index.ts';
import {
  ItemView, Setting, TFile, setIcon, Menu, Platform, setTooltip, Scope, Modal, FuzzySuggestModal, Notice,
} from '../obsidian.js';
import { BOARD_VIEW_TYPE, TRAY_VIEW_TYPE, PROJECTS_VIEW_TYPE, TASK_VIEW_TYPE } from '../constants.js';
import { SOURCES, MANUAL_SOURCE } from '../sources/registry.js';
import { localDayStr, todayStr, mondayOf, addDays, fmtTimeHM, laneSequence, goalsFirst } from '../util/dates.js';
import { hmToMin } from '../util/text.js';
import { icsEventsForWeek, calendarFeedFor } from '../sources/ics.js';
import { durationMinutesOf, isDone } from '../model/items.js';
import {
  fmtDuration, fmtDurationWords, currentHalf, leftOverItems, dayCapacityHoursOf, dayLoad,
} from '../model/quick-add.js';
import { capitalize, normalizeHM, fmtMin, routineCardState } from '../model/routines.js';
import { apiDayOf, wikilinkTarget } from '../model/habits.js';
import { isoWeekOf } from '../model/weeks.js';
import { taskStatusOf, WEEKLY_GOAL_KEY } from '../views/cards.js';
import { EventDetailModal } from '../views/modals.js';
import { PlannerBoardView } from '../views/board.js';
import { AGENDA_ICON, PlannerTrayView } from '../views/agenda.js';
import { speedyBuckets } from '../views/today.js';
import { PROJECT_ICON_DEFAULT, apiTaskOf, inDraftProject } from '../projects/projects.js';
import { WEEKLY_GOAL_LIMIT, weeklyGoalsIn, highlightGoalOn, apiWeeklyGoalOf } from '../projects/weekly-goals.js';
import { PlannerProjectsView } from '../projects/projects-view.js';
import { PlanDayModal } from '../views/quick-add-modals.js';
import { PlannerTaskView, taskDetailRows, taskRowAct, taskDayText } from '../views/task-detail.js';
import { sourceMarkEl, showsSourceMark } from '../views/cards.js';
import { linkedFileOf } from '../model/habits.js';
import { buildItemIndex } from '../model/subtasks.js';
import { plannerItems } from '../model/vault-index.js';
import { calendarPlanBefore } from '../calendar/calendar-lens.js';
import { WEEKDAY_SHORT, dayIndexOf, weeklyGoalMissed, weeklyGoalPips } from '../interface/parts.js';

/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {import('../model/completion.js').BoardItem} BoardItem */
/** @typedef {import('../model/routines.js').RoutineOccurrence} RoutineOccurrence */
/** @typedef {import('../sources/ics.js').CalendarEvent} CalendarEvent */
/** @typedef {import('../icor-kit/context.ts').ContextCtx} ContextCtx */
/** @typedef {import('../icor-kit/daily.ts').SideRowOptions} SideRowOptions */
/** @typedef {import('../icor-kit/daily.ts').SideMenuItem} SideMenuItem */
/** @typedef {import('../icor-kit/daily.ts').SideSummary} SideSummary */
/** @typedef {import('../icor-kit/daily.ts').SideFoldStore} SideFoldStore */
/** @typedef {import('../icor-kit/daily.ts').WorkState} WorkState */
/** @typedef {import('obsidian').WorkspaceLeaf} WorkspaceLeaf */
/** @typedef {import('obsidian').EditorPosition} EditorPosition */
/** @typedef {import('obsidian').View & { editor?: import('obsidian').Editor }} EditorView A view that may hold an editor (a note's). */
/** @typedef {import('obsidian').WorkspaceParent & { children?: unknown[], currentTab?: number }} TabGroupInternal
 *  A leaf's tab group with the children and the current tab Obsidian keeps (not in obsidian.d.ts). */
/** @typedef {WorkspaceLeaf & { id?: string }} LeafWithId A leaf with the id Obsidian gives it (getLeafById's key). */
/** @typedef {{ leaf: LeafWithId, el: HTMLElement | null, cursor: EditorPosition | null }} BackSpot
 *  Where the keyboard was: the leaf, the element in it, an editor's cursor (Esc goes back there). */
/** @typedef {{ el?: HTMLElement | null, cursor?: EditorPosition | null } | null | undefined} BackHint */
/** @typedef {{ path: string | null, date: string, now: Date, held?: Set<string> }} SideDrawCtx
 *  What a draw of the day reads: the note it is beside (or none), the day, the clock. */
/** @typedef {{ count: number, open: number, minutes: number }} SpeedyCount A routine's Speedies on its line. */
/** @typedef {{ kind: 'routine', occ: RoutineOccurrence, path: string | null, plannedOrder: number, end: boolean,
 *  speedies: SpeedyCount | null, ev?: undefined, it?: undefined }} SideRoutineEntry A routine's line in the day. */
/** @typedef {Extract<import('../util/dates.js').LaneEntry<CalendarEvent, BoardItem, RoutineOccurrence>, { kind: 'event' | 'task' }>
 *  | SideRoutineEntry} SideEntry One line of a half of the day: an event, a task or a routine. */
/** @typedef {{ id: string, landing?: boolean, hints?: string, keys?: Record<string, () => unknown> }} CxTreeItemOptions */
/**
 * @typedef {object} CxPropOptions One property row of a Context part.
 * @property {string} id
 * @property {string} key the label
 * @property {(v: HTMLElement) => void} draw draws the value
 * @property {(() => unknown) | null} [run] what Enter or a click does
 * @property {boolean} [empty]
 * @property {string | null} [tone]
 * @property {string} [keyHint]
 * @property {Record<string, () => unknown>} [keys]
 * @property {string} [hints]
 */
/**
 * @typedef {object} SideDayInput What sideDayModel reads.
 * @property {ReadonlyArray<BoardItem | null | undefined> | null} [items]
 * @property {string} day
 * @property {string} today
 * @property {Date} [now]
 * @property {number} [middayMin]
 * @property {ReadonlyArray<RoutineOccurrence | null | undefined> | null} [routines]
 * @property {ReadonlyArray<CalendarEvent | null | undefined> | null} [events]
 * @property {Parameters<typeof speedyBuckets>[2]} [blocks]
 * @property {number} [capacityMin]
 * @property {ReadonlyArray<{ checked?: boolean } | null | undefined> | null} [habits]
 * @property {(it: BoardItem) => string | null} [partOf]
 * @property {(it: BoardItem) => boolean} [inNote]
 * @property {(it: BoardItem) => boolean} [skip]
 */
/** @typedef {ReturnType<typeof sideDayModel>} SideModel The day as the side draws it. */
/** @typedef {ReturnType<typeof calendarPlanBefore>} PlanBefore A task's placement before a move (Undo puts it back). */
/**
 * @typedef {object} PagePropRow One row of a routine's or a habit's page, as Context draws it.
 * @property {string} key
 * @property {string} label
 * @property {string} text
 * @property {{ empty?: boolean, tone?: string, onClick?: (el: HTMLElement | null) => unknown, actionWord?: string, chips?: string[] } | null} [opts]
 */
/** @typedef {{ partGone?: string | null, partProps: PagePropRow[], partMade?: string | null }} PageProps */

/* ==========================================================================
 * 1.17.0: the daily page's side (ICOR-64). The Planner draws its part of
 * the side beside a daily note, through the ICOR kit's dailySide: in the
 * Agenda the status line, the Highlight, Not done this morning (from the
 * midday point), Morning, Afternoon, Left over and Due; in the Focus the
 * Weekly Goals line. The kit makes the frame (the column or the sheet, the
 * part heads, the folded line, the dock, the keys); the Planner only draws
 * rows. Spec: "design - Daily page side section" (5 Dec 2026).
 *
 * The pure parts take plain data and an injected `now`, for the tests:
 * sideMiddayMin, sideAfterMidday, sideFoldDefaults, sideDayModel,
 * sideMoveTarget, sideLoadText, sideStatusText, sideSummaries.
 * ========================================================================== */

const SIDE_MIDDAY_DEFAULT = '12:30';
// The key foot of a Left over or Due row (the Context foot shows four, as the mockup context-planner-dark).
const SIDE_DECISION_HINTS = '↑↓:move;.:menu;A:today;esc:back';
// Left over shows this many rows before "Show n more" (1.17.0).
const SIDE_LEFTOVER_SHOWN = 5;
// After this long without the Planner's data, the skeleton says so.
const SIDE_LOAD_TIMEOUT_MS = 10000;

/* ---- 1.19.0 (ICOR-71): the Agenda tab and the Planner's Context parts ----
 * Spec "design - Agenda and Context sidebar" (5 Dec 2026). The pure rules
 * take plain data, for the tests: which views show Left over in Context,
 * when the Agenda says Left over in one line and shows Due, what a
 * selection does, where the Agenda's tab goes, the key hints. */

// The Planner's parts in Context: ids, labels, the view types they serve,
// their order. The board (Week, Day and Today are its modes) shows Left
// over (with Due) and, after a selection, the Task; Projects its selection.
// 1.26.0: a task page (and a routine's or a habit's page) is the Task part's
// too: the page tells Context its subject, as Projects does, and its
// properties are drawn there instead of in a column inside the page.
const PLANNER_PARTS = Object.freeze({
  leftover: Object.freeze({ id: 'planner-leftover', label: 'Left over', views: Object.freeze([BOARD_VIEW_TYPE]), order: 10 }),
  // 1.26.0: order 15, before a note's Connections (20), so an older ICOR Objects that still offers Connections on a task
  // page puts the Task part first
  task: Object.freeze({ id: 'planner-task', label: 'Task', views: Object.freeze([BOARD_VIEW_TYPE, TASK_VIEW_TYPE]), order: 15 }),
  projects: Object.freeze({ id: 'planner-projects', label: 'Project', views: Object.freeze([PROJECTS_VIEW_TYPE]), order: 10 }),
});

// Whether the view in front shows Left over (and Due) in Context. Pure.
/** @param {string} viewType */
function leftoverInContext(viewType) {
  return PLANNER_PARTS.leftover.views.includes(viewType);
}
// Whether any of these Planner leaves is in front of its tab group, in any window (a pop-out included): its view is
// drawn (has a box) or its parent's current tab is it. Pure over the leaves given.
/** @param {ReadonlyArray<WorkspaceLeaf | null | undefined> | null | undefined} leaves */
function leftoverShownIn(leaves) {
  return (leaves || []).some((l) => {
    if (!l) return false;
    const p = /** @type {TabGroupInternal | null} */ (l.parent);
    if (p && Array.isArray(p.children) && typeof p.currentTab === 'number') return p.children[p.currentTab] === l;
    const el = l.view && l.view.containerEl;
    return !!(el && el.isConnected && el.getClientRects && el.getClientRects().length);
  });
}
// The Agenda's one "Left over N · plan them in the Planner" line: only while
// no Planner view shows the list beside (decision 8, rule 5). Pure.
/** @param {boolean} plannerInFront */
function agendaLeftoverLineShown(plannerInFront) { return !plannerInFront; }
// Due follows the same rule: in the Agenda's Today only when it is not in
// the Planner's Context. Pure.
/** @param {boolean} plannerInFront */
function agendaDueInToday(plannerInFront) { return !plannerInFront; }

// What a selection in a main view does (decision 5). `trigger`: 'click'
// (a click or a tap), 'key' (Enter or Space), 'arrow' (the selection moved),
// 'open' (a double-click or the open key). A click or a key shows the item
// and may open the sidebar; an arrow shows it only where Context already is;
// on a phone a tap or a key opens the item's own page and an arrow does
// nothing. Pure.
/** @param {{ trigger?: string, mobile?: boolean } | null | undefined} o */
function selectionAction(o) {
  const t = o && o.trigger;
  const mobile = !!(o && o.mobile);
  if (t === 'open') return { page: true, show: false, open: false };
  if (t === 'click' || t === 'key') return mobile ? { page: true, show: false, open: false } : { page: false, show: true, open: true };
  if (t === 'arrow') return { page: false, show: !mobile, open: false };
  return { page: false, show: false, open: false };
}

// Where the Agenda's tab goes (decision 1): pinned, and first in its tab
// group. `o`: { pinned, index (in its group, -1 when it has none),
// canRecreate (createLeafInParent, not done yet this session), canMove
// (the group's own removeChild and insertChild) }. Pure.
/** @param {{ pinned?: boolean, index?: number, canRecreate?: boolean, canMove?: boolean } | null | undefined} o */
function agendaPlacement(o) {
  const i = Number.isInteger(o && o.index) ? o.index : -1;
  const away = i > 0;
  const recreate = away && !!(o && o.canRecreate);
  return { pin: !(o && o.pinned), recreate, move: away && !recreate && !!(o && o.canMove) };
}

// The next row for a key among `n` rows: ArrowUp, ArrowDown, Home, End. Stops at the ends. Pure.
/** @param {number} i @param {number} n @param {string} key */
function agendaStep(i, n, key) {
  if (n <= 0) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  if (key === 'ArrowDown') return Math.min(n - 1, i + 1);
  if (key === 'ArrowUp') return Math.max(0, i - 1);
  return i;
}

// The Agenda's foot while focus is in it: four hints at most, from the row's
// own ("↵:open;esc:back"), else by kind. Pure.
/** @param {{ hints?: string, head?: boolean, decision?: boolean } | null | undefined} row @returns {string[][]} */
function agendaHintsFor(row) {
  if (!row) return [['↓', 'rows'], ['[ ]', 'segments'], ['esc', 'back']];
  if (row.hints) return row.hints.split(';').map((h) => h.split(':')).filter((p) => p.length === 2).slice(0, 4);
  if (row.head) return [['↑↓', 'move'], ['←→', 'fold'], ['esc', 'back']];
  if (row.decision) return [['↑↓', 'move'], ['.', 'menu'], ['A', 'today'], ['esc', 'back']];
  return [['↑↓', 'move'], ['.', 'menu'], ['esc', 'back']];
}

// The shared Context setting's subline in the Planner's settings (one line).
const CONTEXT_SETTING_SUB = 'A click or Enter shows it in Context; arrows never open it.';

// The keys the Agenda's Scope takes while focus is in it (nothing is a default hotkey).
const AGENDA_KEYS = Object.freeze([
  [[], 'ArrowUp'], [[], 'ArrowDown'], [[], 'ArrowLeft'], [[], 'ArrowRight'], [[], 'Home'], [[], 'End'], [[], 'Enter'], [[], ' '],
  [[], 'Escape'], [[], '.'], [[], '['], [[], ']'], [[], 'ContextMenu'], [['Shift'], 'F10'], [['Mod'], 'Enter'],
  ...'abcdefghijklmnopqrstuvwxyz'.split('').map((k) => [[], k]),
]);

// A work state as the kit draws it (INKLINERL rule 22: by shape; only done has a colour). Pure.
/** @param {string | null | undefined} status @returns {WorkState} */
function cxStateOf(status) {
  if (status === 'waiting') return 'paused';
  return ['captured', 'open', 'started', 'paused', 'done', 'dropped'].includes(status) ? /** @type {WorkState} */ (status) : 'open';
}
/** @param {string} state @param {{ plannedDay?: string | null } | null | undefined} item @returns {string} */
function cxStateWord(state, item) {
  if (state === 'open') return item && item.plannedDay ? 'Planned' : 'Open';
  return /** @type {Record<string, string>} */ ({ captured: 'Captured', started: 'Started', paused: 'Waiting', done: 'Done', dropped: 'Dropped' })[state] || 'Open';
}

// Where Esc in the Agenda puts the focus in the main view `view`, from what
// was remembered `back` ({ el, cursor }): the element focus left from while
// it is still in the page, else the editor with its cursor, else the view's
// selected or tab-stop item, else its content. { el } or { editor, cursor }.
const AGENDA_BACK_SELECTOR = '[aria-current="true"], [aria-selected="true"], .is-selected[tabindex], [tabindex="0"]';
/** @param {EditorView & { contentEl?: HTMLElement } | null | undefined} view @param {BackHint} back */
function agendaBackTarget(view, back) {
  if (back && back.el && back.el.isConnected) return { el: back.el };
  if (!view) return null;
  if (view.editor && typeof view.editor.focus === 'function') return { editor: view.editor, cursor: back ? back.cursor : null };
  const root = view.contentEl || view.containerEl;
  if (!root) return null;
  // in the selector list's order: what the view marks current or selected wins over a mere tab stop
  for (const sel of AGENDA_BACK_SELECTOR.split(', ')) {
    const hit = typeof root.querySelector === 'function' ? /** @type {HTMLElement | null} */ (root.querySelector(sel)) : null;
    if (hit) return { el: hit };
  }
  // a view's content without a tabindex takes no focus: it gets -1 (focusable by code, not a Tab stop)
  try { if (typeof root.hasAttribute === 'function' && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1'); } catch { /* not an element */ }
  return { el: root };
}

// 1.23.6 (ICOR-79): where the keyboard lands on the board after "Open weekly planner" or "Go to the board", never the
// view's root (from there a Tab walked the head's 15 stops first): on the week and the day, the board's one tab stop
// (wireRoving: the card focused last, else today's first card, else the first cell); on the Today list its first row;
// in the Calendar lens the item selected last, else today's first, else the first; else the Add task button. `o`:
// { mode, lens, sel: { attr, value } }. Pure.
/** @param {ParentNode | null | undefined} root @param {{ mode?: string, lens?: string, sel?: { attr: string, value: string | null } | null } | null | undefined} o */
function boardLandingEl(root, o) {
  if (!root || typeof root.querySelectorAll !== 'function') return null;
  const opts = o || {};
  const all = (/** @type {string} */ sel) => [...root.querySelectorAll(sel)];
  if (opts.lens === 'calendar' && opts.mode !== 'today') {
    const items = all('[data-path][tabindex="0"], [data-routine][tabindex="0"], [data-event-key][tabindex="0"]');
    const sel = opts.sel && opts.sel.attr ? opts.sel : null;
    const hit = (sel && items.find((n) => n.getAttribute(sel.attr) === sel.value)) || items.find((n) => !!n.closest('.is-today')) || items[0];
    if (hit) return hit;
  } else if (opts.mode === 'today') {
    const row = all('.iplan-today-row[tabindex="0"]')[0];
    if (row) return row;
  } else {
    const stop = all('[data-rove][tabindex="0"]')[0];
    if (stop) return stop;
  }
  return all('.iplan-add-task')[0] || null;
}
// 1.23.6 (ICOR-79): while the board holds the keyboard after a command opened it, where the keyboard counts as lost
// and is put back on the landing card: nowhere, the page, the tab the command was run from `originEl` (the note or
// sidebar the palette hands the keyboard back to as it closes), elsewhere in the main area, the board's own frame
// `frames` (its root, its body, its content) or its view header. A dialog, a menu, the palette, a suggestion, Context,
// another sidebar, or anything inside the board keep it. Pure.
/** @param {Element | null | undefined} active @param {Element | null | undefined} viewEl @param {ReadonlyArray<Element | null> | null | undefined} frames @param {Element | null | undefined} originEl */
function boardFocusAdrift(active, viewEl, frames, originEl) {
  if (!active || typeof active.closest !== 'function') return true;
  const inBoard = !!viewEl && viewEl.contains(active);
  if (!inBoard && originEl && originEl.contains(active)) return true;
  if (active.closest('.modal-container, .menu, .prompt, .suggestion-container, .icor-context, .mod-sidedock')) return false;
  if (!inBoard) return true;
  if ((frames || []).includes(active)) return true;
  return !!active.closest('.view-header');
}
// 1.23.6 (ICOR-79): Esc on the board goes back to where "Go to the board" came from, only from the board itself: never
// from a field, the docked Agenda (it has its own Esc), a picker or a menu, nor while a menu, dialog or picker is open,
// nor when the Esc is the one that just closed a menu (`menuJustClosed`: Obsidian takes the menu away before the board
// sees the key). Pure.
const BOARD_ESC_OPEN_SELECTOR = '.menu, .modal-container, .suggestion-container, .ik-picker';
const BOARD_MENU_GONE_MS = 150;
/** @param {HTMLElement | null | undefined} target @param {Element | null | undefined} viewEl @param {boolean} menuJustClosed */
function boardEscGoesBack(target, viewEl, menuJustClosed) {
  if (menuJustClosed) return false;
  if (!target || typeof target.closest !== 'function' || !viewEl || !viewEl.contains(target)) return false;
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || '')) return false;
  if (target.closest(`.iplan-dock, [contenteditable="true"], ${BOARD_ESC_OPEN_SELECTOR}`)) return false;
  const doc = target.ownerDocument;
  if (doc && typeof doc.querySelector === 'function' && doc.querySelector(BOARD_ESC_OPEN_SELECTOR)) return false;
  return true;
}
// 1.23.6 (ICOR-79): the way back from the board is kept while the member stays on a board or visits a sidebar
// (Context, the Agenda) and comes back; any other tab made active forgets it. Pure.
/** @param {string} viewType @param {boolean} inSidebar */
function boardBackKept(viewType, inSidebar) {
  return viewType === BOARD_VIEW_TYPE || !!inSidebar;
}
const BOARD_LAND_HOLD_MS = 1500;
const BOARD_LAND_TICK_MS = 50;

// With "Open the sidebar when I select something" off, a view's foot says
// how to get to the details: "⌘⇧J details", a button that goes to Context.
/** @param {HTMLElement} parent @param {import('obsidian').App} app */
function contextDetailsHint(parent, app) {
  if (typeof IcorKit.contextAutoOpen !== 'function' || IcorKit.contextAutoOpen(app)) return null;
  const doc = parent.ownerDocument;
  const b = doc.createElement('button');
  b.type = 'button';
  b.className = 'iplan-ctx-hint';
  const k = doc.createElement('kbd');
  k.className = 'ik-key ik-key--quiet';
  k.textContent = Platform.isMacOS ? '⌘⇧J' : 'Ctrl+Shift+J';
  b.appendChild(k);
  b.appendChild(doc.createTextNode(' details'));
  b.addEventListener('click', () => { if (typeof IcorKit.contextEnter === 'function') IcorKit.contextEnter(); });
  parent.appendChild(b);
  return b;
}

// A Context row that is not a kit row (a title, a property): a treeitem the
// host's keys reach, its keys through the bubbling icor-daily:key.
/** @param {HTMLElement} el @param {CxTreeItemOptions} o */
function cxTreeItem(el, o) {
  el.setAttribute('role', 'treeitem');
  el.setAttribute('aria-level', '2');
  el.tabIndex = -1;
  el.dataset.rowId = o.id;
  if (o.landing) el.dataset.landing = 'true';
  if (o.hints) el.dataset.hints = o.hints;
  const keys = o.keys || {};
  el.addEventListener('icor-daily:key', (ev) => {
    const k = ev.detail && ev.detail.key;
    const fn = k ? keys[k] : null;
    if (fn) { ev.preventDefault(); fn(); }
  });
  if (keys.enter) {
    el.classList.add('iplan-click');
    el.addEventListener('click', (ev) => { if (!(ev.target && /** @type {Element} */ (ev.target).closest && /** @type {Element} */ (ev.target).closest('button'))) keys.enter(); });
  }
  return el;
}
// 1.23.1 (6 Dec 2026: "hovering tasks in the projects sidebar doesn't change the mouse to a click hand"): a kit
// row the Planner draws with something to open says so by the hand. The kit draws its rows with the default cursor,
// so the Planner marks its own: `iplan-click` on every row with onOpen (src/planner.css gives it cursor: pointer).
/** @param {(parent: HTMLElement, o: SideRowOptions) => HTMLElement} draw @param {HTMLElement} parent @param {SideRowOptions} o */
function clickRow(draw, parent, o) {
  const row = draw(parent, o);
  if (row && o && typeof o.onOpen === 'function') row.classList.add('iplan-click');
  return row;
}
// The task page in front, when Context follows one (1.26.0): the page tells Context its subject, as Projects does.
/** @param {{ view?: unknown } | null | undefined} ctx */
function pageOf(ctx) {
  return ctx && ctx.view instanceof PlannerTaskView ? ctx.view : null;
}
// Whether a task page that just opened brings Context to the front (1.26.0): only a page opened now, in front, in an
// open right sidebar, on a computer. A folded sidebar stays folded (folded on purpose; the page's Details button opens
// it); a page the workspace restores, a page behind another tab, a phone: Context only draws. The shared setting is the
// kit's to read (show({ open: true }) is a click's way). Pure.
/** @param {{ layoutReady?: boolean, front?: boolean, collapsed?: boolean, mobile?: boolean } | null | undefined} o */
function pageRevealOpens(o) {
  return !!(o && o.layoutReady && o.front && !o.collapsed && !o.mobile);
}
// A property's value: its words, a quiet second line (a goal's Key Elements) or chips (labels).
/** @param {HTMLElement} v @param {string} text @param {{ chips?: string[] | null, sub?: string | null } | null | undefined} o */
function cxValue(v, text, o) {
  const doc = v.ownerDocument;
  const add = (/** @type {string | null} */ cls, /** @type {string} */ t) => { const n = doc.createElement('span'); if (cls) n.className = cls; n.textContent = t; v.appendChild(n); return n; };
  if (o && o.chips && o.chips.length) {
    const c = add('iplan-cx-chips', '');
    for (const t of o.chips) { const n = doc.createElement('span'); n.className = 'iplan-chip ik-chip'; n.textContent = t; c.appendChild(n); }
    return;
  }
  add(o && o.sub ? 'iplan-cx-text' : null, text);
  if (o && o.sub) add('iplan-cx-sub', o.sub);
}
// The quiet line under the properties: when the task was added, the routine made, the habit started.
/** @param {HTMLElement} el @param {string} text */
function cxMade(el, text) {
  const n = el.ownerDocument.createElement('div');
  n.className = 'iplan-cx-made';
  n.textContent = text;
  el.appendChild(n);
  return n;
}
// A small "open it" arrow at the end of a property row (the linked project or habit), for the mouse; the row's own
// Enter changes the link.
/** @param {HTMLElement} row @param {string} label @param {() => unknown} fn */
function cxOpenButton(row, label, fn) {
  const b = row.ownerDocument.createElement('button');
  b.type = 'button';
  b.className = 'clickable-icon iplan-cx-icon iplan-cx-open';
  b.tabIndex = -1;
  b.setAttribute('aria-label', label);
  setIcon(b, 'arrow-up-right');
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  row.appendChild(b);
  return b;
}
// One property of a Context part, in the kit's .ik-prop look: the label,
// the value (drawn by `draw`), Enter or a click runs `run`. 1.26.0: `tone`
// (overdue, prio-1…) marks the value as the task page's column did; `hints`
// says what Enter does when it is not "change".
/** @param {HTMLElement} parent @param {CxPropOptions} o */
function cxProp(parent, o) {
  const doc = parent.ownerDocument;
  const r = doc.createElement('div');
  r.className = `ik-prop${o.run ? ' is-clickable' : ''}`;
  parent.appendChild(r);
  const k = doc.createElement('span');
  k.className = 'ik-prop__k';
  k.textContent = o.key;
  r.appendChild(k);
  const v = doc.createElement('span');
  v.className = `ik-prop__v${o.empty ? ' is-empty' : ''}${o.tone ? ` is-${o.tone}` : ''}`;
  r.appendChild(v);
  o.draw(v);
  if (o.keyHint) {
    const kb = doc.createElement('kbd');
    kb.className = 'ik-key ik-key--bare iplan-cx-key';
    kb.textContent = o.keyHint;
    kb.setAttribute('aria-hidden', 'true');
    r.appendChild(kb);
  }
  const keys = { ...(o.keys || {}) };
  if (o.run) keys.enter = o.run;
  cxTreeItem(r, { id: `prop:${o.id}`, keys, hints: o.hints || (o.run ? '↵:change;↑↓:move;esc:back' : '↑↓:move;esc:back') });
  return r;
}

/** @param {Date} now */
function sideMinutesOf(now) { return now.getHours() * 60 + now.getMinutes(); }

// The midday point, in minutes: the afternoon routine's start on the day,
// else the setting (12:30 by default). Pure.
/** @param {ReadonlyArray<RoutineOccurrence | null | undefined> | null | undefined} routineOccs @param {import('../model/items.js').FmValue} settingHM @returns {number} */
function sideMiddayMin(routineOccs, settingHM) {
  const pm = (routineOccs || []).find((o) => o && o.routine && o.routine.routineType === 'afternoon' && !o.skipped);
  if (pm && Number.isFinite(pm.startMin)) return pm.startMin;
  return hmToMin(normalizeHM(settingHM) || SIDE_MIDDAY_DEFAULT, 12 * 60 + 30);
}

// Whether the clock has passed the midday point. Pure.
/** @param {Date} now @param {number} middayMin */
function sideAfterMidday(now, middayMin) {
  return sideMinutesOf(now) >= middayMin;
}

// Which time-of-day groups are open by default: on today, Morning folds
// itself after midday and Afternoon before it; on any other day both are
// open. Pure.
/** @param {boolean} isToday @param {boolean} after */
function sideFoldDefaults(isToday, after) {
  if (!isToday) return { morning: true, afternoon: true };
  return { morning: !after, afternoon: !!after };
}

// "Sat 5 Dec". Pure.
const SIDE_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** @param {string} day */
function sideShortDay(day) {
  return `${WEEKDAY_SHORT[dayIndexOf(day)]} ${Number(day.slice(8, 10))} ${SIDE_MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

// The Monday after the week of `day`. Pure.
/** @param {string} day */
function sideNextMonday(day) { return addDays(mondayOf(day), 7); }

// Where a move puts a task. `action`: 'now' (Do now: the top of today's
// afternoon list), 'today' (the half we are in), 'tomorrow', 'next' (next
// week's Monday). `o`: { today, now (Date), splitHour, items }. Returns
// { day, half, order }. Pure.
/** @param {string} action @param {{ today: string, now?: Date, splitHour: number, items?: ReadonlyArray<BoardItem | null | undefined> | null, path?: string }} o */
function sideMoveTarget(action, o) {
  const today = o.today;
  const nowMs = o.now instanceof Date ? o.now.getTime() : Date.now();
  if (action === 'now') {
    const pm = (o.items || []).filter((it) => it && it.plannedDay === today && it.plannedHalf === 'pm' && !it.ghost && !(o.path && it.path === o.path))
      .map((it) => Number(it.plannedOrder) || 0);
    return { day: today, half: 'pm', order: pm.length ? Math.min(...pm) - 1 : nowMs };
  }
  if (action === 'today') {
    const h = o.now instanceof Date ? o.now.getHours() : undefined;
    return { day: today, half: currentHalf(o.splitHour, h), order: nowMs };
  }
  if (action === 'tomorrow') return { day: addDays(today, 1), half: 'am', order: nowMs };
  if (action === 'next') return { day: sideNextMonday(today), half: 'am', order: nowMs };
  return null;
}

// "4h 10m of 6h". Pure.
/** @param {number} minutes @param {number} capacityMin */
function sideLoadText(minutes, capacityMin) {
  return capacityMin > 0 ? `${fmtDuration(minutes)} of ${fmtDuration(capacityMin)}` : fmtDuration(minutes);
}

// The Agenda's status line, without the Habits pill: "4h 10m of 6h · 3 of 8
// done", or "· 8 tasks" while none is done. Pure.
/** @param {{ count: number, done: number, minutes: number, capacityMin: number }} model */
function sideStatusText(model) {
  const n = model.count;
  const tasks = model.done ? `${model.done} of ${n} done` : `${n} task${n === 1 ? '' : 's'}`;
  return `${sideLoadText(model.minutes, model.capacityMin)} · ${tasks}`;
}

// The day as the side draws it. `o`: { items, day, today, now (Date),
// middayMin, routines (routine occurrences of the day), events (the day's
// calendar events, as icsEventsForWeek gives them), blocks (the day's Speedy
// blocks), capacityMin, habits ([{ checked }]), partOf(item) -> name|null,
// inNote(item) -> bool, skip(item) -> bool (a draft project's task) }. Pure.
/** @param {SideDayInput} o */
function sideDayModel(o) {
  const day = o.day;
  const today = o.today;
  const now = o.now instanceof Date ? o.now : new Date();
  const isToday = day === today;
  const middayMin = Number.isFinite(o.middayMin) ? o.middayMin : 12 * 60 + 30;
  const after = isToday && sideAfterMidday(now, middayMin);
  const skip = typeof o.skip === 'function' ? o.skip : () => false;
  const items = /** @type {BoardItem[]} */ ((o.items || []).filter((it) => it && it.ghost !== true && !skip(it)));
  const dayItems = items.filter((it) => it.plannedDay === day);
  const goals = weeklyGoalsIn(items, isoWeekOf(day), today);
  const highlight = highlightGoalOn(goals, day);
  // Speedies in a routine's block are said on the routine's line.
  const buckets = speedyBuckets(dayItems, day, o.blocks || []);
  /** @type {Set<string>} */
  const inRoutine = new Set();
  /** @type {Map<string, SpeedyCount>} */
  const speediesOf = new Map();
  for (const b of buckets.buckets) {
    if (b.block.kind !== 'routine') continue;
    const path = b.block.id.slice('routine:'.length);
    speediesOf.set(path, { count: b.items.length, open: b.open, minutes: b.minutes });
    for (const it of b.items) inRoutine.add(it.path);
  }
  const occs = /** @type {RoutineOccurrence[]} */ ((o.routines || []).filter((x) => x && x.routine));
  /** @param {RoutineOccurrence} occ @returns {SideRoutineEntry} */
  const routineEntry = (occ) => ({ kind: 'routine', occ, path: occ.routine.path, plannedOrder: occ.startMin, end: occ.routine.routineType === 'evening', speedies: speediesOf.get(occ.routine.path) || null });
  const evs = /** @type {CalendarEvent[]} */ ((o.events || []).filter((ev) => ev && ev.day === day && !ev.continues));
  const allDay = evs.filter((ev) => ev.allDay || !ev.half);
  /** @type {Record<'am' | 'pm', SideEntry[]>} */
  const halves = { am: [], pm: [] };
  for (const half of /** @type {const} */ (['am', 'pm'])) {
    const tasks = dayItems.filter((it) => (it.plannedHalf === 'pm' ? 'pm' : 'am') === half && !inRoutine.has(it.path) && !(highlight && it.path === highlight.path));
    // a timed event has its start (only an all-day card has none)
    const seq = laneSequence(/** @type {Array<CalendarEvent & { start: string }>} */ (evs.filter((ev) => !ev.allDay && ev.half === half)), tasks, occs.filter((x) => x.half === half && x.routine.routineType !== 'evening'))
      .map((e) => (e.kind === 'routine' ? routineEntry(e.occ) : e));
    halves[half] = goalsFirst(seq);
  }
  // The end-of-day routine is the afternoon's last line.
  for (const occ of occs.filter((x) => x.routine.routineType === 'evening')) halves.pm.push(routineEntry(occ));
  const amTasks = halves.am.filter((e) => e.kind === 'task');
  const notDone = after ? amTasks.filter((e) => !isDone(e.it)).map((e) => e.it) : [];
  const waiting = new Set(notDone.map((it) => it.path));
  const morning = halves.am.filter((e) => !(e.kind === 'task' && waiting.has(e.it.path)));
  const minutesOf = (/** @type {SideEntry[]} */ list) => list.reduce((n, e) => n + (e.kind === 'task' ? (durationMinutesOf(e.it.durationMinutes) || 0) : 0), 0);
  const leftOver = isToday
    ? leftOverItems(items, today).sort((a, b) => (weeklyGoalMissed(b, today) ? 1 : 0) - (weeklyGoalMissed(a, today) ? 1 : 0))
    : [];
  const due = isToday
    ? items.filter((it) => !isDone(it) && it.due && it.due <= today && (!it.plannedDay || it.plannedDay > today))
      .sort((a, b) => a.due.localeCompare(b.due) || String(a.title).localeCompare(String(b.title)))
    : [];
  const load = dayLoad(dayItems, day);
  const habits = o.habits || [];
  return {
    day, today, isToday, after, middayMin,
    highlight,
    goals: { count: goals.length, done: goals.filter((g) => isDone(g)).length, missed: goals.filter((g) => weeklyGoalMissed(g, today)).length, pips: weeklyGoalPips(goals) },
    minutes: load.minutes,
    capacityMin: Number(o.capacityMin) || 0,
    count: dayItems.length,
    done: dayItems.filter((it) => isDone(it)).length,
    habits: { total: habits.length, done: habits.filter((h) => h && h.checked).length },
    allDay,
    notDone,
    morning,
    morningTasks: amTasks.length,
    morningDone: amTasks.filter((e) => isDone(e.it)).length,
    morningMinutes: minutesOf(halves.am),
    afternoon: halves.pm,
    afternoonTasks: halves.pm.filter((e) => e.kind === 'task').length,
    afternoonMinutes: minutesOf(halves.pm),
    leftOver,
    leftOverMinutes: leftOver.reduce((n, it) => n + (durationMinutesOf(it.durationMinutes) || 0), 0),
    due,
    quiet: !dayItems.length && !evs.length && !occs.length,
    partOf: typeof o.partOf === 'function' ? o.partOf : () => null,
    inNote: typeof o.inNote === 'function' ? o.inNote : () => false,
  };
}

// What each of the Planner's sections says about itself, for the folded
// line and the part heads: { today, leftover, due, goals }. Pure.
/** @param {SideModel} model */
function sideSummaries(model) {
  /** @type {SideSummary[]} */
  const today = [];
  today.push(model.count
    ? { text: sideLoadText(model.minutes, model.capacityMin), role: 'load', priority: 1, icon: 'clock' }
    : { text: model.isToday ? 'Nothing planned today' : 'Nothing planned', role: 'load', priority: 1, icon: 'clock' });
  if (model.notDone.length) today.push({ text: `${model.notDone.length} not done this morning`, role: 'decision', priority: 10 });
  const hl = model.highlight;
  today.push({ text: hl ? (isDone(hl) ? 'Highlight done' : hl.title) : (model.isToday ? 'Choose today’s Highlight' : 'Choose a Highlight'), role: 'highlight', icon: 'star', quiet: !hl });
  /** @type {SideSummary[]} */
  const leftover = model.leftOver.length ? [{ text: `${model.leftOver.length} left over`, role: 'decision', priority: 20 }] : [];
  /** @type {SideSummary[]} */
  const due = model.due.length ? [{ text: `${model.due.length} due`, role: 'decision', priority: 30 }] : [];
  const g = model.goals;
  /** @type {SideSummary[]} */
  const goals = [{ text: g.count ? `${g.done} of ${g.count} Weekly Goals` : 'No Weekly Goals yet', role: 'count', priority: 40 }];
  return { today, leftover, due, goals };
}

/* ---- the plugin's half ---------------------------------------------------- */

// Added to IcorPlannerPlugin.prototype by src/main.js, once every module has run (1.24.1).
/** @satisfies {ThisType<import('../plugin.js').IcorPlannerPlugin>} */
const dailySidePluginHalf = {
  // onload (1.19.0, ICOR-71): the Context host (the Planner hosts it only
  // when ICOR Objects is off), the Planner's three Context parts, the fold
  // store, the Agenda's command and the clock. No daily side any more: the
  // Agenda tab draws the day, Context the Planner's lists.
  setupContext() {
    // ItemView and Scope too: the kit's Context host is an ItemView, its keys an Obsidian Scope.
    IcorKit.useObsidian({ Setting, Modal, setIcon, setTooltip, FuzzySuggestModal, Menu, Platform, Scope, ItemView });
    this._sideLoadStart = Date.now();
    this.selTask = null;
    this._foldStore = {
      get: (id) => (this.settings.dailySideFolds || {})[id],
      set: (id, rec) => {
        this.settings.dailySideFolds = Object.assign({}, this.settings.dailySideFolds || {}, { [id]: { open: !!rec.open, day: rec.day } });
        // Only written down: a fold redraws nothing else.
        void this.persistSettings();
      },
    };
    if (typeof IcorKit.contextHost === 'function') {
      try { IcorKit.contextHost(this); } catch (e) { console.error('ICOR Planner: the Context host could not start', e); }
    }
    const part = (/** @type {Parameters<typeof IcorKit.contextPart>[1]} */ spec) => (typeof IcorKit.contextPart === 'function' ? IcorKit.contextPart(this, spec) : { refresh() {}, show() {}, dispose() {} });
    const P = PLANNER_PARTS;
    this._ctx = {
      leftover: part({
        ...P.leftover, views: [...P.leftover.views],
        render: (el, ctx) => this.drawLeftoverPart(el, ctx),
        label2: () => 'Left over',
      }),
      task: part({
        ...P.task, views: [...P.task.views],
        // on a task page: always (the page is the subject); on the board: once a task is selected
        applies: (ctx) => (pageOf(ctx) ? true : !!this.selectedTask()),
        render: (el, ctx) => this.drawTaskPart(el, ctx),
        // the page's name in the bar (feedback, 8 Dec 2026: the header names the subject, not the part)
        label2: (ctx) => (pageOf(ctx) ? pageOf(ctx).partTitle() || 'Task' : 'Task'),
        title: (ctx) => (pageOf(ctx) ? pageOf(ctx).partTitle() : (this.selectedTask() || {}).title || ''),
      }),
      projects: part({
        ...P.projects, views: [...P.projects.views],
        render: (el, ctx) => (ctx && ctx.view instanceof PlannerProjectsView ? ctx.view.renderPart(el) : IcorKit.kitNote(el, 'Open the Projects view to see a project here.')),
        label2: () => 'Selected in Projects',
        title: (ctx) => (ctx && ctx.view instanceof PlannerProjectsView ? ctx.view.partTitle() : ''),
        keys: { k: () => this.projectsStep(-1), j: () => this.projectsStep(1) },
      }),
    };
    this.register(() => { this._ctx = null; });
    // "Agenda: go to" (decision 9): no default key; pressed in the Agenda, back to the main view.
    this.addCommand({ id: 'agenda-go', name: 'Agenda: go to', icon: AGENDA_ICON, callback: () => { void this.agendaGo(); } });
    // The minute the midday point passes (or the day changes), the Agenda draws again.
    this._sideKey = this.sideClockKey(new Date());
    this.registerInterval(window.setInterval(() => {
      const key = this.sideClockKey(new Date());
      if (key !== this._sideKey) { this._sideKey = key; this.refreshDailySide(); }
    }, 30000));
    // Still loading after 10 s: draw the "Couldn't load" line.
    window.setTimeout(() => { if (!this._sideReady) this.refreshDailySide(); }, SIDE_LOAD_TIMEOUT_MS + 50);
  },

  /** @param {Date} now */
  sideClockKey(now) {
    const today = localDayStr(now);
    return `${today}|${sideAfterMidday(now, sideMiddayMin(this.routinesFor(today), this.settings.middayPoint))}`;
  },

  // The Agenda's Today and the Planner's Context parts draw again (the model is read fresh).
  refreshDailySide() {
    this._sideModels = null;
    for (const l of this.app.workspace.getLeavesOfType(TRAY_VIEW_TYPE)) {
      if (l.view instanceof PlannerTrayView && (l.view.activeTab === 'today')) l.view.render();
    }
    this.refreshContextParts();
  },
  refreshContextParts() {
    if (!this._ctx) return;
    this._ctx.leftover.refresh();
    this._ctx.task.refresh();
  },
  // 1.26.0: a task page drew (or closed): the Task part draws again, once per frame (the kit gathers the requests).
  refreshPagePart() {
    if (this._ctx) this._ctx.task.refresh();
  },
  // 1.26.0: a task page opened (or another task opened in it) shows in Context: a click's way (decision 5), so the
  // shared setting "Open the sidebar when I select something" decides, and Context comes to the front of an open right
  // sidebar. A folded right sidebar stays folded (it was folded on purpose: the page's Details button opens it), a
  // phone opens nothing, and a page restored with the workspace opens nothing either.
  /** @param {PlannerTaskView} view */
  revealPagePart(view) {
    if (!this._ctx) return;
    const ws = this.app.workspace;
    window.setTimeout(() => {
      if (!this._ctx || !view.leaf || !view.contentEl || !view.contentEl.isConnected) return;
      const front = ws.activeLeaf === view.leaf || (typeof ws.getMostRecentLeaf === 'function' && ws.getMostRecentLeaf() === view.leaf);
      const open = pageRevealOpens({ layoutReady: !!ws.layoutReady, front, collapsed: !!(ws.rightSplit && ws.rightSplit.collapsed), mobile: !!Platform.isMobile });
      if (open) this._ctx.task.show({ open: true, title: view.partTitle() });
      else this._ctx.task.refresh();
    }, 0);
  },

  // The day's model, made once per draw and minute.
  /** @param {SideDrawCtx} ctx @returns {SideModel} */
  sideModel(ctx) {
    const now = ctx && ctx.now instanceof Date ? ctx.now : new Date();
    const key = `${ctx.path}|${ctx.date}|${sideMinutesOf(now)}`;
    if (!this._sideModels) this._sideModels = new Map();
    if (this._sideModels.has(key)) return this._sideModels.get(key);
    const model = this.sideModelFor(ctx.date, now, ctx.path);
    this._sideModels.set(key, model);
    return model;
  },

  /** @param {string} date @param {Date} now @param {string | null} notePath @returns {SideModel} */
  sideModelFor(date, now, notePath) {
    const today = localDayStr(now);
    const routines = this.routinesFor(date);
    const ctx = this.apiContext();
    const events = this.calendarDefs ? icsEventsForWeek(this.calendarDefs, mondayOf(date), this.splitHour()) : [];
    return sideDayModel({
      items: ctx.items, day: date, today, now,
      middayMin: sideMiddayMin(routines, this.settings.middayPoint),
      routines, events, blocks: this.speedyBlocksOn(date),
      capacityMin: Math.round(dayCapacityHoursOf(this.settings) * 60),
      habits: this.habitsFor(date, today),
      partOf: (it) => { const p = this.partOfItem(it); return p ? p.name : null; },
      inNote: (it) => !!notePath && this.taskMadeIn(it, notePath),
      skip: (it) => inDraftProject(ctx.linked.get(it.path), ctx.drafts),
    });
  },

  // A task made in a note: its `from` (ICOR Objects writes it on an object
  // made from a line) or its linked note is that note.
  /** @param {BoardItem} item @param {string} notePath */
  taskMadeIn(item, notePath) {
    const file = item.file || this.app.vault.getAbstractFileByPath(item.path);
    const fm = /** @type {Frontmatter} */ (file ? (this.app.metadataCache.getFileCache(/** @type {import('obsidian').TFile} */ (file)) || {}).frontmatter || {} : {});
    for (const raw of [fm.from, fm.linked_note]) {
      const target = wikilinkTarget(raw);
      if (target && this.resolveNotePath(target, item.path) === notePath) return true;
    }
    return false;
  },

  /** @param {keyof ReturnType<typeof sideSummaries>} which @param {SideDrawCtx} ctx @returns {SideSummary[]} */
  sideSummaryOf(which, ctx) {
    if (!this._sideReady) return [];
    return sideSummaries(this.sideModel(ctx))[which] || [];
  },

  // The view type of the tab in front in the main area ('' when none).
  mainViewType() {
    const ws = this.app.workspace;
    let leaf = null;
    try { leaf = typeof ws.getMostRecentLeaf === 'function' ? ws.getMostRecentLeaf(ws.rootSplit) : null; } catch { leaf = null; }
    return leaf && leaf.view && typeof leaf.view.getViewType === 'function' ? leaf.view.getViewType() : '';
  },
  // Whether a Planner view that shows Left over in Context is in front.
  // 1.20.0 (ICOR-71 leftover, ICOR-70): whether a Planner view that shows Left over in Context is open and in front of
  // its tab group in any window, the main one or a pop-out; the Agenda's Left over line and Due then stay out (rule 5).
  // The main window's view in front still counts first (a deferred leaf has no DOM yet).
  plannerInFront() {
    if (leftoverInContext(this.mainViewType())) return true;
    const leaves = [];
    for (const t of PLANNER_PARTS.leftover.views) for (const l of this.app.workspace.getLeavesOfType(t)) leaves.push(l);
    return leftoverShownIn(leaves);
  },

  // Open a segment of the Agenda ('today', 'sync', 'goals', 'habits'; the old 'agenda' is Today).
  /** @param {string} tab */
  async openTrayTab(tab) {
    const leaf = await this.openTray(true);
    const v = leaf && leaf.view;
    if (v instanceof PlannerTrayView) v.setTab(tab === 'agenda' ? 'today' : tab);
  },

  /* ---- the Agenda tab: go to it and back (decision 9) ---- */
  async agendaGo() {
    const ws = this.app.workspace;
    const doc = typeof activeDocument !== "undefined" ? activeDocument : document;
    const cur = this.app.workspace.getLeavesOfType(TRAY_VIEW_TYPE)[0];
    if (cur && cur.view instanceof PlannerTrayView && cur.view.root && cur.view.root.contains(doc.activeElement)) { this.agendaBack(); return; }
    this.rememberAgendaBack();
    if (ws.rightSplit && ws.rightSplit.collapsed && typeof ws.rightSplit.expand === 'function') ws.rightSplit.expand();
    const leaf = await this.openTray(true);
    if (!leaf) return;
    if (leaf.isDeferred && typeof leaf.loadIfDeferred === 'function') await leaf.loadIfDeferred();
    const view = leaf.view;
    if (!(view instanceof PlannerTrayView)) return;
    if (view.activeTab !== 'today') view.setTab('today');
    window.requestAnimationFrame(() => { const r = view.landingRow(); if (r) view.focusRow(r); });
  },
  // Remember where focus was in the main area, for Esc in the Agenda (decision 9).
  /** @param {HTMLElement | null} [fromEl] */
  rememberAgendaBack(fromEl) {
    const ws = this.app.workspace;
    const doc = typeof activeDocument !== 'undefined' ? activeDocument : document;
    let main = null;
    try { main = typeof ws.getMostRecentLeaf === 'function' ? ws.getMostRecentLeaf(ws.rootSplit) : null; } catch { main = null; }
    if (!main) { this._agendaBackTo = null; return; }
    const el = fromEl || /** @type {HTMLElement | null} */ (doc.activeElement);
    const inLeaf = !!el && !!(main.view && main.view.containerEl && main.view.containerEl.contains(el));
    this._agendaBackTo = { leaf: main, el: inLeaf ? el : null, cursor: main.view && /** @type {EditorView} */ (main.view).editor ? /** @type {EditorView & { editor: import('obsidian').Editor }} */ (main.view).editor.getCursor() : null };
  },
  // Esc in the Agenda: back to the main view where you were. The leaf is made active with focus, then the element
  // focus left from (if still there), else the editor at its cursor, else the view's selected or tab-stop item,
  // else its content (agendaBackTarget).
  agendaBack() {
    const b = this._agendaBackTo;
    this._agendaBackTo = null;
    this.focusBack(b, true);
  },
  // Back to what `b` remembered ({ leaf, el, cursor }); with `mainFallback`, else the main area's tab in front.
  /** @param {{ leaf?: WorkspaceLeaf | null, el?: HTMLElement | null, cursor?: EditorPosition | null } | null | undefined} b @param {boolean} mainFallback */
  focusBack(b, mainFallback) {
    const ws = this.app.workspace;
    /** @type {WorkspaceLeaf | null} */
    let leaf = b && b.leaf && b.leaf.view ? b.leaf : null;
    if (!leaf && mainFallback) { try { leaf = typeof ws.getMostRecentLeaf === 'function' ? ws.getMostRecentLeaf(ws.rootSplit) : null; } catch { leaf = null; } }
    if (!leaf) return;
    ws.setActiveLeaf(leaf, { focus: true });
    const land = () => {
      const t = agendaBackTarget(/** @type {EditorView} */ (leaf.view), b);
      if (!t) return;
      if (t.editor) { t.editor.focus(); if (t.cursor) t.editor.setCursor(t.cursor); return; }
      if (t.el && typeof t.el.focus === 'function') t.el.focus({ preventScroll: true });
    };
    land();
    // Obsidian may hand the focus to the leaf a moment later: land again once, if it went nowhere.
    const win = (leaf.view && leaf.view.containerEl && leaf.view.containerEl.ownerDocument && leaf.view.containerEl.ownerDocument.defaultView) || null;
    if (win && typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => { const d = win.document; if (!d.activeElement || d.activeElement === d.body) land(); });
    }
  },

  /* ---- the board: go to it and back (1.23.6, ICOR-79) ---- */
  // "Go to the board (and back)", like Context's ⌘⇧J and "Agenda: go to": from anywhere, the Planner's board in the
  // main area (opened or brought to front, as "Open weekly planner" does) with the keyboard on its card; where the
  // keyboard came from is remembered, and Esc on the board (or the command again) goes back there. No default key.
  async goToBoard() {
    const doc = typeof activeDocument !== 'undefined' ? activeDocument : document;
    if (this.boardLeafWithFocus(doc)) {
      if (this._boardBackTo) { this.boardBack(); return; }
      await this.openBoard();
      return;
    }
    // Remembered first, set after: opening the board makes other tabs active on the way (boardBackKept).
    const back = this.boardBackFrom(doc);
    await this.openBoard({ from: back ? back.leaf : null });
    if (back) this._boardBackTo = back;
  },
  // The board leaf (any window) that has the keyboard, or null. From the palette the keyboard is in the palette (or
  // nowhere) while the command runs: then the board counts when it is the active tab.
  /** @param {Document | null | undefined} doc @returns {WorkspaceLeaf | null} */
  boardLeafWithFocus(doc) {
    const el = doc && doc.activeElement;
    const boards = this.app.workspace.getLeavesOfType(BOARD_VIEW_TYPE);
    const inside = el ? boards.find((l) => l.view && l.view.containerEl && l.view.containerEl.contains(el)) : null;
    if (inside) return inside;
    const inLeaf = !!el && typeof el.closest === 'function' && !!el.closest('.workspace-leaf');
    const active = this.app.workspace.activeLeaf;
    return !inLeaf && active && boards.includes(active) ? active : null;
  },
  // Where the keyboard is now ({ leaf, el, cursor }): the leaf it is in, in any window or sidebar, else the active one.
  /** @param {Document | null | undefined} doc @returns {BackSpot | null} */
  boardBackFrom(doc) {
    const ws = this.app.workspace;
    const el = /** @type {HTMLElement | null | undefined} */ (doc && doc.activeElement);
    /** @type {WorkspaceLeaf | null} */
    let leaf = null;
    if (el && typeof ws.iterateAllLeaves === 'function') {
      // no value returned: a truthy one would stop the walk
      ws.iterateAllLeaves((l) => { if (!leaf && l.view && l.view.containerEl && l.view.containerEl.contains(el)) leaf = l; });
    }
    if (!leaf) leaf = ws.activeLeaf || null;
    const type = leaf && leaf.view && typeof leaf.view.getViewType === 'function' ? leaf.view.getViewType() : '';
    if (!leaf || type === BOARD_VIEW_TYPE) return null;
    const inLeaf = !!el && !!(leaf.view && leaf.view.containerEl && leaf.view.containerEl.contains(el));
    /** @type {EditorPosition | null} */
    let cursor = null;
    try { cursor = leaf.view && /** @type {EditorView} */ (leaf.view).editor ? /** @type {EditorView & { editor: import('obsidian').Editor }} */ (leaf.view).editor.getCursor() : null; } catch { cursor = null; }
    return { leaf, el: inLeaf ? el : null, cursor };
  },
  // Esc on the board: back where "Go to the board" came from, while that tab is still open.
  boardBack() {
    const b = this._boardBackTo;
    this._boardBackTo = null;
    if (!b || !b.leaf) return;
    const ws = this.app.workspace;
    if (b.leaf.id && typeof ws.getLeafById === 'function' && ws.getLeafById(b.leaf.id) !== b.leaf) return;
    this.focusBack(b, false);
  },
  // A tab made active: the way back is forgotten unless it is a board or a sidebar's (boardBackKept).
  /** @param {WorkspaceLeaf | null | undefined} leaf */
  boardBackOnLeafChange(leaf) {
    if (!this._boardBackTo || !leaf) return;
    const ws = this.app.workspace;
    const type = leaf.view && typeof leaf.view.getViewType === 'function' ? leaf.view.getViewType() : '';
    let root = null;
    try { root = typeof leaf.getRoot === 'function' ? leaf.getRoot() : null; } catch { root = null; }
    const inSidebar = !!root && (root === ws.leftSplit || root === ws.rightSplit);
    if (!boardBackKept(type, inSidebar)) this._boardBackTo = null;
  },

  // The Agenda's Today: the day (decision 7), then Due and the one Left over
  // line while no Planner board is in front (decision 8). `o`: { leftoverLine, due }.
  /** @param {HTMLElement} el @param {{ leftoverLine?: boolean, due?: boolean } | null | undefined} o */
  drawAgendaToday(el, o) {
    const now = new Date();
    if (!this._agendaHeld) this._agendaHeld = new Set();
    /** @type {SideDrawCtx} */
    const sctx = { path: null, date: localDayStr(now), now, held: this._agendaHeld };
    this.drawSideToday(el, sctx, this._foldStore);
    if (!this._sideReady) return;
    const m = this.sideModel(sctx);
    if (o && o.due) this.drawSideDue(el, sctx, this._foldStore);
    if (o && o.leftoverLine && m.leftOver.length) {
      const n = m.leftOver.length;
      const row = clickRow(IcorKit.kitRow, el, {
        id: 'leftover-line', kind: 'line', glyph: { icon: 'history' }, title: 'Left over',
        meta: 'plan them in the Planner', cls: 'iplan-ag-leftline',
        onOpen: () => { void this.openLeftoverInPlanner(); },
        hints: '↵:plan them;↑↓:move;esc:back',
        description: `${n} left over from earlier days. Opens the Planner's Today with Left over beside it`,
      });
      const t = row.querySelector('.ids-row__t');
      if (t && t.parentNode) { const c = row.ownerDocument.createElement('span'); c.className = 'ids-group__ct'; c.textContent = String(n); t.parentNode.appendChild(c); }
    }
  },

  // The Left over line's click: the Planner's Today, with Context on Left over.
  async openLeftoverInPlanner() {
    await this.openBoardOn('today', todayStr());
    window.setTimeout(() => { if (this._ctx) this._ctx.leftover.show({ open: true, title: 'Left over' }); }, 0);
  },

  /* ---- the Context parts ---- */

  // Left over, with Due (decision 8): the list moved out of Today's main
  // column. Each row carries Move; a row drags onto the week board.
  /** @param {HTMLElement} el @param {ContextCtx | null | undefined} ctx */
  drawLeftoverPart(el, ctx) {
    const now = ctx && ctx.now instanceof Date ? ctx.now : new Date();
    if (!this._agendaHeld) this._agendaHeld = new Set();
    /** @type {SideDrawCtx} */
    const sctx = { path: null, date: localDayStr(now), now, held: this._agendaHeld };
    if (!this._sideReady) { this.sideLoading(el, 'today'); return; }
    this.drawSideLeftover(el, sctx, this._foldStore);
    this.drawSideDue(el, sctx, this._foldStore);
    if (!el.querySelector('[role="treeitem"]')) { IcorKit.kitNote(el, 'Nothing left over from earlier days, and nothing due.'); return; }
    for (const row of /** @type {NodeListOf<HTMLElement>} */ (el.querySelectorAll('.ids-row[data-path]'))) {
      row.draggable = true;
      row.addEventListener('dragstart', (e) => {
        if (!e.dataTransfer) return;
        e.dataTransfer.setData('text/plain', row.getAttribute('data-path'));
        e.dataTransfer.effectAllowed = 'move';
      });
    }
  },

  /** @returns {BoardItem | null} */
  selectedTask() {
    if (!this.selTask) return null;
    const it = this.itemAt(this.selTask);
    return it && !it.ghost ? it : null;
  },

  // A selection on the board (decision 5): a click or Enter shows the task in
  // Context and may open the sidebar; an arrow only follows when Context is
  // showing; on a phone a tap opens the task's own page.
  /** @param {string | null | undefined} path @param {string} trigger */
  selectTask(path, trigger) {
    if (!path) return;
    const a = selectionAction({ trigger, mobile: !!Platform.isMobile });
    if (a.page) { this.openTask(path); return; }
    this.selTask = path;
    this.markSelectedCards();
    if (a.show && this._ctx) {
      const it = this.itemAt(path);
      this._ctx.task.show({ open: a.open, title: it ? it.title : '' });
    }
  },
  markSelectedCards() {
    for (const l of this.app.workspace.getLeavesOfType(BOARD_VIEW_TYPE)) {
      const v = l.view;
      if (!(v instanceof PlannerBoardView) || !v.contentEl) continue;
      for (const n of v.contentEl.querySelectorAll('.iplan-card[data-path], .iplan-today-row[data-path]')) {
        n.classList.toggle('is-selected', n.getAttribute('data-path') === this.selTask);
      }
    }
  },

  // Task (the spec's table): where it comes from, its title, Status, When,
  // Length, Part of, Weekly Goal (W), then Do: Mark done ⌘↵, Move M, Open ↵.
  /** @param {HTMLElement} el @param {ContextCtx} ctx */
  drawTaskPart(el, ctx) {
    const page = pageOf(ctx);
    if (page) { this.drawPagePart(el, page); return; }
    const item = this.selectedTask();
    if (!item) { IcorKit.kitNote(el, 'Select a task on the board, and it shows here.'); return; }
    this.drawTaskFields(el, item, { page: false });
  },

  // A task page's, a routine page's or a habit page's properties (1.26.0): what the page's column showed, in Context.
  /** @param {HTMLElement} el @param {PlannerTaskView} page */
  drawPagePart(el, page) {
    el.classList.add('iplan-cx', 'iplan-cx-page');
    const detail = page.detail;
    if (detail && Array.isArray(/** @type {Partial<PageProps>} */ (detail).partProps)) { this.drawPageProps(el, /** @type {PageProps} */ (detail)); return; }
    // a routine's or a habit's page still reading its note: its rows come with its first draw
    if (page.kind && page.kind !== 'planner-item') return;
    const file = page.path ? this.app.vault.getAbstractFileByPath(page.path) : null;
    const item = file instanceof TFile ? this.itemAt(page.path) : null;
    if (!item || item.ghost) { IcorKit.kitNote(el, 'This task is no longer here.'); return; }
    this.drawTaskFields(el, item, { page: true, detail });
  },

  // A routine's or a habit's page: its rows as Context properties; a row with a click keeps it (Pause, Resume).
  /** @param {HTMLElement} el @param {PageProps} detail */
  drawPageProps(el, detail) {
    if (detail.partGone) { IcorKit.kitNote(el, `This ${detail.partGone} is no longer here.`); return; }
    const doc = el.ownerDocument;
    const props = doc.createElement('div');
    props.className = 'ik-props iplan-cx-props';
    el.appendChild(props);
    for (const p of detail.partProps) {
      /** @type {HTMLElement | null} */
      let rowEl = null;
      const o = p.opts || {};
      rowEl = cxProp(props, {
        id: p.key, key: p.label, empty: !!o.empty, tone: o.tone,
        run: o.onClick ? () => o.onClick(rowEl) : null,
        hints: o.onClick ? `↵:${(o.actionWord || 'change').toLowerCase()};↑↓:move;esc:back` : undefined,
        draw: (v) => cxValue(v, p.text, { chips: o.chips }),
      });
    }
    if (detail.partMade) cxMade(el, detail.partMade);
  },

  // The task's fields (1.26.0: the task page's rows, the same words and the same actions as its column had), for a task
  // selected on the board (`o.page` false: where it is from, its title and its Status first) or a task page in front.
  /** @param {HTMLElement} el @param {BoardItem} item @param {{ page?: boolean, detail?: unknown } | null | undefined} o */
  drawTaskFields(el, item, o) {
    const page = !!(o && o.page);
    el.classList.add('iplan-cx');
    const doc = el.ownerDocument;
    /**
     * @template {keyof HTMLElementTagNameMap} K
     * @param {HTMLElement} parent @param {K} tag @param {string | null} [cls] @param {string | null} [text]
     * @returns {HTMLElementTagNameMap[K]}
     */
    const mk = (parent, tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; parent.appendChild(n); return n; };
    const path = item.path;
    /** @type {HTMLElement | null} */
    let rowEl = null;
    const near = () => (rowEl && rowEl.isConnected ? rowEl : el);
    const move = () => IcorKit.kitMenu(near(), this.sideMenuOf(item, 'today', near));
    const keys = {
      'mod+enter': () => this.sideToggleDone(item, near()),
      m: () => move(),
      w: () => this.starTask(path),
    };
    // on the board: where it is from and its title; a task page shows both itself (its crumb, its title), and its
    // name is Context's bar
    if (!page) {
      const top = mk(el, 'div', 'iplan-cx-top');
      const src = SOURCES[item.source];
      mk(top, 'span', 'iplan-cx-from', item.source === MANUAL_SOURCE || !src ? 'Your task' : `From ${src.label}`);
      const openBtn = mk(top, 'button', 'clickable-icon iplan-cx-icon');
      openBtn.type = 'button';
      openBtn.tabIndex = -1;
      openBtn.setAttribute('aria-label', 'Open the task note');
      setIcon(openBtn, 'file-text');
      openBtn.addEventListener('click', () => this.openTask(path));
      const title = cxTreeItem(mk(el, 'div', 'iplan-cx-title', item.title), { id: 'title', landing: true, keys: { ...keys, enter: () => this.openTask(path) }, hints: '↵:open;⌘↵:done;esc:back' });
      title.addEventListener('dblclick', () => this.openTask(path));
    }
    const props = mk(el, 'div', 'ik-props iplan-cx-props');
    if (!page) {
      const state = cxStateOf(taskStatusOf(item, typeof this.waitingForOf === 'function' ? this.waitingForOf(item) : null));
      cxProp(props, { id: 'status', key: 'Status', keys, draw: (v) => { const g = mk(v, 'span', `ids-st is-${state}`); IcorKit.kitStatus(g, state); mk(v, 'span', null, cxStateWord(state, item)); } });
    }
    const today = todayStr();
    // the vault's index only when a menu asks for it (a draw of the part never reads every task)
    const indexNow = () => buildItemIndex(plannerItems(this));
    const menuView = { get index() { return indexNow(); }, weekStart: item.plannedDay ? mondayOf(item.plannedDay) : mondayOf(today) };
    const align = typeof this.alignmentOfItem === 'function' ? this.alignmentOfItem(item) : null;
    for (const r of taskDetailRows(item, this.settings, today, align)) {
      // on the board the top line already says where the task is from
      if (!page && r.key === 'source') continue;
      /** @type {HTMLElement | null} */
      let propEl = null;
      // what the row links to (its goal; the project, habit or note it is linked to): an arrow for the mouse, O for the keys
      const linked = r.key === 'linked' && item.linkedNote ? () => {
        const f = linkedFileOf(this.app, item.linkedNoteTarget, item.path);
        if (f instanceof TFile) this.cxOpenPath(f.path);
        else new Notice(`No note named ${item.linkedNote} in this vault.`);
      } : null;
      const goal = r.open ? () => this.cxOpenPath(r.open) : null;
      const opens = linked || goal;
      const rowKeys = opens ? { ...keys, o: opens } : keys;
      propEl = cxProp(props, {
        id: r.key, key: r.label, keys: rowKeys, empty: !!r.empty, tone: r.tone,
        keyHint: r.key === 'week' ? WEEKLY_GOAL_KEY : undefined,
        run: r.action ? () => taskRowAct(this, r.action, item, propEl, menuView) : goal,
        hints: r.action && opens ? '↵:change;O:open;esc:back' : !r.action && opens ? '↵:open;↑↓:move;esc:back' : undefined,
        draw: (v) => {
          if (r.key === 'source' && showsSourceMark(item.source)) { const ic = mk(v, 'span', 'iplan-cx-picon'); ic.appendChild(sourceMarkEl(item.source)); }
          else if (r.key === 'linked' && item.linkedNote) { const ic = mk(v, 'span', 'iplan-cx-picon'); setIcon(ic, r.icon === 'folder' ? PROJECT_ICON_DEFAULT : r.icon); }
          cxValue(v, r.text, { chips: r.chips, sub: r.sub });
        },
      });
      if (opens) cxOpenButton(propEl, `Open ${r.text} (O)`, opens);
    }
    const file = this.app.vault.getAbstractFileByPath(item.path);
    const fm = /** @type {Frontmatter} */ (file instanceof TFile ? (this.app.metadataCache.getFileCache(file) || {}).frontmatter || {} : {});
    const made = String(fm.created_at || fm.created || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(made)) cxMade(el, `Added ${taskDayText(made, today).replace(/^(Today|Tomorrow|Yesterday)$/, (m) => m.toLowerCase())}`);
    mk(el, 'div', 'iplan-cx-label', 'Do');
    const mod = Platform.isMacOS ? '⌘↵' : 'Ctrl+↵';
    clickRow(IcorKit.kitRow, el, { id: 'do-done', kind: 'line', glyph: { icon: isDone(item) ? 'rotate-ccw' : 'check' }, title: isDone(item) ? 'Open again' : 'Mark done', meta: mod, keys, onOpen: () => this.sideToggleDone(item, near()), hints: '↵:run;↑↓:move;esc:back' });
    rowEl = clickRow(IcorKit.kitRow, el, { id: 'do-move', kind: 'line', glyph: { icon: 'calendar' }, title: 'Move to…', meta: 'M', keys, menu: () => this.sideMenuOf(item, 'today', near), onOpen: () => move(), hints: '↵:run;↑↓:move;esc:back' });
    // the task page's own tool, "Open as note": its plain note in a tab; on the board, the task's page
    const openIt = page ? () => this.openTaskNote(path) : () => this.openTask(path);
    clickRow(IcorKit.kitRow, el, { id: 'do-open', kind: 'line', glyph: { icon: 'file-text' }, title: page ? 'Open as note' : 'Open the task note', meta: '↵', keys, onOpen: openIt, hints: '↵:run;↑↓:move;esc:back' });
  },

  // A note from Context, in a tab of its own (the goal of a task, its project or habit), the way the task page opened it.
  /** @param {string} path */
  cxOpenPath(path) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) void this.app.workspace.getLeaf('tab').openFile(f);
  },

  // K and J in the Projects part: the most recent Projects view moves its selection.
  /** @param {number} d */
  projectsStep(d) {
    const v = this._projectsView;
    if (v instanceof PlannerProjectsView && v.contentEl && v.contentEl.isConnected) v.move(d, false);
  },

  /* ---- writes, each with Undo in the side's toast ---- */

  /** @param {BoardItem} item @param {string} action @param {HTMLElement} near */
  async sideMoveTo(item, action, near) {
    const today = todayStr();
    const target = sideMoveTarget(action, { today, now: new Date(), splitHour: this.splitHour(), items: this.allItems(), path: item.path });
    if (!target) return;
    const before = calendarPlanBefore(item);
    await this.assignItem(item.path, target.day, target.half, target.order);
    const said = action === 'now' ? 'Moved to the top of the afternoon.'
      : target.day === today ? 'Planned today.'
        : action === 'tomorrow' ? `Planned tomorrow, ${sideShortDay(target.day)}.`
          : `Planned next week, ${sideShortDay(target.day)}.`;
    IcorKit.sideToast(near, said, () => this.sideRestorePlan(item.path, before));
  },

  /** @param {string} path @param {PlanBefore} before */
  async sideRestorePlan(path, before) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      fm.planned_day = before.planned_day;
      fm.planned_half = before.planned_half;
      fm.planned_order = before.planned_order;
      if (before.planned_after) fm.planned_after = before.planned_after; else delete fm.planned_after;
    });
  },

  /** @param {BoardItem} item @param {HTMLElement} near */
  async sideToggleDone(item, near) {
    const was = isDone(item);
    const changed = await this.toggleDoneLocal(item.path);
    if (changed === false) return;
    IcorKit.sideToast(near, was ? `Open again: ${item.title}` : `Done: ${item.title}`, () => this.toggleDoneLocal(item.path));
  },

  // Drop an own task (asks once: the second Drop within 5 s drops it; Undo
  // puts the note back as it was).
  /** @param {BoardItem | null | undefined} item @param {HTMLElement} near */
  async sideDrop(item, near) {
    if (!item || item.source !== MANUAL_SOURCE) return;
    const armed = this._sideDropArmed;
    if (!armed || armed.path !== item.path || Date.now() - armed.at > 5000) {
      this._sideDropArmed = { path: item.path, at: Date.now() };
      IcorKit.sideToast(near, `Drop “${item.title}”? Press D again to drop it.`);
      return;
    }
    this._sideDropArmed = null;
    const file = this.app.vault.getAbstractFileByPath(item.path);
    if (!(file instanceof TFile)) return;
    const text = await this.app.vault.read(file);
    if (typeof this.app.fileManager.trashFile === 'function') await this.app.fileManager.trashFile(file);
    else await this.app.vault.trash(file, true);
    IcorKit.sideToast(near, `Dropped: ${item.title}`, async () => {
      if (!this.app.vault.getAbstractFileByPath(item.path)) await this.app.vault.create(item.path, text);
    });
  },

  /** @param {BoardItem[]} items @param {HTMLElement} near */
  async sideAllToToday(items, near) {
    const befores = items.map((it) => /** @type {[string, PlanBefore]} */ ([it.path, calendarPlanBefore(it)]));
    await this.planAllToday(items);
    IcorKit.sideToast(near, `${items.length === 1 ? '1 task' : `${items.length} tasks`} planned today.`, async () => {
      for (const [path, b] of befores) await this.sideRestorePlan(path, b);
    });
  },

  // The Move menu of a task row. `mode`: 'morning' (Not done this morning:
  // Do now first), 'today' (left over, due, another day's row: Today first),
  // 'plain' (today's own rows).
  /** @param {BoardItem} item @param {string} mode @param {() => HTMLElement} near @returns {{ title: string, items: SideMenuItem[] }} */
  sideMenuOf(item, mode, near) {
    const today = todayStr();
    /** @type {SideMenuItem[]} */
    const items = [];
    if (mode === 'morning') items.push({ label: 'Do now', hint: 'top of the afternoon', key: 'a', icon: 'sun', run: () => this.sideMoveTo(item, 'now', near()) });
    else if (mode === 'today') items.push({ label: 'Today', hint: sideShortDay(today), key: 'a', icon: 'calendar-check', run: () => this.sideMoveTo(item, 'today', near()) });
    items.push({ label: 'Tomorrow', hint: sideShortDay(addDays(today, 1)), key: 't', icon: 'arrow-right', run: () => this.sideMoveTo(item, 'tomorrow', near()) });
    items.push({ label: 'Next week', hint: sideShortDay(sideNextMonday(today)), key: 'n', icon: 'calendar', run: () => this.sideMoveTo(item, 'next', near()) });
    items.push({ label: 'Pick a day…', key: 'm', icon: 'calendar-search', run: () => new PlanDayModal(this.app, this, item.path).open() });
    items.push({ sep: true });
    items.push({ label: isDone(item) ? 'Open again' : 'Mark done', key: 'mod+enter', icon: 'check', run: () => this.sideToggleDone(item, near()) });
    if (item.source === MANUAL_SOURCE) items.push({ label: 'Drop', key: 'd', icon: 'trash-2', run: () => this.sideDrop(item, near()) });
    else if (item.url) items.push({ label: `Open in ${(SOURCES[item.source] || {}).label || item.source}`, icon: 'external-link', run: () => window.open(item.url) });
    return { title: `Move “${item.title}”`, items };
  },

  /** @param {BoardItem} item @param {string} mode @param {() => HTMLElement} near */
  sideKeysOf(item, mode, near) {
    /** @type {Record<string, () => unknown>} */
    const keys = {
      t: () => this.sideMoveTo(item, 'tomorrow', near()),
      n: () => this.sideMoveTo(item, 'next', near()),
      m: () => new PlanDayModal(this.app, this, item.path).open(),
      'mod+enter': () => this.sideToggleDone(item, near()),
    };
    if (mode === 'morning') keys.a = () => this.sideMoveTo(item, 'now', near());
    else if (mode === 'today') keys.a = () => this.sideMoveTo(item, 'today', near());
    if (item.source === MANUAL_SOURCE) keys.d = () => this.sideDrop(item, near());
    return keys;
  },

  /* ---- drawing ---- */

  // One task row. `o`: { mode, decision (Move ▾ always shown), sub (the
  // subline instead of the part), subIcon, ctx, model }.
  /** @param {HTMLElement} parent @param {BoardItem} item @param {{ mode: string, model: SideModel, decision?: boolean, sub?: string, subIcon?: string, ctx?: SideDrawCtx, hints?: string }} o */
  sideTaskRow(parent, item, o) {
    const m = o.model;
    /** @type {HTMLElement | null} */
    let row = null;
    const near = () => row || parent;
    const speedy = item.kind === 'speedy';
    const mins = durationMinutesOf(item.durationMinutes);
    const inNote = m.inNote(item);
    let sub = o.sub;
    let subIcon = o.subIcon;
    if (sub == null) {
      if (inNote) { sub = 'In your note'; subIcon = 'pencil'; } else sub = m.partOf(item) || 'Operations';
      // A decision row has its button where the time was: the time goes in the subline.
      if (o.decision && mins) sub = `${sub} · ${fmtDuration(mins)}`;
      // 1.17.1 (final pass): a Speedy keeps its ⚡ in a decision row too ("Not done this morning"), in the subline
      // beside its time, where the meta was.
      if (o.decision && speedy) subIcon = 'zap';
    }
    const menu = () => this.sideMenuOf(item, o.mode, near);
    row = clickRow(IcorKit.sideRow, parent, {
      id: `task:${item.path}`,
      title: item.title,
      sub, subIcon,
      kind: 'task',
      done: isDone(item),
      decision: !!o.decision,
      meta: !o.decision && mins ? fmtDuration(mins) : undefined,
      metaIcon: !o.decision && speedy ? 'zap' : undefined,
      action: o.decision ? 'Move' : undefined,
      menu,
      hover: o.decision ? undefined : [
        { icon: 'calendar', label: 'Move to…', run: () => IcorKit.sideMenu(row, menu()) },
        { icon: 'more-horizontal', label: 'More', run: () => IcorKit.sideMenu(row, menu()) },
      ],
      keys: this.sideKeysOf(item, o.mode, near),
      hints: o.hints,
      path: item.path,
      onOpen: () => this.openTask(item.path),
      onGlyph: () => this.sideToggleDone(item, near()),
      description: [isDone(item) ? 'Done' : 'Open', sub, mins ? fmtDurationWords(mins) : ''].filter(Boolean).join(', '),
    });
    return row;
  },

  /** @param {HTMLElement} parent @param {CalendarEvent} ev @param {Date} now */
  sideEventRow(parent, ev, now) {
    const past = ev.end ? new Date(ev.end).getTime() < now.getTime() : false;
    return clickRow(IcorKit.sideRow, parent, {
      id: `event:${ev.uid || ev.title}:${ev.start}`,
      title: ev.title || 'Event',
      time: fmtTimeHM(ev.start),
      kind: 'event', glyph: 'none', past,
      meta: ev.feedName || undefined,
      onOpen: () => new EventDetailModal(this.app, ev, calendarFeedFor(this.withSecrets(), ev), this.manifest.id).open(),
      description: `Event${ev.feedName ? `, ${ev.feedName}` : ''}`,
    });
  },

  /** @param {HTMLElement} parent @param {SideRoutineEntry} entry @param {string} date */
  sideRoutineRow(parent, entry, date) {
    const occ = entry.occ;
    const st = routineCardState(occ);
    const sp = entry.speedies;
    const tomorrow = () => this.openBoardOn('day', addDays(date, 1));
    const row = clickRow(IcorKit.sideRow, parent, {
      id: `routine:${occ.routine.path}`,
      title: occ.routine.name,
      time: fmtMin(occ.startMin),
      kind: 'routine', glyph: 'none', done: st.done, past: st.ghost,
      meta: !entry.end && sp && sp.count ? (sp.open < sp.count ? `${sp.count - sp.open} of ${sp.count}` : String(sp.count)) : undefined,
      metaIcon: !entry.end && sp && sp.count ? 'zap' : undefined,
      menu: entry.end ? () => ({ items: [{ label: 'Plan tomorrow', key: 't', icon: 'calendar-plus', run: tomorrow }] }) : undefined,
      keys: entry.end ? { t: tomorrow } : undefined,
      onOpen: () => this.app.workspace.openLinkText(occ.routine.path, '', false),
      description: `${capitalize(occ.routine.routineType)} routine, ${occ.done} of ${occ.total} steps${sp && sp.count ? `, ${sp.count} Speedies` : ''}`,
    });
    if (entry.end) {
      const b = row.ownerDocument.createElement('button');
      b.type = 'button';
      b.className = 'ids-link iplan-ds-plan';
      b.tabIndex = -1;
      b.textContent = 'Plan tomorrow';
      b.addEventListener('click', (e) => { e.stopPropagation(); void tomorrow(); });
      row.appendChild(b);
    }
    return row;
  },

  /** @param {HTMLElement} parent @param {SideEntry[]} entries @param {SideModel} model @param {SideDrawCtx} ctx */
  sideEntries(parent, entries, model, ctx) {
    for (const e of entries) {
      if (e.kind === 'task') this.sideTaskRow(parent, e.it, { mode: model.isToday ? 'plain' : 'today', model, ctx });
      else if (e.kind === 'event') this.sideEventRow(parent, e.ev, ctx.now);
      else if (e.kind === 'routine') this.sideRoutineRow(parent, e, model.day);
    }
  },

  // The skeleton while the Planner reads its notes; after 10 s, the line that says so.
  /** @param {HTMLElement} el @param {string} what */
  sideLoading(el, what) {
    if (Date.now() - (this._sideLoadStart || Date.now()) < SIDE_LOAD_TIMEOUT_MS) {
      if (what === 'today') IcorKit.sideSkeleton(el, { card: true, rows: 4 });
      return;
    }
    if (what !== 'today') return;
    IcorKit.sideNote(el, (n) => {
      n.classList.add('iplan-ds-error');
      n.appendChild(n.ownerDocument.createTextNode('Couldn’t load the agenda · '));
      const b = n.ownerDocument.createElement('button');
      b.type = 'button';
      b.className = 'ids-link';
      b.textContent = 'Try again';
      b.addEventListener('click', () => { this._sideLoadStart = Date.now(); void Promise.all([this.refreshRoutines(), this.refreshHabits()]).then(() => { this._sideReady = true; this.refreshDailySide(); }); this.refreshDailySide(); });
      n.appendChild(b);
    });
  },

  /** @param {HTMLElement} el @param {SideDrawCtx} ctx @param {SideFoldStore | undefined} store */
  drawSideToday(el, ctx, store) {
    if (!this._sideReady) { this.sideLoading(el, 'today'); return; }
    const m = this.sideModel(ctx);
    const doc = el.ownerDocument;
    // The status line under the Agenda head.
    const status = doc.createElement('div');
    status.className = 'iplan-ds-status';
    const b = doc.createElement('b');
    b.textContent = sideLoadText(m.minutes, m.capacityMin);
    status.appendChild(b);
    status.appendChild(doc.createTextNode(sideStatusText(m).slice(b.textContent.length)));
    if (m.habits.total) {
      status.appendChild(doc.createTextNode(' · '));
      const h = doc.createElement('button');
      h.type = 'button';
      h.className = 'ids-link iplan-ds-habits';
      h.tabIndex = -1;
      h.textContent = `Habits ${m.habits.done} of ${m.habits.total}`;
      h.setAttribute('aria-label', `Habits, ${m.habits.done} of ${m.habits.total} done: open the Habits tab`);
      h.addEventListener('click', () => { void this.openTrayTab('habits'); });
      status.appendChild(h);
    }
    el.appendChild(status);
    this.drawSideHighlight(el, m, ctx);
    if (m.quiet) {
      IcorKit.sideNote(el, m.isToday ? 'Nothing is planned for today yet.' : 'Nothing is planned for this day.');
      clickRow(IcorKit.sideRow, el, { id: 'plan-day', title: m.isToday ? 'Plan today in the Planner' : 'Plan this day in the Planner', kind: 'add', glyph: { icon: 'calendar' }, onOpen: () => this.openBoardOn('day', m.day) });
      return;
    }
    const folds = sideFoldDefaults(m.isToday, m.after);
    if (m.notDone.length) {
      const g = IcorKit.sideGroup(el, { id: 'agenda-notdone', title: 'Not done this morning', icon: 'clock', count: m.notDone.length, store, ctx });
      for (const it of m.notDone) this.sideTaskRow(g.rows, it, { mode: 'morning', decision: true, model: m, ctx });
    }
    if (m.morning.length) {
      const waiting = m.notDone.length;
      const g = IcorKit.sideGroup(el, {
        id: 'agenda-morning', title: 'Morning',
        count: m.after ? undefined : (m.morningTasks || undefined),
        end: !m.after && m.morningMinutes ? fmtDuration(m.morningMinutes) : undefined,
        foldedNote: m.after ? `${m.morningDone} done${waiting ? ` · ${waiting} waiting above` : ''}` : undefined,
        open: () => folds.morning, store, ctx,
      });
      this.sideEntries(g.rows, m.morning, m, ctx);
    }
    if (m.afternoon.length) {
      const g = IcorKit.sideGroup(el, {
        id: 'agenda-afternoon', title: 'Afternoon',
        count: m.afternoonTasks || undefined,
        end: m.afternoonMinutes ? fmtDuration(m.afternoonMinutes) : undefined,
        open: () => folds.afternoon, store, ctx,
      });
      this.sideEntries(g.rows, m.afternoon, m, ctx);
    }
  },

  // The Highlight card: the one gold thing in the side. None yet: a dashed
  // line that opens the Highlight picker.
  /** @param {HTMLElement} el @param {SideModel} m @param {SideDrawCtx} ctx */
  drawSideHighlight(el, m, ctx) {
    const hl = m.highlight;
    if (!hl) {
      const r = clickRow(IcorKit.sideRow, el, {
        id: 'highlight', kind: 'highlight', highlight: true, glyph: { icon: 'star' },
        // 1.17.1 (final pass): the page already names its day, and Focus's own Weekly Goals row says the count right
        // below (one fact once); "for Friday" and "11 Weekly Goals" were cut off in the 288 px column.
        title: m.isToday ? 'Choose today’s Highlight' : 'Choose a Highlight',
        // 1.19.0: the Agenda's own slot says how many to choose from (the quiet day's "Choose today's Highlight · 3 Weekly Goals").
        meta: m.goals.count ? `${m.goals.count} Weekly Goal${m.goals.count === 1 ? '' : 's'}` : undefined,
        onOpen: () => this.promptHighlight(m.day),
        description: 'Opens the Highlight picker',
      });
      r.classList.add('iplan-ds-choose');
      return r;
    }
    const done = isDone(hl);
    const mins = durationMinutesOf(hl.durationMinutes);
    const part = m.partOf(hl);
    /** @type {HTMLElement | null} */
    let row = null;
    const near = () => row || el;
    const menu = () => this.sideMenuOf(hl, m.isToday ? 'plain' : 'today', near);
    row = clickRow(IcorKit.sideRow, el, {
      id: 'highlight', kind: 'highlight', highlight: true, done,
      glyph: done ? 'done' : 'open',
      title: hl.title,
      sub: (s) => {
        const lab = s.ownerDocument.createElement('span');
        lab.className = 'iplan-ds-hl__label';
        const star = s.ownerDocument.createElement('span');
        star.className = 'iplan-ds-hl__star';
        setIcon(star, 'star');
        lab.appendChild(star);
        lab.appendChild(s.ownerDocument.createTextNode(done ? 'Highlight · done' : 'Highlight'));
        s.appendChild(lab);
        const rest = [part, mins ? fmtDuration(mins) : ''].filter(Boolean).join(' · ');
        if (rest) s.appendChild(s.ownerDocument.createTextNode(` · ${rest}`));
      },
      menu,
      keys: this.sideKeysOf(hl, m.isToday ? 'plain' : 'today', near),
      path: hl.path,
      onOpen: () => this.openTask(hl.path),
      onGlyph: () => this.sideToggleDone(hl, near()),
      description: `Highlight${done ? ', done' : ''}${part ? `, ${part}` : ''}`,
    });
    row.classList.add('iplan-ds-hl');
    return row;
  },

  /** @param {HTMLElement} el @param {SideDrawCtx} ctx @param {SideFoldStore | undefined} store */
  drawSideLeftover(el, ctx, store) {
    if (!this._sideReady) { this.sideLoading(el, 'leftover'); return; }
    const m = this.sideModel(ctx);
    if (!m.leftOver.length) return;
    const today = m.today;
    const n = m.leftOver.length;
    const g = IcorKit.sideGroup(el, {
      id: 'agenda-leftover', title: 'Left over', count: n,
      action: { label: m.leftOverMinutes ? `All to today · +${fmtDuration(m.leftOverMinutes)}` : 'All to today', run: () => this.sideAllToToday(m.leftOver, el.isConnected ? el : this.app.workspace.containerEl) },
      dock: `${n} left over`, store, ctx,
    });
    // a long list stays calm: the first five, then one row that shows the rest (until the day changes)
    const all = this._sideLeftAll === today;
    const shown = all ? m.leftOver : m.leftOver.slice(0, SIDE_LEFTOVER_SHOWN);
    for (const it of shown) {
      const mins = durationMinutesOf(it.durationMinutes);
      const day = WEEKDAY_SHORT[dayIndexOf(it.plannedDay)];
      const part = m.partOf(it) || 'Operations';
      const missed = weeklyGoalMissed(it, today);
      const sub = missed ? `Weekly Goal · ${day} · ${part}` : `${day} · ${part}${mins ? ` · ${fmtDuration(mins)}` : ''}`;
      this.sideTaskRow(g.rows, it, { mode: 'today', decision: true, sub, subIcon: missed ? 'star' : undefined, model: m, ctx, hints: SIDE_DECISION_HINTS });
    }
    if (shown.length < n) {
      clickRow(IcorKit.sideRow, g.rows, {
        id: 'leftover-more', kind: 'more', glyph: { icon: 'chevron-down' }, title: `Show ${n - shown.length} more`,
        onOpen: () => { this._sideLeftAll = today; this.refreshDailySide(); },
        hints: '↵:show them;↑↓:move;esc:back',
      });
    }
  },

  /** @param {HTMLElement} el @param {SideDrawCtx} ctx @param {SideFoldStore | undefined} store */
  drawSideDue(el, ctx, store) {
    if (!this._sideReady) return;
    const m = this.sideModel(ctx);
    if (!m.due.length) return;
    const n = m.due.length;
    const g = IcorKit.sideGroup(el, { id: 'agenda-due', title: 'Due', count: n, end: 'planned later', dock: `${n} due`, store, ctx });
    for (const it of m.due) {
      const when = it.due === m.today ? 'Due today' : `Due ${sideShortDay(it.due)}`;
      const sub = `${when} · ${it.plannedDay ? `planned ${sideShortDay(it.plannedDay)}` : 'not planned'}`;
      this.sideTaskRow(g.rows, it, { mode: 'today', decision: true, sub, model: m, ctx, hints: SIDE_DECISION_HINTS });
    }
  },

  // api.day(date) (1.17.0, API "1.2"): one day as the side draws it.
  /** @param {import('../model/items.js').FmValue} date */
  apiDay(date) {
    const day = apiDayOf(date) || todayStr();
    const now = new Date();
    const m = this.sideModelFor(day, now, null);
    const ctx = this.apiContext();
    const task = (/** @type {BoardItem} */ it) => apiTaskOf(it, ctx.linked.get(it.path));
    const entry = (/** @type {SideEntry} */ e) => {
      if (e.kind === 'task') return { kind: 'task', task: task(e.it) };
      if (e.kind === 'event') return { kind: 'event', title: e.ev.title || '', start: e.ev.start, end: e.ev.end || null, calendar: e.ev.feedName || null };
      return {
        kind: 'routine', path: e.occ.routine.path, name: e.occ.routine.name, routineType: e.occ.routine.routineType,
        start: fmtMin(e.occ.startMin), end: fmtMin(e.occ.endMin), stepsDone: e.occ.done, steps: e.occ.total, skipped: !!e.occ.skipped,
        speedies: e.speedies ? { count: e.speedies.count, open: e.speedies.open, minutes: e.speedies.minutes } : null,
      };
    };
    return {
      date: day, isToday: m.isToday, afterMidday: m.after, middayPoint: fmtMin(m.middayMin),
      highlight: m.highlight ? apiWeeklyGoalOf(m.highlight, ctx.linked.get(m.highlight.path), this.isAlignedNote(ctx.linked.get(m.highlight.path))) : null,
      plannedMinutes: m.minutes, capacityMinutes: m.capacityMin, count: m.count, done: m.done,
      habits: m.habits, weeklyGoals: { count: m.goals.count, done: m.goals.done, missed: m.goals.missed, limit: WEEKLY_GOAL_LIMIT },
      allDay: m.allDay.map((ev) => ({ title: ev.title || '', start: ev.day, calendar: ev.feedName || null })),
      notDoneThisMorning: m.notDone.map(task),
      morning: m.morning.map(entry),
      afternoon: m.afternoon.map(entry),
      leftOver: m.leftOver.map(task),
      due: m.due.map(task),
    };
  },
};

export {
  SIDE_MIDDAY_DEFAULT, SIDE_DECISION_HINTS, SIDE_LOAD_TIMEOUT_MS, PLANNER_PARTS, leftoverInContext, leftoverShownIn, pageRevealOpens,
  agendaLeftoverLineShown, agendaDueInToday, selectionAction, agendaPlacement, agendaStep, agendaHintsFor,
  CONTEXT_SETTING_SUB, AGENDA_KEYS, cxStateOf, cxStateWord, agendaBackTarget, boardLandingEl, boardFocusAdrift,
  BOARD_MENU_GONE_MS, boardEscGoesBack, boardBackKept, BOARD_LAND_HOLD_MS, BOARD_LAND_TICK_MS, contextDetailsHint,
  cxTreeItem, clickRow, sideMiddayMin, sideAfterMidday, sideFoldDefaults, sideShortDay, sideNextMonday,
  sideMoveTarget, sideLoadText, sideStatusText, sideDayModel, sideSummaries, dailySidePluginHalf,
};
