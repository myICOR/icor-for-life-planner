/* ICOR Planner: Week view. */
import { ItemView, setIcon } from '../obsidian.js';
import { WEEK_VIEW_TYPE } from '../constants.js';
import { todayStr, addDays } from '../util/dates.js';
import { plannerItems } from '../model/vault-index.js';
import { dayCapacityHoursOf, highlightEditable } from '../model/quick-add.js';
import { WEEK_ISO_RE, isoWeekOf, isoWeekDays } from '../model/weeks.js';
import { markInkPlugin, taskStatusOf, markCheckState, statusGlyphEl } from './cards.js';
import { highlightGoalOn, weeklyGoalOverText, legacyWeekOf } from '../projects/weekly-goals.js';
import { dayLoadModel, WEEKDAY_SHORT, dayIndexOf, weekRangeText } from '../interface/parts.js';
import { VIEW_HELP, HighlightPickerModal } from '../interface/draw.js';

/** @typedef {import('../model/weeks.js').WeekModel} WeekModel */
/** @typedef {ReturnType<import('../plugin.js').IcorPlannerPlugin['weeklyGoalsOf']>[number]} WeekGoal A Weekly Goal of the week, as the plugin lists them. */
/**
 * @typedef {object} GroupHeadSpec A group head: its name, glyph, count, quiet note, and the + that adds to it.
 * @property {string} name
 * @property {string} [icon]
 * @property {string} [iconCls]
 * @property {string} count
 * @property {string | null} [note]
 * @property {string} [noteTitle]
 * @property {() => unknown} [add]
 * @property {string} [addLabel]
 */

/* ========================================================================== *
 * Week view - the weekly priorities and the daily highlights of one ISO week
 *
 * Read and edit, nothing else. Two blocks, in the order the note carries
 * them: the priorities as a checklist whose boxes write the note, and the
 * seven days as rows with today's editable. A day that is not today shows
 * what it says and takes no input, which is the concept's own rule: the
 * highlight is chosen in the morning and confirmed in the evening, of the day
 * it belongs to. Yesterday is history, not a form.
 *
 * The note is created on the first write, never on opening the tab: a week
 * nobody planned should leave no file behind.
 * ========================================================================== */

