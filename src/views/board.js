/* ICOR Planner: Board view: the weekly planner in the main pane. */
import * as IcorKit from '../icor-kit/index.ts';
import { ItemView, setIcon, Menu } from '../obsidian.js';
import { BOARD_VIEW_TYPE, TRAY_VIEW_TYPE } from '../constants.js';
import { SOURCES, SYNCED_SOURCES } from '../sources/registry.js';
import { typeColourOf } from '../core/structure.js';
import {
  todayStr, plannerTabTitle, boardStateAfterRollover, mondayOf, addDays, fmtDayNum, fmtTimeHM, laneSequence,
  goalsFirst,
} from '../util/dates.js';
import { todayLongText, fmtDayLabel, fmtOpenItems } from '../util/text.js';
import { icsEventsForWeek } from '../sources/ics.js';
import { isDone } from '../model/items.js';
import { fmtDuration, visibleWeekDays, dayCapacityHoursOf } from '../model/quick-add.js';
import { ghostItemsFor } from '../model/completion.js';
import { buildItemIndex } from '../model/subtasks.js';
import { isoWeekOf } from '../model/weeks.js';
import {
  markInkPlugin, showsSourceMark, taskStatusOf, markCheckState, statusGlyphEl, sourceMarkEl, wireEventChip,
  renderCard, cardMenuKey, renderHabitsBlock, cardPartLine, renderRoutineRow, showCardMenu, wireDropLane,
} from './cards.js';
import { AGENDA_ICON } from './agenda.js';
import {
  speedyBucketHead, speedyBuckets, speedyBatchTarget, todayTasks, todayStatusParts, todayGroups, todayRowMeta,
  overdueItems, overdueSplit, todayHighlightOf, showSpeedyBlockMenu,
} from './today.js';
import { PROJECT_TYPE } from '../projects/projects.js';
import {
  WEEKLY_GOAL_LIMIT, weeklyGoalsIn, BOARD_GAP_PX, boardColumnKinds, boardColumnTracks, boardDayIsQuiet,
  boardFocusDay, highlightGoalOn, weeklyGoalOverText,
} from '../projects/weekly-goals.js';
import { QuickAddModal } from './quick-add-modals.js';
import {
  calendarEventKey, anchoredLaneCell, calendarRangeStep, calendarStateOf, calendarLensStateOf, calendarLensSetState,
  calendarLensTakesRender, calendarLensOption, renderLensSwitch, calendarLensWire,
} from '../calendar/calendar-lens.js';
import {
  WEEKDAY_SHORT, WEEKDAY_LONG, dayIndexOf, isWeekendDay, halfWord, weeklyGoalStatusText, weeklyGoalPips,
  boardMoveTarget, rovingTabIndexes, boardLetterKey, dayLoadModel, weekStatusModel, focusMapApi, openFocusMap,
} from '../interface/parts.js';
import { helpButton, VIEW_HELP, fillStatus } from '../interface/draw.js';
import {
  boardLandingEl, boardFocusAdrift, BOARD_MENU_GONE_MS, boardEscGoesBack, BOARD_LAND_HOLD_MS, BOARD_LAND_TICK_MS,
  contextDetailsHint,
} from '../context/daily-side.js';
import { plannerItems } from '../model/vault-index.js';

/** @typedef {import('../plugin.js').IcorPlannerPlugin} IcorPlannerPlugin */
/** @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('../model/completion.js').BoardItem} BoardItem */
/** @typedef {import('../sources/ics.js').CalendarEvent} CalendarEvent */
/** @typedef {import('../model/routines.js').RoutineOccurrence} RoutineOccurrence */
/** @typedef {import('../model/habits.js').HabitOccurrence} HabitOccurrence */
/** @typedef {import('../model/weeks.js').WeekModel} WeekModel */
/** @typedef {import('../interface/draw.js').StatusPart} StatusPart */
/** @typedef {import('../icor-kit/index.ts').SegSpec} SegSpec */
/** @typedef {import('../icor-kit/index.ts').SegHandle} SegHandle */
/** @typedef {'week' | 'day' | 'today'} BoardMode What the board shows: the week's columns, one day, or the Today list. */
/** @typedef {'week' | 'day' | 'today' | 'projects'} PlannerPage One of the four Planner pages of the masthead. */
/** @typedef {import('../calendar/calendar-lens.js').LensSelection} BoardLensSel The card the lens switch keeps selected (the Calendar lens's fields on this view: src/types/plugin-fields-calendar-lens.d.ts). */
/** @typedef {[string, string | null, () => unknown]} EmptyAction An empty view's action: its words, its key (or none), what it does. */
/** @typedef {{ lunchEnabled?: boolean, lunchStart?: string, lunchEnd?: string, splitTime?: string }} NoonSettings The settings the lunch line reads. */

/* ========================================================================== *
 * Board view - the weekly planner in the main pane
 * ========================================================================== */

// The board's lunch line (0.22.0): the split time on a hairline, or the
// lunch band with its hours, as one element that spans every column. It is
// what a screen reader hears once, where the columns' own dividers are
// hidden from it as well as from sight.
/** @param {NoonSettings} settings @param {Document} [doc] @returns {HTMLDivElement} */
function noonLine(settings, doc) {
  const s = settings || {};
  const d = doc || document;
  const el = d.createElement('div');
  el.className = s.lunchEnabled ? 'iplan-noon is-lunch' : 'iplan-noon';
  el.setAttribute('role', 'separator');
  const label = d.createElement('span');
  label.className = 'iplan-split-time ik-chip';
  label.textContent = noonLineText(s);
  el.setAttribute('aria-label', s.lunchEnabled
    ? `Lunch, ${s.lunchStart || '12:30'} to ${s.lunchEnd || '13:30'}`
    : `Afternoon from ${s.splitTime || '13:00'}`);
  el.appendChild(label);
  return el;
}
/** @param {NoonSettings | null | undefined} s @returns {string} */
function noonLineText(s) {
  return s && s.lunchEnabled
    ? `${s.lunchStart || '12:30'} - ${s.lunchEnd || '13:30'} Lunch`
    : ((s && s.splitTime) || '13:00');
}

// The board's Add task key: a bare N, outside any field or open modal.
// The card path the board gives the focus back to after a repaint
// (1.2.0): the card that has it, or the card focused last when the focus
// fell to the page (a menu closed) within a few seconds. Null otherwise.
/**
 * @param {Element | null | undefined} active
 * @param {HTMLElement | null | undefined} rootEl
 * @param {{ path: string, at?: number } | null | undefined} kbCard
 * @param {number} now
 * @returns {string | null}
 */
function cardToRefocus(active, rootEl, kbCard, now) {
  // 1.12.0: the focus sits on a card's title button (or the card itself).
  const card = active && rootEl && rootEl.contains(active) && typeof active.closest === 'function' ? active.closest('.iplan-card[data-path]') : null;
  if (card) return card.getAttribute('data-path');
  const doc = rootEl && rootEl.ownerDocument;
  const idle = !active || (doc && (active === doc.body || active === doc.documentElement));
  if (idle && kbCard && kbCard.path && now - (kbCard.at || 0) < 10000) return kbCard.path;
  return null;
}

// 1.6.0: the Today list's own keys, with the same guards as N: a bare H sets
// the day's highlight, a bare S opens Do my Speedies. View keys like N (no
// Obsidian hotkey is set); they act only while the Today list is the active
// view.
const TODAY_VIEW_KEYS = Object.freeze({ h: 'highlight', s: 'speedies' });
/** @param {KeyboardEvent | null | undefined} e @returns {string | null} */
function boardTodayKey(e) {
  if (!e || e.defaultPrevented || e.isComposing || e.repeat) return null;
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const k = typeof e.key === 'string' ? e.key.toLowerCase() : '';
  if (!Object.prototype.hasOwnProperty.call(TODAY_VIEW_KEYS, k)) return null;
  const t = /** @type {HTMLElement | null} */ (e.target);
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return null;
  if (typeof document !== 'undefined' && document.querySelector && document.querySelector('.modal-container')) return null;
  return TODAY_VIEW_KEYS[/** @type {keyof typeof TODAY_VIEW_KEYS} */ (k)];
}

// 1.6.0: key hints as key caps, never prose: [[cap, words], ...]. 1.13.2
// (ICOR-33): drawn by the ICOR kit's quiet hints (IcorKit.keyHints): at most
// three small muted caps, right-aligned, in one place, no dots between.
const SPEEDY_BATCH_KEYS = Object.freeze([['space', 'tick and go on'], ['↑↓', 'move'], ['esc', 'leave']]);

// 1.6.0: the Today list's highlight slot, the day's one focus, on top. The
// highlight as the week note has it ({ text, done }); without one the slot
// asks for it. Its key is H either way.
// The Today list's Highlight slot (1.10.0): `goal` is the Weekly Goal
// planned today ({ title, done }), or null. Pure.
/** @param {{ title?: string, done?: boolean } | null | undefined} goal */
function todayHighlightSlot(goal) {
  const text = goal && typeof goal.title === 'string' ? goal.title.trim() : '';
  if (!text) return { empty: true, text: '', done: false, label: 'Set today’s Highlight', key: 'H' };
  return { empty: false, text, done: goal.done === true, label: 'Change', key: 'H' };
}

// One head for every Planner view (1.12.0): the tool row (Week | Day |
// Today | Projects, then on Week and Day Planner | Calendar, the day nav and
// Add task N), then the title row: the title, its "?", one status line of
// facts and an end slot. Under 420px (a sidebar, a phone) the title becomes
// the switch ("This week ▾") and the segs go; container queries decide.
const PLANNER_PAGES = Object.freeze([['Week', 'week'], ['Day', 'day'], ['Today', 'today'], ['Projects', 'projects']]);
// 1.20.0 (ICOR-70): every segmented control is the ICOR kit's one (kit 1.8.0): a flat soft fill on the chosen
// segment, 32 px (44 on touch), keys as quiet hints, roving focus and arrow keys. The iplan-seg and iplan-seg-btn
// classes stay for the Planner's own layout rules.
/** @param {HTMLElement} parent @param {SegSpec} spec @returns {SegHandle} */
function plannerSeg(parent, spec) {
  /** @param {HTMLElement} el */
  const mark = (el) => { for (const b of el.querySelectorAll('.ik-seg__opt')) b.classList.toggle('is-active', b.getAttribute('aria-selected') === 'true' || b.getAttribute('aria-checked') === 'true'); };
  const h = IcorKit.segmentedControl(parent, {
    ...spec, cls: `iplan-seg${spec.cls ? ` ${spec.cls}` : ''}`, options: spec.options.map((o) => ({ ...o, cls: `iplan-seg-btn${o.cls ? ` ${o.cls}` : ''}` })),
    onChange: (v, ev) => { mark(h.el); return spec.onChange(v, ev); },
  });
  mark(h.el);
  const set = h.set;
  h.set = (v) => { set(v); mark(h.el); };
  return h;
}
// The four pages as the kit's tablist; W, D, T and P are the Planner's own keys (hints only).
/** @param {HTMLElement} parent @param {PlannerPage} active @param {(page: PlannerPage) => unknown} onPage @returns {SegHandle} */
function plannerPagesSeg(parent, active, onPage) {
  return plannerSeg(parent, {
    // manual: an arrow moves the focus, Enter or Space opens the page (each page is a whole view to draw)
    id: 'iplan-pages', label: 'Planner views', cls: 'iplan-pages', value: active, manual: true,
    options: PLANNER_PAGES.map(([label, page]) => ({ value: page, label, key: label.charAt(0) })),
    onChange: (page) => onPage(/** @type {PlannerPage} */ (page)),
  });
}
/**
 * @typedef {object} MastheadSpec
 * @property {string} title
 * @property {string} [titleClass]
 * @property {PlannerPage} active
 * @property {(page: PlannerPage) => unknown} onPage
 * @property {{ current: string, onSwitch: () => unknown } | null} [lens] Planner | Calendar (calendarLensOption)
 * @property {string} [help]
 * @property {StatusPart[] | null} [status]
 * @property {Array<{ label: string, icon: string, run: () => unknown }> | null} [more]
 */
