/* ICOR Planner: Task detail. */
import { ItemView, Notice, TFile, setIcon, Menu, Component, MarkdownRenderer, Modal } from '../obsidian.js';
import { SOURCES } from '../sources/registry.js';
import { DAY_NAMES } from '../core/secrets.js';
import { todayStr, datedPageOn, datedPageOff, mondayOf, addDays, fmtDayNum } from '../util/dates.js';
import { titleFromBasename } from '../util/text.js';
import { itemFromFile, isDone } from '../model/items.js';
import { fmtDuration, showsPriority, shownPriorityRank, cardEditCaps } from '../model/quick-add.js';
import { buildItemIndex, parentOf, childrenOfItem, subtaskCounter } from '../model/subtasks.js';
import { stripFrontmatter } from '../model/routines.js';
import { linkedFileOf } from '../model/habits.js';
import {
  markInkPlugin, showsSourceMark, markCheckState, statusGlyphEl, sourceMarkEl, showCardMenu, showDurationMenu,
  showPriorityMenu, showDueMenu, showPlanMenu,
} from './cards.js';
import { LinkNoteModal } from './link-note.js';
import { mountBodyEditor } from '../projects/weekly-goals.js';
import { PAGE_TYPES } from './routine-pages.js';
import { plannerItems } from '../model/vault-index.js';
import { ROUTINE_TYPE, HABIT_TYPE, HABIT_LOG_TYPE, TASK_VIEW_TYPE } from '../constants.js';
import * as IcorKit from '../icor-kit/index.ts';

/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {import('../plugin.js').IcorPlannerPlugin} IcorPlannerPlugin */
/** @typedef {import('../model/items.js').PlannerItem} PlannerItem */
/** @typedef {import('../interface/parts.js').BoardItem} BoardItem */
/** @typedef {import('./routine-pages.js').PageCtx} PageCtx */
/** @typedef {import('./cards.js').CardView} CardView */
/** @typedef {import('./cards.js').MenuPos} MenuPos */
/** @typedef {ReturnType<IcorPlannerPlugin['alignmentOfItem']>} Alignment Where a task sits on the My Life map, or null. */
/**
 * @typedef {object} TaskDetailRow One row of a task's properties column.
 * @property {string} key
 * @property {string} label
 * @property {string} icon
 * @property {string} text
 * @property {boolean} empty
 * @property {string | null} [tone]
 * @property {string | null} action what the row's button does (taskRowAct); null: read-only
 * @property {string} [sub]
 * @property {string[]} [chips]
 * @property {string | null} [open] a note's path the row opens
 */

/* ========================================================================== *
 * Task detail (0.22.0)
 *
 * A task is an object with a page of its own, the way a task app opens one:
 * the check and the title on top, what the task is about under it, its
 * subtasks, and its properties in a column on the right. A card opens it as
 * a dialog; the dialog opens it full size in a tab, with the same layout. A
 * task note opened anywhere else opens as this page too (the setting "Open
 * tasks as task pages"); "Open as note" shows the plain note.
 *
 * Every edit here goes through the plugin's own task writes (setItemField,
 * renameItem, assignItem, setItemLinkedNote, setItemBody), so a synced task's
 * edit goes back to its source by the same path a card menu's does, and
 * only what cardEditCaps allows can be changed.
 * ========================================================================== */


// Clears a text box's height before it is measured, through Obsidian's
// setCssStyles (the directory's rule); plain elements (tests) drop the
// inline height instead.
/** @param {HTMLElement} el */
function autoHeight(el) {
  if (typeof el.setCssStyles === 'function') el.setCssStyles({ height: 'auto' });
  else el.style.removeProperty('height');
}

// A day the way a task page says it: Today, Tomorrow, Yesterday, else the
// weekday and the date.
/** @param {string | null | undefined} day @param {string} today */
function taskDayText(day, today) {
  if (!day) return '';
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day === addDays(today, -1)) return 'Yesterday';
  const idx = (new Date(day + 'T12:00:00').getDay() + 6) % 7;
  const name = DAY_NAMES[idx];
  return `${name.charAt(0)}${name.slice(1).toLowerCase()} ${fmtDayNum(day)}`;
}

// The properties column, as data: one row per property, in order. `action`
// names what the row's button does; a row without one is read-only.
/**
 * @param {PlannerItem} item @param {import('../core/structure.js').PlannerSettings} settings @param {string} today
 * @param {Alignment | undefined} [align]
 * @returns {TaskDetailRow[]}
 */
