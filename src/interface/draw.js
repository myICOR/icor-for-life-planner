/* ICOR Planner: The interface overhaul of 1.12.0: drawing and acting. */
import * as IcorKit from '../icor-kit/index.ts';
import { Notice, TFile, setIcon, Modal } from '../obsidian.js';
import { HABIT_TYPE } from '../constants.js';
import { todayStr } from '../util/dates.js';
import { isDone } from '../model/items.js';
import { currentHalf } from '../model/quick-add.js';
import { typeOf, basenameOf, wikilinkTarget } from '../model/habits.js';
import { markInkPlugin, showsSourceMark, sourceMarkEl } from '../views/cards.js';
import { habitRhythmText } from '../views/routine-pages.js';
import { PROJECT_TYPE, projectFromNote, goalFromNote } from '../projects/projects.js';
import { alignedType } from '../projects/weekly-goals.js';
import { calendarPlanBefore, calendarUndoNotice } from '../calendar/calendar-lens.js';
import { WEEKDAY_LONG, dayIndexOf, highlightPickerModel, highlightPickerPlan } from './parts.js';

/* ========================================================================== *
 * 1.12.0: the interface overhaul (drawing and acting)
 * ========================================================================== */

/** @typedef {import('./parts.js').BoardItem} BoardItem */
/** @typedef {import('./parts.js').ItemPart} ItemPart */
/** @typedef {import('./parts.js').LinkCandidate} LinkCandidate */
/** @typedef {import('./parts.js').PickerRow} PickerRow */
/** @typedef {import('./parts.js').PickerModel} PickerModel */
/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** A status line's part: plain words, a number in text ink ({ b }), or a warning ({ over }).
 *  @typedef {string | { b?: string, over?: string } | null | undefined} StatusPart */
/** What a link picker answers: the note chosen, '' for "No project", null for Skip.
 *  @typedef {(notePath: string | null) => unknown} OnPick */

// A node with a class, words and attributes, in the parent's own document
// (a pop-out window has its own).
/**
 * @template {keyof HTMLElementTagNameMap} K
 * @param {Node | null | undefined} parent
 * @param {K} tag
 * @param {string | null} [cls]
 * @param {string | null} [text]
 * @param {Record<string, string | number | boolean | null | undefined>} [attrs]
 * @returns {HTMLElementTagNameMap[K]}
 */
function mk12(parent, tag, cls, text, attrs) {
  const doc = (parent && parent.ownerDocument) || document;
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) node.setAttribute(k, String(v));
  if (parent) parent.appendChild(node);
  return node;
}

// The "?" beside a title: its words open on hover, on focus and on a click.
let helpSeq = 0;
/** @param {HTMLElement} parent @param {string} text @param {string} [label] */
function helpButton(parent, text, label) {
  const wrap = mk12(parent, 'span', 'iplan-help-wrap');
  const id = `iplan-help-${++helpSeq}`;
  const btn = mk12(wrap, 'button', 'iplan-help', '?', { type: 'button', 'aria-label': label || 'What is this?', 'aria-describedby': id, 'aria-expanded': 'false' });
  mk12(wrap, 'span', 'iplan-help-tip', text, { id, role: 'tooltip' });
  btn.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    btn.setAttribute('aria-expanded', String(btn.getAttribute('aria-expanded') !== 'true'));
  });
  btn.addEventListener('keydown', (e) => { if (e.key === 'Escape') btn.setAttribute('aria-expanded', 'false'); });
  btn.addEventListener('blur', () => btn.setAttribute('aria-expanded', 'false'));
  return wrap;
}