/** @param {HTMLElement} el @param {MastheadSpec} spec */
function renderPlannerMasthead(el, { title, titleClass, active, onPage, lens, help, status, more }) {
  const head = el.createDiv({ cls: 'iplan-masthead' });
  const bar = head.createDiv({ cls: 'iplan-toolbar' });
  plannerPagesSeg(bar, active, onPage);
  // 1.11.0: Planner | Calendar, beside the pages (renderLensSwitch).
  if (lens) renderLensSwitch(bar, lens);
  const tools = bar.createDiv({ cls: 'iplan-nav' });
  // Under 420px "Where the week went" moves here, into a ⋯.
  if (more && more.length) {
    const hm = bar.createEl('button', { cls: 'iplan-hmore ik-icon-btn', attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-label': 'More' } });
    setIcon(hm, 'more-horizontal');
    hm.addEventListener('click', () => {
      const m = new Menu();
      for (const x of more) m.addItem((mi) => mi.setTitle(x.label).setIcon(x.icon).onClick(x.run));
      const r = hm.getBoundingClientRect();
      m.showAtPosition({ x: r.left, y: r.bottom + 2 });
    });
  }
  const titleRow = head.createDiv({ cls: 'iplan-title-row' });
  const h1 = titleRow.createEl('h1', { cls: titleClass || 'iplan-title ik-title' });
  h1.createSpan({ cls: 'iplan-title-text', text: title });
  // The title as the switch (shown under 420px): the four views and the
  // two lenses.
  const sw = h1.createEl('button', { cls: 'iplan-vsw', attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-label': `${title}, switch the view` } });
  sw.createSpan({ text: title });
  setIcon(sw.createSpan({ cls: 'iplan-vsw-icon', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
  sw.addEventListener('click', () => {
    const m = new Menu();
    for (const [label, page] of PLANNER_PAGES) {
      m.addItem((mi) => { mi.setTitle(label).onClick(() => { if (page !== active) onPage(page); }); if (page === active && typeof mi.setChecked === 'function') mi.setChecked(true); });
    }
    if (lens) {
      m.addSeparator();
      for (const [label, value] of [['Planner', 'planner'], ['Calendar', 'calendar']]) {
        m.addItem((mi) => { mi.setTitle(label).onClick(() => { if (lens.current !== value) lens.onSwitch(); }); if (lens.current === value && typeof mi.setChecked === 'function') mi.setChecked(true); });
      }
    }
    const r = sw.getBoundingClientRect();
    m.showAtPosition({ x: r.left, y: r.bottom + 2 });
  });
  if (help) helpButton(h1, help, 'What this view is for');
  const statusEl = titleRow.createDiv({ cls: 'iplan-status' });
  if (status) fillStatus(statusEl, status);
  const end = titleRow.createDiv({ cls: 'iplan-head-end' });
  return { head, tools, titleRow, statusEl, end };
}

// 1.6.0: what a change event says (api.onChange, the workspace event
// icor-planner:changed). `paths` are the notes created, changed, renamed
// or deleted since the last event (a rename names both paths), sorted;
// `kinds` which kinds of Planner note they are (task, routine, habit,
// week), in that order. `kindOf(path)` answers a kind or null.
const PLANNER_CHANGE_KINDS = Object.freeze(['task', 'routine', 'habit', 'week']);
const PLANNER_CHANGE_EVENT = 'icor-planner:changed';
/** @param {Array<string | null | undefined> | null | undefined} paths @param {((path: string) => string | null) | null | undefined} kindOf */
function plannerChangeOf(paths, kindOf) {
  const list = [...new Set(/** @type {string[]} */ ((paths || []).filter((p) => typeof p === 'string' && p)))].sort();
  /** @type {Set<string>} */
  const kinds = new Set();
  for (const p of list) {
    const k = typeof kindOf === 'function' ? kindOf(p) : null;
    if (k && PLANNER_CHANGE_KINDS.includes(k)) kinds.add(k);
  }
  return { paths: list, kinds: PLANNER_CHANGE_KINDS.filter((k) => kinds.has(k)) };
}

// 1.6.2: tooltips that never cover what they name. Obsidian shows an
// element's aria-label as a tooltip below it, and pulls it back up onto the
// control when the window has no room below (a row at the foot of the Today
// list, a tray button). Two rules, applied after each paint:
//  - a container (a list, a group, a region: a block of Speedies, the
//    project pane) is named by a hidden label (aria-labelledby), so hovering
//    anything in it shows no tooltip for the whole group;
//  - a control keeps its aria-label and shows its tooltip above
//    (data-tooltip-position="top"), unless it already says where.
const TOOLTIP_CONTAINER_ROLES = Object.freeze(['list', 'listbox', 'group', 'tablist', 'radiogroup', 'grid', 'region', 'toolbar']);
let tooltipLabelSeq = 0;
/** @param {Element} node @returns {boolean} */
function isTooltipContainer(node) {
  const role = node.getAttribute('role');
  if (role) return TOOLTIP_CONTAINER_ROLES.includes(role);
  // a plain block with a name and nothing to press: a card, a pane
  return /^(DIV|SECTION)$/.test(node.tagName || '') && !node.hasAttribute('tabindex');
}
/** @param {Element | null | undefined} root @returns {number} */
function inkTooltips(root) {
  if (!root || typeof root.querySelectorAll !== 'function') return 0;
  let n = 0;
  for (const node of [root, ...root.querySelectorAll('[aria-label]')]) {
    if (!node.hasAttribute || !node.hasAttribute('aria-label')) continue;
    if (isTooltipContainer(node)) {
      const doc = node.ownerDocument;
      const label = doc.createElement('span');
      label.id = `iplan-label-${++tooltipLabelSeq}`;
      label.hidden = true;
      label.textContent = node.getAttribute('aria-label');
      node.insertBefore(label, node.firstChild);
      node.setAttribute('aria-labelledby', label.id);
      node.removeAttribute('aria-label');
    } else if (!node.hasAttribute('data-tooltip-position')) {
      node.setAttribute('data-tooltip-position', 'top');
    }
    n++;
  }
  return n;
}
// Every Planner page runs inkTooltips over what it painted: its render()
// is wrapped once, sync or async alike.
/**
 * @typedef {((this: unknown, ...args: never[]) => unknown) & { inkTooltips?: boolean }} PagePaint A page's render, marked
 *  once wrapped.
 * @typedef {{ then?: unknown } | null | undefined} PaintResult What a render returns: nothing, or a promise (an async one).
 */
/**
 * @template {{ render: PagePaint }} V
 * @param {{ prototype: V }} Cls
 * @param {(view: V) => Element | null | undefined} rootOf
 */
function withInkTooltips(Cls, rootOf) {
  const paint = Cls.prototype.render;
  if (typeof paint !== 'function' || paint.inkTooltips) return;
  /** @this {V} @param {...never} args */
  const wrapped = function (...args) {
    const out = /** @type {PaintResult} */ (paint.apply(this, args));
    const after = () => { try { inkTooltips(rootOf(this)); } catch (e) { void e; } };
    if (out && typeof out.then === 'function') return /** @type {Promise<unknown>} */ (out).then((v) => { after(); return v; });
    after();
    return out;
  };
  wrapped.inkTooltips = true;
  Cls.prototype.render = wrapped;
}

class PlannerBoardView extends ItemView {
  /**
   * @param {import('obsidian').WorkspaceLeaf} leaf
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.weekStart = mondayOf(todayStr());
    /** @type {BoardMode} */
    this.mode = 'week'; // 'week' | 'day'
    this.day = todayStr();
    /** @type {import('../model/subtasks.js').ItemIndex | null} */
    this.index = null;          // buildItemIndex, per render
    /** @type {Set<string>} */
    this.expanded = new Set();  // parent paths whose subtask list is open
    // 1.1.0: the week notes the board shows from (iso -> model or null),
    // read after each paint and painted again only when they changed.
    /** @type {Map<string, WeekModel | null>} */
    this.weekModels = new Map();
    this._weekSig = '';
    /** @type {string | null} */
    this.hlOpen = null;         // the day whose highlight field is open
    /** @type {string | null} */
    this.hlDraft = null;        // its text while typed
    this.hlFocus = false;
    this.prioAdding = false;    // the week strip's Add priority field
    this.prioDraft = '';
    this.prioFocus = false;
    // 1.12.0: view state of the new board.
    /** @type {boolean | null} */
    this.weekendOpen = null;    // null: open when the weekend has something on it
    /** @type {string | null} */
    this.narrowDay = null;      // 1.12.1: the day a pane under 700px shows
    /** @type {Set<string>} */
    this.openLanes = new Set(); // 'day|half' lanes showing all their cards
    /** @type {string | null} */
    this._rovePath = null;      // the card that holds the board's tab stop
    this.trayOpen = true;       // the docked tray (1200px and wider)
    this.trayPeek = false;      // the tray over the view (narrower)
    /** @type {null} */
    this.tray = null;
    /** @type {HTMLDivElement | null} */
    this.bodyEl = null;
    /** @type {HTMLDivElement | null} */
    this.trayDock = null;
  }

  getViewType() { return BOARD_VIEW_TYPE; }
  // 1.23.3 (validation week 2, m6): the tab says what it shows, as the switch names it: Week, Day or Today.
  getDisplayText() { return plannerTabTitle(BOARD_VIEW_TYPE, this.mode); }
  // The tab's title follows the page (a W, D or T, the switch, a command).
  syncTabTitle() {
    const t = this.getDisplayText();
    if (t === this._tabTitle) return;
    /** @type {string | undefined} */
    this._tabTitle = t;
    if (this.leaf && typeof /** @type {{ updateHeader?: () => void }} */ (this.leaf).updateHeader === 'function') { try { /** @type {{ updateHeader: () => void }} */ (this.leaf).updateHeader(); } catch (e) { void e; /* the title updates at the next layout */ } }
  }
  getIcon() { return 'calendar-range'; }

  async onOpen() {
    this.contentEl.addClass('iplan-root');
    markInkPlugin(this.contentEl, this.plugin.manifest.id);
    // 1.12.0: the tray lives inside the Planner's view, beside the board:
    // the view's content and the dock share one body.
    try {
      const body = this.containerEl.createDiv({ cls: 'iplan-body' });
      body.appendChild(this.contentEl);
      this.trayDock = body.createDiv({ cls: 'iplan-dock', attr: { role: 'complementary', 'aria-label': 'Planner tray' } });
      this.trayDock.hidden = true;
      const close = this.trayDock.createEl('button', { cls: 'iplan-dock-close', attr: { type: 'button', 'aria-label': 'Close the tray' } });
      setIcon(close, 'x');
      close.addEventListener('click', () => { this.trayPeek = false; this.mountTray(); });
      this.bodyEl = body;
      if (typeof this.addAction === 'function') {
        this.addAction(AGENDA_ICON, 'Show or hide the Agenda', () => this.toggleTray());
      }
      const RO = /** @type {{ ResizeObserver?: typeof ResizeObserver }} */ (this.containerEl.ownerDocument.defaultView || {}).ResizeObserver;
      if (RO) {
        /** @type {boolean | null} */
        let wide = null;
        const ro = new RO(() => {
          const w = body.clientWidth >= 1200;
          if (w !== wide) { wide = w; this.mountTray(); }
        });
        ro.observe(body);
        this.register(() => ro.disconnect());
      }
    } catch { this.bodyEl = null; this.trayDock = null; }
    // The view's own keys need the focus in it: a click on its ground
    // keeps them (1.12.0), and they never act while a field is typed in.
    this.contentEl.tabIndex = -1;
    this.registerDomEvent(this.containerEl, 'keydown', (e) => this.onBoardKey(e));
    // 1.23.6 (ICOR-79): when an Obsidian menu (any of the board's) went away, so the Esc that closed it stays the menu's.
    this.watchMenus();
    this.render();
    // The type colours of the Today list come from the vault's schema.
    void this.plugin.vaultSchema().then(() => { if (this.mode === 'today') this.render(); });
    // Minute tick keeps the now-rail honest.
    this.registerInterval(window.setInterval(() => this.updateNowRail(), 60000));
    // 1.11.0: V switches Planner and Calendar (calendarLensWire).
    calendarLensWire(this);
    if (this.plugin.anySourceConfigured() && !this.plugin.lastSyncAt && !this.plugin.syncing) {
      void this.plugin.syncNow(false);
    }
  }

  async onClose() { this.releaseBoardLanding(); this.contentEl.empty(); }

  // 1.23.6 (ICOR-79): the time an Obsidian menu (appended to the page's body) was last taken away, in _menuGoneAt.
  watchMenus() {
    const doc = this.containerEl.ownerDocument;
    const MO = doc && doc.defaultView && doc.defaultView.MutationObserver;
    if (!MO || !doc.body) return;
    const mo = new MO((recs) => {
      for (const r of recs) for (const n of r.removedNodes || []) if (/** @type {Element} */ (n).classList && /** @type {Element} */ (n).classList.contains('menu'))
        /** @type {number | undefined} */
        this._menuGoneAt = Date.now();
    });
    mo.observe(doc.body, { childList: true });
    this.register(() => mo.disconnect());
  }

  // 1.23.6 (ICOR-79): the keyboard onto the board's landing card (boardLandingEl), scrolled into view. True when it
  // landed.
  landOnBoard() {
    const el = /** @type {HTMLElement | null} */ (boardLandingEl(this.contentEl, { mode: this.mode, lens: this.lens, sel: this._lensSel }));
    if (!el || el.isConnected === false || typeof el.focus !== 'function') return false;
    el.focus({ preventScroll: true });
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return el.ownerDocument.activeElement === el;
  }
  // 1.23.6 (ICOR-79): after a command opened the board, the keyboard is held on its card for BOARD_LAND_HOLD_MS:
  // Obsidian can still move it (the closing palette hands it back to the note it was opened from, the tab made active
  // focuses the view's root, a draw for another mode replaces the card). While held, a lost keyboard
  // (boardFocusAdrift) lands again. A pointer press ends the hold; so does a key, after the keyboard is put back on
  // the card if it was lost, so the key (a Tab, an arrow, Esc) acts from the card.
  // `originEl`: the tab the command was run from, whose taking the keyboard back counts as lost too.
  /**
   * @typedef {object} BoardLandHold The keyboard held on the board's landing card for a while (holdBoardLanding).
   * @property {number} ticks
   * @property {number | null} timer
   * @property {number | null} armed
   * @property {Window} win
   * @property {Document} doc
   * @property {() => void} [onDown]
   * @property {() => void} [onKey]
   * @property {boolean} [listening]
   */
  /** @param {HTMLElement | null} [originEl] */
  holdBoardLanding(originEl) {
    this.releaseBoardLanding();
    const doc = this.containerEl.ownerDocument;
    const win = doc.defaultView || window;
    /** @type {BoardLandHold} */
    const hold = { ticks: Math.ceil(BOARD_LAND_HOLD_MS / BOARD_LAND_TICK_MS), timer: null, armed: null, win, doc };
    /** @type {BoardLandHold | null | undefined} */
    this._landHold = hold;
    const origin = originEl && !originEl.contains(this.containerEl) ? originEl : null;
    const adrift = () => boardFocusAdrift(doc.activeElement, this.containerEl, [this.containerEl, this.contentEl, this.bodyEl].filter(Boolean), origin);
    hold.onDown = () => this.releaseBoardLanding();
    hold.onKey = () => {
      if (this._landHold !== hold) return;
      if (adrift()) this.landOnBoard();
      this.releaseBoardLanding();
    };
    // Armed after the key that ran the command has gone by.
    hold.armed = win.setTimeout(() => {
      hold.armed = null;
      if (this._landHold !== hold) return;
      doc.addEventListener('pointerdown', hold.onDown, true);
      doc.addEventListener('keydown', hold.onKey, true);
      hold.listening = true;
    }, 0);
    const tick = () => {
      hold.timer = null;
      if (this._landHold !== hold) return;
      if (hold.ticks-- <= 0 || this.contentEl.isConnected === false) { this.releaseBoardLanding(); return; }
      if (adrift()) this.landOnBoard();
      hold.timer = win.setTimeout(tick, BOARD_LAND_TICK_MS);
    };
    tick();
  }
  releaseBoardLanding() {
    const hold = this._landHold;
    if (!hold) return;
    this._landHold = null;
    if (hold.timer) hold.win.clearTimeout(hold.timer);
    if (hold.armed) hold.win.clearTimeout(hold.armed);
    if (hold.listening) {
      hold.doc.removeEventListener('pointerdown', hold.onDown, true);
      hold.doc.removeEventListener('keydown', hold.onKey, true);
    }
  }

  getState() { return { weekStart: this.weekStart, mode: this.mode, day: this.day, trayOpen: this.trayOpen !== false, ...calendarLensStateOf(this) }; }
  /**
   * @param {{ trayOpen?: unknown, weekStart?: string, mode?: string, day?: string, lens?: string, calRange?: string, calStart?: string } | null | undefined} state
   * @param {import('obsidian').ViewStateResult} result
   */
  async setState(state, result) {
    if (state) {
      calendarLensSetState(this, state);
      if (typeof state.trayOpen === 'boolean') this.trayOpen = state.trayOpen;
      if (state.weekStart) this.weekStart = state.weekStart;
      if (state.mode === 'day' || state.mode === 'week' || state.mode === 'today') this.mode = state.mode;
      if (state.day) this.day = state.day;
      this.render();
    }
    return super.setState(state, result);
  }

  /* ---- the Today list (1.4.0) ---------------------------------------------- *
   * Calm rows like a task app's Today: the day's Tasks with their project and
   * time, the highlight badged on its row, then the Speedies in their
   * shallow-work blocks, and what is left over from earlier days. A time
   * card on top says the day's workload: deep and shallow, and how many
   * things against the 7 to 10 a day holds. The one focus is the list. */
  /** @param {HTMLElement} el @param {ReadonlyArray<BoardItem>} items @param {string} today */
  renderToday(el, items, today) {
    const plugin = this.plugin;
    // 1.18.0 (ICOR-59, 5 Dec: "the 'today' page layout is not correct"): the approved Day mockup's layout. One
    // centred column as wide as reads well: the day's load as a flat line (its words are the masthead's status, said
    // once), the Highlight, then Morning and Afternoon as group heads with dense rows, the Speedies, and Left over as
    // dense rows that each carry Move. No cards, no badge squares: a row is one line, its meta at the right.
    const wrap = el.createDiv({ cls: 'iplan-today' });
    const c = typeColourOf(plugin.schema(), PROJECT_TYPE);
    wrap.style.setProperty('--iplan-project-ink', c.colour);
    const hl = todayHighlightOf(items, today);
    const groups = todayGroups(items, today);
    // 1.23.0 (flow qualification F03-06; 5 Dec: overdue in warning red with the word): open work planned or due
    // before today, at the top of Today, where a member from Todoist looks first. Context still has Left over beside.
    const overdue = overdueItems(items, today);
    if (overdue.length) this.renderOverdueGroup(wrap, overdue, today);
    // 1.19.0 (ICOR-71): Left over is not in this column any more; it is the Planner's part in Context, beside.
    if (!groups.am.length && !groups.pm.length && !items.some((it) => it.plannedDay === today)) {
      this.renderEmpty(wrap, 'list-todo', 'Nothing on today', 'Plan a task for today, or pick this week’s Weekly Goals first.',
        [['Add task', 'N', () => new QuickAddModal(this.app, this.plugin).open()]]);
      return;
    }
    this.renderLoadLine(wrap, items, today, dayCapacityHoursOf(plugin.settings));
    // No Weekly Goal on today: a quiet dashed line opens the picker (G does too).
    if (!hl && !isWeekendDay(today)) {
      const b = wrap.createEl('button', { cls: 'iplan-choose-hl', attr: { type: 'button', 'aria-label': 'Choose today’s Highlight (G)', 'aria-keyshortcuts': 'G' } });
      setIcon(b.createSpan({ cls: 'iplan-choose-hl-star', attr: { 'aria-hidden': 'true' } }), 'star');
      b.createSpan({ cls: 'iplan-choose-hl-text', text: 'Choose today’s Highlight' });
      const n = weeklyGoalsIn(items, isoWeekOf(today), today).filter((g) => !isDone(g)).length;
      if (n) b.createSpan({ cls: 'iplan-choose-hl-from', text: `from ${n} Weekly Goal${n === 1 ? '' : 's'}` });
      b.addEventListener('click', () => plugin.promptHighlight(today));
    }

    /* ---- Morning and Afternoon ---- */
    for (const half of /** @type {Array<'am' | 'pm'>} */ (['am', 'pm'])) {
      const list = groups[half];
      const g = wrap.createDiv({ cls: `iplan-tgroup iplan-tgroup-${half}` });
      const key = `${today}|${half}`;
      if (!this.foldedHalves)
        /** @type {Set<string> | undefined} */
        this.foldedHalves = new Set();
      this.renderHalfHead(g, today, half, true, list.length, false);
      if (this.foldedHalves.has(key)) continue;
      if (list.length) {
        const body = g.createDiv({ cls: 'iplan-today-list', attr: { role: 'list', 'aria-label': half === 'pm' ? 'Afternoon' : 'Morning' } });
        for (const it of list) this.renderTodayRow(body, it, !!hl && hl.path === it.path);
      } else if (this.laneAddOpen !== key) {
        // The mockup's empty half: one quiet line with its Add on the right.
        const empty = g.createDiv({ cls: 'iplan-today-emptyline' });
        empty.createSpan({ cls: 'iplan-today-emptyline-text', text: `Nothing planned for the ${halfWord(half)}.` });
        const add = empty.createEl('button', { cls: 'iplan-today-emptyadd ik-btn ik-btn--sm ik-btn--ghost', attr: { type: 'button', 'aria-label': `Add a task to the ${halfWord(half)}` } });
        setIcon(add.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
        add.createSpan({ text: 'Add' });
        add.addEventListener('click', () => { this.laneAddOpen = key; this.laneAddFocus = true; this.render(); });
      }
      if (list.length || this.laneAddOpen === key) this.renderLaneAdd(g, today, half, false, true);
    }

    /* ---- the Speedies, in their blocks ---- */
    const blocks = plugin.speedyBlocksOn(today);
    const { buckets, loose } = speedyBuckets(items, today, blocks);
    const nowAt = new Date();
    const sTarget = speedyBatchTarget(buckets, loose, nowAt.getHours() * 60 + nowAt.getMinutes());
    const nSpeedy = loose.length + buckets.reduce((a, b) => a + b.items.length, 0);
    const sp = wrap.createDiv({ cls: 'iplan-tgroup iplan-today-speedies' });
    const sh = sp.createDiv({ cls: 'iplan-tgroup-head ik-group' });
    setIcon(sh.createSpan({ cls: 'iplan-tgroup-icon', attr: { 'aria-hidden': 'true' } }), 'zap');
    sh.createSpan({ cls: 'iplan-tgroup-name', text: 'Speedies' });
    sh.createSpan({ cls: 'ct', text: String(nSpeedy) });
    sh.createSpan({ cls: 'iplan-tgroup-hint', text: 'under 15 minutes, done together' });
    for (const b of buckets) {
      // 1.6.3 (R6): inside the Speedies a block called Speedies is named by its time ("16:30 block").
      const bh = speedyBucketHead(b.block, b.minutes);
      const g = sp.createDiv({ cls: 'iplan-today-bucket', attr: { role: 'list', 'aria-label': bh.label } });
      const gh = g.createDiv({ cls: 'iplan-today-bucket-head' });
      setIcon(gh.createSpan({ cls: 'iplan-today-bucket-icon', attr: { 'aria-hidden': 'true' } }), b.block.kind === 'routine' ? 'sunrise' : 'layers');
      gh.createSpan({ cls: 'iplan-today-bucket-name', text: bh.name });
      gh.createSpan({ cls: 'iplan-today-bucket-when', text: bh.when });
      if (b.minutes > b.block.minutes) gh.addClass('is-over');
      if (b.open) {
        // 1.6.0: one S on the page, on the block it means; S is in the tooltip and aria-keyshortcuts (1.13.2).
        const isS = !!sTarget && sTarget.id === b.block.id;
        const go = gh.createEl('button', { cls: 'iplan-today-do ik-btn ik-btn--sm ik-btn--ghost', attr: { type: 'button', 'aria-label': `Do my Speedies: ${bh.label}${isS ? ' (S)' : ''}` } });
        if (isS) { go.setAttribute('aria-keyshortcuts', 'S'); go.setAttribute('title', 'Do my Speedies (S)'); }
        go.createSpan({ text: 'Do my Speedies' });
        go.addEventListener('click', () => plugin.openSpeedyBatch(b.block.id, today));
      }
      if (!b.items.length) g.createDiv({ cls: 'iplan-today-emptyline', text: 'Nothing here yet. Move a Speedy in from its menu.' });
      for (const it of b.items) this.renderTodayRow(g, it, false);
    }
    if (loose.length) {
      const g = sp.createDiv({ cls: 'iplan-today-bucket is-loose', attr: { role: 'list', 'aria-label': 'Speedies, not in a block yet' } });
      const gh = g.createDiv({ cls: 'iplan-today-bucket-head' });
      gh.createSpan({ cls: 'iplan-today-bucket-name', text: 'Not in a block yet' });
      gh.createSpan({ cls: 'iplan-today-bucket-when', text: String(loose.length) });
      for (const it of loose) this.renderTodayRow(g, it, false, true);
    }
    if (!blocks.length) {
      const none = sp.createDiv({ cls: 'iplan-today-emptyline' });
      none.createSpan({ text: nSpeedy ? 'No shallow-work block today: ' : 'No Speedies and no shallow-work block today: ' });
      const add = none.createEl('button', { cls: 'iplan-today-link', text: 'add a Speedy block', attr: { type: 'button' } });
      add.addEventListener('click', () => plugin.promptSpeedyBlock());
    } else if (!nSpeedy) sp.createDiv({ cls: 'iplan-today-emptyline', text: 'No Speedies today. Type "speedy" with a task, or a time under 15 minutes.' });

  }

  // 1.23.0: the Overdue group at the top of Today: a head with the word in warning red, the count and what it holds,
  // then the rows, each saying "Overdue · <day>" in red at its right (never the colour alone).
  /** @param {HTMLElement} wrap @param {BoardItem[]} list @param {string} today */
  renderOverdueGroup(wrap, list, today) {
    const g = wrap.createDiv({ cls: 'iplan-tgroup iplan-today-overdue' });
    const h = g.createDiv({ cls: 'iplan-tgroup-head ik-group' });
    setIcon(h.createSpan({ cls: 'iplan-tgroup-icon is-overdue', attr: { 'aria-hidden': 'true' } }), 'calendar-clock');
    h.createSpan({ cls: 'iplan-tgroup-name is-overdue', text: 'Overdue' });
    h.createSpan({ cls: 'ct', text: String(list.length) });
    h.createSpan({ cls: 'iplan-tgroup-hint', text: 'open, planned or due before today' });
    const body = g.createDiv({ cls: 'iplan-today-list', attr: { role: 'list', 'aria-label': `Overdue, ${list.length} task${list.length === 1 ? '' : 's'}` } });
    // 1.25.0 (ICOR-83): newest first (overdueItems). What slipped within the last month shows, all of it: that is the
    // work a member can still act on. What is older folds under "N older than a month", so five years of overdue tasks
    // never push last Monday's out of sight. (Up to 1.24: oldest first, five, then "Show N more".)
    const { recent, older } = overdueSplit(list, today);
    for (const it of recent) this.renderTodayRow(body, it, false, false, { overdueOn: today });
    if (!older.length) return;
    const open = !!this.overdueOlder;
    const fold = g.createEl('button', { cls: 'iplan-today-more iplan-today-older ik-btn ik-btn--sm ik-btn--ghost', attr: { type: 'button', 'aria-expanded': String(open) } });
    setIcon(fold.createSpan({ cls: 'iplan-today-older-chev', attr: { 'aria-hidden': 'true' } }), open ? 'chevron-down' : 'chevron-right');
    fold.createSpan({ text: `${older.length} older than a month` });
    fold.addEventListener('click', () => {
      /** @type {boolean | undefined} */
      this.overdueOlder = !this.overdueOlder; this.render(); });
    if (!open) return;
    const olderBody = g.createDiv({ cls: 'iplan-today-list iplan-today-older-list', attr: { role: 'list', 'aria-label': `Overdue for more than a month, ${older.length} task${older.length === 1 ? '' : 's'}` } });
    for (const it of older) this.renderTodayRow(olderBody, it, false, false, { overdueOn: today });
  }

  // 1.18.0: the day's load as one flat line under the masthead (whose status says the numbers): the meter, then
  // what it is made of. No card round it (INKLINERL rule 18).
  /** @param {HTMLElement} parent @param {ReadonlyArray<BoardItem>} items @param {string} day @param {number} capacityHours */
  renderLoadLine(parent, items, day, capacityHours) {
    const L = dayLoadModel(items, day, capacityHours);
    const line = parent.createDiv({ cls: 'iplan-loadline' });
    const scale = Math.max(L.minutes, L.capacity) || 1;
    const cap = L.capacity || L.minutes;
    const dW = (Math.min(L.deep, cap) / scale) * 100;
    const sW = (Math.max(0, Math.min(L.shallow, cap - L.deep)) / scale) * 100;
    const oW = L.over ? (L.overMin / scale) * 100 : 0;
    const meter = line.createDiv({ cls: 'iplan-loadcard-meter', attr: { role: 'img', 'aria-label': `Deep work ${fmtDuration(L.deep) || '0m'}, Speedies ${fmtDuration(L.shallow) || '0m'}${L.over ? `, ${L.overText}` : ''}` } });
    meter.createEl('i', { cls: 'is-deep' }).style.width = `${dW}%`;
    if (sW) meter.createEl('i', { cls: 'is-speedy' }).style.width = `${sW}%`;
    if (oW) meter.createEl('i', { cls: 'is-over' }).style.width = `${oW}%`;
    const legend = line.createDiv({ cls: 'iplan-loadcard-legend', attr: { 'aria-hidden': 'true' } });
    /** @param {string} cls @param {string} text */
    const key = (cls, text) => { const s = legend.createSpan(); s.createEl('i', { cls }); s.createSpan({ text }); };
    key('is-deep', `Deep work ${fmtDuration(L.deep) || '0m'}`);
    key('is-speedy', `Speedies ${fmtDuration(L.shallow) || '0m'}`);
    if (L.over) key('is-over', 'Over what a day holds');
    if (L.crowded) line.createDiv({ cls: 'iplan-loadline-note ik-meta', text: L.crowdText });
    return line;
  }

  // One dense row (1.18.0): the status glyph that ticks it, the title, then its meta at the right on the same line:
  // a Weekly Goal's star, "Not done · Thu" or the day it was planned, how long, the project. A left-over row ends in
  // Move (the card's plan menu). Enter opens, Space ticks, the menu key or a right-click opens the card's menu.
  /**
   * @param {HTMLElement} parent
   * @param {BoardItem} it
   * @param {boolean} highlight
   * @param {boolean} [loose]
   * @param {{ overdueOn?: string }} [opts]
   */
  renderTodayRow(parent, it, highlight, loose, opts) {
    const plugin = this.plugin;
    const row = parent.createDiv({ cls: 'iplan-today-row', attr: { role: 'listitem', tabindex: '0', 'data-path': it.path } });
    if (isDone(it)) row.addClass('is-done');
    if (it.kind === 'speedy') row.addClass('is-speedy');
    const state = taskStatusOf(it, typeof plugin.waitingForOf === 'function' ? plugin.waitingForOf(it) : null);
    const check = row.createEl('button', { cls: 'iplan-check', attr: { type: 'button', tabindex: '-1', 'data-status': state, 'aria-label': `${isDone(it) ? 'Reopen' : 'Mark done'}: ${it.title}` } });
    markCheckState(check, state);
    check.appendChild(statusGlyphEl(row.ownerDocument, state));
    check.addEventListener('click', (e) => { e.stopPropagation(); void plugin.tickWithUndo(it.path); });
    // 1.12.1: today's Weekly Goal is the Highlight: a gold star, a gold ring and the word, in its half.
    if (highlight) {
      row.addClass('is-highlight');
      const tw = row.createSpan({ cls: 'iplan-today-titlewrap' });
      tw.createSpan({ cls: 'iplan-today-title', text: it.title });
    } else row.createSpan({ cls: 'iplan-today-title', text: it.title });
    const meta = row.createSpan({ cls: 'iplan-today-end ik-row__meta' });
    for (const m of todayRowMeta(it, { highlight, overdueOn: opts && opts.overdueOn })) {
      const s = meta.createSpan({ cls: m.cls, text: m.text || null });
      // The kind is spoken (a Weekly Goal, a Speedy); the Highlight's star is said by its word beside it.
      if (m.icon) { setIcon(s, m.icon); if (m.title) { s.setAttribute('role', 'img'); s.setAttribute('aria-label', m.title); } else s.setAttribute('aria-hidden', 'true'); }
      if (m.title) s.setAttribute('title', m.title);
    }
    if (showsSourceMark(it.source)) { const sm = sourceMarkEl(it.source); sm.classList.add('iplan-today-source'); meta.appendChild(sm); }
    const pline = cardPartLine(typeof plugin.partOfItem === 'function' ? plugin.partOfItem(it) : null);
    if (pline) {
      const proj = meta.createSpan({ cls: `iplan-today-project ${pline.cls}` });
      setIcon(proj.createSpan({ cls: 'iplan-today-project-icon', attr: { 'aria-hidden': 'true' } }), pline.icon);
      proj.createSpan({ cls: 'iplan-today-project-name', text: pline.text });
    }
    if (loose && it.kind === 'speedy') {
      const mv = row.createEl('button', { cls: 'iplan-today-move ik-icon-btn', attr: { type: 'button', 'aria-label': `Move ${it.title} to a Speedy block` } });
      setIcon(mv, 'layers');
      mv.addEventListener('click', (e) => { e.stopPropagation(); const r = mv.getBoundingClientRect(); showSpeedyBlockMenu(plugin, it, { x: r.left, y: r.bottom + 4 }); });
    }
    const menuAt = () => { const r = row.getBoundingClientRect(); return { x: r.left + 24, y: r.bottom }; };
    // 1.19.0 (ICOR-71, decision 5): a click or Enter selects the task and shows it in Context (the sidebar opens);
    // an arrow moves the selection, which Context follows only where it is showing; a double-click or ⌘↵ opens it.
    if (plugin.selTask === it.path) row.addClass('is-selected');
    row.addEventListener('click', () => plugin.selectTask(it.path, 'click'));
    row.addEventListener('dblclick', () => plugin.openTask(it.path));
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); showCardMenu(plugin, it, this, { x: e.clientX, y: e.clientY }); });
    row.addEventListener('focus', () => {
      plugin.noteFocusedCard(it.path, row);
      if (this._arrowTo === it.path) {
        /** @type {string | null | undefined} */
        this._arrowTo = null; plugin.selectTask(it.path, 'arrow'); }
    });
    row.addEventListener('keydown', (e) => {
      if (e.target !== row) return;
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); plugin.openTask(it.path); }
      else if (e.key === 'Enter') { e.preventDefault(); plugin.selectTask(it.path, 'key'); }
      else if (e.key === ' ') { e.preventDefault(); void plugin.tickWithUndo(it.path); }
      else if (cardMenuKey(e)) { e.preventDefault(); showCardMenu(plugin, it, this, menuAt()); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const rows = /** @type {HTMLElement[]} */ ([...this.contentEl.querySelectorAll('.iplan-today-row[tabindex="0"]')]);
        const i = rows.indexOf(row) + (e.key === 'ArrowDown' ? 1 : -1);
        if (rows[i]) { e.preventDefault(); this._arrowTo = rows[i].getAttribute('data-path'); rows[i].focus(); }
      }
    });
  }

  // 1.6.4 (R3-26): the day turned while the board was open.
  /** @param {string} prev @param {string} next */
  rollDay(prev, next) {
    const st = boardStateAfterRollover({ mode: this.mode, day: this.day, weekStart: this.weekStart }, prev, next);
    this.day = st.day;
    this.weekStart = st.weekStart;
    this.render();
  }

  /** @param {string} weekStart */
  setWeek(weekStart) { this.weekStart = weekStart; this.render(); }
  /** @param {string} day */
  setDay(day) { this.day = day; this.weekStart = mondayOf(day); this.render(); }
  /** @param {BoardMode} mode */
  setMode(mode) {
    this.mode = mode;
    if (mode === 'day' && !this.day) this.day = todayStr();
    this.render();
  }

  render() {
    this.syncTabTitle();
    // 1.11.0: the Calendar lens draws the same days in hours.
    if (calendarLensTakesRender(this)) return;
    const el = this.contentEl;
    // A re-render keeps where the board was scrolled to; a new week or day
    // starts on today (scrollBoardToToday).
    const prevScroll = this._board && this._board.isConnected ? this._board.scrollLeft : null;
    try {
      const active = el.ownerDocument && el.ownerDocument.activeElement;
      // 1.2.0: the focused card keeps the focus through a repaint (a plan
      // from its menu repaints the board), as does the one a menu was
      // opened from when the menu let the focus go.
      /** @type {string | null | undefined} */
      this._refocus = cardToRefocus(active, el, this.plugin._kbCard, Date.now());
    } catch { /* no document in a headless context */ }
    el.empty();
    this.mountTray();
    const today = todayStr();
    // 1.4.0: the Today list is the day as a list (renderToday).
    const isToday = this.mode === 'today';
    const isDay = this.mode === 'day' || isToday;
    if (isToday) this.day = today;
    const items = plannerItems(this.plugin);
    this.index = buildItemIndex(items);
    const splitHour = this.plugin.splitHour();
    const eventsWeekStart = isDay ? mondayOf(this.day) : this.weekStart;
    const events = this.plugin.calendarDefs
      ? icsEventsForWeek(this.plugin.calendarDefs, eventsWeekStart, splitHour)
      : [];
    const capacityHours = dayCapacityHoursOf(this.plugin.settings);

    /* ---- the head (1.12.0): tool row, then title, "?", status, end ---- */
    const focusApi = !isDay ? focusMapApi(this.app) : null;
    const openFocus = () => openFocusMap(this.app, { from: this.weekStart, to: addDays(this.weekStart, 6) });
    /** @type {string} */
    let title;
    /** @type {StatusPart[]} */
    let status;
    /** @type {string} */
    let help;
    if (isToday) {
      // 1.18.0: the Day mockup's head: the date as the title, the load and the count as its one status line.
      const L = dayLoadModel(items, today, capacityHours);
      const n = todayTasks(items, today).length + items.filter((it) => it && it.ghost !== true && it.kind === 'speedy' && it.plannedDay === today).length;
      title = todayLongText(today);
      // 1.23.0: the Overdue group under it says how many are overdue (one fact in one place): no "left over" here.
      status = todayStatusParts(L, n, 0);
      help = VIEW_HELP.today;
    } else if (isDay) {
      const L = dayLoadModel(items, this.day, capacityHours);
      title = todayLongText(this.day);
      status = !L.count && !events.some((ev) => ev.day === this.day) ? ['Nothing planned'] : L.weekend
        ? [{ b: fmtDuration(L.minutes) }, ' planned · weekend']
        : [{ b: fmtDuration(L.minutes) }, ` planned of ${fmtDuration(L.capacity)}`, L.over ? ' · ' : '', L.over ? { over: L.overText } : ''];
      help = VIEW_HELP.day;
    } else {
      const W = weekStatusModel(items, this.weekStart, capacityHours);
      title = this.weekStart === mondayOf(today) ? 'This week' : W.range;
      const days = visibleWeekDays(this.weekStart, this.plugin.settings.showWeekend, today);
      const anything = weeklyGoalsIn(items, isoWeekOf(this.weekStart), today).length ||
        items.some((it) => it.plannedDay && days.includes(it.plannedDay)) || events.some((ev) => days.includes(ev.day));
      status = anything
        ? [`${W.range} · `, { b: W.planned }, ` planned of ${W.capacity} on workdays`, W.weekend ? ` · weekend ${W.weekend}` : '']
        : [`${W.range} · nothing planned yet`];
      help = VIEW_HELP.week;
    }
    const { tools: nav, end } = renderPlannerMasthead(el, {
      title,
      active: this.mode,
      // 1.3.0: the projects, in this same tab.
      onPage: (page) => (page === 'projects' ? this.plugin.showProjectsIn(this.leaf) : this.setMode(page)),
      lens: isToday ? null : calendarLensOption(this),
      help, status,
      more: focusApi ? [{ label: 'Where the week went', icon: 'map', run: openFocus }] : null,
    });
    /** @param {string} icon @param {string} label @param {() => unknown} fn */
    const mkNavBtn = (icon, label, fn) => {
      const b = nav.createEl('button', { cls: 'iplan-nav-btn ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', fn);
      return b;
    };
    if (isDay && !isToday) {
      mkNavBtn('chevron-left', 'Previous day', () => this.setDay(addDays(this.day, -1)));
      const todayBtn = nav.createEl('button', { cls: 'iplan-nav-btn iplan-nav-today ik-btn ik-btn--sm ik-btn--ghost', text: 'Today', attr: { type: 'button' } });
      todayBtn.addEventListener('click', () => this.setDay(todayStr()));
      mkNavBtn('chevron-right', 'Next day', () => this.setDay(addDays(this.day, 1)));
    } else if (!isDay) {
      mkNavBtn('chevron-left', 'Previous week', () => this.setWeek(addDays(this.weekStart, -7)));
      const todayBtn = nav.createEl('button', { cls: 'iplan-nav-btn iplan-nav-today ik-btn ik-btn--sm ik-btn--ghost', text: 'Today', attr: { type: 'button' } });
      todayBtn.addEventListener('click', () => this.setWeek(mondayOf(todayStr())));
      mkNavBtn('chevron-right', 'Next week', () => this.setWeek(addDays(this.weekStart, 7)));
    }
    const syncBtn = nav.createEl('button', { cls: 'iplan-nav-btn iplan-sync-btn ik-icon-btn', attr: { type: 'button', 'aria-label': 'Sync now' } });
    setIcon(syncBtn, 'refresh-cw');
    if (this.plugin.syncing) syncBtn.addClass('is-syncing');
    syncBtn.addEventListener('click', () => { void this.plugin.syncNow(true); });
    // The board's primary action: Add task, a calm button with its key (1.3.0:
    // neutral, never the filled marker). Only its plus under 700px.
    const addBtn = nav.createEl('button', {
      cls: 'iplan-add-task iplan-primary ik-btn ik-btn--sm',
      attr: { type: 'button', 'aria-keyshortcuts': 'N', 'aria-label': 'Add a task (N)' },
    });
    setIcon(addBtn.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
    addBtn.createSpan({ cls: 'iplan-add-task-text', text: 'Add task' });
    addBtn.createSpan({ cls: 'ik-key', text: 'N', attr: { 'aria-hidden': 'true' } });
    addBtn.addEventListener('click', () => new QuickAddModal(this.app, this.plugin).open());
    // "Where the week went": ICOR Focus's map, only when Focus is on.
    if (focusApi) {
      const fb = end.createEl('button', { cls: 'iplan-focusmap ik-btn ik-btn--sm ik-btn--ghost', attr: { type: 'button', title: 'Opens ICOR Focus on its map' } });
      setIcon(fb.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'map');
      fb.createSpan({ text: 'Where the week went' });
      fb.addEventListener('click', openFocus);
    }

    /* ---- source status line (only when something needs saying) ---- */
    /** @type {string[]} */
    const notices = [];
    for (const key of SYNCED_SOURCES) {
      const st = this.plugin.syncStatus[key];
      if (st && !st.ok && st.reason !== 'no-token') {
        notices.push(`${SOURCES[key].label}: ${st.message}${st.hint ? ` ${st.hint}` : ''}`);
      } else if (st && st.ok && st.warning) {
        notices.push(`${SOURCES[key].label}: ${st.warning}`);
      }
    }
    if (this.plugin.calendarStatus && !this.plugin.calendarStatus.ok &&
        this.plugin.calendarStatus.reason !== 'no-token') {
      notices.push(`Calendar: ${this.plugin.calendarStatus.message}`);
    } else if (this.plugin.calendarStatus && this.plugin.calendarStatus.warning) {
      notices.push(`Calendar: ${this.plugin.calendarStatus.warning}`);
    }
    if (notices.length) {
      const bar = el.createDiv({ cls: 'iplan-notices' });
      for (const n of notices) bar.createDiv({ cls: 'iplan-notice', text: n });
    }

    // 1.4.0: the Today list, Tasks and Speedies, instead of the lanes.
    if (isToday) {
      this.renderToday(el, items, today);
      return;
    }

    /* ---- board ---- */
    const visibleDays = isDay
      ? [this.day]
      : visibleWeekDays(this.weekStart, this.plugin.settings.showWeekend, today);
    const goals = weeklyGoalsIn(items, isoWeekOf(isDay ? this.day : this.weekStart), today);
    // The weekend folds to two thin strips with their date, planned time
    // and events (1.12.1, as the spec has it: so the five workdays fit a
    // 956px pane), unless today is on it; "Fold the weekend" or a click
    // on a strip opens it.
    const weekendOpen = this.weekendOpen == null ? visibleDays.some((d) => isWeekendDay(d) && d === today) : this.weekendOpen;
    /** @type {boolean | undefined} */
    this._weekendOpenNow = weekendOpen;
    if (isDay && !items.some((it) => it.plannedDay === this.day) && !events.some((ev) => ev.day === this.day) &&
        !this.plugin.habitsFor(this.day, today).length) {
      // 1.12.4: an empty day keeps its halves (3 Dec: "the planner
      // column view is gone!!"); one quiet line says what to do first.
      this.renderEmptyHint(el, 'A free day', `Nothing is planned for ${WEEKDAY_LONG[dayIndexOf(this.day)]}. Add a task, or drag one in from the tray.`,
        [['Add task', 'N', () => new QuickAddModal(this.app, this.plugin).open()]]);
    }
    if (isDay) {
      // 1.12.1: the Highlight sits in its half with the other tasks, marked
      // in gold; on top only the day's load.
      const top = el.createDiv({ cls: 'iplan-day-top' });
      this.renderLoadCard(top, items, this.day, capacityHours);
    } else {
      // A week with nothing on it: say so, and what to do first.
      const anything = goals.length || items.some((it) => it.plannedDay && visibleDays.includes(it.plannedDay)) ||
        events.some((ev) => visibleDays.includes(ev.day));
      this.renderGoalsHead(el, goals, today, anything ? visibleDays : []);
      // 1.12.4: an empty week keeps its columns; one quiet line above them.
      if (!anything) {
        this.renderEmptyHint(el, 'Your week is open', 'Add what you want to do this week. Then star up to five tasks, one a workday: those are your Weekly Goals.',
          [['Add task', 'N', () => new QuickAddModal(this.app, this.plugin).open()], ['Show my tasks', null, () => { void this.plugin.openTrayTab('sync'); }]]);
      }
    }
    // 1.12.1: under 700px the board shows one day at a time; this strip
    // of the week's days picks it (CSS hides it on a wider pane).
    const focusDay = boardFocusDay(visibleDays, this.narrowDay, today);
    if (!isDay) this.renderDayStrip(el, visibleDays, focusDay, today, items, weekendOpen);
    const board = el.createDiv({ cls: 'iplan-board' });
    /** @type {HTMLDivElement | undefined} */
    this._board = board;
    const weekHasHabits = visibleDays.some((d) => this.plugin.habitsFor(d, today).length > 0);
    if (weekHasHabits) board.addClass('has-habits');
    if (isDay) board.addClass('is-day');
    /** @param {string} day */
    const folded = (day) => !isDay && isWeekendDay(day) && !weekendOpen;
    board.style.setProperty('--iplan-day-count', String(visibleDays.length));
    // 1.14.0: a workday with nothing on it (no task, event or routine) and
    // not today takes a narrow column, so the days with work get the room.
    // 1.18.0: the column floors and the slim quiet day come from boardColumnKinds and boardColumnTracks (no overlaps).
    const kinds = boardColumnKinds(visibleDays, {
      isDay, today, folded,
      quiet: (d) => boardDayIsQuiet(d, items, events, this.plugin.routinesFor(d)),
      habitsOpen: this.plugin.settings.boardHabitsOpen === true,
      hasHabits: (d) => this.plugin.habitsFor(d, today).length > 0,
    });
    const kindOf = new Map(visibleDays.map((d, i) => [d, kinds[i]]));
    /** @param {string} day */
    const quietDay = (day) => kindOf.get(day) === 'quiet';
    const cols = boardColumnTracks(kinds, BOARD_GAP_PX);
    board.style.setProperty('--iplan-cols', cols.tracks);
    // 1.12.1 (3 Dec 2026: "highlight should not sit separate from the
    // rest"): a Weekly Goal sits in its own day's list, starred, at the top
    // of its half; today's is the Highlight, marked in gold. No band row.
    /** @type {Map<string, BoardItem>} */
    const hlOf = new Map();
    for (const d of visibleDays) { const g = highlightGoalOn(goals, d); if (g) hlOf.set(d, g); }

    /** @type {Map<string, BoardItem[]>} */
    const itemsByCell = new Map(); // day|half -> items
    for (const it of items) {
      const half = it.plannedHalf || (it.weeklyGoal && it.plannedDay ? 'am' : null);
      if (!it.plannedDay || !half) continue;
      const key = `${it.plannedDay}|${half}`;
      if (!itemsByCell.has(key)) itemsByCell.set(key, []);
      itemsByCell.get(key).push(it);
    }
    for (const list of itemsByCell.values()) list.sort((a, b) => a.plannedOrder - b.plannedOrder);
    // Finished occurrences of recurring tasks, rendered after the live
    // sequence of their lane, read-only.
    /** @type {Map<string, BoardItem[]>} */
    const ghostsByCell = new Map();
    for (const g of ghostItemsFor(items)) {
      const key = `${g.plannedDay}|${g.plannedHalf}`;
      if (!ghostsByCell.has(key)) ghostsByCell.set(key, []);
      ghostsByCell.get(key).push(g);
    }
    for (const list of ghostsByCell.values()) list.sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')));
    /** @type {Map<string, RoutineOccurrence[]>} */
    const routinesByCell = new Map();
    for (const day of visibleDays) {
      for (const occ of this.plugin.routinesFor(day)) {
        const key = `${day}|${occ.half}`;
        if (!routinesByCell.has(key)) routinesByCell.set(key, []);
        routinesByCell.get(key).push(occ);
      }
    }
    /** @type {Map<string, Array<CalendarEvent & { start: string }>>} A timed event (not all-day, with a half) has its start. */
    const eventsByCell = new Map();
    /** @type {Map<string, CalendarEvent[]>} */
    const allDayByDay = new Map();
    for (const ev of events) {
      if (ev.allDay || !ev.half) {
        if (!allDayByDay.has(ev.day)) allDayByDay.set(ev.day, []);
        allDayByDay.get(ev.day).push(ev);
      } else {
        const key = `${ev.day}|${ev.half}`;
        if (!eventsByCell.has(key)) eventsByCell.set(key, []);
        eventsByCell.get(key).push(ev);
      }
    }
    // The board's one tab stop (1.12.0): every card's title, the empty
    // slots and "+2 more" are cells; arrows move between them.
    /** @param {Element | null} node @param {number} col @param {number} lane @param {number} row */
    const rove = (node, col, lane, row) => {
      if (!node) return;
      node.setAttribute('data-rove', '');
      node.setAttribute('data-col', String(col));
      node.setAttribute('data-lane', String(lane));
      node.setAttribute('data-row', String(row));
    };
    /** @param {HTMLElement} card @param {number} col @param {number} lane @param {number} row */
    const roveCard = (card, col, lane, row) => rove(card.querySelector('.iplan-card-title'), col, lane, row);

    visibleDays.forEach((day, colIdx) => {
      if (folded(day)) { this.renderWeekendFold(board, day, colIdx, items, events); return; }
      const col = board.createDiv({ cls: 'iplan-day' });
      col.style.setProperty('--iplan-col', String(colIdx + 1));
      col.setAttribute('data-day', day);
      if (day === focusDay) col.addClass('is-focus-day');
      if (day === today) col.addClass('is-today');
      if (day < today) col.addClass('is-past'); // YYYY-MM-DD compares as text
      if (isWeekendDay(day)) col.addClass('is-weekend');
      const hl = hlOf.get(day) || null;
      this.renderDayHead(col, day, today, items, capacityHours, hl, quietDay(day));

      const amPart = col.createDiv({ cls: 'iplan-day-part is-am' });
      /** @type {HTMLDivElement | null} */
      let pmPart = null;
      const allDay = allDayByDay.get(day) || [];
      if (allDay.length) {
        const band = amPart.createDiv({ cls: 'iplan-allday' });
        for (const ev of allDay) {
          const chip = band.createDiv({ cls: 'iplan-event iplan-event-allday' });
          if (ev.continues) chip.addClass('is-continues');
          chip.createSpan({ cls: 'iplan-event-title', text: ev.title });
          this.wireEvent(chip, ev);
        }
      }

      if (quietDay(day)) col.addClass('is-quiet');
      for (const half of /** @type {Array<'am' | 'pm'>} */ (['am', 'pm'])) {
        // 1.14.0 (rec. 3): no clock line between the halves. Tasks have a
        // day, a half and an order, never a time: the day reads in two
        // groups, Morning and Afternoon. Routines and events keep their own
        // time on themselves.
        if (half === 'pm') pmPart = col.createDiv({ cls: 'iplan-day-part is-pm' });
        const part = half === 'am' ? amPart : pmPart;
        const laneEvents = (eventsByCell.get(`${day}|${half}`) || []);
        const cell = anchoredLaneCell(itemsByCell.get(`${day}|${half}`) || [], laneEvents);
        const laneRoutines = routinesByCell.get(`${day}|${half}`) || [];
        const ghosts = ghostsByCell.get(`${day}|${half}`) || [];
        this.renderHalfHead(part, day, half, isDay, cell.length + ghosts.length, quietDay(day));
        const lane = part.createDiv({ cls: 'iplan-lane', attr: { 'data-day': day, 'data-half': half } });
        if (isDay && this.foldedHalves && this.foldedHalves.has(`${day}|${half}`)) lane.addClass('is-folded');
        // A lane shows at most four cards in the week; the rest fold into
        // "+2 more", so the halves line up across the days.
        const key = `${day}|${half}`;
        const cap = isDay || this.openLanes.has(key) ? Infinity : 4;
        const taskCount = cell.length + ghosts.length;
        let shown = 0;
        let row = 0;
        const laneNo = half === 'am' ? 1 : 2;
        // Today with no Weekly Goal: one quiet dashed line at the top of
        // its list, the Highlight picker behind it (G).
        if (half === 'am' && day === today && !hl && !isWeekendDay(day)) {
          // 1.14.0: on the Day view it sits above the Morning group.
          const b = (isDay ? part : lane).createEl('button', {
            cls: 'iplan-choose-hl', text: 'Choose today’s Highlight',
            attr: { type: 'button', 'aria-label': 'Choose today’s Highlight (G)', 'aria-keyshortcuts': 'G' },
          });
          b.addEventListener('click', () => this.plugin.promptHighlight(day));
          if (isDay) part.insertBefore(b, part.firstChild);
          rove(b, colIdx, laneNo, row++);
        }
        for (const entry of goalsFirst(laneSequence(laneEvents, cell, laneRoutines))) {
          if (entry.kind === 'event') {
            const chip = lane.createDiv({ cls: 'iplan-event' });
            chip.createSpan({ cls: 'iplan-event-time', text: `${fmtTimeHM(entry.ev.start)}` });
            chip.createSpan({ cls: 'iplan-event-title', text: entry.ev.title });
            this.wireEvent(chip, entry.ev);
          } else if (entry.kind === 'routine') {
            lane.appendChild(renderRoutineRow(this.plugin, entry.occ, this));
          } else if (shown < cap) {
            const card = renderCard(this.plugin, entry.it, 'board', this, { highlight: !!hl && hl.path === entry.it.path && day === today });
            roveCard(card, colIdx, laneNo, row++);
            lane.appendChild(card);
            shown++;
          }
        }
        for (const g of ghosts) {
          if (shown >= cap) break;
          lane.appendChild(renderCard(this.plugin, g, 'board', this, { tabStop: false }));
          shown++;
        }
        if (taskCount > shown) {
          const more = lane.createEl('button', { cls: 'iplan-lane-more ik-btn ik-btn--sm ik-btn--ghost', text: `+${taskCount - shown} more`, attr: { type: 'button', 'aria-label': `Show ${taskCount - shown} more in the ${halfWord(half)}` } });
          more.addEventListener('click', () => { this.openLanes.add(key); this._rovePath = null; this.render(); });
          rove(more, colIdx, laneNo, row++);
        }
        const laneEmpty = !laneEvents.length && !cell.length && !ghosts.length && !laneRoutines.length;
        // 1.12.1: an empty half on the week says nothing (the mockup's
        // empty lanes); the Day view keeps its words.
        if (laneEmpty && isDay) lane.createDiv({ cls: 'iplan-lane-empty', text: `Nothing planned for the ${halfWord(half)}.` });
        if (laneEmpty && half === 'am' && quietDay(day)) lane.createDiv({ cls: 'iplan-lane-empty is-quiet-day', text: 'Nothing planned' });
        this.renderLaneAdd(lane, day, half, laneEmpty, isDay);

        wireDropLane(lane, (path, index) => {
          // Same mixed sequence the lane was rendered from, minus the dragged
          // task, so `index` (computed over chips, blocks and cards) maps 1:1.
          const current = goalsFirst(laneSequence(laneEvents, cell, laneRoutines)).filter((x) => x.kind !== 'task' || x.path !== path);
          const order = this.plugin.orderForInsert(current, index);
          void this.plugin.withUndo(path, `Moved to ${WEEKDAY_SHORT[dayIndexOf(day)]} ${halfWord(half)}.`, () => this.plugin.assignItem(path, day, half, order));
        });
      }

      const habitOccs = this.plugin.habitsFor(day, today);
      if (weekHasHabits) {
        const cellEl = this.habitsCell(habitOccs, day, today);
        col.appendChild(cellEl);
        const hh = cellEl.querySelector('.iplan-habits-head[tabindex]');
        if (hh) rove(hh, colIdx, 3, 0);
      }

      // 1.12.1: nothing runs across today's cards: no countdown row under
      // its head and no "now" line (tasks have no clock time; the day's
      // one meter is its load, in the head).
      if (day === today) {
        /** @type {HTMLElement | null | undefined} */
        this._todayCol = null;
        /** @type {HTMLElement | null | undefined} */
        this._nowRail = null; }
    });
    // 1.14.0: no line across the week where the morning ends: the halves
    // are groups with their names (renderHalfHead), never a clock time.
    this.updateNowRail();
    this.wireRoving(board);
    const scrollKey = isDay ? `day:${this.day}` : `week:${this.weekStart}`;
    const win = el.ownerDocument.defaultView || window;
    if (prevScroll != null && this._scrollKey === scrollKey) board.scrollLeft = prevScroll;
    else win.requestAnimationFrame(() => this.scrollBoardToToday(board));
    /** @type {string | undefined} */
    this._scrollKey = scrollKey;
    if (this._refocus) {
      const again = /** @type {HTMLElement[]} */ ([...board.querySelectorAll('.iplan-card')]).find((c) => c.getAttribute('data-path') === this._refocus);
      this._refocus = null;
      const target = /** @type {HTMLElement | null | undefined} */ (again && again.querySelector('.iplan-card-title'));
      // In view too: a card planned on another day may now be off screen.
      if (target) { target.focus({ preventScroll: true }); again.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    }

    /* ---- foot: last sync stamp ---- */
    const foot = el.createDiv({ cls: 'iplan-foot' });
    const stamp = this.plugin.lastSyncAt
      ? `Synced ${fmtTimeHM(this.plugin.lastSyncAt)}`
      : (this.plugin.syncing ? 'Syncing…' : 'Not synced yet');
    foot.createSpan({ text: stamp });
    foot.createSpan({ cls: 'iplan-foot-dot', text: ' · ' });
    foot.createSpan({ text: fmtOpenItems(items.filter((i) => !isDone(i)).length) });
    contextDetailsHint(foot, this.app);
  }

  // One tab stop for the board (1.12.0): the cell focused last (else
  // today's first, else the first) takes Tab; arrows move between cells,
  // within a lane, across the halves and across the days.
  /** @param {HTMLElement} board */
  wireRoving(board) {
    const cells = /** @type {HTMLElement[]} */ ([...board.querySelectorAll('[data-rove]')]);
    if (!cells.length) return;
    const pos = cells.map((n) => ({ col: Number(n.getAttribute('data-col')), lane: Number(n.getAttribute('data-lane')), row: Number(n.getAttribute('data-row')) }));
    /** @param {Element} n */
    const pathOf = (n) => { const c = n.closest('.iplan-card'); return c ? c.getAttribute('data-path') : null; };
    let active = this._rovePath ? cells.findIndex((n) => pathOf(n) === this._rovePath) : -1;
    // 1.23.6 (ICOR-79): today's first card before today's other cells (its Choose Highlight line, its habits).
    if (active < 0) active = cells.findIndex((n) => n.closest('.iplan-day.is-today') && pathOf(n));
    if (active < 0) active = cells.findIndex((n) => n.closest('.iplan-day.is-today'));
    if (active < 0) active = 0;
    const tabs = rovingTabIndexes(cells.length, active);
    cells.forEach((n, i) => { n.tabIndex = tabs[i]; });
    /** @param {number} i */
    const take = (i) => {
      cells.forEach((n, k) => { n.tabIndex = k === i ? 0 : -1; });
      this._rovePath = pathOf(cells[i]);
    };
    board.addEventListener('focusin', (e) => {
      const i = cells.indexOf(/** @type {HTMLElement} */ (e.target));
      if (i >= 0 && cells[i].tabIndex !== 0) take(i);
    });
    board.addEventListener('keydown', (e) => {
      if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.isComposing) return;
      const i = cells.indexOf(/** @type {HTMLElement} */ (e.target));
      if (i < 0 || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const to = boardMoveTarget(pos, i, e.key);
      if (to < 0) return;
      take(to);
      cells[to].focus();
      cells[to].scrollIntoView({ block: 'nearest', inline: 'nearest' });
      // 1.19.0: the selection moves with the arrows; Context follows only where it is showing (decision 5).
      const p = pathOf(cells[to]);
      if (p && typeof this.plugin.selectTask === 'function') this.plugin.selectTask(p, 'arrow');
    });
  }

  // A drop on a workday's slot makes the task that day's Weekly Goal.
  /** @param {HTMLElement} slot @param {string} day */
  wireSlotDrop(slot, day) {
    slot.addEventListener('dragover', (e) => { e.preventDefault(); slot.classList.add('is-drop'); });
    slot.addEventListener('dragleave', (e) => { if (!slot.contains(/** @type {Node | null} */ (e.relatedTarget))) slot.classList.remove('is-drop'); });
    slot.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      slot.classList.remove('is-drop');
      const path = e.dataTransfer ? e.dataTransfer.getData('text/plain') : null;
      if (path && this.plugin.itemAt(path)) void this.plugin.pickerChoose({ action: this.plugin.itemAt(path).weeklyGoal ? 'move' : 'star', path }, day);
    });
  }

  // The day's head: weekday and date as an h2 (with the day's Weekly Goal
  // in its name), the Today pill, the load meter and its words.
  /**
   * @param {HTMLElement} col
   * @param {string} day
   * @param {string} today
   * @param {ReadonlyArray<BoardItem>} items
   * @param {number} capacityHours
   * @param {BoardItem | null} goal
   * @param {boolean} quiet
   */
  renderDayHead(col, day, today, items, capacityHours, goal, quiet) {
    const head = col.createDiv({ cls: 'iplan-day-head' });
    const h2 = head.createEl('h2', { cls: 'iplan-day-h' });
    h2.createSpan({ cls: 'iplan-day-name', text: WEEKDAY_SHORT[dayIndexOf(day)] });
    h2.createSpan({ cls: 'iplan-day-date', text: fmtDayNum(day) });
    if (day === today) h2.createSpan({ cls: 'iplan-day-now ik-chip', text: 'Today' });
    if (goal) h2.createSpan({ cls: 'iplan-sr-only', text: `, Weekly Goal: ${goal.title}${isDone(goal) ? ', done' : ''}` });
    const L = dayLoadModel(items, day, capacityHours);
    const load = head.createDiv({ cls: `iplan-load${L.over ? ' is-over' : ''}${L.weekend ? ' is-weekend' : ''}`, attr: { 'aria-label': L.label, title: L.label } });
    if (!L.weekend) {
      const meter = load.createDiv({ cls: 'iplan-load-meter', attr: { 'aria-hidden': 'true' } });
      meter.createEl('i', { cls: 'iplan-load-fill' }).style.width = `${L.fill}%`;
      if (L.over) meter.createEl('i', { cls: 'iplan-load-ov' }).style.width = `${L.overFill}%`;
    }
    if (L.over) {
      const o = load.createSpan({ cls: 'iplan-load-text iplan-over', attr: { 'aria-hidden': 'true' } });
      setIcon(o.createSpan({ cls: 'iplan-over-icon' }), 'triangle-alert');
      o.createSpan({ text: L.overText });
    } else load.createSpan({ cls: 'iplan-load-text', text: quiet ? (fmtDuration(L.minutes) || '0h') : L.text, attr: { 'aria-hidden': 'true' } });
    if (quiet) head.addClass('is-quiet');
    return head;
  }

  // A folded weekend day: a 48px strip with the date, the planned time and
  // the number of events; a click opens the weekend.
  /** @param {HTMLElement} board @param {string} day @param {number} colIdx @param {ReadonlyArray<BoardItem>} items @param {CalendarEvent[]} events */
  renderWeekendFold(board, day, colIdx, items, events) {
    const L = dayLoadModel(items, day, 0);
    const evs = events.filter((ev) => ev.day === day).length;
    const label = `Open the weekend: ${todayLongText(day)}, ${L.count} task${L.count === 1 ? '' : 's'}, ${evs} event${evs === 1 ? '' : 's'}`;
    const b = board.createEl('button', { cls: 'iplan-wkfold', attr: { type: 'button', 'aria-label': label, title: label } });
    b.style.setProperty('--iplan-col', String(colIdx + 1));
    b.createSpan({ cls: 'iplan-wkfold-day', text: WEEKDAY_SHORT[dayIndexOf(day)] });
    b.createSpan({ cls: 'iplan-wkfold-date', text: fmtDayNum(day) });
    b.createSpan({ cls: 'iplan-wkfold-load', text: L.minutes ? fmtDuration(L.minutes) : (L.count || evs ? '' : 'Free') });
    if (evs) b.createSpan({ cls: 'iplan-wkfold-ev', text: `${evs} ev` });
    b.addEventListener('click', () => { this.weekendOpen = true; this.render(); });
  }

  // 1.12.1: the seven-day strip of a narrow pane (under 700px): a day's
  // short name and date, a dot when it has open tasks; one is pressed and
  // the board shows that day. A folded weekend day opens the weekend.
  /**
   * @param {HTMLElement} el
   * @param {string[]} visibleDays
   * @param {string} focusDay
   * @param {string} today
   * @param {ReadonlyArray<BoardItem>} items
   * @param {boolean} weekendOpen
   */
  renderDayStrip(el, visibleDays, focusDay, today, items, weekendOpen) {
    const strip = el.createDiv({ cls: 'iplan-daystrip', attr: { role: 'group', 'aria-label': 'Days of the week' } });
    strip.style.setProperty('--iplan-strip-n', String(visibleDays.length));
    /** @type {HTMLButtonElement[]} */
    const buttons = [];
    for (const day of visibleDays) {
      const L = dayLoadModel(items, day, 0);
      const b = strip.createEl('button', { cls: 'iplan-daystrip-day', attr: { type: 'button', 'data-day': day, 'aria-pressed': String(day === focusDay), 'aria-label': `${todayLongText(day)}${day === today ? ', today' : ''}, ${L.count} task${L.count === 1 ? '' : 's'}` } });
      if (day === today) b.addClass('is-today');
      if (day === focusDay) b.addClass('is-focus');
      b.createSpan({ cls: 'iplan-daystrip-name', text: WEEKDAY_SHORT[dayIndexOf(day)] });
      b.createSpan({ cls: 'iplan-daystrip-date', text: String(Number(day.slice(8, 10))) });
      b.createSpan({ cls: `iplan-daystrip-dot${L.count ? ' is-on' : ''}`, attr: { 'aria-hidden': 'true' } });
      b.addEventListener('click', () => {
        this.narrowDay = day;
        if (isWeekendDay(day) && !weekendOpen) { this.weekendOpen = true; this.render(); return; }
        for (const x of buttons) { const on = x.getAttribute('data-day') === day; x.classList.toggle('is-focus', on); x.setAttribute('aria-pressed', String(on)); }
        const board = this._board;
        if (board) for (const c of board.querySelectorAll('.iplan-day')) c.classList.toggle('is-focus-day', c.getAttribute('data-day') === day);
      });
      buttons.push(b);
    }
    return strip;
  }

  // The Weekly Goals head above the days: star, the words, its "?", "2
  // done · 5 set", one pip per goal (none while there are none), "More than
  // five" past five, the goals with no day yet as chips, and Fold the
  // weekend (not over an empty week, which draws no days to fold).
  /** @param {HTMLElement} el @param {BoardItem[]} goals @param {string} today @param {string[]} visibleDays */
  renderGoalsHead(el, goals, today, visibleDays) {
    const h = el.createDiv({ cls: 'iplan-wghead', attr: { role: 'group', 'aria-label': 'Weekly Goals' } });
    const t = h.createSpan({ cls: 'iplan-wghead-title' });
    setIcon(t.createSpan({ cls: 'iplan-wghead-star', attr: { 'aria-hidden': 'true' } }), 'star');
    t.createSpan({ text: 'Weekly Goals' });
    helpButton(h, `${VIEW_HELP.goals} Five a week, one a workday.`, 'What Weekly Goals are');
    h.createSpan({ cls: 'iplan-wghead-count', text: weeklyGoalStatusText(goals) });
    const done = goals.filter((g) => isDone(g)).length;
    // 1.12.1: no goals yet says "None yet" and stops: no row of empty pips
    if (goals.length) {
      const pips = h.createSpan({ cls: 'iplan-pips', attr: { role: 'img', 'aria-label': `${done} of ${goals.length} Weekly Goals done` } });
      for (const p of weeklyGoalPips(goals)) pips.createEl('i', { cls: `iplan-pip is-${p}` });
    }
    // 1.14.0: past five, one quiet glyph and line, never red.
    if (goals.length > WEEKLY_GOAL_LIMIT) {
      const m = h.createSpan({ cls: 'iplan-wghead-more', attr: { title: VIEW_HELP.sixth } });
      setIcon(m.createSpan({ cls: 'iplan-wghead-more-icon', attr: { 'aria-hidden': 'true' } }), 'circle-alert');
      m.createSpan({ text: weeklyGoalOverText(goals.length) });
    }
    const noDay = goals.filter((g) => !g.plannedDay && !isDone(g));
    if (noDay.length) {
      const chips = h.createSpan({ cls: 'iplan-wghead-noday' });
      chips.createSpan({ cls: 'iplan-wghead-noday-label', text: 'No day yet' });
      for (const g of noDay) {
        const c = chips.createEl('button', { cls: 'iplan-wg-chip', attr: { type: 'button', draggable: 'true', 'aria-label': `${g.title}, no day yet. Drag it onto a day, or open its menu.` } });
        setIcon(c.createSpan({ cls: 'iplan-wg-chip-star', attr: { 'aria-hidden': 'true' } }), 'star');
        c.createSpan({ text: g.title });
        c.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', g.path); e.dataTransfer.effectAllowed = 'move'; });
        c.addEventListener('click', () => { const r = c.getBoundingClientRect(); showCardMenu(this.plugin, g, this, { x: r.left, y: r.bottom + 2 }); });
      }
    }
    h.createSpan({ cls: 'iplan-wghead-sp' });
    if (visibleDays.some((d) => isWeekendDay(d))) {
      const open = !!this._weekendOpenNow;
      const f = h.createEl('button', { cls: 'iplan-wghead-fold ik-btn ik-btn--sm ik-btn--ghost', text: 'Fold the weekend', attr: { type: 'button', 'aria-pressed': String(!open) } });
      f.addEventListener('click', () => { this.weekendOpen = !open; this.render(); });
    }
    return h;
  }

  // An empty view: a badge, a line, a sentence, and what to do.
  // 1.12.4: the empty week or day as one line above the columns, never in
  // their place.
  /** @param {HTMLElement} el @param {string} title @param {string} text @param {EmptyAction[] | null} [actions] */
  renderEmptyHint(el, title, text, actions) {
    const box = el.createDiv({ cls: 'iplan-empty-hint' });
    const tx = box.createDiv({ cls: 'iplan-empty-hint-text' });
    tx.createSpan({ cls: 'iplan-empty-hint-title', text: title });
    tx.createSpan({ text: ` ${text}` });
    if (actions && actions.length) {
      const row = box.createDiv({ cls: 'iplan-empty-hint-acts' });
      actions.forEach(([label, key, run], i) => {
        const b = row.createEl('button', { cls: `ik-btn ik-btn--sm${i ? ' ik-btn--ghost' : ''}`, attr: { type: 'button' } });
        b.createSpan({ text: label });
        // 1.13.2 (ICOR-33): the masthead's Add task already shows N; here
        // the key is in the tooltip, so one N is in view.
        if (key) { b.setAttribute('aria-keyshortcuts', key); b.setAttribute('title', `${label} (${key})`); }
        b.addEventListener('click', run);
      });
    }
    return box;
  }

  /** @param {HTMLElement} el @param {string} icon @param {string} title @param {string} text @param {EmptyAction[] | null} [actions] */
  renderEmpty(el, icon, title, text, actions) {
    const box = el.createDiv({ cls: 'iplan-empty' });
    setIcon(box.createSpan({ cls: 'iplan-empty-badge', attr: { 'aria-hidden': 'true' } }), icon);
    box.createDiv({ cls: 'iplan-empty-title', text: title });
    box.createDiv({ cls: 'iplan-empty-text', text });
    if (actions && actions.length) {
      const row = box.createDiv({ cls: 'iplan-empty-acts' });
      actions.forEach(([label, key, run], i) => {
        const b = row.createEl('button', { cls: `ik-btn ik-btn--sm${i ? ' ik-btn--ghost' : ''}`, attr: { type: 'button' } });
        b.createSpan({ text: label });
        // 1.13.2 (ICOR-33): the masthead's Add task already shows N; here
        // the key is in the tooltip, so one N is in view.
        if (key) { b.setAttribute('aria-keyshortcuts', key); b.setAttribute('title', `${label} (${key})`); }
        b.addEventListener('click', run);
      });
    }
    return box;
  }

  // The load card: the day's planned time against what a day holds, a
  // meter (deep work, Speedies, the over part after a gap) and its legend.
  /** @param {HTMLElement} parent @param {ReadonlyArray<BoardItem>} items @param {string} day @param {number} capacityHours */
  renderLoadCard(parent, items, day, capacityHours) {
    const L = dayLoadModel(items, day, capacityHours);
    const card = parent.createDiv({ cls: 'iplan-loadcard ik-card' });
    const top = card.createDiv({ cls: 'iplan-loadcard-top' });
    top.createSpan({ cls: 'iplan-loadcard-big', text: fmtDuration(L.minutes) });
    top.createSpan({ cls: 'iplan-loadcard-tx', text: `${L.weekend ? 'planned · weekend' : `planned of ${fmtDuration(L.capacity)}`} · ${L.count} task${L.count === 1 ? '' : 's'}` });
    if (L.over) fillStatus(top, [{ over: L.overText }]);
    const scale = Math.max(L.minutes, L.capacity) || 1;
    const cap = L.capacity || L.minutes;
    const dW = (Math.min(L.deep, cap) / scale) * 100;
    const sW = (Math.max(0, Math.min(L.shallow, cap - L.deep)) / scale) * 100;
    const oW = L.over ? (L.overMin / scale) * 100 : 0;
    const meter = card.createDiv({ cls: 'iplan-loadcard-meter', attr: { role: 'img', 'aria-label': `Deep work ${fmtDuration(L.deep) || '0m'}, Speedies ${fmtDuration(L.shallow) || '0m'}${L.over ? `, ${L.overText}` : ''}` } });
    meter.createEl('i', { cls: 'is-deep' }).style.width = `${dW}%`;
    if (sW) meter.createEl('i', { cls: 'is-speedy' }).style.width = `${sW}%`;
    if (oW) meter.createEl('i', { cls: 'is-over' }).style.width = `${oW}%`;
    const legend = card.createDiv({ cls: 'iplan-loadcard-legend', attr: { 'aria-hidden': 'true' } });
    /** @param {string} cls @param {string} text */
    const key = (cls, text) => { const s = legend.createSpan(); s.createEl('i', { cls }); s.createSpan({ text }); };
    key('is-deep', `Deep work ${fmtDuration(L.deep) || '0m'}`);
    key('is-speedy', `Speedies ${fmtDuration(L.shallow) || '0m'}`);
    if (L.over) key('is-over', 'Over what a day holds');
    // More than ten things: said once, quietly, under the meter.
    if (L.crowded) card.createDiv({ cls: 'iplan-loadcard-note ik-meta', text: L.crowdText });
    return card;
  }

  /* ---- the tray, inside the view (1.12.0) ----
   * Docked on the right (336px) when the view is at least 1200px wide;
   * narrower, it opens over the view from the view action and closes with
   * ✕ or Esc. The tray is the same PlannerTrayView, drawn in here. */
  // 1.12.4: the tray lives in one place, the right sidebar, pinned there and
  // following what is in front (3 Dec: "having it in two locations is
  // bad UX"). The board no longer docks its own copy; this only clears what
  // an older layout left on the board.
  mountTray() {
    const body = this.bodyEl;
    if (body) { body.classList.remove('has-tray'); body.classList.remove('is-tray-over'); }
    if (this.trayDock) this.trayDock.hidden = true;
  }

  // The board's tray button and "Show my tasks": show the sidebar tray, or
  // fold the sidebar away when the tray is already showing there.
  /** @param {boolean} [force] */
  toggleTray(force) {
    const ws = this.app.workspace;
    const leaves = ws.getLeavesOfType(TRAY_VIEW_TYPE);
    const rs = ws.rightSplit;
    const showing = leaves.length > 0 && rs && !rs.collapsed && leaves[0].view && leaves[0].view.containerEl && leaves[0].view.containerEl.isShown && leaves[0].view.containerEl.isShown();
    if (showing && force !== true) { rs.collapse(); return; }
    void this.plugin.openTray(true);
  }

  // The board's own keys (1.12.0), only while the focus is in the view and
  // never while typing: G, L, W, D, T, P, N, S; ⌥← ⌥→ for the week or day.
  // 1.23.3: W on a card makes it a Weekly Goal (as its menu and Context say); W elsewhere shows the week.
  /** @param {KeyboardEvent | null | undefined} e */
  onBoardKey(e) {
    if (!e || e.defaultPrevented) return;
    // 1.23.6 (ICOR-79): Esc on the board, after "Go to the board", back to where that came from (boardEscGoesBack).
    if (e.key === 'Escape' && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.isComposing && this.plugin._boardBackTo
      && boardEscGoesBack(e.target, this.containerEl, Date.now() - (this._menuGoneAt || 0) < BOARD_MENU_GONE_MS)) {
      e.preventDefault();
      this.plugin.boardBack();
      return;
    }
    if (e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const t = /** @type {HTMLElement | null} */ (e.target);
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
      e.preventDefault();
      this.step(e.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    const k = boardLetterKey(e);
    if (!k) return;
    const card = e.target && /** @type {Element} */ (e.target).closest ? /** @type {Element} */ (e.target).closest('.iplan-card[data-path]') : null;
    const path = card ? card.getAttribute('data-path') : null;
    const today = todayStr();
    const run = {
      // G with a card in focus stars it too (the key before 1.23.3); the key shown is W.
      g: () => (path ? this.plugin.starTask(path) : this.plugin.promptHighlight(this.mode === 'week' ? today : (this.day || today))),
      l: () => path && this.plugin.promptLink(path),
      w: () => (path ? this.plugin.starTask(path) : this.setMode('week')),
      d: () => this.setMode('day'),
      t: () => this.setMode('today'),
      p: () => this.plugin.showProjectsIn(this.leaf),
      n: () => new QuickAddModal(this.app, this.plugin).open(),
      s: () => (this.mode === 'today' ? this.plugin.openSpeedyBatch() : null),
    }[/** @type {'g' | 'l' | 'w' | 'd' | 't' | 'p' | 'n' | 's'} */ (k)];
    if (!run || (k === 'l' && !path) || (k === 's' && this.mode !== 'today')) return;
    e.preventDefault();
    void run();
  }

  // ⌥← ⌥→: the previous or next week, or day.
  /** @param {number} n */
  step(n) {
    if (this.lens === 'calendar') {
      const cal = calendarStateOf(this);
      const by = calendarRangeStep(cal.range);
      /** @type {{ range: string, start: string } | undefined} */
      this.cal = { range: cal.range, start: addDays(cal.start, n * by) };
      this.render();
      return;
    }
    if (this.mode === 'week') this.setWeek(addDays(this.weekStart, 7 * n));
    else this.setDay(addDays(this.day || todayStr(), n));
  }

  // Read the week notes the board shows; paint again only when one changed.
  /** @param {string[]} isos */
  async loadWeeks(isos) {
    /** @type {Map<string, WeekModel | null>} */
    const next = new Map();
    for (const iso of isos) {
      /** @type {WeekModel | null} */
      let model = null;
      try { model = await this.plugin.readWeek(iso); } catch { model = null; }
      next.set(iso, model);
    }
    const sig = JSON.stringify([...next.entries()].map(([k, m]) => [k, m ? [m.priorities, m.highlights] : null]));
    if (sig === this._weekSig) return;
    this._weekSig = sig;
    this.weekModels = next;
    this.render();
  }

  // The add row at the end of a lane: quiet until the column is hovered (on
  // an empty lane and on mobile it shows), a field in place when pressed.
  // Enter creates the task in this lane and keeps the field open for the
  // next; Escape, or leaving it empty, closes it. The line is read by
  // parseQuickAdd, so "p1" or "afternoon" still work; a day it names wins
  // over the lane it was typed in.
  // When the week does not fit (the board scrolls sideways), today is the
  // day in view; a week without today starts at its first day.
  /** @param {HTMLElement | null | undefined} board */
  scrollBoardToToday(board) {
    if (!board || !board.isConnected || board.scrollWidth <= board.clientWidth) return;
    const col = board.querySelector('.iplan-day.is-today');
    if (!col) { board.scrollLeft = 0; return; }
    board.scrollLeft += col.getBoundingClientRect().left - board.getBoundingClientRect().left;
  }

  // One day's cell in the habits row: the shared block, with its head as
  // the row's switch (aria-expanded), and a dot per habit for the folded
  // look. An empty cell keeps the row whole on a day without habits.
  /** @param {HabitOccurrence[]} occs @param {string} day @param {string} today @returns {HTMLElement} */
  habitsCell(occs, day, today) {
    const open = this.plugin.settings.boardHabitsOpen === true;
    const block = occs.length
      ? renderHabitsBlock(this.plugin, occs, day, today, this)
      : (() => {
        const b = document.createElement('div');
        b.className = 'iplan-habits is-empty';
        const h = document.createElement('div');
        h.className = 'iplan-habits-head';
        h.textContent = 'No habits';
        b.appendChild(h);
        return b;
      })();
    block.classList.toggle('is-collapsed', !open);
    const head = block.querySelector('.iplan-habits-head');
    if (occs.length) {
      const dots = document.createElement('div');
      dots.className = 'iplan-habits-dots';
      dots.setAttribute('aria-hidden', 'true');
      for (const o of occs) {
        const dot = document.createElement('span');
        dot.className = `iplan-habits-dot${o.checked ? ' is-done' : ''}${o.missed ? ' is-missed' : ''}`;
        dots.appendChild(dot);
      }
      // 1.18.0: the dots sit on the head's one line, after the count (a quiet line per day, never a card).
      if (head) head.appendChild(dots); else block.appendChild(dots);
    }
    if (head) {
      head.setAttribute('role', 'button');
      head.setAttribute('tabindex', '0');
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
      head.setAttribute('aria-label', `${open ? 'Fold' : 'Show'} the habits of the week`);
      const chev = document.createElement('span');
      chev.className = 'iplan-habits-chevron';
      chev.setAttribute('aria-hidden', 'true');
      setIcon(chev, 'chevron-down');
      head.insertBefore(chev, head.firstChild);
      const flip = async () => {
        this.plugin.settings.boardHabitsOpen = !open;
        await this.plugin.saveSettings();
        this.render();
      };
      head.addEventListener('click', (e) => { e.preventDefault(); void flip(); });
      head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void flip(); } });
    }
    return block;
  }

  // 1.14.0 (rec. 3): a half's head. On the week a small "Morning" or
  // "Afternoon" over its cards; on the Day view a group head (.ik-group):
  // fold, the half's name, its count and a + that adds to it.
  /**
   * @param {HTMLElement} part
   * @param {string} day
   * @param {string} half 'am' or 'pm'
   * @param {boolean} isDay
   * @param {number} count
   * @param {boolean} quiet
   * @returns {HTMLDivElement | null}
   */
  renderHalfHead(part, day, half, isDay, count, quiet) {
    const name = half === 'pm' ? 'Afternoon' : 'Morning';
    if (!isDay) {
      if (quiet) return null;
      return part.createDiv({ cls: `iplan-half iplan-half-${half}`, text: name });
    }
    const key = `${day}|${half}`;
    if (!this.foldedHalves) this.foldedHalves = new Set();
    const folded = this.foldedHalves.has(key);
    const head = part.createDiv({ cls: `iplan-half-head ik-group iplan-half-${half}` });
    const fold = head.createEl('button', { cls: 'iplan-half-fold', attr: { type: 'button', 'aria-expanded': String(!folded), 'aria-label': `${folded ? 'Show' : 'Fold'} the ${halfWord(half)}` } });
    setIcon(fold.createSpan({ cls: 'iplan-half-caret', attr: { 'aria-hidden': 'true' } }), folded ? 'chevron-right' : 'chevron-down');
    fold.createSpan({ cls: 'iplan-half-name', text: name });
    fold.createSpan({ cls: 'ct', text: String(count) });
    fold.addEventListener('click', () => { if (folded) this.foldedHalves.delete(key); else this.foldedHalves.add(key); this.render(); });
    const add = head.createEl('button', { cls: 'iplan-half-add ik-icon-btn', attr: { type: 'button', 'aria-label': `Add a task to the ${halfWord(half)}` } });
    setIcon(add, 'plus');
    add.addEventListener('click', () => { this.foldedHalves.delete(key); this.laneAddOpen = key; this.laneAddFocus = true; this.render(); });
    return head;
  }

  /** @param {HTMLElement} lane @param {string} day @param {'am' | 'pm'} half @param {boolean} laneEmpty @param {boolean} isDay */
  renderLaneAdd(lane, day, half, laneEmpty, isDay) {
    const key = `${day}|${half}`;
    const wrap = lane.createDiv({ cls: 'iplan-lane-add' });
    if (laneEmpty) wrap.addClass('is-empty-lane');
    const label = `Add a task to ${fmtDayLabel(day)}, ${half === 'am' ? 'morning' : 'afternoon'}`;
    if (this.laneAddOpen !== key) {
      const btn = wrap.createEl('button', { cls: 'iplan-lane-add-btn ik-btn ik-btn--sm ik-btn--ghost', attr: { type: 'button', 'aria-label': label } });
      setIcon(btn.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
      btn.createSpan({ text: isDay && !laneEmpty ? `Add to the ${halfWord(half)}` : 'Add' });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        /** @type {string | null | undefined} */
        this.laneAddOpen = key;
        /** @type {boolean | undefined} */
        this.laneAddFocus = true;
        this.render();
      });
      return;
    }
    const input = wrap.createDiv({ cls: 'ik-field iplan-add-field' }).createEl('input', {
      cls: 'iplan-add-input iplan-lane-add-input',
      attr: { type: 'text', placeholder: 'e.g. Call the plumber 30m', 'aria-label': label, enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false' },
    });
    input.value = this.laneAddDraft || '';
    input.addEventListener('input', () => { this.laneAddDraft = input.value; });
    const close = () => { this.laneAddOpen = null; this.laneAddDraft = ''; this.render(); };
    input.addEventListener('keydown', (e) => { void (async () => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      input.value = '';
      /** @type {string | undefined} */
      this.laneAddDraft = '';
      this.laneAddFocus = true;
      await this.plugin.addQuickTask(value, { day, half });
    })(); });
    // Deferred for the same reason as the tray's field: blur fires before a
    // click, and closing at once would eat the click that caused it.
    input.addEventListener('blur', () => {
      window.setTimeout(() => {
        // A field the last render replaced is not a field the person left.
        if (!input.isConnected) return;
        if (this.laneAddOpen === key && !(this.laneAddDraft || '').trim() && document.activeElement !== input) close();
      }, 120);
    });
    if (this.laneAddFocus) {
      this.laneAddFocus = false;
      window.setTimeout(() => input.focus(), 0);
    }
  }

  /** @param {HTMLElement} chip @param {CalendarEvent} ev */
  wireEvent(chip, ev) {
    // Cache-rehydrated events render pale + pulsing until a live fetch lands.
    wireEventChip(this.plugin, chip, ev);
    // 1.11.0: the same event in the Calendar lens glides from this chip.
    chip.setAttribute('data-event-key', calendarEventKey(ev));
  }

  // The live day-progress marker on today's column (cockpit's progress rail).
  updateNowRail() {
    if (!this._todayCol || !this._nowRail || !this._todayCol.isConnected) return;
    /** @param {string | null | undefined} hm @param {number} fallback */
    const parse = (hm, fallback) => {
      const m = /^(\d{1,2}):(\d{2})$/.exec(hm || '');
      return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
    };
    const start = parse(this.plugin.settings.dayStart, 480);
    const end = parse(this.plugin.settings.dayEnd, 1080);
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    const pct = Math.max(0, Math.min(1, (mins - start) / Math.max(1, end - start)));
    this._todayCol.style.setProperty('--iplan-now-pct', String(pct));
    this._todayCol.dataset.railState = mins < start ? 'before' : (mins > end ? 'after' : 'on');
    // 1.12.1: no countdown under today any more (the pink meter and
    // "Afternoon · 3h 16m left"); the day's one meter is its load.
  }
}

export {
  noonLine, noonLineText, cardToRefocus, TODAY_VIEW_KEYS, boardTodayKey, SPEEDY_BATCH_KEYS, todayHighlightSlot,
  PLANNER_PAGES, plannerSeg, plannerPagesSeg, renderPlannerMasthead, PLANNER_CHANGE_KINDS, PLANNER_CHANGE_EVENT,
  plannerChangeOf, TOOLTIP_CONTAINER_ROLES, isTooltipContainer, inkTooltips, withInkTooltips, PlannerBoardView,
};
