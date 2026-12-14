/* ICOR Planner: The Agenda (the tray's view). */
import * as IcorKit from '../icor-kit/index.ts';
import { ItemView, Notice, TFile, setIcon, Menu, Platform, setTooltip, Scope } from '../obsidian.js';
import { TRAY_VIEW_TYPE } from '../constants.js';
import { SOURCES, SYNCED_SOURCES, MANUAL_SOURCE, TASK_SOURCES, sourceConfigured } from '../sources/registry.js';
import { todayStr, dueBucketOf, laneSequence } from '../util/dates.js';
import { isDone } from '../model/items.js';
import { leftOverItems } from '../model/quick-add.js';
import { buildItemIndex } from '../model/subtasks.js';
import { capitalize } from '../model/routines.js';
import {
  HABIT_CADENCES, HABIT_CADENCE_NAMES, HABIT_MONTH_DAY_MAX, monthDayOf, habitRowModel,
} from '../model/habits.js';
import { isoWeekOf } from '../model/weeks.js';
import { markInkPlugin, showsSourceMark, typeBadgeEl, sourceMarkEl, renderCard, wireLongPress } from './cards.js';
import { weekdayToggleRow, RenameHabitModal } from './modals.js';
import { weeklyGoalsIn } from '../projects/weekly-goals.js';
import { pickerWhereText, weeklyGoalMissed, weeklyGoalStatusText } from '../interface/parts.js';
import {
  agendaLeftoverLineShown, agendaDueInToday, agendaStep, agendaHintsFor, AGENDA_KEYS, clickRow,
} from '../context/daily-side.js';
import { plannerItems } from '../model/vault-index.js';

/** @typedef {import('../model/completion.js').BoardItem} BoardItem */
/** @typedef {import('../model/items.js').PlannerItem} PlannerItem */
/** @typedef {import('../model/habits.js').Habit} Habit */
/** @typedef {import('../model/routines.js').RoutineOccurrence} RoutineOccurrence */
/** @typedef {import('../sources/ics.js').CalendarEvent} CalendarEvent */
/** @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('../plugin.js').SourceSyncStatus} SourceSyncStatus */
/** @typedef {{ autoRevealedThisSession?: boolean, trayLeafExists?: boolean, rightSplitCollapsed?: boolean }} TrayRevealState */

/* ========================================================================== *
 * The Agenda (the tray's view type, 1.19.0): Today, My tasks (internal id
 * 'sync', kept so no state needs a migration), Weekly Goals (id 'goals'),
 * and Habits as a page reached from Today. The same whatever is in front;
 * see PlannerTrayView below. Before 1.19.0 the tabs followed the board.
 * ========================================================================== */

// A segment's name (the spoken name too).
/** @param {string} tab */
function trayTabLabel(tab) {
  return AGENDA_SEGMENT_LABELS[tab] || capitalize(tab);
}

// The section head, and the whole surface's name for the starred task.
const PINNED_SECTION_HEAD = 'Weekly Goals';

/* ---- the tray's honest empty states (2026-08-30) -----------------------------
 *
 * The bug this replaces: a fresh vault with no keys showed "WAITING FOR THE
 * FIRST SYNC." under all three sources. No sync was coming, because no key
 * existed and syncNow() is never called without one. The message told a new
 * user to wait for something that could not happen, and made an unconfigured
 * plugin look like a broken one.
 *
 * Four states, three of them previously collapsed into one:
 *   unconfigured  no credential. Waiting is a lie; the way out is a CTA.
 *   error         configured, the fetch failed. Say what went wrong.
 *   unsynced      configured, nothing has run yet. NOW waiting is honest.
 *   empty         configured, a healthy fetch, genuinely zero items.
 * and `null`, meaning the list speaks for itself and the tray says nothing.
 *
 * Configuration is checked FIRST and beats a stale status: a user who deletes
 * a key still has last session's ok status in memory, and "Nothing
 * unscheduled" would be the same class of lie one state over.
 */

// Copy per the design system, 2026-08-30. `lead` names NO source on purpose: a list in
// a status line is a settings page leaking into a state report, the section
// heads below already name each source, and a hardcoded list drifts silently
// the day a fifth source is added. "Set up" rather than "add a key" because
// the calendar takes a URL and the mailbox takes a host, an address and an app
// password; "key" was already wrong for two of the four.
const TRAY_COPY = {
  // 0.20.0: the planner works on its own; other apps are extra context. The
  // line sits at the foot of the TASKS tab, quiet, never a warning.
  lead: 'Bring in what you keep in other apps, if you want it here too.',
  leadAction: 'Connect apps',
  unconfigured: () => 'Not connected.',
  connectAction: 'Connect',
  // secretsInStore (0.9.0) is a whole-vault flag, set the first time ANY
  // secret lands in Obsidian's per-device secret store. It rides data.json,
  // so it syncs; the secret itself does not (Store secrets doc: local
  // storage keyed to the vault, per device). A fresh device therefore sees
  // secretsInStore true and its OWN sourceConfigured false at once -- the
  // exact signature of "connected on another device, not this one" rather
  // than "never connected anywhere", and it earns a different sentence and
  // button (Flint's mobile audit, fix 4 / finding 7.2).
  unconfiguredDevice: () => 'Not connected on this device.',
  connectDeviceAction: 'Connect this device',
  unsynced: 'Waiting for the first sync.',
  empty: 'Nothing unscheduled.',
  manualEmpty: 'Nothing added yet. Type a task above, or use + on a day.',
  errorFallback: 'Unavailable.',
};

/**
 * @param {string} source @param {boolean} configured @param {SourceSyncStatus | null | undefined} status
 * @param {number} count the unscheduled list @param {number | undefined} total every manual item there is
 * @param {boolean} [secretsElsewhere] a secret was stored on another device
 */