// The PEA question each view answers, behind its "?".
const VIEW_HELP = Object.freeze({
  week: 'Plan: when do I do this? Each task gets a day and a half of the day, never a clock time.',
  day: 'Plan: when do I do this? The day in two halves, the Highlight first.',
  today: 'Execute: what do I do now? Start with the Highlight.',
  calendar: 'Events sit at their clock time. Your tasks stack beside them in each half, in their order, sized by how long they take, with no clock time. Drag a task to change its half, its order, or the event it comes after.',
  goals: 'Align: am I doing what I should? Each Weekly Goal moves a project or a habit.',
  sixth: 'Five a week, one a workday, is the start. Five done beat ten started.',
  add: 'Say when: today, tomorrow, friday, 12/15. Add morning or afternoon and how long (30m, 1h30). @ links a project or habit. A * makes it a Weekly Goal.',
});

// A status line: plain words, the numbers in text ink ({ b: '18h 5m' }).
/** @param {HTMLElement} el @param {StatusPart[] | null | undefined} parts */
function fillStatus(el, parts) {
  for (const p of parts || []) {
    if (p == null || p === '') continue;
    if (typeof p === 'string') el.appendChild(el.ownerDocument.createTextNode(p));
    else if (p.b != null) mk12(el, 'b', null, p.b);
    else if (p.over != null) {
      const o = mk12(el, 'span', 'iplan-over');
      setIcon(mk12(o, 'span', 'iplan-over-icon', null, { 'aria-hidden': 'true' }), 'triangle-alert');
      mk12(o, 'span', null, p.over);
    }
  }
}

/* ---- undo: one step, for every move, tick, star and link ------------------ */

// What undo puts back: the plan, the star, the link and done.
/** @param {BoardItem | null | undefined} item */
function undoSnapshotOf(item) {
  return {
    ...calendarPlanBefore(item),
    weekly_goal: !!(item && item.weeklyGoal),
    linked_note: item && item.linkedNoteTarget ? `[[${item.linkedNoteTarget}${item.linkedNote && item.linkedNote !== item.linkedNoteTarget ? `|${item.linkedNote}` : ''}]]` : null,
    done_local: !!(item && item.doneLocal),
  };
}

/* ---- the plugin's half ---------------------------------------------------- */