class PlannerWeekView extends ItemView {
  /**
   * @param {import('obsidian').WorkspaceLeaf} leaf
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.week = isoWeekOf(todayStr());
    /** @type {WeekModel | null} */
    this.model = null;
    this.adding = false;
    this.draft = '';
    /** @type {string | null} */
    this.highlightDraft = null;
  }

  getViewType() { return WEEK_VIEW_TYPE; }
  getDisplayText() { return 'Planner week'; }
  getIcon() { return 'list-checks'; }

  getState() { return { week: this.week }; }
  /** @param {{ week?: string } | null | undefined} state @param {import('obsidian').ViewStateResult} result */
  async setState(state, result) {
    if (state && WEEK_ISO_RE.test(String(state.week || ''))) {
      this.week = state.week;
      await this.refresh();
    }
    return super.setState(state, result);
  }

  async onOpen() {
    this.contentEl.addClass('iplan-week-root');
    markInkPlugin(this.contentEl, this.plugin.manifest.id);
    await this.refresh();
  }

  async onClose() { this.contentEl.empty(); }

  async refresh() {
    try {
      this.model = await this.plugin.readWeek(this.week);
    } catch {
      this.model = null;
    }
    this.render();
  }

  /** @param {string | null | undefined} iso */
  setWeek(iso) {
    if (!iso) return;
    this.week = iso;
    this.highlightDraft = null;
    this.adding = false;
    void this.refresh();
  }

  // 1.14.0 (INKLINERL): the week as two groups, Weekly Goals and Daily
  // Highlights, with dense rows: the state by its glyph, the title, then on
  // the right the day and the project or habit it moves. One status line
  // under the title says how the week stands.
  render() {
    const el = this.contentEl;
    el.empty();
    const today = todayStr();
    const days = isoWeekDays(this.week);
    const monday = days.length ? days[0] : null;
    const goals = this.plugin.weeklyGoalsOf(this.week);
    const hlDays = days.filter((d) => highlightGoalOn(goals, d)).length;

    /* ---- masthead ---- */
    const head = el.createDiv({ cls: 'iplan-masthead iplan-week-head' });
    head.createDiv({ cls: 'iplan-kicker ik-meta', text: 'ICOR Planner' });
    const titleRow = head.createDiv({ cls: 'iplan-title-row' });
    titleRow.createEl('h1', {
      cls: 'iplan-title ik-title',
      text: this.week === isoWeekOf(today) ? 'This week' : (monday ? weekRangeText(monday) : 'The week'),
    });
    const nav = head.createDiv({ cls: 'iplan-toolbar' }).createDiv({ cls: 'iplan-nav' });
    /** @param {string} icon @param {string} label @param {() => unknown} fn */
    const mkNavBtn = (icon, label, fn) => {
      const b = nav.createEl('button', { cls: 'iplan-nav-btn ik-icon-btn', attr: { type: 'button', 'aria-label': label } });
      setIcon(b, icon);
      b.addEventListener('click', fn);
    };
    mkNavBtn('chevron-left', 'Previous week', () => this.setWeek(isoWeekOf(addDays(monday || today, -7))));
    const todayBtn = nav.createEl('button', { cls: 'iplan-nav-btn iplan-nav-today ik-btn ik-btn--sm ik-btn--ghost', text: 'Today', attr: { type: 'button' } });
    todayBtn.addEventListener('click', () => this.setWeek(isoWeekOf(today)));
    mkNavBtn('chevron-right', 'Next week', () => this.setWeek(isoWeekOf(addDays(monday || today, 7))));
    nav.createSpan({ cls: 'iplan-week-label', text: this.week });
    head.createDiv({ cls: 'iplan-week-status ik-meta', text: weekListStatusText(monday ? weekRangeText(monday) : this.week, goals, hlDays) });

    const items = plannerItems(this.plugin);
    const capacity = dayCapacityHoursOf(this.plugin.settings);
    const full = days.map((day) => ({ day, load: dayLoadModel(items, day, capacity) })).filter(({ load }) => load.over);
    if (full.length) {
      const row = head.createDiv({ cls: 'iplan-week-status ik-meta' });
      row.createSpan({ text: 'Over capacity · ' + full.map(({ day, load }) => weekRowDayText(day) + ' ' + load.overText).join(' · ') });
      const adjust = row.createEl('button', { cls: 'ik-btn ik-btn--sm', text: 'Adjust on board' });
      adjust.addEventListener('click', () => { void this.plugin.openBoardOn('week', monday || today); });
    }
    const list = el.createDiv({ cls: 'iplan-week-groups' });
    this.renderPriorities(list, goals, today);
    this.renderHighlights(list, days, today, goals, hlDays);
  }

  // A group head: fold, glyph, name, count, an optional quiet note, and a
  // + on hover. Answers the body the rows go in (empty when folded).
  /** @param {HTMLElement} parent @param {string} key @param {GroupHeadSpec} opts @returns {HTMLDivElement | null} */
  groupHead(parent, key, opts) {
    if (!this.folded)
      /** @type {Set<string> | undefined} */
      this.folded = new Set();
    const folded = this.folded.has(key);
    const sec = parent.createDiv({ cls: 'iplan-week-section' });
    const head = sec.createDiv({ cls: 'iplan-week-group ik-group' });
    const fold = head.createEl('button', { cls: 'iplan-group-fold', attr: { type: 'button', 'aria-expanded': String(!folded), 'aria-label': `${folded ? 'Show' : 'Fold'} ${opts.name}` } });
    setIcon(fold.createSpan({ cls: 'iplan-group-caret', attr: { 'aria-hidden': 'true' } }), folded ? 'chevron-right' : 'chevron-down');
    if (opts.icon) setIcon(fold.createSpan({ cls: `iplan-group-icon${opts.iconCls ? ` ${opts.iconCls}` : ''}`, attr: { 'aria-hidden': 'true' } }), opts.icon);
    fold.createSpan({ cls: 'iplan-group-name', text: opts.name });
    fold.createSpan({ cls: 'ct', text: opts.count });
    fold.addEventListener('click', () => { if (folded) this.folded.delete(key); else this.folded.add(key); this.render(); });
    if (opts.note) {
      const n = head.createSpan({ cls: 'iplan-group-note', attr: { title: opts.noteTitle || '' } });
      setIcon(n.createSpan({ cls: 'iplan-group-note-icon', attr: { 'aria-hidden': 'true' } }), 'circle-alert');
      n.createSpan({ text: opts.note });
    }
    if (opts.add) {
      const b = head.createEl('button', { cls: 'iplan-group-add ik-icon-btn', attr: { type: 'button', 'aria-label': opts.addLabel } });
      setIcon(b, 'plus');
      b.addEventListener('click', opts.add);
    }
    return folded ? null : sec.createDiv({ cls: 'iplan-week-list' });
  }

  /* ---- the Weekly Goals (1.10.0; 1.14.0 a group with dense rows) ----
   * The week's Weekly Goals (tasks, up to five, one per workday), each with
   * its day and what it moves. The priorities the week note holds from
   * before 1.10.0 follow, as written, read-only. */
  /** @param {HTMLElement} el @param {WeekGoal[]} goals @param {string} today */
  renderPriorities(el, goals, today) {
    const body = this.groupHead(el, 'goals', {
      name: 'Weekly Goals', icon: 'star', count: String(goals.length),
      note: weeklyGoalOverText(goals.length), noteTitle: VIEW_HELP.sixth,
      add: () => new HighlightPickerModal(this.app, this.plugin, { day: null }).open(), addLabel: 'Make a task a Weekly Goal',
    });
    if (body) {
      for (const g of goals) this.goalRow(body, g, today);
      if (!goals.length) body.createDiv({ cls: 'iplan-week-empty', text: 'Up to five tasks a week, one per workday. Open a task\'s menu and choose Make it a Weekly Goal.' });
    }
    const legacy = legacyWeekOf(this.model).priorities;
    if (legacy.length) {
      const sec = el.createDiv({ cls: 'iplan-week-section is-legacy' });
      sec.createDiv({ cls: 'iplan-week-legacy-head ik-meta', text: 'In the week note, from before Weekly Goals' });
      const old = sec.createDiv({ cls: 'iplan-week-list is-legacy' });
      for (const row of legacy) {
        const line = old.createDiv({ cls: 'iplan-week-row' });
        const label = line.createSpan({ cls: 'iplan-week-row-label ik-meta', text: row.text });
        if (row.done) label.addClass('is-done');
      }
    }
  }

  // One Weekly Goal: its glyph ticks it, its title opens it; the day and the
  // project or habit sit on the right.
  /** @param {HTMLElement} body @param {WeekGoal} g @param {string} today */
  goalRow(body, g, today) {
    const item = this.plugin.itemAt(g.path);
    const line = body.createDiv({ cls: 'iplan-week-row ik-row--dense' });
    if (g.done) line.addClass('is-done');
    const state = item ? taskStatusOf(item, typeof this.plugin.waitingForOf === 'function' ? this.plugin.waitingForOf(item) : null) : (g.done ? 'done' : 'open');
    const check = line.createEl('button', { cls: 'iplan-week-check', attr: { type: 'button', 'aria-label': `Done: ${g.title}`, 'aria-pressed': String(g.done), 'data-status': state } });
    markCheckState(check, state);
    check.appendChild(statusGlyphEl(line.ownerDocument, state));
    check.addEventListener('click', () => { check.disabled = true; void this.plugin.tickWithUndo(g.path).finally(() => this.refresh()); });
    const title = line.createEl('button', { cls: 'iplan-week-row-label', text: g.title, attr: { type: 'button' } });
    title.addEventListener('click', () => this.plugin.openTask(g.path));
    const meta = line.createDiv({ cls: 'ik-row__meta' });
    meta.createSpan({ cls: 'iplan-week-day ik-chip', text: g.plannedDay ? weekRowDayText(g.plannedDay) : 'No day yet' });
    const part = item ? this.plugin.partOfItem(item) : null;
    // An empty link is a verb, never a warning (INKLINERL rule 8): it opens
    // the link picker (L).
    const where = part
      ? meta.createSpan({ cls: 'iplan-week-part' })
      : meta.createEl('button', { cls: 'iplan-week-part is-unlinked', attr: { type: 'button', title: 'A Weekly Goal moves a project or a habit.', 'aria-label': `Link ${g.title} to a project or habit` } });
    setIcon(where.createSpan({ cls: 'iplan-week-part-icon', attr: { 'aria-hidden': 'true' } }), part ? (part.kind === 'habit' ? 'repeat' : 'folder') : 'link');
    where.createSpan({ cls: 'iplan-week-part-name', text: part ? part.name : 'Link a project or habit' });
    if (!part) where.addEventListener('click', () => this.plugin.promptLink(g.path));
  }

  /* ---- the daily Highlights (1.10.0; 1.14.0 a group) ----
   * Each day's Highlight is the Weekly Goal planned on it. A highlight the
   * week note holds from before 1.10.0 shows, muted, on a day without one.
   * Today's and tomorrow's row offer Set Highlight, which picks one of the
   * week's Weekly Goals and plans it there. */
  /** @param {HTMLElement} el @param {string[]} days @param {string} today @param {WeekGoal[]} goals @param {number} hlDays */
  renderHighlights(el, days, today, goals, hlDays) {
    const body = this.groupHead(el, 'highlights', { name: 'Daily Highlights', icon: 'star', iconCls: 'is-gold', count: `${hlDays} of ${days.length}` });
    if (!body) return;
    body.createDiv({ cls: 'ik-meta', text: 'Plan a Weekly Goal on a day to make it your Highlight. If two share a day, the first on the board wins. Drag to reorder them.' });
    /** @type {Map<string | null, ReturnType<typeof legacyWeekOf>['highlights'][number]>} */
    const rows = new Map();
    for (const h of legacyWeekOf(this.model).highlights) rows.set(h.date, h);
    for (const day of days) {
      const line = body.createDiv({ cls: 'iplan-week-row ik-row--dense is-day-row' });
      if (day === today) line.addClass('is-today');
      if (day === addDays(today, 1)) line.addClass('is-tomorrow');
      line.createSpan({ cls: 'iplan-week-day', text: weekRowDayText(day) });
      const goal = /** @type {WeekGoal | null} */ (highlightGoalOn(goals, day));
      const old = rows.get(day);
      if (goal) {
        const star = line.createSpan({ cls: 'iplan-week-hl-star', attr: { role: 'img', 'aria-label': 'Highlight' } });
        setIcon(star, 'star');
        const label = line.createEl('button', { cls: 'iplan-week-row-label', text: goal.title, attr: { type: 'button' } });
        label.addEventListener('click', () => this.plugin.openTask(goal.path));
        if (goal.done) label.addClass('is-done');
      } else if (old && old.text) {
        line.createSpan({ cls: 'iplan-week-row-label is-legacy ik-meta', text: old.text, attr: { title: 'Written in the week note before Weekly Goals' } });
      } else {
        line.createSpan({ cls: 'iplan-week-row-label is-empty', text: 'No goal' });
      }
      if (!goal && highlightEditable(day, today)) {
        const b = line.createEl('button', { cls: 'iplan-action is-quiet ik-btn ik-btn--sm', attr: { type: 'button' } });
        setIcon(b.createSpan({ cls: 'iplan-action-icon', attr: { 'aria-hidden': 'true' } }), 'star');
        b.setAttribute('aria-label', 'Set Highlight for ' + weekRowDayText(day));
        b.createSpan({ text: 'Set Highlight' });
        b.addEventListener('click', () => this.plugin.promptHighlight(day));
      }
    }
  }
}

// 1.14.0: This week's status line: "30 Nov - 6 Dec · 0 of 11 Weekly Goals
// done · 2 Highlights set". Pure.
/** @param {string} range @param {ReadonlyArray<{ done?: boolean } | null | undefined> | null | undefined} goals @param {number} hlDays @returns {string} */
function weekListStatusText(range, goals, hlDays) {
  const list = goals || [];
  const done = list.filter((g) => g && g.done).length;
  const parts = [range];
  parts.push(list.length ? `${done} of ${list.length} Weekly Goal${list.length === 1 ? '' : 's'} done` : 'no Weekly Goals yet');
  parts.push(`${hlDays} Highlight${hlDays === 1 ? '' : 's'} set`);
  return parts.join(' · ');
}

// "Thu 3", the day as a row's chip and the Highlights' first column. Pure.
/** @param {string} day @returns {string} */
function weekRowDayText(day) {
  return `${WEEKDAY_SHORT[dayIndexOf(day)]} ${Number(String(day).slice(8, 10))}`;
}

export { PlannerWeekView, weekListStatusText, weekRowDayText };