function trayEmptyState(source, configured, status, count, total, secretsElsewhere) {
  // Manual has no credential and no fetch. `count` is the unscheduled list;
  // `total` is every manual item that exists. The live pass 2026-08-30 caught
  // the two being conflated: with the only manual task dragged onto the board
  // the tray said "nothing added yet", denying a task that exists. The list
  // under a source head is the UNSCHEDULED list, so its empty copy states
  // that ("nothing unscheduled", the same vocabulary as the synced sections)
  // and never where the items went - a done-but-unscheduled item and a pinned
  // pinned to the week both empty this list without being on the board.
  if (source === MANUAL_SOURCE) {
    if (count > 0) return null;
    const everAdded = (total || 0) > 0;
    return { kind: 'empty', text: everAdded ? TRAY_COPY.empty : TRAY_COPY.manualEmpty };
  }
  if (!configured) {
    return secretsElsewhere
      ? { kind: 'unconfigured-device', text: TRAY_COPY.unconfiguredDevice() }
      : { kind: 'unconfigured', text: TRAY_COPY.unconfigured(source) };
  }
  // A configured source reporting no-token means settings and the connector
  // disagree; trust the connector's message rather than inventing one.
  if (status && !status.ok) {
    // `hint` is the second line: what to do. `docUrl` is where.
    return {
      kind: 'error', text: status.message || TRAY_COPY.errorFallback,
      hint: status.hint || null, docUrl: status.docUrl || null,
    };
  }
  if (!status) return count > 0 ? null : { kind: 'unsynced', text: TRAY_COPY.unsynced };
  return count > 0 ? null : { kind: 'empty', text: TRAY_COPY.empty };
}

// The whole-tray view of the connection state, so the renderer can lead with
// ONE setup call to action instead of repeating the same sentence under three
// empty sections. `allCold` is about the three TASK sources only: the calendar
// has no tray section (it never becomes per-item notes), so a calendar-only
// setup still leaves the task tray with nothing to show and still earns the
// lead block.
/** @param {PlannerSettings | null | undefined} settings */
function trayConnectionState(settings) {
  const configured = SYNCED_SOURCES.filter((k) => sourceConfigured(settings, k));
  return {
    configured,
    unconfigured: SYNCED_SOURCES.filter((k) => !sourceConfigured(settings, k)),
    calendar: sourceConfigured(settings, 'calendar'),
    allCold: configured.length === 0,
  };
}

/* ---- opening the board should reveal the tray ----------------------------
 *
 * ...but exactly once per session. A user who collapses the right sidebar or
 * closes the tray has said no, and re-revealing on every board open is
 * fighting them. Session-scoped rather than persisted on purpose: a wrongly
 * recorded "dismissed" that survives a restart is the worse failure, and
 * onClose also fires on plugin unload and workspace reload, so it cannot tell
 * a dismissal from a shutdown.
 *
 * 'already-visible' does NOT spend the one reveal: nothing was forced on
 * anyone, so a later collapse-then-reopen still gets its single nudge.
 */
/** @param {TrayRevealState | null | undefined} state */
function trayRevealDecision(state) {
  const s = state || {};
  if (s.autoRevealedThisSession) return 'none';
  if (!s.trayLeafExists) return 'create-and-reveal';
  if (s.rightSplitCollapsed) return 'reveal';
  return 'already-visible';
}

/** @param {string} decision */
function trayRevealSpendsTurn(decision) {
  return decision === 'create-and-reveal' || decision === 'reveal';
}

// Section model for the AGENDA tab, board-parity by construction: events are
// the week's expanded set (icsEventsForWeek output), tasks the full item list.
// Banding mirrors the board exactly - `allDay || !half` goes to the top band
// (so continuation days of multi-day timed events land there too), timed
// events join tasks planned for today's half in ONE laneSequence per half.
// Done tasks stay in (struck at render, like the board); tasks without a
// planned half are skipped (the board skips them too). Events pass through
// by reference so the stale treatment and the detail modal see the real
// objects. No splitHour parameter: expanded events already carry their half.
// Routine instances (2026-09-04, routineOccurrences output for `today`) join
// the same sequence per half, so the AGENDA tab stays board-parity by
// construction as routines arrive.
/**
 * @param {ReadonlyArray<BoardItem> | null | undefined} items @param {ReadonlyArray<CalendarEvent> | null | undefined} events
 * @param {string} today @param {ReadonlyArray<RoutineOccurrence> | null | undefined} routineOccs
 */
function agendaSections(items, events, today, routineOccs) {
  /** @type {CalendarEvent[]} */
  const allDay = [];
  /** @type {{ am: CalendarEvent[], pm: CalendarEvent[] }} */
  const evHalf = { am: [], pm: [] };
  for (const ev of events || []) {
    if (ev.day !== today) continue;
    if (ev.allDay || !ev.half) allDay.push(ev);
    else evHalf[ev.half === 'am' ? 'am' : 'pm'].push(ev);
  }
  /** @type {{ am: BoardItem[], pm: BoardItem[] }} */
  const taskHalf = { am: [], pm: [] };
  for (const it of items || []) {
    if (it.plannedDay !== today || !it.plannedHalf) continue;
    taskHalf[it.plannedHalf].push(it);
  }
  /** @type {{ am: RoutineOccurrence[], pm: RoutineOccurrence[] }} */
  const routineHalfOf = { am: [], pm: [] };
  for (const occ of routineOccs || []) {
    if (occ.day !== today) continue;
    routineHalfOf[occ.half === 'am' ? 'am' : 'pm'].push(occ);
  }
  return {
    day: today,
    allDay,
    am: laneSequence(evHalf.am, taskHalf.am, routineHalfOf.am),
    pm: laneSequence(evHalf.pm, taskHalf.pm, routineHalfOf.pm),
  };
}

/* 1.19.0 (ICOR-71): the tray is the Agenda. The right sidebar's first tab,
 * pinned, the same whatever is open (spec "design - Agenda and Context
 * sidebar", decisions 1, 7, 8, 9, 11). The view type stays the tray's, so a
 * saved layout keeps its leaf; the name, the icon and the content changed.
 * Three segments: Today (the day as the daily side drew it, with Due and the
 * one Left over line only while no Planner board is in front, rule 5),
 * My tasks (the tray's unplanned list) and Weekly Goals. Habits is a page of
 * its own, reached from the Today status line, with the way back. One
 * section.icor-agenda with one role=tree, so the kit's rows, focus ring and
 * menu apply; keys through an Obsidian Scope while focus is in it. */
/** @type {ReadonlyArray<string>} */
const AGENDA_SEGMENTS = Object.freeze(['today', 'sync', 'goals']);
/** @type {Readonly<Record<string, string>>} */
const AGENDA_SEGMENT_LABELS = Object.freeze({ today: 'Today', sync: 'My tasks', goals: 'Weekly Goals', habits: 'Habits' });
const AGENDA_ICON = 'calendar-clock';