// Added to IcorPlannerPlugin.prototype by src/main.js, once every module has run (1.24.1).
/** @satisfies {ThisType<import('../plugin.js').IcorPlannerPlugin>} */
const interfacePluginHalf = {
  // The project or habit a task moves: its linked note, when that note is a
  // project or a habit (or a kind of one). { name, kind, path } or null.
  /** @param {BoardItem | null | undefined} item @returns {ItemPart | null} */
  partOfItem(item) {
    if (!item || !item.linkedNote) return null;
    // 1.25.0 (ICOR-83): through the index's resolved links (the same answer as getFirstLinkpathDest, kept until a
    // note comes, goes or is renamed), so a loop over every task does not resolve every link again.
    const target = wikilinkTarget(item.linkedNoteTarget);
    const path = target ? this.resolveNotePath(target, item.path) : null;
    const f = path ? this.app.vault.getAbstractFileByPath(path) : null;
    const file = f instanceof TFile ? f : null;
    return this.partOfFile(file, item.linkedNote);
  },

  // 1.12.3: where a task sits on the My Life map: its project or habit, the
  // goal that one serves, and the goal's Key Elements (else the project's
  // own). Null when the task has no project or habit.
  /** @param {BoardItem | null | undefined} item */
  alignmentOfItem(item) {
    const part = this.partOfItem(item);
    if (!part) return null;
    /** @param {string} target @param {string} [from] */
    const resolve = (target, from) => {
      const f = this.app.metadataCache.getFirstLinkpathDest(target, from || '');
      return f instanceof TFile ? f.path : null;
    };
    /** @param {string | null | undefined} path @returns {Frontmatter} */
    const fmOf = (path) => {
      const f = path ? this.app.vault.getAbstractFileByPath(path) : null;
      return f instanceof TFile ? ((this.app.metadataCache.getFileCache(f) || /** @type {import('obsidian').CachedMetadata} */ ({})).frontmatter || {}) : {};
    };
    const own = projectFromNote({ path: part.path, basename: part.name, fm: fmOf(part.path) }, resolve);
    const goal = own.goal || null;
    const goalKes = goal && goal.path ? goalFromNote({ path: goal.path, basename: goal.name, fm: fmOf(goal.path) }, resolve).keyElements : [];
    const kes = (goalKes.length ? goalKes : own.keyElements).map((k) => k.name);
    return { part, goal, keyElements: kes };
  },

  // The same for a note by its path (an API task's linkedNote).
  /** @param {string | null | undefined} path @returns {ItemPart | null} */
  partOfNotePath(path) {
    if (!path) return null;
    const file = this.app.vault.getAbstractFileByPath(path);
    return this.partOfFile(file, basenameOf(path));
  },

  /** @param {import('obsidian').TAbstractFile | null} file @param {string} name @returns {ItemPart | null} */
  partOfFile(file, name) {
    if (!(file instanceof TFile)) return null;
    const fm = /** @type {Frontmatter | undefined} */ ((this.app.metadataCache.getFileCache(file) || /** @type {import('obsidian').CachedMetadata} */ ({})).frontmatter);
    const type = typeOf(fm);
    if (!alignedType(type, (/** @type {string} */ t) => this.schemaExtendsOf(t))) return null;
    /** @type {'project' | 'habit'} */
    let kind = 'project';
    for (let t = type, i = 0; t && i < 10; i++) { if (t === HABIT_TYPE) { kind = 'habit'; break; } if (t === PROJECT_TYPE) break; t = this.schemaExtendsOf(t); }
    return { name, kind, path: file.path };
  },

  // What a task can be linked to: the projects (with their goal) and the
  // habits, by name.
  /** @returns {LinkCandidate[]} */
  linkCandidates() {
    /** @type {LinkCandidate[]} */
    const out = [];
    try {
      for (const p of this.projectNotes()) out.push({ path: p.path, name: p.name, kind: 'project', sub: p.goal && p.goal.name ? p.goal.name : '' });
    } catch (e) { void e; }
    for (const h of this.habits || []) {
      if (!h || !h.path) continue;
      // 2.0.5: its rhythm ("Every day", "Mon · Thu", "Monthly, on the 1st") from its cadence; nothing when it has none yet.
      out.push({ path: h.path, name: h.name || basenameOf(h.path), kind: 'habit', sub: h.cadence ? habitRhythmText(h) : '' });
    }
    return out;
  },

  // One step to undo: what the task was, then the write, then the notice
  // with Undo (and ⌘Z / Ctrl+Z on the board while it shows).
  // Suggest Weekly Goals (1.12.0): the Highlight picker, narrowed to the
  // open tasks of started projects and of the habits. No AI is asked.
  suggestWeeklyGoals() {
    /** @type {string[]} */
    const paths = [];
    for (const it of this.allItems()) {
      if (!it || isDone(it) || it.weeklyGoal || it.ghost) continue;
      const part = this.partOfItem(it);
      if (!part) continue;
      if (part.kind === 'project') {
        const f = this.app.vault.getAbstractFileByPath(part.path);
        const fm = f ? /** @type {Frontmatter | undefined} */ ((this.app.metadataCache.getFileCache(/** @type {TFile} */ (f)) || /** @type {import('obsidian').CachedMetadata} */ ({})).frontmatter) : null;
        if (!fm || String(/** @type {string | undefined} */ (fm.status) || '').toLowerCase() !== 'active') continue;
      } else {
        const h = (this.habits || []).find((x) => x && x.path === part.path);
        if (h && h.status === 'abandoned') continue;
      }
      paths.push(it.path);
    }
    new HighlightPickerModal(this.app, this, { day: null, only: paths }).open();
  },

  // A tick, with Undo: "Done." or "Open again."
  /** @param {string} path */
  tickWithUndo(path) {
    const item = this.itemAt(path);
    return this.withUndo(path, item && isDone(item) ? 'Open again.' : 'Done.', () => this.toggleDoneLocal(path));
  },

  /**
   * @template T
   * @param {string} path
   * @param {string} said
   * @param {() => T | Promise<T>} write
   * @returns {Promise<T>}
   */
  async withUndo(path, said, write) {
    const item = this.itemAt(path);
    const before = item ? undoSnapshotOf(item) : null;
    const out = await write();
    if (before) {
      this._calUndo = { path, before, at: Date.now() };
      calendarUndoNotice(this, said);
    } else if (said) new Notice(said);
    return out;
  },

  // G: star or unstar. A task with no project or habit asks first what it
  // moves (Skip stars it unlinked, and the card says "Not linked").
  /** @param {string} path @returns {Promise<boolean | null>} */
  async starTask(path) {
    const item = this.itemAt(path);
    if (!item) return false;
    if (item.weeklyGoal) {
      await this.withUndo(path, 'No longer a Weekly Goal.', () => this.setWeeklyGoal(path, false, { quiet: true }));
      return false;
    }
    if (this.partOfItem(item)) {
      await this.withUndo(path, 'Made a Weekly Goal.', () => this.setWeeklyGoal(path, true, { quiet: true }));
      return true;
    }
    new LinkTargetModal(this.app, this, {
      item, skip: true,
      onPick: (notePath) => this.withUndo(path, notePath ? 'Made a Weekly Goal.' : 'Weekly Goal. Now link what it moves.', async () => {
        if (notePath) await this.linkTask(path, notePath);
        await this.setWeeklyGoal(path, true, { quiet: true });
      }),
    }).open();
    return null;
  },

  // L: link the task to a project or a habit.
  // 2.0.3: `o.create` adds "New project “…”" for a name no project has yet and "No project" for a linked task (ICOR
  // Focus's Project row, through api.editTask), so the task is linked or let go of in one step; the focus goes back
  // to the caller's row after the pick.
  /** @param {string} path @param {{ create?: boolean }} [o] */
  promptLink(path, o) {
    const item = this.itemAt(path);
    if (!item) return;
    new LinkTargetModal(this.app, this, {
      item, skip: false, create: !!(o && o.create), keepFocus: !!(o && o.create),
      onPick: (notePath) => (notePath === '' ? this.withUndo(path, 'Unlinked.', () => this.setItemLinkedNote(path, ''))
        : notePath && this.withUndo(path, 'Linked.', () => this.linkTask(path, notePath))),
    }).open();
  },

  // A row chosen in the Highlight picker.
  /** @param {PickerRow | null | undefined} row @param {string | null} day */
  async pickerChoose(row, day) {
    const item = row ? this.itemAt(row.path) : null;
    if (!item) return;
    const today = todayStr();
    const there = !day ? null : day === today ? 'today' : WEEKDAY_LONG[dayIndexOf(day)];
    /** @param {string | null} notePath @param {boolean} skipped */
    const run = async (notePath, skipped) => {
      const plan = highlightPickerPlan(row, item, { day, today, nowHalf: currentHalf(this.splitHour()), items: this.allItems() });
      /** @type {string} */
      let said;
      if (skipped) said = 'Weekly Goal. Now link what it moves.';
      else if (!day) said = 'Made a Weekly Goal.';
      else if (day === today) said = `“${item.title}” is today’s Highlight.`;
      else said = `“${item.title}” is the Weekly Goal for ${there}.`;
      await this.withUndo(item.path, said, async () => {
        if (notePath) await this.linkTask(item.path, notePath);
        if (!item.weeklyGoal) await this.setWeeklyGoal(item.path, true, { quiet: true });
        if (plan && plan.day) await this.assignItem(item.path, plan.day, plan.half, plan.order);
      });
    };
    if (row.action === 'link') {
      new LinkTargetModal(this.app, this, { item, skip: true, onPick: (notePath) => run(notePath, !notePath) }).open();
      return;
    }
    await run(null, false);
  },
};