function taskDetailRows(item, settings, today, align) {
  const caps = cardEditCaps(item, settings);
  const source = SOURCES[item.source] || { label: item.source };
  /** @type {TaskDetailRow[]} */
  const rows = [];
  rows.push({
    key: 'planned', label: 'Planned', icon: 'calendar-check',
    text: item.plannedDay
      ? `${taskDayText(item.plannedDay, today)}, ${item.plannedHalf === 'pm' ? 'afternoon' : 'morning'}`
      : 'Not planned',
    empty: !item.plannedDay,
    tone: item.plannedDay && item.plannedDay < today && !isDone(item) ? 'overdue' : null,
    action: 'plan',
  });
  let dueText = 'No due date';
  let dueTone = null;
  if (item.due) {
    dueText = taskDayText(item.due, today);
    if (item.due < today && !isDone(item)) {
      const days = Math.round((new Date(today) - new Date(item.due)) / 86400000);
      dueText += ` (${days === 1 ? '1 day' : `${days} days`} ago)`;
      dueTone = 'overdue';
    }
  }
  rows.push({ key: 'due', label: 'Due', icon: 'calendar-clock', text: dueText, empty: !item.due, tone: dueTone, action: caps.due ? 'due' : null });
  if (showsPriority(settings)) {
    rows.push({
      key: 'priority', label: 'Priority', icon: 'flag',
      text: item.priority <= 4 ? `P${item.priority}` : 'No priority',
      empty: item.priority > 4,
      tone: item.priority <= 4 ? `prio-${item.priority}` : null,
      action: caps.priority ? 'priority' : null,
    });
  }
  rows.push({
    key: 'kind', label: 'Kind', icon: item.kind === 'speedy' ? 'zap' : 'list-todo',
    text: item.kind === 'speedy' ? 'Speedy, under 15 minutes' : 'Task, 15 minutes or more',
    empty: false, action: 'kind',
  });
  rows.push({
    key: 'time', label: 'Time', icon: 'timer',
    text: item.durationMinutes ? fmtDuration(item.durationMinutes) : 'No time',
    empty: !item.durationMinutes, action: 'time',
  });
  // 1.12.3: the task's place on the My Life map, named (3 Dec: "why is
  // there no connection to Goal/Project showing up in the task details?").
  // `align` is { part: { name, kind, path }, goal: { name, path } | null,
  // keyElements: [names] } for a task linked to a project or habit.
  const part = align && align.part ? align.part : null;
  const linkLabel = part ? (part.kind === 'habit' ? 'Habit' : 'Project') : (item.linkedNote ? 'Linked to' : 'Project');
  const linkIcon = part ? (part.kind === 'habit' ? 'repeat' : 'folder') : 'link';
  rows.push({ key: 'linked', label: linkLabel, icon: linkIcon, text: item.linkedNote || 'No project or habit', empty: !item.linkedNote, action: 'link' });
  if (part) {
    const goal = align.goal || null;
    const kes = Array.isArray(align.keyElements) ? align.keyElements.filter(Boolean) : [];
    rows.push({ key: 'goal', label: 'Goal', icon: 'target', text: goal ? goal.name : 'No goal', sub: kes.join(', '), empty: !goal, action: null, open: goal && goal.path ? goal.path : null });
  }
  rows.push({ key: 'week', label: 'Weekly Goal', icon: 'star', text: item.weeklyGoal ? 'A Weekly Goal' : 'Not a Weekly Goal', empty: !item.weeklyGoal, action: 'pin' });
  if (item.recurring === true) {
    rows.push({ key: 'repeats', label: 'Repeats', icon: 'repeat', text: item.dueString || 'Yes', empty: false, action: null });
  }
  if (item.tags && item.tags.length) {
    rows.push({ key: 'labels', label: 'Labels', icon: 'tag', text: item.tags.join(', '), chips: item.tags.slice(), empty: false, action: null });
  }
  rows.push({
    key: 'source', label: 'From', icon: 'inbox',
    text: source.label,
    empty: false,
    action: item.url ? 'source' : null,
  });
  return rows;
}