class PlannerTrayView extends ItemView {
  /**
   * @param {import('obsidian').WorkspaceLeaf} leaf
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    /** @type {Record<string, boolean>} the source sections folded by hand */
    this.collapsed = {};
    this.composerOpen = false;
    this.composerDraft = '';
    this._composerWantsFocus = false;
    /** @type {string} */
    this.activeTab = 'today';
    /** @type {import('../model/subtasks.js').ItemIndex | null} */
    this.index = null;          // buildItemIndex, per render
    /** @type {Set<string>} */
    this.expanded = new Set();  // parent paths whose subtask list is open
    /** @type {Scope | null} */
    this._scope = null;
    /** @type {boolean | null} */
    this._ctxFlag = null;       // the Left over rule the Today segment was drawn for
  }

  getViewType() { return TRAY_VIEW_TYPE; }
  getDisplayText() { return 'Agenda'; }
  getIcon() { return AGENDA_ICON; }

  async onOpen() {
    this.contentEl.addClass('iplan-tray-root');
    markInkPlugin(this.contentEl, this.plugin.manifest.id);
    this.contentEl.addClass('iplan-agenda-host');
    // Drop a card on My tasks to unplan it (wired once on the persistent contentEl).
    const el = this.contentEl;
    el.addEventListener('dragover', (e) => {
      if (this.activeTab !== 'sync') return;
      e.preventDefault();
      el.classList.add('is-drop-target');
    });
    el.addEventListener('dragleave', (e) => {
      if (!el.contains(e.relatedTarget)) el.classList.remove('is-drop-target');
    });
    el.addEventListener('drop', (e) => {
      el.classList.remove('is-drop-target');
      if (this.activeTab !== 'sync') return;
      e.preventDefault();
      const path = e.dataTransfer.getData('text/plain');
      if (path) void this.plugin.unassignItem(path);
    });
    // Due and the Left over line follow what is in front: redrawn only when that flips.
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => {
      if (this.activeTab === 'today' && this._ctxFlag !== this.plugin.plannerInFront()) this.render();
    }));
    // 1.20.0: a Planner tab opened, closed or moved in any window (a pop-out) flips it too
    this.registerEvent(this.app.workspace.on('layout-change', () => {
      if (this.activeTab === 'today' && this._ctxFlag !== this.plugin.plannerInFront()) this.render();
    }));
    this.render();
  }
  async onClose() { this.popScope(); this.contentEl.empty(); }

  /** @param {string} tab */
  setTab(tab) {
    if (!AGENDA_SEGMENTS.includes(tab) && tab !== 'habits') return;
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    this.render();
  }

  render() {
    if (!AGENDA_SEGMENTS.includes(this.activeTab) && this.activeTab !== 'habits') this.activeTab = 'today';
    const el = this.contentEl;
    // A repaint keeps the focus where it was: the composer's caret, or the row by its id.
    let focusRow = null;
    try {
      const active = el.ownerDocument && el.ownerDocument.activeElement;
      if (active && el.contains(active)) {
        if (active.classList.contains('iplan-add-input')) this._composerWantsFocus = true;
        const r = active.closest && active.closest('[data-row-id]');
        if (r) focusRow = r.getAttribute('data-row-id');
        else if (active.closest && active.closest('.icor-agenda__seg')) focusRow = 'seg';
      }
    } catch { /* no document in a headless context */ }
    el.empty();
    const today = todayStr();
    const items = plannerItems(this.plugin);
    this.index = buildItemIndex(items);

    const root = el.createEl('section', { cls: 'icor-agenda iplan-cx', attr: { 'aria-label': 'Agenda' } });
    /** @type {HTMLElement | undefined} the Agenda's section, drawn by render */
    this.root = root;
    const bar = root.createDiv({ cls: 'icor-agenda__bar' });
    const segs = bar.createDiv({ cls: 'icor-agenda__segs' });
    const uid = `iplan-agenda-${(this.leaf && /** @type {import('obsidian').WorkspaceLeaf & { id?: string }} */ (this.leaf).id) || 'x'}`;
    // 1.20.0 (ICOR-70): the kit's one segmented control, small, sharing the bar's width
    const segCtl = IcorKit.segmentedControl(segs, {
      id: `${uid}-segs`, label: 'Agenda', size: 'sm', fill: true, value: this.activeTab === 'habits' ? 'today' : this.activeTab,
      options: AGENDA_SEGMENTS.map((tab) => ({ value: tab, label: AGENDA_SEGMENT_LABELS[tab], cls: 'icor-agenda__seg' })),
      onChange: (tab) => this.setTab(tab),
    });
    for (const b of /** @type {NodeListOf<HTMLElement>} */ (segCtl.el.querySelectorAll('.icor-agenda__seg'))) {
      b.id = `${uid}-tab-${b.dataset.value}`;
      b.setAttribute('aria-controls', `${uid}-panel`);
      b.classList.toggle('is-active', b.getAttribute('aria-selected') === 'true');
    }
    const open = bar.createEl('button', { cls: 'clickable-icon icor-agenda__open', attr: { type: 'button', 'aria-label': 'Open the Planner' } });
    setIcon(open, 'calendar');
    try { setTooltip(open, 'Open the Planner'); } catch { /* an older Obsidian */ }
    open.addEventListener('click', () => { void this.plugin.openBoard(); });

    const body = root.createDiv({ cls: 'icor-agenda__body', attr: { role: 'tabpanel', id: `${uid}-panel`, 'aria-labelledby': `${uid}-tab-${this.activeTab === 'habits' ? 'today' : this.activeTab}` } });
    const tree = body.createDiv({ cls: 'icor-agenda__tree', attr: { role: 'tree', 'aria-label': AGENDA_SEGMENT_LABELS[this.activeTab] } });
    if (this.activeTab === 'today') this.renderToday(tree, items);
    else if (this.activeTab === 'goals') this.renderGoals(tree, items);
    else if (this.activeTab === 'habits') this.renderHabitsPage(tree);
    else this.renderSync(tree, items, today);
    const foot = root.createDiv({ cls: 'ik-hints ik-hints--bar icor-agenda__foot' });
    foot.hidden = true;
    this.wireKeys(root);
    this.roving();
    if (focusRow === 'seg') { const s = /** @type {HTMLElement | null} */ (root.querySelector('.icor-agenda__seg[aria-selected="true"]')); if (s) s.focus(); }
    else if (focusRow) {
      const rows = this.rows();
      const again = rows.find((r) => r.getAttribute('data-row-id') === focusRow) || rows[0];
      if (again) this.focusRow(again);
    }
    // A control in a habit row writes the note, the note re-renders the
    // tray, and the control that had the keyboard is gone with the old DOM:
    // hand the caret back to its successor.
    if (this._habitFocus) {
      const { path, selector } = this._habitFocus;
      this._habitFocus = null;
      const again = selector ? /** @type {HTMLElement | null} */ (el.querySelector(`.iplan-habit-row[data-path="${CSS.escape(path)}"] ${selector}`)) : null;
      if (again) again.focus();
    }
  }

  // Today: the daily side's Agenda, drawn here (decision 7), then Due and the
  // Left over line while no Planner board shows them beside (decision 8).
  /** @param {HTMLElement} tree @param {ReadonlyArray<PlannerItem>} items */
  renderToday(tree, items = []) {
    const inFront = this.plugin.plannerInFront();
    this._ctxFlag = inFront;
    this.plugin.drawAgendaToday(tree, { leftoverLine: agendaLeftoverLineShown(inFront), due: agendaDueInToday(inFront) });
    const count = items.filter((it) => it.source === MANUAL_SOURCE && !it.plannedDay && !isDone(it)).length;
    if (count) clickRow(IcorKit.kitRow, tree, { id: 'my-unscheduled', title: `${count} unplanned · My tasks`, kind: 'more', glyph: { icon: 'inbox' }, onOpen: () => this.setTab('sync'), hints: '↵:show My tasks' });
  }

  // Habits, from the status line's "Habits 1 of 2": its own page with the way back.
  /** @param {HTMLElement} tree */
  renderHabitsPage(tree) {
    const back = clickRow(IcorKit.kitRow, tree, { id: 'habits-back', title: 'Today', kind: 'more', glyph: { icon: 'arrow-left' }, onOpen: () => this.setTab('today'), hints: '↵:back to Today;↑↓:move;esc:back' });
    back.classList.add('iplan-agenda-back');
    this.renderHabits(tree);
  }

  /* ---- keys: one tree, a Scope while focus is in it (decision 9) ---- */
  /** @returns {HTMLElement[]} */
  rows() {
    if (!this.root) return [];
    return [.../** @type {NodeListOf<HTMLElement>} */ (this.root.querySelectorAll('.icor-agenda__body [role="treeitem"]'))].filter((r) => !r.closest('.ids-group.is-folded > .ids-group__rows'));
  }
  roving() {
    const list = this.rows();
    if (!list.length || list.some((r) => r.tabIndex === 0)) return;
    for (const r of list) r.tabIndex = -1;
    list[0].tabIndex = 0;
  }
  /** @param {HTMLElement | null | undefined} row */
  focusRow(row) {
    if (!row || !this.root) return;
    for (const r of /** @type {NodeListOf<HTMLElement>} */ (this.root.querySelectorAll('[role="treeitem"][tabindex="0"]'))) if (r !== row) r.tabIndex = -1;
    row.tabIndex = 0;
    row.focus({ preventScroll: true });
    if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }
  // The row focus lands on: the Highlight (or its empty slot), else a decision, else the first.
  landingRow() {
    const list = this.rows();
    return list.find((r) => r.dataset.highlight === 'true') || list.find((r) => r.dataset.decision === 'true') || list.find((r) => !r.dataset.head) || list[0] || null;
  }
  /** @param {HTMLElement} root */
  hints(root) {
    const foot = /** @type {HTMLElement | null} */ (root.querySelector('.icor-agenda__foot'));
    if (!foot) return;
    const doc = root.ownerDocument;
    const cur = doc.activeElement;
    const inside = !!cur && root.contains(cur) && !Platform.isMobile;
    foot.hidden = !inside;
    root.classList.toggle('has-focus', inside);
    if (!inside) return;
    const row = /** @type {HTMLElement | null} */ (cur.closest && cur.closest('[role="treeitem"]'));
    foot.empty();
    for (const [k, l] of agendaHintsFor(row ? { hints: row.dataset.hints || '', head: !!row.dataset.head, decision: row.dataset.decision === 'true' } : null)) {
      const s = foot.createSpan({ cls: 'ik-hint' });
      s.createEl('kbd', { cls: 'ik-key ik-key--quiet', text: k });
      s.createSpan({ cls: 'ik-hint__label', text: l });
    }
  }
  /** @param {HTMLElement} root */
  wireKeys(root) {
    root.addEventListener('focusin', (ev) => {
      // Entered by a click or Tab, not "Agenda: go to": Esc still goes back to the main view.
      if (!this._scope && !this.plugin._agendaBackTo && typeof this.plugin.rememberAgendaBack === 'function' && !(ev.relatedTarget && root.contains(/** @type {Node} */ (ev.relatedTarget)))) this.plugin.rememberAgendaBack(/** @type {HTMLElement | null} */ (ev.relatedTarget) || null);
      const item = /** @type {HTMLElement | null} */ (ev.target && /** @type {HTMLElement} */ (ev.target).closest ? /** @type {HTMLElement} */ (ev.target).closest('[role="treeitem"]') : null);
      if (item) { for (const r of /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[role="treeitem"][tabindex="0"]'))) if (r !== item) r.tabIndex = -1; item.tabIndex = 0; }
      this.pushScope(root);
      this.hints(root);
    });
    root.addEventListener('focusout', () => window.setTimeout(() => { if (!root.contains(root.ownerDocument.activeElement)) this.popScope(); this.hints(root); }, 0));
    root.addEventListener('icor-daily:changed', () => this.roving());
    // Without a Scope (an older Obsidian, the tests) the same keys come through the DOM.
    root.addEventListener('keydown', (ev) => {
      if (ev.defaultPrevented || this._scope) return;
      if (this.onKey(root, ev)) { ev.preventDefault(); ev.stopPropagation(); }
    });
  }
  /** @param {HTMLElement} root */
  pushScope(root) {
    if (this._scope || typeof Scope !== 'function' || !this.app.keymap) return;
    const s = new Scope(this.app.scope);
    // The handler reads the Agenda's root at the key (a repaint makes a new one while the Scope stays).
    void root;
    for (const [mods, key] of AGENDA_KEYS) s.register(mods, key, (ev) => (this.root && this.onKey(this.root, ev) ? false : true));
    this.app.keymap.pushScope(s);
    this._scope = s;
  }
  popScope() {
    if (this._scope && this.app.keymap) this.app.keymap.popScope(this._scope);
    this._scope = null;
  }
  /** @param {HTMLElement} row @param {string} key */
  rowKey(row, key) {
    const ev = new CustomEvent('icor-daily:key', { detail: { key }, bubbles: true, cancelable: true });
    row.dispatchEvent(ev);
    return ev.defaultPrevented;
  }
  /** @param {HTMLElement} root @param {KeyboardEvent} ev */
  onKey(root, ev) {
    const doc = root.ownerDocument;
    const cur = doc.activeElement;
    // Focus left the Agenda without a focusout (a repaint took the row away): the Scope goes.
    if (!cur || !root.contains(cur)) { if (this._scope) this.popScope(); return false; }
    if (cur.closest && cur.closest('.ids-menu')) return false;
    if (cur.matches && cur.matches('input, textarea, select, [contenteditable="true"]')) return false;
    const list = this.rows();
    const row = /** @type {HTMLElement | null} */ (cur.closest ? cur.closest('[role="treeitem"]') : null);
    const at = row ? list.indexOf(row) : -1;
    const mod = Platform.isMacOS ? ev.metaKey : ev.ctrlKey;
    const key = ev.key;
    if (mod && key === 'Enter') return row ? this.rowKey(row, 'mod+enter') : false;
    if (ev.altKey || ev.metaKey || ev.ctrlKey) return false;
    if (key === 'Escape') { this.plugin.agendaBack(); return true; }
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      if (!row) { this.focusRow(key === 'ArrowUp' || key === 'End' ? list[list.length - 1] : list[0]); return true; }
      this.focusRow(list[agendaStep(at, list.length, key)]);
      return true;
    }
    if (key === '[' || key === ']') {
      const i = AGENDA_SEGMENTS.indexOf(this.activeTab === 'habits' ? 'today' : this.activeTab);
      const to = AGENDA_SEGMENTS[key === '[' ? Math.max(0, i - 1) : Math.min(AGENDA_SEGMENTS.length - 1, i + 1)];
      if (to !== this.activeTab) { this.setTab(to); const r = this.landingRow(); if (r) this.focusRow(r); }
      return true;
    }
    if (key === 'ContextMenu' || (key === 'F10' && ev.shiftKey) || key === '.') return row ? this.rowKey(row, 'menu') : false;
    if (!row) return false;
    const isHead = !!row.dataset.head;
    if (isHead) {
      const expanded = row.getAttribute('aria-expanded') === 'true';
      const fold = (/** @type {boolean} */ open) => { row.dispatchEvent(new CustomEvent('icor-daily:fold', { detail: { open }, cancelable: true })); this.roving(); this.focusRow(row); };
      if (key === 'ArrowLeft') { if (expanded) fold(false); return true; }
      if (key === 'ArrowRight') { if (!expanded) fold(true); else if (list[at + 1]) this.focusRow(list[at + 1]); return true; }
      if (key === 'Enter' || key === ' ') { fold(!expanded); return true; }
    }
    if (key === 'ArrowLeft') { const g = row.closest('.ids-group'); const h = /** @type {HTMLElement | null} */ (g && g.querySelector('.ids-group__head')); if (h) this.focusRow(h); return true; }
    if (key === 'ArrowRight') return true;
    if (key === 'Enter' || key === ' ') return this.rowKey(row, 'enter');
    if (/^[a-z]$/i.test(key)) return this.rowKey(row, key.toLowerCase());
    return false;
  }

  /* ---- HABITS: your My Life habits, their rhythm set in place (0.21.0) -- */
  /** @param {HTMLElement} el */
  renderHabits(el) {
    const s = this.plugin.settings;
    const all = (this.plugin.habits || []).slice().sort((a, b) => a.name.localeCompare(b.name));
    const live = all.filter((h) => h.status !== 'abandoned');
    const abandoned = all.filter((h) => h.status === 'abandoned');
    const legacy = s.habitsEnabled === false ? [] : (this.plugin.legacyHabits || []);
    const sec = el.createDiv({ cls: 'iplan-tray-section' });
    const head = sec.createDiv({ cls: 'iplan-tray-section-head ik-section-head' });
    head.createSpan({ text: 'Habits' });
    const tools = head.createDiv({ cls: 'iplan-habits-tools' });
    const newBtn = tools.createEl('button', { cls: 'iplan-action is-quiet ik-btn ik-btn--sm ik-btn--ghost', attr: { type: 'button', 'aria-label': 'New habit' } });
    setIcon(newBtn.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
    newBtn.createSpan({ text: 'New' });
    newBtn.addEventListener('click', () => { void this.plugin.openNewHabit(); });
    const body = sec.createDiv({ cls: 'iplan-tray-section-body' });
    if (s.habitsEnabled === false) {
      body.createDiv({ cls: 'iplan-tray-note', text: 'Habits are off in settings.' });
      return;
    }
    body.createDiv({ cls: 'iplan-tray-note', text: 'Choose Weekly to select several days. Select each day you want. A weekly count without fixed days has no automatic target.' });
    // Planner habit notes from before 0.21.0: one line, one action.
    if (legacy.length) {
      const note = body.createDiv({ cls: 'iplan-tray-note is-unconfigured iplan-habits-move' });
      note.createSpan({ text: `${legacy.length} habit${legacy.length === 1 ? '' : 's'} still in ${this.plugin.habitsFolder()}. Your habits live in My Life now.` });
      const move = note.createEl('button', { cls: 'iplan-action ik-btn ik-btn--sm', text: 'Move to My Life', attr: { type: 'button' } });
      move.addEventListener('click', () => { void (async () => { move.disabled = true; await this.plugin.moveLegacyHabits(); })(); });
    }
    if (!live.length) {
      body.createDiv({ cls: 'iplan-tray-note', text: 'No habits yet. Create one, or give a note type: habit.' });
    }
    for (const h of live) body.appendChild(this.renderHabitRow(h));
    // Abandoned habits sit in a collapsed section at the bottom, each with
    // the same menu (Restart in place of Pause and Abandon).
    if (abandoned.length) {
      const asec = el.createDiv({ cls: `iplan-tray-section iplan-habits-archived${this._archivedOpen ? '' : ' is-collapsed'}` });
      const ahead = asec.createEl('button', {
        cls: 'iplan-habits-archived-head',
        attr: { type: 'button', 'aria-expanded': this._archivedOpen ? 'true' : 'false' },
      });
      ahead.createSpan({ text: 'Abandoned' });
      ahead.createSpan({ cls: 'iplan-tray-count', text: String(abandoned.length) });
      ahead.addEventListener('click', () => {
        this._archivedOpen = !this._archivedOpen;
        asec.classList.toggle('is-collapsed', !this._archivedOpen);
        ahead.setAttribute('aria-expanded', this._archivedOpen ? 'true' : 'false');
      });
      const abody = asec.createDiv({ cls: 'iplan-tray-section-body' });
      for (const h of abandoned) abody.appendChild(this.renderHabitRow(h));
    }
    const foot = el.createDiv({ cls: 'iplan-tray-foot' });
    foot.createSpan({ text: 'A habit is your My Life note: its rhythm is set here. Check-ins go in a table at its end.' });
  }

  // One row: the name (a button that opens the note), the status chip, the
  // menu button; then the cadence field and, beside it, the weekday toggles
  // (live for weekly, the implied days inert for daily and weekdays) or the
  // day-of-month field (monthly). Right-click and long-press open the same
  // menu as the button.
  /** @param {Habit} h */
  renderHabitRow(h) {
    const m = habitRowModel(h);
    const row = document.createElement('div');
    row.className = `iplan-habit-row${m.quiet ? ' is-quiet' : ''}`;
    row.setAttribute('data-path', h.path);
    const top = row.createDiv({ cls: 'iplan-habit-row-head' });
    top.appendChild(typeBadgeEl(document, 'habit', 'iplan-habit-row-badge'));
    const name = top.createEl('button', {
      cls: 'iplan-habit-name', text: h.name,
      attr: { type: 'button', 'aria-label': `Open ${h.name}` },
    });
    name.addEventListener('click', () => this.openHabitNote(h.path));
    top.createSpan({ cls: 'iplan-chip ik-chip', text: m.statusLabel });
    const menuBtn = top.createEl('button', {
      cls: 'iplan-nav-btn iplan-habit-menu-btn ik-icon-btn',
      attr: { type: 'button', 'aria-label': `Menu for ${h.name}`, 'aria-haspopup': 'menu' },
    });
    setIcon(menuBtn, 'more-horizontal');
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const r = menuBtn.getBoundingClientRect();
      this.habitMenu(h, row).showAtPosition({ x: r.left, y: r.bottom });
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.habitMenu(h, row).showAtPosition({ x: e.clientX, y: e.clientY });
    });
    wireLongPress(row, (pos) => this.habitMenu(h, row).showAtPosition(pos));
    const sched = row.createDiv({ cls: 'iplan-habit-sched' });
    const select = sched.createEl('select', { cls: 'iplan-habit-select', attr: { 'aria-label': `Cadence for ${h.name}` } });
    // A habit with no rhythm yet offers one; picking it writes the cadence.
    if (m.noRhythm) select.createEl('option', { value: '', text: 'Set a rhythm' });
    for (const c of HABIT_CADENCES) select.createEl('option', { value: c, text: HABIT_CADENCE_NAMES[c] });
    select.value = h.cadence || '';
    select.addEventListener('change', () => {
      if (!select.value) return;
      this._habitFocus = { path: h.path, selector: 'select.iplan-habit-select' };
      this.habitWrite(() => this.plugin.setHabitCadence(h.path, select.value));
    });
    if (m.monthDayField) {
      const wrap = sched.createDiv({ cls: 'iplan-habit-monthday' });
      wrap.createSpan({ cls: 'iplan-habit-monthday-label', text: 'Day', attr: { 'aria-hidden': 'true' } });
      // No month_day in the note: the field is empty (the board reads
      // the 1st) with the 1st as its placeholder, so the person sees a
      // day to set rather than one the note never carried.
      const input = wrap.createEl('input', {
        cls: 'iplan-habit-monthday-input',
        attr: { type: 'number', min: '1', max: String(HABIT_MONTH_DAY_MAX), inputmode: 'numeric', placeholder: '1', 'aria-label': `Day of the month for ${h.name}` },
      });
      const shown = m.monthDay === null ? '' : String(m.monthDay);
      input.value = shown;
      input.addEventListener('change', () => {
        const n = monthDayOf(input.value);
        if (n === null) { input.value = shown; return; }
        input.value = String(n);
        this._habitFocus = { path: h.path, selector: 'input.iplan-habit-monthday-input' };
        this.habitWrite(() => this.plugin.setHabitMonthDay(h.path, n));
      });
    } else {
      // The row paints from its own copy so a toggle shows at once; the
      // note's re-render brings the truth a moment later.
      let current = m.weekdays;
      weekdayToggleRow(sched, () => current, async (codes) => {
        current = codes;
        const active = /** @type {HTMLElement | null} */ (row.ownerDocument && row.ownerDocument.activeElement);
        const day = active && active.dataset ? active.dataset.day : null;
        this._habitFocus = { path: h.path, selector: day ? `[data-day="${day}"]` : null };
        await this.plugin.setHabitDays(h.path, codes);
      }, `Weekdays for ${h.name}`, { disabled: !m.weekdaysEditable });
    }
    return row;
  }

  // A write from a row control: the failure, if any, is said in a Notice
  // (the row itself re-renders from the note either way).
  /** @param {() => unknown} fn */
  habitWrite(fn) {
    Promise.resolve().then(fn).catch((/** @type {Error | null | undefined} */ e) => { new Notice(`Planner: ${(e && e.message) || e}`); this.render(); });
  }
  /** @param {string} path */
  openHabitNote(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) void this.app.workspace.getLeaf('tab').openFile(file);
  }
  // The row menu. No delete here: the habit is your note, deleted where
  // you keep it.
  /** @param {Habit} h @param {HTMLElement} row */
  habitMenu(h, row) {
    const menu = new Menu();
    menu.addItem((mi) => mi.setTitle('Rename').setIcon('pencil').onClick(() => new RenameHabitModal(this.app, this.plugin, h).open()));
    if (h.status === 'abandoned') {
      menu.addItem((mi) => mi.setTitle('Restart').setIcon('rotate-ccw').onClick(() => this.habitWrite(() => this.plugin.setHabitStatus(h.path, 'active'))));
    } else {
      const paused = h.status === 'paused';
      menu.addItem((mi) => mi.setTitle(paused ? 'Resume' : 'Pause').setIcon(paused ? 'play' : 'pause')
        .onClick(() => this.habitWrite(() => this.plugin.setHabitStatus(h.path, paused ? 'active' : 'paused'))));
      menu.addItem((mi) => mi.setTitle('Abandon').setIcon('archive').onClick(() => this.habitWrite(() => this.plugin.setHabitStatus(h.path, 'abandoned'))));
    }
    menu.addSeparator();
    menu.addItem((mi) => mi.setTitle('Open habit').setIcon('file-text').onClick(() => this.openHabitNote(h.path)));
    menu.addItem((mi) => mi.setTitle('Open check-ins').setIcon('calendar-check').onClick(() => this.plugin.openTask(h.path)));
    return menu;
  }

  /* ---- WEEKLY GOALS: only the tasks that are Weekly Goals ---- */
  // 1.12.0: this week's Weekly Goals, done or not: each with its day and
  // what it moves. Foot: Star a task G, and Suggest Weekly Goals.
  /** @param {HTMLElement} el @param {ReadonlyArray<PlannerItem>} items */
  renderGoals(el, items) {
    const today = todayStr();
    const goals = weeklyGoalsIn(items, isoWeekOf(today), today);
    const sec = el.createDiv({ cls: 'iplan-tray-section' });
    const head = sec.createDiv({ cls: 'iplan-tray-section-head ik-section-head' });
    head.createSpan({ text: 'Weekly Goals' });
    head.createSpan({ cls: 'iplan-task-section-count', text: weeklyGoalStatusText(goals) });
    const body = sec.createDiv({ cls: 'iplan-tray-section-body' });
    if (!goals.length) {
      body.createDiv({ cls: 'iplan-tray-note', text: 'No Weekly Goals yet. Star up to five tasks, one a workday.' });
    }
    for (const g of goals) {
      const where = body.createDiv({ cls: 'iplan-tray-goal-where ik-meta' });
      where.createSpan({ text: pickerWhereText(g, today) });
      if (weeklyGoalMissed(g, today)) where.createSpan({ cls: 'iplan-tray-goal-missed', text: ' · Not done' });
      body.appendChild(renderCard(this.plugin, g, 'tray', this));
    }
    const foot = sec.createDiv({ cls: 'iplan-tray-foot' });
    // 1.13.2 (ICOR-33): G is in the tooltip, not a cap on the button.
    const star = foot.createEl('button', { cls: 'ik-btn ik-btn--sm', attr: { type: 'button', 'aria-keyshortcuts': 'G', title: 'Star a task (G)' } });
    setIcon(star.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'star');
    star.createSpan({ text: 'Star a task' });
    star.addEventListener('click', () => this.plugin.promptHighlight(null));
    const sug = foot.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--ghost iplan-suggest', attr: { type: 'button', title: 'From the open tasks of your started projects and your habits' } });
    setIcon(sug.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'sparkles');
    sug.createSpan({ text: 'Suggest Weekly Goals' });
    sug.addEventListener('click', () => this.plugin.suggestWeeklyGoals());
  }

  /* ---- the add-a-task composer (2026-08-30) ---------------------------------
   *
   * Chrome: the first element below the tab strip, and its position never
   * moves. Clicking the trigger replaces the trigger row with the input row IN
   * PLACE, so nothing jumps and no new region opens. Escape restores the
   * trigger. Enter commits and keeps the field open for the next one; Enter on
   * an empty field does nothing and stays open (no error state, no red).
   * Commit feedback is the row appearing in MANUAL, nothing more.
   */
  openComposer() {
    this.composerOpen = true;
    this._composerWantsFocus = true;
    this.render();
  }

  closeComposer() {
    this.composerOpen = false;
    this.composerDraft = '';
    this._composerWantsFocus = false;
    this.render();
  }

  /** @param {string} value */
  async commitComposer(value) {
    const path = await this.plugin.addQuickTask(value);
    if (!path) return false;
    this.composerDraft = '';
    // Keep the field open and focused for a second entry: capture is a burst
    // activity, and reopening the trigger between two tasks costs a click each
    // time. emitModelChanged re-renders us, so the flag is what survives.
    this._composerWantsFocus = true;
    return true;
  }

  /** @param {HTMLElement} el */
  renderComposer(el) {
    // 1.6.0 (review #16): not a second Add task. The board's Add task (N)
    // is the one way to add a task; this is the foot of My tasks, a quiet
    // row that jots a card into this list, to drag onto the week later.
    const wrap = el.createDiv({ cls: 'iplan-tray-add' });
    if (!this.composerOpen) {
      const btn = wrap.createEl('button', {
        cls: 'iplan-tray-jot',
        attr: { type: 'button', 'aria-label': 'Jot a card into My tasks, to plan later' },
      });
      setIcon(btn.createSpan({ cls: 'iplan-tray-jot-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
      btn.createSpan({ text: 'Jot a task for later' });
      btn.addEventListener('click', () => this.openComposer());
      return;
    }
    const input = wrap.createDiv({ cls: 'ik-field iplan-add-field' }).createEl('input', {
      cls: 'iplan-add-input',
      attr: {
        type: 'text', placeholder: 'e.g. Call the plumber tomorrow p2',
        'aria-label': 'A task for later', enterkeyhint: 'done',
        autocomplete: 'off', spellcheck: 'false',
      },
    });
    input.value = this.composerDraft || '';
    input.addEventListener('input', () => { this.composerDraft = input.value; });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); this.closeComposer(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const value = input.value.trim();
      if (!value) return;              // nothing to say, nothing to complain about
      input.value = '';
      this.composerDraft = '';
      void this.commitComposer(value);
    });
    // Blur closes an EMPTY field so the trigger comes back; a field with a
    // draft in it stays, because losing typed text to a stray click is worse
    // than an input that outstays its welcome.
    //
    // Deferred, and that is not cosmetic: blur fires BEFORE click, and
    // closeComposer re-renders the whole tray. Closing synchronously would
    // destroy the card the user just pressed on before its click handler ever
    // ran, so clicking a card while the composer was open would do nothing.
    input.addEventListener('blur', () => {
      window.setTimeout(() => {
        if (this.composerOpen && !(this.composerDraft || '').trim()
          && document.activeElement !== input) this.closeComposer();
      }, 120);
    });
    // Focus only when WE opened it. A re-render triggered by a sync landing
    // must never yank the caret out of whatever the user is typing in.
    if (this._composerWantsFocus) {
      this._composerWantsFocus = false;
      input.focus();
      const n = input.value.length;
      try { input.setSelectionRange(n, n); } catch { /* not all inputs support it */ }
    }
  }

  /* ---- SYNC: the classic tray (goals pinned + unscheduled by source) ---- */
  /** @param {HTMLElement} el @param {ReadonlyArray<PlannerItem>} items @param {string} today */
  renderSync(el, items, today) {
    const resolved = this.plugin.withSecrets();
    const conn = trayConnectionState(resolved);

    // 1. The composer (1.6.0): at the foot of My tasks, below; the board's
    //    Add task is the one Add task.

    // 2. Left over (1.19.0, ICOR-71): not here. The list is the Planner's
    //    Context part beside a Planner board, and one line in the Agenda's
    //    Today otherwise: never on screen twice (rule 5).
    const leftOver = leftOverItems(items, today);

    /* ---- the week's pinned tasks, on top of the lists ---- */
    // A pinned task left over from an earlier day shows once, in Left over,
    // where its action is.
    const leftOverPaths = new Set(leftOver.map((i) => i.path));
    const goals = items.filter((i) => i.weeklyGoal && !isDone(i) && !leftOverPaths.has(i.path));
    if (goals.length) {
      const sec = el.createDiv({ cls: 'iplan-tray-section' });
      sec.createDiv({ cls: 'iplan-tray-section-head ik-section-head', text: PINNED_SECTION_HEAD });
      for (const g of goals) sec.appendChild(renderCard(this.plugin, g, 'tray', this));
    }

    /* ---- unscheduled, by source ---- */
    const bucketRank = { overdue: 0, today: 1, upcoming: 2, none: 3 };
    for (const key of TASK_SOURCES) {
      // MY TASKS always shows (0.20.0): with nothing connected it is the
      // planner's own list, and its empty line says how to fill it. The
      // synced heads show only once one of them is connected: three heads
      // of nothing, in a state where nothing can arrive, are noise.
      if (key !== MANUAL_SOURCE && conn.allCold) continue;

      const meta = SOURCES[key];
      const configured = sourceConfigured(resolved, key);
      const st = this.plugin.syncStatus[key];
      const list = items
        .filter((i) => i.source === key && !i.plannedDay && !isDone(i) && !i.weeklyGoal)
        .sort((a, b) => {
          const br = bucketRank[dueBucketOf(a.due, today)] - bucketRank[dueBucketOf(b.due, today)];
          if (br) return br;
          if (a.priority !== b.priority) return a.priority - b.priority;
          return (a.due || '9999').localeCompare(b.due || '9999');
        });

      const sec = el.createDiv({ cls: 'iplan-tray-section' });
      const headRow = sec.createDiv({ cls: 'iplan-tray-section-head ik-section-head is-clickable' });
      if (showsSourceMark(key)) headRow.appendChild(sourceMarkEl(key));
      headRow.createSpan({ text: meta.label });
      headRow.createSpan({ cls: 'iplan-tray-count', text: String(list.length) });
      const body = sec.createDiv({ cls: 'iplan-tray-section-body' });
      if (this.collapsed[key]) sec.addClass('is-collapsed');
      headRow.addEventListener('click', () => {
        this.collapsed[key] = !this.collapsed[key];
        sec.classList.toggle('is-collapsed', this.collapsed[key]);
      });

      // The one authority on what this section is allowed to claim.
      const total = key === MANUAL_SOURCE
        ? items.filter((i) => i.source === MANUAL_SOURCE).length
        : undefined;
      const state = trayEmptyState(key, configured, st, list.length, total, resolved.secretsInStore === true);
      if (state && (state.kind === 'unconfigured' || state.kind === 'unconfigured-device')) {
        const note = body.createDiv({ cls: 'iplan-tray-note is-unconfigured' });
        note.createSpan({ text: state.text });
        const connect = note.createEl('button', {
          cls: 'iplan-action ik-btn ik-btn--sm',
          attr: { type: 'button', 'aria-label': `Connect ${meta.label}` },
          text: state.kind === 'unconfigured-device' ? TRAY_COPY.connectDeviceAction : TRAY_COPY.connectAction,
        });
        connect.addEventListener('click', () => this.plugin.openPluginSettings());
      } else if (state) {
        const note = body.createDiv({ cls: 'iplan-tray-note', text: state.text });
        if (state.hint) {
          const hintEl = note.createDiv({ cls: 'iplan-tray-note-hint', text: state.hint });
          if (state.docUrl) {
            hintEl.appendText(' ');
            const a = hintEl.createEl('a', { text: 'Open', href: state.docUrl });
            a.addEventListener('click', (e) => { e.preventDefault(); window.open(state.docUrl, '_external'); });
          }
        }
      }
      for (const it of list) body.appendChild(renderCard(this.plugin, it, 'tray', this));
      if (key === MANUAL_SOURCE) this.renderComposer(body);
    }

    // 3. Other apps, optional (0.20.0): one quiet line at the foot while
    //    nothing is connected, never a warning on top.
    if (conn.allCold) {
      const lead = el.createDiv({ cls: 'iplan-tray-lead' });
      lead.createDiv({ cls: 'iplan-tray-lead-text', text: TRAY_COPY.lead });
      const cta = lead.createEl('button', {
        cls: 'iplan-action is-quiet ik-btn ik-btn--sm ik-btn--ghost', attr: { type: 'button' }, text: TRAY_COPY.leadAction,
      });
      cta.addEventListener('click', () => this.plugin.openPluginSettings());
    }

    const foot = el.createDiv({ cls: 'iplan-tray-foot' });
    foot.createSpan({ text: 'Drag a card onto the week. Drop it back here to unschedule.' });
  }
}

export {
  trayTabLabel, PINNED_SECTION_HEAD, TRAY_COPY, trayEmptyState, trayConnectionState, trayRevealDecision,
  trayRevealSpendsTurn, agendaSections, AGENDA_SEGMENTS, AGENDA_SEGMENT_LABELS, AGENDA_ICON, PlannerTrayView,
};