/* ---- the pickers ---------------------------------------------------------- */

// A listbox with a find field: ↑ ↓ move, ↵ chooses, Esc closes and gives
// the focus back where it was. Rows come in groups (`model()` answers
// { groups: [{ id, label, note, rows: [{ title, sub, ... }] }] }).
class IplanPickerModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    this.query = '';
    this.active = 0;
    const doc = typeof document !== 'undefined' ? document : null;
    /** Where the focus was, to give it back: an element, focusable when it has focus().
     *  @type {(Element & Partial<HTMLOrSVGElement>) | null} */
    this.returnTo = doc ? doc.activeElement : null;
  }
  /** @returns {string} */
  heading() { return ''; }
  /** @returns {string} */
  placeholder() { return 'Find'; }
  /** @returns {PickerModel} */
  model() { return { groups: [] }; }
  /** What choosing a row does (each picker's own); `row` is the row chosen.
   *  @type {(row: PickerRow) => void | Promise<void>} */
  choose() { }
  /** @returns {string | null} */
  footWords() { return null; }
  /** Draws what a picker has below its list (each picker's own), in its `contentEl`.
   *  @type {(contentEl: HTMLElement) => void} */
  drawExtra() { }
  onOpen() {
    const { contentEl, modalEl } = this;
    if (modalEl) modalEl.addClass('iplan-picker-modal');
    contentEl.addClass('iplan-picker');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    const id = `iplan-picker-${++helpSeq}`;
    mk12(contentEl, 'h2', 'iplan-picker-title', this.heading(), { id: `${id}-h` });
    const field = mk12(contentEl, 'div', 'ik-field iplan-picker-field');
    setIcon(mk12(field, 'span', 'iplan-picker-find-icon', null, { 'aria-hidden': 'true' }), 'search');
    this.input = mk12(field, 'input', 'iplan-picker-input', null, {
      type: 'text', placeholder: this.placeholder(), 'aria-label': this.placeholder(), role: 'combobox',
      'aria-expanded': 'true', 'aria-controls': `${id}-l`, 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false',
    });
    this.list = mk12(contentEl, 'div', 'iplan-picker-list', null, { id: `${id}-l`, role: 'listbox', 'aria-labelledby': `${id}-h` });
    this.drawExtra(contentEl);
    // 1.13.2 (ICOR-33): the foot is the kit's quiet bar, its keys on the
    // right; the picker's few words (if any) sit on its left, in the same
    // small faint type.
    const foot = IcorKit.keyHints(contentEl, { hints: [['↑↓', 'move'], ['↵', 'choose'], ['esc', 'close']], bar: true, cls: 'iplan-picker-foot' });
    const words = this.footWords();
    if (words) foot.insertBefore(mk12(foot, 'span', 'iplan-picker-foot-words', words), foot.firstChild);
    this.input.addEventListener('input', () => { this.query = this.input.value; this.active = 0; this.draw(); });
    this.input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      const n = this.rows.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!n) return;
        this.active = (this.active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
        this.mark();
      } else if (e.key === 'Home' || e.key === 'End') {
        if (!n || this.input.value) return;
        e.preventDefault();
        this.active = e.key === 'Home' ? 0 : n - 1;
        this.mark();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const row = this.rows[this.active];
        if (row) this.pick(row);
      }
    });
    this.draw();
    (contentEl.ownerDocument.defaultView || window).setTimeout(() => this.input.focus(), 0);
  }
  draw() {
    const list = this.list;
    list.empty();
    /** @type {PickerRow[]} */
    this.rows = [];
    /** @type {HTMLDivElement[]} */
    this.rowEls = [];
    const m = this.model();
    let any = false;
    for (const g of m.groups || []) {
      const gid = `${this.input.getAttribute('aria-controls')}-${g.id}`;
      const group = mk12(list, 'div', 'iplan-picker-group', null, { role: 'group', 'aria-labelledby': gid });
      mk12(group, 'div', 'iplan-picker-group-head', g.label, { id: gid, role: 'presentation' });
      if (g.note) mk12(group, 'div', 'iplan-picker-note', g.note);
      if (!g.rows.length && g.empty) mk12(group, 'div', 'iplan-picker-empty', g.empty);
      for (const r of g.rows) {
        any = true;
        const i = this.rows.length;
        const opt = mk12(group, 'div', 'iplan-picker-row', null, { role: 'option', id: `${gid}-${i}`, 'aria-selected': 'false' });
        if (r.icon) setIcon(mk12(opt, 'span', `iplan-picker-row-icon${r.star ? ' is-star' : ''}`, null, { 'aria-hidden': 'true' }), r.icon);
        const main = mk12(opt, 'span', 'iplan-picker-row-main');
        mk12(main, 'span', 'iplan-picker-row-title', r.title);
        if (r.sub) mk12(main, 'span', 'iplan-picker-row-sub', r.sub);
        if (r.source && showsSourceMark(r.source)) opt.appendChild(sourceMarkEl(r.source));
        opt.addEventListener('mousemove', () => { if (this.active !== i) { this.active = i; this.mark(); } });
        opt.addEventListener('mousedown', (e) => e.preventDefault());
        opt.addEventListener('click', () => this.pick(r));
        this.rows.push(r);
        this.rowEls.push(opt);
      }
    }
    if (!any && !(m.groups || []).some((g) => g.empty)) mk12(list, 'div', 'iplan-picker-empty', this.query ? 'Nothing matches.' : 'Nothing to choose yet.');
    if (this.active >= this.rows.length) this.active = 0;
    this.mark();
  }
  mark() {
    this.rowEls.forEach((el, i) => {
      el.setAttribute('aria-selected', String(i === this.active));
      el.classList.toggle('is-active', i === this.active);
    });
    const el = this.rowEls[this.active];
    if (el) { this.input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView({ block: 'nearest' }); } else this.input.removeAttribute('aria-activedescendant');
  }
  /** @param {PickerRow} row */
  pick(row) {
    this.picked = true;
    this.close();
    void this.choose(row);
  }
  onClose() {
    this.contentEl.empty();
    const back = this.returnTo;
    // 2.0.3: a picker another plugin opened (`keepFocus`) gives the focus back after a pick too, so the row stays in hand
    if (back && back.isConnected && typeof back.focus === 'function' && (!this.picked || this.keepFocus)) {
      (back.ownerDocument.defaultView || window).setTimeout(() => back.focus({ preventScroll: true }), 0);
    }
  }
}