// One task's page, in a host element: rendered from the note, re-rendered
// when the note changes (not while a field is being edited), following the
// note when it is renamed. `ctx.mode` is 'modal' or 'tab'; `ctx.close`,
// `ctx.expand`, `ctx.onPath` and `ctx.onTitle` are the host's hooks.
class TaskDetail {
  /**
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {HTMLElement} host
   * @param {string} path
   * @param {PageCtx} [ctx]
   */
  constructor(plugin, host, path, ctx) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.host = host;
    this.path = path;
    /** @type {PageCtx} */
    this.ctx = ctx || {};
    this.editing = false;
    /** @type {Array<[import('obsidian').Events, import('obsidian').EventRef]>} */
    this.refs = [];
    /** @type {Component | null} */
    this.md = null;
  }

  attach() {
    const mc = this.app.metadataCache;
    const vault = this.app.vault;
    this.refs.push([mc, mc.on('changed', (file) => {
      if (file && file.path === this.path && !this.editing) this.render();
      else if (!this.editing && this.item && file && this.plugin.paths().isInside(file.path)) this.render();
    })]);
    this.refs.push([vault, vault.on('rename', (file, oldPath) => {
      if (oldPath !== this.path) return;
      this.path = file.path;
      if (this.ctx.onPath) this.ctx.onPath(file.path);
      if (!this.editing) this.render();
    })]);
    this.refs.push([vault, vault.on('delete', (file) => {
      if (file && file.path === this.path) this.render();
    })]);
    datedPageOn(this.plugin, this);
    this.render();
  }

  // 1.6.4 (R3-26): "today" and "tomorrow" on the page follow the new day.
  rollDay() { if (!this.editing) this.render(); }

  detach() {
    for (const [src, ref] of this.refs) src.offref(ref);
    this.refs = [];
    datedPageOff(this.plugin, this);
    this.dropEditor();
    if (this.md) { this.md.unload(); this.md = null; }
  }

  // The description editor goes with a repaint or a close; what was typed
  // and not yet saved is saved first (1.3.0).
  dropEditor() {
    const be = this.bodyEditor;
    /** @type {{ editor: import('../projects/weekly-goals.js').BodyEditor, flush: () => Promise<void> } | null | undefined} */
    this.bodyEditor = null;
    if (be) { void be.flush(); be.editor.destroy(); }
    if (this.editorComp) { this.editorComp.unload(); /** @type {Component | null | undefined} */ this.editorComp = null; }
  }

  // Open another task in the same place (a subtask, the parent).
  /** @param {string} path */
  show(path) {
    this.path = path;
    this.editing = false;
    if (this.ctx.onPath) this.ctx.onPath(path);
    this.render();
  }

  render() {
    const host = this.host;
    this.dropEditor();
    host.empty();
    /** @type {(() => void) | null} */
    this.fitTitle = null;
    if (this.md) { this.md.unload(); this.md = null; }
    host.addClass('iplan-task');
    const file = this.app.vault.getAbstractFileByPath(this.path);
    const item = file instanceof TFile ? itemFromFile(this.app, file) : null;
    /** @type {PlannerItem | null | undefined} */
    this.item = item;
    if (!item) {
      const gone = host.createDiv({ cls: 'iplan-task-gone' });
      gone.createDiv({ cls: 'iplan-kicker ik-meta', text: 'Task' });
      gone.createDiv({ text: 'This task is no longer here. It was deleted, or moved out of the planner.' });
      if (this.ctx.close) {
        const b = gone.createEl('button', { cls: 'ik-btn', text: 'Close' });
        b.addEventListener('click', () => this.ctx.close());
      }
      return;
    }
    if (this.ctx.onTitle) this.ctx.onTitle(item.title);
    const plugin = this.plugin;
    const today = todayStr();
    const index = buildItemIndex(plannerItems(plugin));
    const caps = cardEditCaps(item, plugin.settings);
    /** @type {CardView & { weekStart: string }} */
    const menuView = { index, weekStart: item.plannedDay ? mondayOf(item.plannedDay) : mondayOf(today) };
    /** @param {HTMLElement} el @returns {MenuPos} */
    const posOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 }; };

    /* ---- bar: where the task comes from, and the tools ---- */
    const bar = host.createDiv({ cls: 'iplan-task-bar' });
    const crumb = bar.createDiv({ cls: 'iplan-task-crumb' });
    if (showsSourceMark(item.source)) crumb.appendChild(sourceMarkEl(item.source));
    crumb.createSpan({ text: (SOURCES[item.source] || { label: item.source }).label });
    const parent = parentOf(item, index);
    if (parent) {
      crumb.createSpan({ cls: 'iplan-task-crumb-sep', text: '/' });
      const up = crumb.createEl('button', { cls: 'iplan-task-crumb-link', text: parent.title, attr: { type: 'button' } });
      up.addEventListener('click', () => this.show(parent.path));
    }
    const tools = bar.createDiv({ cls: 'iplan-task-tools' });
    /** @param {string} icon @param {string} label @param {(b: HTMLButtonElement) => unknown} fn */
    const tool = (icon, label, fn) => {
      const b = tools.createEl('button', { cls: 'iplan-task-tool ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', (e) => { e.preventDefault(); fn(b); });
      return b;
    };
    // A dialog and a pane of Projects (1.3.0) open full size and close.
    const framed = this.ctx.mode === 'modal' || this.ctx.mode === 'pane';
    // 1.26.0: in a tab the properties are Context's Task part; a quiet Details button goes there (and back)
    const inTab = this.ctx.mode === 'tab';
    if (inTab) detailsButton(tools);
    if (framed && this.ctx.expand) tool('maximize-2', 'Open full size in a tab', () => this.ctx.expand(this.path));
    tool('file-text', 'Open as note', () => plugin.openTaskNote(this.path));
    tool('more-horizontal', 'More', (b) => showCardMenu(plugin, item, menuView, posOf(b)));
    if (framed && this.ctx.close) tool('x', this.ctx.mode === 'pane' ? 'Close the task (Escape)' : 'Close', () => this.ctx.close());

    /* ---- body: the task in the middle, its properties on the right ---- */
    const body = host.createDiv({ cls: 'iplan-task-body' });
    const main = body.createDiv({ cls: 'iplan-task-main' });
    const head = main.createDiv({ cls: 'iplan-task-head' });
    if (isDone(item)) head.addClass('is-done');
    const check = head.createEl('button', {
      cls: `iplan-check iplan-task-check iplan-task-prio-${shownPriorityRank(item, plugin.settings)}`,
      attr: { type: 'button', 'aria-label': isDone(item) ? 'Reopen' : 'Mark done' },
    });
    // 1.21.0: done is the kit's done glyph (a ring with a drawn tick), never a filled dot.
    if (isDone(item)) { check.setAttribute('data-status', 'done'); markCheckState(check, 'done'); check.appendChild(statusGlyphEl(check.ownerDocument, 'done')); }
    check.addEventListener('click', () => { void plugin.toggleDoneLocal(this.path); });
    if (caps.title) {
      const title = head.createEl('textarea', {
        cls: 'iplan-task-title ik-title iplan-task-title-input',
        attr: { rows: '1', 'aria-label': 'Task name', spellcheck: 'true' },
      });
      title.value = item.title;
      const fit = () => { if (!title.isConnected || !title.clientWidth) return; autoHeight(title); title.style.height = `${title.scrollHeight}px`; };
      // 1.26.0: fitted in its own window's next frame, and again when the page is resized: in a pop-out the first frame
      // came before the page had its width, and the title stood 730 px tall over an empty page
      const W = title.ownerDocument.defaultView;
      (W && typeof W.requestAnimationFrame === 'function' ? W : window).requestAnimationFrame(fit);
      this.fitTitle = fit;
      title.addEventListener('input', fit);
      title.addEventListener('focus', () => { this.editing = true; });
      title.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); title.blur(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); title.value = item.title; title.blur(); }
      });
      title.addEventListener('blur', () => { void (async () => {
        const next = title.value.replace(/\s+/g, ' ').trim();
        this.editing = false;
        if (next && next !== item.title) await plugin.renameItem(this.path, next);
        else { title.value = item.title; fit(); }
      })(); });
    } else {
      head.createEl('h2', { cls: 'iplan-task-title ik-title', text: item.title });
    }

    const desc = main.createDiv({ cls: 'iplan-task-desc' });
    void this.renderDescription(desc, file, caps);

    const kids = childrenOfItem(item, index);
    if (kids.length) {
      const subs = main.createDiv({ cls: 'iplan-task-subs' });
      const c = subtaskCounter(item, index);
      const sh = subs.createDiv({ cls: 'iplan-task-section-head ik-section-head' });
      sh.createSpan({ text: 'Subtasks' });
      sh.createSpan({ cls: 'iplan-task-section-count', text: `${c.done} of ${c.total}` });
      for (const k of kids) {
        const row = subs.createDiv({ cls: 'iplan-task-sub' });
        if (isDone(k)) row.addClass('is-done');
        const kc = row.createEl('button', { cls: 'iplan-check', attr: { type: 'button', 'aria-label': `${isDone(k) ? 'Reopen' : 'Mark done'}: ${k.title}` } });
        if (isDone(k)) { kc.setAttribute('data-status', 'done'); markCheckState(kc, 'done'); kc.appendChild(statusGlyphEl(kc.ownerDocument, 'done')); }
        kc.addEventListener('click', () => { void plugin.toggleDoneLocal(k.path); });
        const kt = row.createEl('button', { cls: 'iplan-task-sub-title', text: k.title, attr: { type: 'button' } });
        kt.addEventListener('click', () => this.show(k.path));
      }
    }

    // 1.26.0 (feedback, 8 Dec 2026: "I thought we've moved all main window sidebars into the new context sidebar?"): a
    // task page in a tab has no properties column of its own; its fields are Context's Task part, drawn from the same
    // rows (daily-side.js drawTaskPart), every one editable there as it was here. The dialog keeps its column: it
    // floats over the board, and Context follows tabs, not dialogs.
    if (inTab) {
      body.addClass('is-single');
      if (typeof plugin.refreshPagePart === 'function') plugin.refreshPagePart();
      return;
    }
    const side = body.createDiv({ cls: 'iplan-task-side' });
    // 2.0.7: the properties are one list (rows of one list touch, a hairline between them), for screen readers too
    const props = side.createDiv({ cls: 'iplan-task-props', attr: { role: 'list' } });
    for (const r of taskDetailRows(item, plugin.settings, today, typeof plugin.alignmentOfItem === 'function' ? plugin.alignmentOfItem(item) : null)) {
      const row = props.createDiv({ cls: `iplan-task-prop iplan-task-prop-${r.key}`, attr: { role: 'listitem' } });
      row.createDiv({ cls: 'iplan-task-prop-label', text: r.label });
      const value = r.action
        ? row.createEl('button', { cls: 'iplan-task-prop-value', attr: { type: 'button', 'aria-label': `${r.label}: ${r.text}. Change` } })
        : row.createDiv({ cls: 'iplan-task-prop-value' });
      if (r.empty) value.addClass('is-empty');
      if (r.tone) value.addClass(`is-${r.tone}`);
      const ic = value.createSpan({ cls: 'iplan-task-prop-icon' });
      if (r.key === 'source' && showsSourceMark(item.source)) ic.appendChild(sourceMarkEl(item.source));
      else setIcon(ic, r.icon);
      if (r.chips) {
        const chips = value.createSpan({ cls: 'iplan-task-chips' });
        for (const t of r.chips) chips.createSpan({ cls: 'iplan-chip ik-chip', text: t });
      } else if (r.sub) {
        const tw = value.createSpan({ cls: 'iplan-task-prop-textwrap' });
        tw.createSpan({ cls: 'iplan-task-prop-text', text: r.text });
        tw.createSpan({ cls: 'iplan-task-prop-sub', text: r.sub });
      } else {
        value.createSpan({ cls: 'iplan-task-prop-text', text: r.text });
      }
      if (r.open) {
        const open = row.createEl('button', { cls: 'iplan-task-prop-open ik-icon-btn', attr: { type: 'button', 'aria-label': `Open ${r.text}` } });
        setIcon(open, 'arrow-up-right');
        open.addEventListener('click', () => {
          const f = this.app.vault.getAbstractFileByPath(r.open);
          if (f instanceof TFile) { if (this.ctx.close) this.ctx.close(); void this.app.workspace.getLeaf('tab').openFile(f); }
        });
      }
      if (!r.action) continue;
      if (r.key === 'source') value.createSpan({ cls: 'iplan-task-prop-go', text: 'Open' });
      value.addEventListener('click', () => { void this.act(r.action, item, value, menuView); });
      if (r.key === 'linked' && item.linkedNote) {
        const open = row.createEl('button', { cls: 'iplan-task-prop-open ik-icon-btn', attr: { type: 'button', 'aria-label': `Open ${item.linkedNote}` } });
        setIcon(open, 'arrow-up-right');
        open.addEventListener('click', () => {
          const f = linkedFileOf(this.app, item.linkedNoteTarget, item.path);
          if (f instanceof TFile) { if (this.ctx.close) this.ctx.close(); void this.app.workspace.getLeaf('tab').openFile(f); }
          else new Notice(`No note named ${item.linkedNote} in this vault.`);
        });
      }
    }
    const fm = /** @type {Frontmatter} */ ((/** @type {import('obsidian').CachedMetadata} */ (this.app.metadataCache.getFileCache(file) || {})).frontmatter || {});
    const made = fm.created_at || fm.created;
    if (made) {
      const d = String(made).slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) side.createDiv({ cls: 'iplan-task-made', text: `Added ${taskDayText(d, today).replace(/^(Today|Tomorrow|Yesterday)$/, (m) => m.toLowerCase())}` });
    }
  }

  // What the note says about the task: rendered, and a field when clicked.
  // The text is the note's body, which a synced task shares with its source
  // (TWO_WAY_FIELDS), so an edit here is pushed or kept the same way an
  // edit in the note is.
  /** @param {HTMLElement} el @param {TFile} file @param {ReturnType<typeof cardEditCaps>} caps */
  async renderDescription(el, file, caps) {
    const text = stripFrontmatter(await this.app.vault.cachedRead(file)).replace(/^\s*\n/, '').replace(/\s+$/, '');
    if (!this.host.contains(el)) return;
    // 1.3.0: the description is an Obsidian editor, live preview, [[ links
    // and the editor's own suggestions (@ mentions with ICOR Objects).
    // Typing saves after a pause and when the editor is left, through
    // setItemBody: the frontmatter stays as written, and a synced task's
    // push check sees the change (Push edits to source).
    if (this.mountEditor(el, file, text)) return;
    const view = el.createDiv({ cls: 'iplan-task-desc-view markdown-rendered' });
    if (text) {
      this.md = new Component();
      this.md.load();
      await MarkdownRenderer.render(this.app, text, view, file.path, this.md);
    } else {
      view.addClass('is-empty');
      view.setText('Add a description');
    }
    view.setAttribute('role', 'button');
    view.setAttribute('tabindex', '0');
    view.setAttribute('aria-label', text ? 'Edit the description' : 'Add a description');
    const edit = () => {
      this.editing = true;
      el.empty();
      const area = el.createEl('textarea', { cls: 'iplan-task-desc-input', attr: { 'aria-label': 'Description', placeholder: 'What this task is about' } });
      area.value = text;
      const fit = () => { autoHeight(area); area.style.height = `${Math.max(120, area.scrollHeight)}px`; };
      area.addEventListener('input', fit);
      window.requestAnimationFrame(() => { fit(); area.focus(); });
      let cancelled = false;
      area.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelled = true; area.blur(); }
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); area.blur(); }
      });
      area.addEventListener('blur', () => { void (async () => {
        const next = area.value.replace(/\s+$/, '');
        this.editing = false;
        if (!cancelled && next !== text) await this.plugin.setItemBody(this.path, next);
        this.render();
      })(); });
    };
    view.addEventListener('click', (e) => {
      if (e.target && /** @type {HTMLElement} */ (e.target).closest && /** @type {HTMLElement} */ (e.target).closest('a, input, button')) return;
      edit();
    });
    view.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); edit(); } });
    void caps;
  }

  /** @param {HTMLElement} el @param {TFile} file @param {string} text */
  mountEditor(el, file, text) {
    el.createDiv({ cls: 'iplan-task-desc-label ik-meta', text: 'Description' });
    const hint = el.createDiv({ cls: 'iplan-task-desc-hint', text: 'What this task is about. Type [[ to link a note.' });
    const host = el.createDiv({ cls: 'iplan-task-desc-editor markdown-source-view mod-cm6 is-live-preview' });
    if (!this.editorComp) { this.editorComp = new Component(); this.editorComp.load(); }
    let saved = text;
    /** @type {number | null} */
    let timer = null;
    /** @param {string | null | undefined} value */
    const save = async (value) => {
      if (timer) { window.clearTimeout(timer); timer = null; }
      const next = String(value == null ? '' : value).replace(/\s+$/, '');
      if (next === saved) return;
      saved = next;
      await this.plugin.setItemBody(this.path, next);
    };
    /** @param {string | null | undefined} v */
    const empty = (v) => el.toggleClass('is-empty', !String(v || '').trim());
    const editor = mountBodyEditor(this.app, host, this.editorComp, text, {
      file,
      onChange: (v) => {
        empty(v);
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(() => { void save(v); }, 800);
      },
      onFocus: () => { this.editing = true; },
      onBlur: (v) => { void save(v).finally(() => { this.editing = false; }); },
      onEscape: () => {
        this.host.setAttribute('tabindex', '-1');
        this.host.focus({ preventScroll: true });
      },
    });
    if (!editor) { el.empty(); return false; }
    el.addClass('has-editor');
    empty(text);
    void hint;
    this.bodyEditor = { editor, flush: () => save(editor.value()) };
    return true;
  }

  /** @param {string} action @param {PlannerItem} item @param {HTMLElement} el @param {CardView} menuView */
  act(action, item, el, menuView) {
    return taskRowAct(this.plugin, action, item, el, menuView);
  }
}

// What a property row's button does (the task page's column, the dialog's, and Context's Task part since 1.26.0).
/** @param {IcorPlannerPlugin} plugin @param {string} action @param {BoardItem} item @param {HTMLElement} el @param {CardView} menuView */
function taskRowAct(plugin, action, item, el, menuView) {
  const r = el.getBoundingClientRect();
  const pos = { x: r.left, y: r.bottom + 4 };
  if (action === 'due') return showDueMenu(plugin, item, pos);
  if (action === 'priority') return showPriorityMenu(plugin, item, pos);
  if (action === 'time') return showDurationMenu(plugin, item, pos);
  if (action === 'kind') return plugin.setItemKind(item.path, item.kind === 'speedy' ? 'task' : 'speedy');
  if (action === 'link') return new LinkNoteModal(plugin.app, plugin, item).open();
  if (action === 'pin') return plugin.toggleWeeklyGoal(item.path);
  if (action === 'source') return item.url ? window.open(item.url, '_external') : null;
  if (action === 'plan') return showTaskPlanMenu(plugin, item, menuView, pos);
  return null;
}

// The task page's quiet "Details" button (1.26.0): goes to Context, where the page's properties are, and opens the right
// sidebar when it is folded; pressed from Context, back to the page (Context's own ⌘⇧J).
/** @param {HTMLElement} tools */
function detailsButton(tools) {
  const b = tools.createEl('button', { cls: 'iplan-task-details ik-btn ik-btn--ghost ik-btn--sm', text: 'Details', attr: { type: 'button', 'aria-label': 'Details: the properties, in Context' } });
  b.addEventListener('click', (e) => { e.preventDefault(); if (typeof IcorKit.contextEnter === 'function') IcorKit.contextEnter(); });
  return b;
}