// "Choose today's Highlight" / "Choose a Weekly Goal for Fri" / "Star a
// Weekly Goal" (from the tray, no day).
class HighlightPickerModal extends IplanPickerModal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {{ day?: string | null, only?: string[] }} [opts]
   */
  constructor(app, plugin, opts) {
    super(app, plugin);
    this.day = (opts && opts.day) || null;
    this.only = opts && Array.isArray(opts.only) ? new Set(opts.only) : null;
  }
  /** @returns {PickerModel} */
  model() {
    const items = this.plugin.allItems().filter((it) => !this.only || it.weeklyGoal || this.only.has(it.path));
    const m = highlightPickerModel(items, { day: this.day, today: todayStr(), partOf: (it) => this.plugin.partOfItem(it), query: this.query });
    this.title = m.title;
    for (const g of m.groups) {
      for (const r of g.rows) { r.icon = r.action === 'link' ? 'unlink' : 'star'; r.star = r.action !== 'link'; }
    }
    return m;
  }
  heading() { return highlightPickerModel([], { day: this.day, today: todayStr() }).title; }
  placeholder() { return 'Find a task'; }
  footWords() { return 'Five a week, one a workday'; }
  /** @param {PickerRow} row */
  choose(row) { void this.plugin.pickerChoose(row, this.day); }
}

// "Which project or habit does this move?": Projects (with their goal) and
// Habits; Skip stars the task unlinked.
class LinkTargetModal extends IplanPickerModal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {{ item: BoardItem, skip?: boolean, create?: boolean, keepFocus?: boolean, onPick?: OnPick }} opts
   */
  constructor(app, plugin, opts) {
    super(app, plugin);
    this.item = opts.item;
    this.skip = opts.skip !== false;
    this.create = !!opts.create;
    this.keepFocus = !!opts.keepFocus;
    this.onPick = opts.onPick;
  }
  heading() { return 'Which project or habit does this move?'; }
  placeholder() { return 'Find a project or habit'; }
  /** @returns {PickerModel} */
  model() {
    const q = this.query.trim().toLowerCase();
    const all = this.plugin.linkCandidates().filter((c) => !q || c.name.toLowerCase().includes(q));
    /** @param {LinkCandidate} c @returns {PickerRow} */
    const row = (c) => ({ path: c.path, title: c.name, sub: c.sub || '', icon: c.kind === 'habit' ? 'repeat' : 'folder', kind: c.kind });
    const projects = all.filter((c) => c.kind === 'project').map(row);
    const habits = all.filter((c) => c.kind === 'habit').map(row);
    /** @type {import('./parts.js').PickerGroup[]} */
    const groups = [];
    if (projects.length) groups.push({ id: 'p', label: 'Projects', rows: projects });
    if (habits.length) groups.push({ id: 'h', label: 'Habits', rows: habits });
    const made = this.create ? newProjectRow(this.query, all) : null;
    if (made) groups.push({ id: 'n', label: 'New', rows: [made] });
    // 2.0.3: a linked task can be let go of here too (the old dialog's Clear)
    if (this.create && this.item && this.item.linkedNote && !q) groups.push({ id: 'x', label: 'Linked now', rows: [{ clear: true, title: 'No project', sub: `Unlink ${this.item.linkedNote}`, icon: 'x' }] });
    return { groups };
  }
  /** @param {HTMLElement} contentEl */
  drawExtra(contentEl) {
    if (!this.skip) return;
    const bar = mk12(contentEl, 'div', 'iplan-picker-skip');
    mk12(bar, 'span', 'iplan-picker-skip-words', 'A Weekly Goal moves a project or a habit');
    const b = mk12(bar, 'button', 'ik-btn ik-btn--sm ik-btn--ghost', 'Skip', { type: 'button' });
    b.addEventListener('click', () => { this.picked = true; this.close(); if (this.onPick) void this.onPick(null); });
  }
  /** @param {PickerRow} row */
  async choose(row) {
    if (row.clear) { if (this.onPick) void this.onPick(''); return; }
    if (row.make) {
      /** @type {string | null} */
      let path = null;
      try { path = await this.plugin.makeProjectNote(row.make, null, null); } catch (e) { new Notice(`Planner: could not make the project (${(/** @type {Error | null} */ (e) && /** @type {Error} */ (e).message) || /** @type {string} */ (e)}).`); return; }
      if (path && this.onPick) void this.onPick(path);
      return;
    }
    if (this.onPick) void this.onPick(row.path);
  }
}

// The picker's "New project “…”" row (2.0.3): the typed name, trimmed, when no project or habit has it already
// (`all` are the rows that match the query). Null for an empty query or a name that exists. Pure.
/**
 * @param {string | null | undefined} query
 * @param {{ name?: string }[] | null | undefined} all
 * @returns {PickerRow | null}
 */
function newProjectRow(query, all) {
  const name = String(query || '').trim().replace(/\s+/g, ' ');
  if (!name) return null;
  const low = name.toLowerCase();
  if ((all || []).some((c) => String(c.name || '').trim().toLowerCase() === low)) return null;
  return { make: name, title: `New project “${name}”`, sub: 'A Draft project, linked to this task', icon: 'plus' };
}

export { helpButton, VIEW_HELP, fillStatus, interfacePluginHalf, HighlightPickerModal, LinkTargetModal, newProjectRow };