// The Planned row's menu: the quick days first, the half of the day the
// task is on, any day of its week, and back to the tray.
/** @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {CardView} view @param {MenuPos} pos */
function showTaskPlanMenu(plugin, item, view, pos) {
  const today = todayStr();
  const menu = new Menu();
  menu.addItem((mi) => mi.setTitle('Today').setIcon('calendar-check').onClick(() => plugin.planOn(item.path, today)));
  menu.addItem((mi) => mi.setTitle('Tomorrow').setIcon('sunrise').onClick(() => plugin.planOn(item.path, addDays(today, 1))));
  menu.addItem((mi) => mi.setTitle('Next week').setIcon('calendar-plus').onClick(() => plugin.planOn(item.path, addDays(mondayOf(today), 7))));
  if (item.plannedDay) {
    menu.addSeparator();
    for (const half of ['am', 'pm']) {
      menu.addItem((mi) => mi.setTitle(half === 'am' ? 'In the morning' : 'In the afternoon')
        .setIcon(half === 'am' ? 'sunrise' : 'sunset').setChecked(item.plannedHalf === half)
        .onClick(() => plugin.assignItem(item.path, item.plannedDay, half, Date.now())));
    }
  }
  menu.addSeparator();
  menu.addItem((mi) => mi.setTitle('Plan on...').setIcon('calendar').onClick(() => showPlanMenu(plugin, item, view, pos)));
  if (item.plannedDay) {
    menu.addItem((mi) => mi.setTitle('Send back to tray').setIcon('inbox').onClick(() => plugin.unassignItem(item.path)));
  }
  menu.showAtPosition(pos);
}

class TaskDetailModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {string} path
   */
  constructor(app, plugin, path) {
    super(app);
    this.plugin = plugin;
    this.path = path;
    /** @type {TaskDetail | import('./routine-pages.js').RoutineDetail | import('./routine-pages.js').HabitDetail | null} */
    this.detail = null;
  }
  onOpen() {
    this.modalEl.addClass('iplan-task-modal');
    this.contentEl.addClass('iplan-task-root');
    markInkPlugin(this.modalEl, this.plugin.manifest.id);
    // The dialog itself takes the focus, so no button opens wearing a ring.
    this.modalEl.setAttribute('tabindex', '-1');
    window.setTimeout(() => { if (this.modalEl.isConnected) this.modalEl.focus({ preventScroll: true }); }, 0);
    const Detail = this.plugin.pageDetailFor(this.path);
    this.detail = new Detail(this.plugin, this.contentEl, this.path, {
      mode: 'modal',
      close: () => this.close(),
      expand: (path) => { this.close(); void this.plugin.openTaskTab(path); },
      onPath: (path) => { this.path = path; },
    });
    this.detail.attach();
  }
  onClose() {
    if (this.detail) this.detail.detach();
    this.detail = null;
    this.contentEl.empty();
  }
}

/** @typedef {{ titleEl?: HTMLElement }} ViewWithTitle A view's title element (Obsidian has one; obsidian.d.ts does not say). */
/** @typedef {import('obsidian').WorkspaceLeaf & { updateHeader?: () => void }} LeafWithHeader A leaf, with the header refresh Obsidian has. */
class PlannerTaskView extends ItemView {
  /**
   * @param {import('obsidian').WorkspaceLeaf} leaf
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    /** @type {string | null} */
    this.path = null;
    this.title = 'Task';
    /** @type {TaskDetail | import('./routine-pages.js').RoutineDetail | import('./routine-pages.js').HabitDetail | null} */
    this.detail = null;
  }
  getViewType() { return TASK_VIEW_TYPE; }
  getDisplayText() { return this.title; }
  getIcon() { return (PAGE_TYPES[/** @type {string} */ (this.kind)] || PAGE_TYPES['planner-item']).icon; }
  getState() { return { path: this.path }; }
  /** @param {{ path?: unknown } | null | undefined} state @param {import('obsidian').ViewStateResult} result */
  async setState(state, result) {
    if (state && typeof state.path === 'string' && state.path !== this.path) {
      this.path = state.path;
      const file = this.app.vault.getAbstractFileByPath(this.path);
      const item = file instanceof TFile ? itemFromFile(this.app, file) : null;
      if (item) this.title = item.title;
      else if (file instanceof TFile) this.title = titleFromBasename(file.basename);
      this.mount();
    }
    return super.setState(state, result);
  }
  async onOpen() {
    this.contentEl.addClass('iplan-task-root');
    this.contentEl.addClass('iplan-task-page');
    markInkPlugin(this.contentEl, this.plugin.manifest.id);
    this.mount();
  }
  // What the page is to Context (1.26.0): its name in the bar, its kind in an empty state.
  partTitle() { return this.title || ''; }
  get icorContextKind() { return (/** @type {Record<string, string>} */ ({ [ROUTINE_TYPE]: 'a routine', [HABIT_TYPE]: 'a habit', [HABIT_LOG_TYPE]: 'a habit' }))[/** @type {string} */ (this.kind)] || 'a Planner task'; }
  mount() {
    if (!this.path) return;
    if (this.detail) this.detail.detach();
    const Detail = this.plugin.pageDetailFor(this.path);
    /** @type {string | undefined} */
    this.kind = this.plugin.pageKindAt(this.path);
    this.detail = new Detail(this.plugin, this.contentEl, this.path, {
      mode: 'tab',
      onPath: (path) => { this.path = path; this.app.workspace.requestSaveLayout(); },
      onTitle: (title) => {
        if (/** @type {ViewWithTitle} */ (this).titleEl && /** @type {HTMLElement} */ (/** @type {ViewWithTitle} */ (this).titleEl).textContent !== title) /** @type {HTMLElement} */ (/** @type {ViewWithTitle} */ (this).titleEl).setText(title);
        if (this.title === title) return;
        this.title = title;
        if (this.leaf && typeof /** @type {LeafWithHeader} */ (this.leaf).updateHeader === 'function') /** @type {Required<LeafWithHeader>} */ (this.leaf).updateHeader();
      },
    });
    this.detail.attach();
    // 1.26.0: a page opened (or another task opened in it) shows its properties in Context, and brings Context to the
    // front of an open right sidebar; a folded sidebar stays folded (its Details button opens it)
    if (typeof this.plugin.revealPagePart === 'function') this.plugin.revealPagePart(this);
  }
  onResize() { if (this.detail && typeof /** @type {{ fitTitle?: (() => void) | null }} */ (this.detail).fitTitle === 'function') /** @type {{ fitTitle: () => void }} */ (this.detail).fitTitle(); }
  async onClose() {
    if (this.detail) this.detail.detach();
    this.detail = null;
    this.contentEl.empty();
    if (typeof this.plugin.refreshPagePart === 'function') this.plugin.refreshPagePart();
  }
}

export { TASK_VIEW_TYPE, taskDayText, taskDetailRows, taskRowAct, showTaskPlanMenu, detailsButton, TaskDetail, TaskDetailModal, PlannerTaskView };
