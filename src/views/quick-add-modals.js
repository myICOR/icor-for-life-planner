/* ICOR Planner: Quick add, rename and due date dialogs. */
import { Setting, Notice, setIcon, Modal, FuzzySuggestModal } from '../obsidian.js';
import { todayStr, addDays } from '../util/dates.js';
import { titleFromBasename, fmtDayLabelShown } from '../util/text.js';
import { durationMinutesOf } from '../model/items.js';
import { QA_HALVES, qaHalfOfTime, qaDurationOf, fmtDuration, parseWhen, currentHalf } from '../model/quick-add.js';
import { ISO_DAY_RE, basenameOf } from '../model/habits.js';
import { inkFooter, markInkPlugin, DURATION_CHOICES } from './cards.js';
import { SPEEDY_MAX_MINUTES } from './today.js';
import { weekRowDayText } from './week-view.js';
import { calendarDayShort } from '../calendar/calendar-lens.js';
import { WEEKDAY_SHORT, WEEKDAY_LONG, dayIndexOf, isWeekendDay, parseAddLine } from '../interface/parts.js';
import { helpButton, VIEW_HELP } from '../interface/draw.js';

/** @typedef {import('../interface/parts.js').AddLine} AddLine */
/** @typedef {import('../model/items.js').PlannerItem} PlannerItem */
/** @typedef {{ path: string, name: string, kind: string }} QuickAddLink The project or habit a new task moves. */
/**
 * @typedef {object} QuickAddPicks What the person chose on Add a task's chips (a choice wins over the line's words).
 * @property {string | null} [day] YYYY-MM-DD, or null for My tasks
 * @property {string} [half] 'am' or 'pm'
 * @property {QuickAddLink | null} [link]
 * @property {number | null} [duration] minutes
 * @property {boolean} [weeklyGoal]
 */
/**
 * @typedef {object} QuickAddPlan What Add a task will make (quickAddPlan).
 * @property {string} title
 * @property {string | null} day
 * @property {string | null | undefined} half
 * @property {number | null} duration
 * @property {QuickAddLink | null} link
 * @property {boolean} weeklyGoal
 * @property {'speedy' | 'task'} kind
 * @property {number | null} priority
 * @property {string | null} due
 * @property {string} [lands] the foot's "Lands on ..." line
 */
/** @typedef {{ label: string, meta?: string, icon: string, pick: QuickAddPicks, checked?: boolean, sep?: boolean }} QuickAddPickerItem */
/** @typedef {'day' | 'half' | 'link' | 'duration' | 'goal'} QuickAddChipKey */
/** @typedef {{ day: string | null, half: string | null }} PlanDayState Plan on a day's choice so far. */
/** @typedef {{ key: QuickAddChipKey, el: HTMLElement, anchor: HTMLElement, off: () => void }} QuickAddPicker */
/**
 * @typedef {object} TextLineOptions What the one-line dialog asks and does with the answer.
 * @property {string} [kicker]
 * @property {string} [label]
 * @property {string} [placeholder]
 * @property {string} [value]
 * @property {string} [button]
 * @property {(text: string) => unknown} [onSubmit]
 */

/* ========================================================================== *
 * Quick add, rename and due date (0.20.0)
 *
 * Quick add is the Add a task command: one line from anywhere in the vault,
 * read by parseQuickAdd, with what it understood shown under the field as
 * you type. Enter adds it and closes; the notice says where it went.
 * ========================================================================== */

class QuickAddModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(app, plugin) {
    super(app);
    this.plugin = plugin;
    /** @type {QuickAddPicks} */
    this.picks = {};
    /** @type {QuickAddPicker | null} */
    this.picker = null;
  }
  // 1.14.0 (INKLINERL, create in one line): the field, then its properties
  // as pill chips (.ik-propchips): the day, the half, the project or habit,
  // how long, Weekly Goal. Each chip shows what the line says and opens a
  // picker (.ik-picker) that overrides it; the foot says where it lands.
  // The line's own words still work (today, 30m, @Garden, *). A priority
  // is read and kept, never shown.
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-quick-add');
    this.modalEl.addClass('iplan-quick-add-modal');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    // A picker open over the dialog closes first: esc or a click outside
    // takes the picker, never the line typed so far.
    const closeDialog = this.close.bind(this);
    this.close = () => { if (this.picker) { this.closePicker(true); return; } closeDialog(); };
    const top = contentEl.createDiv({ cls: 'iplan-quick-add-top' });
    const field = top.createDiv({ cls: 'ik-field iplan-add-field' });
    setIcon(field.createSpan({ cls: 'iplan-add-icon', attr: { 'aria-hidden': 'true' } }), 'plus');
    const input = field.createEl('input', {
      cls: 'iplan-add-input iplan-quick-add-input',
      attr: {
        type: 'text', placeholder: 'Add a task',
        'aria-label': 'Add a task', 'aria-describedby': 'iplan-quick-add-said',
        enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false',
      },
    });
    this.input = input;
    helpButton(top, VIEW_HELP.add, 'How to write a task');
    const chips = contentEl.createDiv({ cls: 'ik-propchips iplan-qa-propchips', attr: { role: 'group', 'aria-label': 'The task\'s properties' } });
    /** @type {HTMLElement} */
    this.chipsEl = chips;
    const bar = contentEl.createDiv({ cls: 'iplan-quick-add-bar' });
    const said = bar.createSpan({ cls: 'iplan-quick-add-said ik-meta', attr: { id: 'iplan-quick-add-said', 'aria-live': 'polite' } });
    bar.createSpan({ cls: 'iplan-sp' });
    const add = bar.createEl('button', { cls: 'ik-btn ik-btn--sm', attr: { type: 'button' } });
    add.createSpan({ text: 'Add' });
    add.createSpan({ cls: 'ik-key', text: '\u21b5', attr: { 'aria-hidden': 'true' } });
    add.addEventListener('click', () => { void this.submit(input.value); });
    this.candidates = this.plugin.linkCandidates();
    /** @type {() => void} */
    this.update = () => {
      const plan = this.plan(input.value);
      said.setText(plan.lands);
      this.drawChips(plan);
    };
    input.addEventListener('input', this.update);
    input.addEventListener('keydown', (e) => { void (async () => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      await this.submit(input.value);
    })(); });
    this.update();
    window.setTimeout(() => input.focus(), 0);
  }

  /** @param {string | null | undefined} text @returns {QuickAddPlan} */
  plan(text) {
    const today = todayStr();
    const parsed = parseAddLine(String(text || '').trim(), { today, splitHour: this.plugin.splitHour(), candidates: this.candidates });
    return quickAddPlan(parsed, this.picks, today, currentHalf(this.plugin.splitHour()));
  }

  /** @param {QuickAddPlan} plan */
  drawChips(plan) {
    const chips = this.chipsEl;
    const focused = chips.ownerDocument.activeElement;
    const refocus = focused && chips.contains(focused) ? focused.getAttribute('data-chip') : null;
    chips.empty();
    for (const c of quickAddChips(plan, todayStr())) {
      const b = chips.createEl('button', { cls: `ik-propchip iplan-qa-propchip${c.set ? ' is-set' : ''}`, attr: { type: 'button', 'data-chip': c.key, 'aria-label': c.label } });
      if (c.key === 'goal') b.setAttribute('aria-pressed', String(!!c.set));
      else b.setAttribute('aria-haspopup', 'listbox');
      setIcon(b.createSpan({ cls: 'iplan-qa-propchip-icon', attr: { 'aria-hidden': 'true' } }), c.icon);
      b.createSpan({ text: c.text });
      b.addEventListener('click', () => this.chipAction(c.key, b));
    }
    if (refocus) { const again = chips.querySelector(`[data-chip="${refocus}"]`); if (again) /** @type {HTMLElement} */ (again).focus(); }
  }

  /** @param {QuickAddChipKey} key @param {HTMLElement} anchor */
  chipAction(key, anchor) {
    if (key === 'goal') {
      const plan = this.plan(this.input.value);
      this.picks.weeklyGoal = !plan.weeklyGoal;
      this.update();
      return;
    }
    if (this.picker && this.picker.key === key) { this.closePicker(true); return; }
    this.openPicker(key, anchor);
  }

  // The choices of one chip's picker for what is typed in its filter. Each
  // is { label, meta, icon, pick, checked }; null `pick` keys mean "clear".
  /** @param {QuickAddChipKey} key @param {string} query @returns {QuickAddPickerItem[]} */
  pickerItems(key, query) {
    const today = todayStr();
    const plan = this.plan(this.input.value);
    const q = String(query || '').trim().toLowerCase();
    const has = (/** @type {string} */ t) => !q || String(t).toLowerCase().includes(q);
    if (key === 'day') {
      /** @type {QuickAddPickerItem[]} */
      const out = [];
      if (q) {
        const w = parseWhen(query, { today, splitHour: this.plugin.splitHour() });
        if (w && w.day) out.push({ label: dayPickLabel(w.day, today), meta: weekRowDayText(w.day), icon: 'calendar', pick: { day: w.day, half: w.half || undefined } });
      }
      const nextWork = (() => { let d = addDays(today, 1); while (isWeekendDay(d)) d = addDays(d, 1); return d; })();
      for (const [label, day, icon] of [['Today', today, 'sun'], ['Tomorrow', addDays(today, 1), 'arrow-right'], ['Next workday', nextWork, 'calendar']]) {
        if (has(label)) out.push({ label, meta: weekRowDayText(day), icon, pick: { day }, checked: plan.day === day });
      }
      if (has('No day') || has('my tasks')) out.push({ label: 'No day', meta: 'My tasks', icon: 'inbox', pick: { day: null }, checked: !plan.day, sep: true });
      return out;
    }
    if (key === 'half') {
      return [['Morning', 'am', 'sunrise'], ['Afternoon', 'pm', 'sunset']].filter(([l]) => has(l))
        .map(([label, half, icon]) => ({ label, icon, pick: { half }, checked: plan.half === half }));
    }
    if (key === 'link') {
      const out = this.candidates.filter((c) => has(c.name)).slice(0, 40)
        .map((c) => /** @type {QuickAddPickerItem} */ ({ label: c.name, meta: c.kind === 'habit' ? 'Habit' : (c.sub || ''), icon: c.kind === 'habit' ? 'repeat' : 'folder', pick: { link: { path: c.path, name: c.name, kind: c.kind } }, checked: !!plan.link && plan.link.path === c.path }));
      if (plan.link && has('No project')) out.push({ label: 'No project or habit', icon: 'x', pick: { link: null }, sep: true });
      return out;
    }
    if (key === 'duration') {
      const out = DURATION_CHOICES.map((m) => /** @type {QuickAddPickerItem} */ ({ label: fmtDuration(m), icon: m < SPEEDY_MAX_MINUTES ? 'zap' : 'clock', pick: { duration: m }, checked: plan.duration === m }))
        .filter((x) => has(x.label));
      const typed = q ? durationMinutesOf(qaDurationOf(q)) : null;
      if (typed && !DURATION_CHOICES.includes(typed)) out.unshift({ label: fmtDuration(typed), icon: 'clock', pick: { duration: typed } });
      if (plan.duration && has('No length')) out.push({ label: 'No length', icon: 'x', pick: { duration: null }, sep: true });
      return out;
    }
    return [];
  }

  /** @param {QuickAddChipKey} key @param {HTMLElement} anchor */
  openPicker(key, anchor) {
    this.closePicker(false);
    const host = this.contentEl;
    const doc = host.ownerDocument;
    const pop = host.createDiv({ cls: 'ik-picker iplan-qa-picker', attr: { role: 'dialog', 'aria-label': PICKER_NAMES[key] || 'Choose' } });
    const r = anchor.getBoundingClientRect();
    const hr = host.getBoundingClientRect();
    pop.style.left = `${Math.max(0, Math.min(r.left - hr.left, hr.width - 260))}px`;
    pop.style.top = `${r.bottom - hr.top + 6}px`;
    const filter = pop.createDiv({ cls: 'ik-picker__filter' });
    setIcon(filter.createSpan({ cls: 'iplan-qa-picker-icon', attr: { 'aria-hidden': 'true' } }), key === 'day' ? 'calendar' : 'search');
    const input = filter.createEl('input', { cls: 'iplan-qa-picker-input', attr: { type: 'text', placeholder: PICKER_HINTS[key] || 'Filter', 'aria-label': PICKER_HINTS[key] || 'Filter', autocomplete: 'off', spellcheck: 'false', role: 'combobox', 'aria-expanded': 'true' } });
    const list = pop.createDiv({ cls: 'ik-picker__list', attr: { role: 'listbox' } });
    /** @type {QuickAddPickerItem[]} */
    let items = [];
    let sel = 0;
    const draw = () => {
      items = this.pickerItems(key, input.value);
      const at = items.findIndex((x) => x.checked);
      if (sel >= items.length) sel = 0;
      list.empty();
      if (!items.length) list.createDiv({ cls: 'iplan-qa-picker-none ik-meta', text: key === 'day' ? 'Say a day: fri, 15.12, next week' : 'Nothing matches' });
      items.forEach((it, i) => {
        if (it.sep && i > 0) list.createDiv({ cls: 'ik-menu__sep', attr: { role: 'separator' } });
        const row = list.createDiv({ cls: `ik-menu__item iplan-qa-picker-item${i === sel ? ' is-sel' : ''}`, attr: { role: 'option', 'aria-selected': String(i === sel), id: `iplan-qa-opt-${i}` } });
        setIcon(row.createSpan({ cls: 'iplan-qa-picker-item-icon', attr: { 'aria-hidden': 'true' } }), it.icon || 'dot');
        row.createSpan({ cls: 'iplan-qa-picker-label', text: it.label });
        const end = row.createSpan({ cls: 'ct' });
        if (it.meta) end.setText(it.meta);
        if (it.checked) setIcon(row.createSpan({ cls: 'ik-menu__check', attr: { 'aria-label': 'chosen' } }), 'check');
        row.addEventListener('mousedown', (e) => e.preventDefault());
        row.addEventListener('click', () => choose(i));
      });
      if (items.length) input.setAttribute('aria-activedescendant', `iplan-qa-opt-${sel}`);
      void at;
    };
    const choose = (/** @type {number} */ i) => {
      const it = items[i];
      if (!it) return;
      Object.assign(this.picks, it.pick);
      if (it.pick && 'day' in it.pick && it.pick.day && !('half' in it.pick && it.pick.half)) delete this.picks.half;
      this.closePicker(true);
      this.update();
    };
    input.addEventListener('input', () => { sel = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = items.length ? (sel + 1) % items.length : 0; draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = items.length ? (sel - 1 + items.length) % items.length : 0; draw(); }
      else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); choose(sel); }
      else if (e.key === 'Tab') { this.closePicker(true); }
    });
    const outside = (/** @type {MouseEvent} */ e) => { if (!pop.contains(/** @type {Node | null} */ (e.target)) && e.target !== anchor && !anchor.contains(/** @type {Node | null} */ (e.target))) this.closePicker(false); };
    doc.addEventListener('mousedown', outside, true);
    this.picker = { key, el: pop, anchor, off: () => doc.removeEventListener('mousedown', outside, true) };
    anchor.setAttribute('aria-expanded', 'true');
    const start = items.length ? 0 : 0;
    sel = start;
    draw();
    const chosen = items.findIndex((x) => x.checked);
    if (chosen >= 0) { sel = chosen; draw(); }
    window.setTimeout(() => input.focus(), 0);
  }

  /** @param {boolean} refocus */
  closePicker(refocus) {
    const p = this.picker;
    if (!p) return;
    this.picker = null;
    p.off();
    p.el.remove();
    if (p.anchor && p.anchor.isConnected) p.anchor.setAttribute('aria-expanded', 'false');
    if (!refocus || !this.chipsEl) return;
    // After the key that chose has finished, so it never presses the chip.
    window.setTimeout(() => {
      const again = this.chipsEl && this.chipsEl.querySelector(`[data-chip="${p.key}"]`);
      if (again) /** @type {HTMLElement} */ (again).focus();
    }, 0);
  }

  /** @param {string} value */
  async submit(value) {
    const text = String(value || '').trim();
    if (!text) return;
    const today = todayStr();
    const plan = this.plan(text);
    if (!plan.title) return;
    if (this.saving) return;
    this.saving = true;
    try {
      const path = await this.plugin.addManualItem(plan.title, {
        day: plan.day, half: plan.day ? plan.half : null,
        priority: plan.priority == null ? undefined : plan.priority,
        due: plan.due || undefined, duration: plan.duration || undefined,
        kind: plan.kind, linkedNote: plan.link ? plan.link.path : undefined, weeklyGoal: plan.weeklyGoal === true,
      });
      if (!path) return;
      this.closePicker(false);
      this.close();
      new Notice(addedNoticeText(plan, today));
    } catch {
      new Notice('Could not confirm the save. Check Planner before retrying.');
    } finally { this.saving = false; }
  }
  onClose() { this.closePicker(false); this.contentEl.empty(); }
}

/** @type {Readonly<Record<string, string>>} */
const PICKER_NAMES = Object.freeze({ day: 'Choose the day', half: 'Morning or afternoon', link: 'The project or habit it moves', duration: 'How long it takes' });
/** @type {Readonly<Record<string, string>>} */
const PICKER_HINTS = Object.freeze({ day: 'Type a day: fri, 15.12, next week', half: 'Morning or afternoon', link: 'Find a project or habit', duration: 'How long: 20m, 1h30' });

// 1.14.0: what Add task will make, from the line as read and the chips the
// person chose (a choice wins over the line's words). Pure.
//   picks: { day?: 'YYYY-MM-DD' | null, half?: 'am' | 'pm', link?: {path,
//            name, kind} | null, duration?: minutes | null, weeklyGoal?: bool }
/**
 * @param {Partial<AddLine> | null | undefined} parsed
 * @param {QuickAddPicks | null | undefined} picks
 * @param {string} today
 * @param {string} nowHalf
 * @returns {QuickAddPlan}
 */
function quickAddPlan(parsed, picks, today, nowHalf) {
  /** @type {Partial<AddLine>} */
  const p = parsed || {};
  /** @type {QuickAddPicks} */
  const k = picks || {};
  const has = (/** @type {keyof QuickAddPicks} */ key) => Object.prototype.hasOwnProperty.call(k, key) && k[key] !== undefined;
  const day = has('day') ? (k.day || null) : (p.day || null);
  /** @type {string | null | undefined} */
  let half = null;
  if (day) half = has('half') ? k.half : (p.half && (!has('day') || p.day === day) ? p.half : (day === today && nowHalf === 'pm' ? 'pm' : 'am'));
  const duration = has('duration') ? durationMinutesOf(k.duration) : durationMinutesOf(p.duration);
  const link = has('link') ? (k.link || null) : (p.link || null);
  const weeklyGoal = has('weeklyGoal') ? !!k.weeklyGoal : !!p.weeklyGoal;
  const kind = p.kind === 'speedy' || p.kind === 'task' ? p.kind : (duration != null && duration < SPEEDY_MAX_MINUTES ? 'speedy' : 'task');
  /** @type {QuickAddPlan} */
  const plan = { title: p.title || '', day, half, duration: duration || null, link, weeklyGoal, kind, priority: p.priority == null ? null : p.priority, due: p.due || null };
  plan.lands = quickAddLandsText(plan, today);
  return plan;
}

// "Lands on Friday morning", "Lands today, afternoon", "Lands in My tasks".
/** @param {QuickAddPlan | null | undefined} plan @param {string} today */
function quickAddLandsText(plan, today) {
  if (!plan || !plan.day) return 'Lands in My tasks';
  const half = plan.half === 'pm' ? 'afternoon' : 'morning';
  if (plan.day === today) return `Lands today, ${half}`;
  if (plan.day === addDays(today, 1)) return `Lands tomorrow ${half}`;
  return `Lands on ${dayPickLabel(plan.day, today)} ${half}`;
}

// A day as a chip says it: Today, Tomorrow, the weekday within a week,
// else "Fri 11 Dec". Pure.
/** @param {string} day @param {string} today @returns {string} */
function dayPickLabel(day, today) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day > today && day < addDays(today, 7)) return WEEKDAY_LONG[dayIndexOf(day)];
  return `${WEEKDAY_SHORT[dayIndexOf(day)]} ${calendarDayShort(day)}`;
}

// The chips of Add task, in order, as data: { key, text, icon, set, label }.
// An unset chip says its property as a word ("Day", "Project"). Pure.
/**
 * @param {Partial<QuickAddPlan> | null | undefined} plan
 * @param {string} today
 * @returns {{ key: QuickAddChipKey, text: string, icon: string, set: boolean, label: string }[]}
 */
function quickAddChips(plan, today) {
  /** @type {Partial<QuickAddPlan>} */
  const p = plan || {};
  /** @type {{ key: QuickAddChipKey, text: string, icon: string, set: boolean, label: string }[]} */
  const out = [];
  out.push({ key: 'day', icon: 'calendar', set: !!p.day, text: p.day ? dayPickLabel(p.day, today) : 'No day', label: p.day ? `Day: ${dayPickLabel(p.day, today)}. Change` : 'No day: in My tasks. Choose a day' });
  if (p.day) out.push({ key: 'half', icon: p.half === 'pm' ? 'sunset' : 'sunrise', set: true, text: p.half === 'pm' ? 'Afternoon' : 'Morning', label: `${p.half === 'pm' ? 'Afternoon' : 'Morning'}. Change` });
  out.push({ key: 'link', icon: p.link && p.link.kind === 'habit' ? 'repeat' : 'folder', set: !!p.link, text: p.link ? p.link.name : 'Set project', label: p.link ? `Moves ${p.link.name}. Change` : 'Choose the project or habit it moves' });
  out.push({ key: 'duration', icon: p.kind === 'speedy' ? 'zap' : 'clock', set: !!p.duration, text: p.duration ? fmtDuration(p.duration) : 'Set length', label: p.duration ? `Takes ${fmtDuration(p.duration)}. Change` : 'Say how long it takes' });
  out.push({ key: 'goal', icon: 'star', set: !!p.weeklyGoal, text: 'Weekly Goal', label: 'Weekly Goal' });
  return out;
}

// What the add field says once it saved (1.12.1): sentence case, the day as
// the board says it. "Added to Fri 4 Dec, morning, as a Weekly Goal." Pure.
/** @param {Partial<QuickAddPlan> | null | undefined} parsed @param {string} today */
function addedNoticeText(parsed, today) {
  /** @type {Partial<QuickAddPlan>} */
  const p = parsed || {};
  const goal = p.weeklyGoal ? `, as a Weekly Goal${p.link ? '' : ' (not linked yet)'}` : '';
  if (!p.day) return `Added to My tasks${goal}.`;
  const day = p.day === today ? 'today' : `${WEEKDAY_SHORT[dayIndexOf(p.day)]} ${calendarDayShort(p.day)}`;
  return `Added to ${day}, ${p.half === 'pm' ? 'afternoon' : 'morning'}${goal}.`;
}

// One line of text, asked for in a small dialog (1.1.0): the highlight and
// the weekly priority from the command palette. Enter saves.
class TextLineModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {TextLineOptions} [opts]
   */
  constructor(app, plugin, opts) {
    super(app);
    this.plugin = plugin;
    /** @type {TextLineOptions} */
    this.opts = opts || {};
  }
  onOpen() {
    const { contentEl } = this;
    const o = this.opts;
    contentEl.addClass('iplan-quick-add');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    contentEl.createDiv({ cls: 'iplan-kicker ik-meta', text: o.kicker || '' });
    const input = contentEl.createDiv({ cls: 'ik-field iplan-add-field' }).createEl('input', {
      cls: 'iplan-add-input',
      attr: { type: 'text', placeholder: o.placeholder || '', 'aria-label': o.label || o.kicker || '', enterkeyhint: 'done', autocomplete: 'off' },
    });
    input.value = o.value || '';
    if (o.label) contentEl.createDiv({ cls: 'iplan-quick-add-said', text: o.label });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      void this.submit(input.value);
    });
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => b.setButtonText(o.button || 'Save').setCta().onClick(() => this.submit(input.value)));
    inkFooter(actions);
    window.setTimeout(() => { input.focus(); input.select(); }, 0);
  }
  /** @param {string} value */
  async submit(value) {
    const text = String(value || '').trim();
    if (!text && !this.opts.value) return;
    if (this.opts.onSubmit) await this.opts.onSubmit(text);
    this.close();
  }
  onClose() { this.contentEl.empty(); }
}

// Set a day's Highlight (1.10.0): pick one of the week's Weekly Goals; it
// is planned on that day, which makes it the day's Highlight.
class WeeklyGoalSuggestModal extends FuzzySuggestModal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {PlannerItem[]} goals
   * @param {string} day
   */
  constructor(app, plugin, goals, day) {
    super(app);
    this.plugin = plugin;
    this.goals = goals;
    this.day = day;
    this.setPlaceholder(day === todayStr() ? "Which Weekly Goal is today's Highlight?" : 'Which Weekly Goal is the Highlight?');
  }
  getItems() { return this.goals; }
  /** @param {PlannerItem} g */
  getItemText(g) { return g.plannedDay && g.plannedDay !== this.day ? `${g.title} (${fmtDayLabelShown(g.plannedDay)})` : g.title; }
  /** @param {PlannerItem} g */
  onChooseItem(g) { void this.plugin.setHighlightGoal(g.path, this.day); }
}

// How long the active task takes, by keyboard (1.1.0).
class DurationSuggestModal extends FuzzySuggestModal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {string} path
   */
  constructor(app, plugin, path) {
    super(app);
    this.plugin = plugin;
    this.path = path;
    this.setPlaceholder('How long does it take?');
  }
  getItems() { return [...DURATION_CHOICES, 0]; }
  /** @param {number} m */
  getItemText(m) { return m ? fmtDuration(m) : 'No time'; }
  /** @param {number} m */
  onChooseItem(m) { void this.plugin.setItemDuration(this.path, m || null); }
}

// Plan a task on any day (1.2.0), by keyboard or mouse: type the day as
// Add a task reads it ("friday", "15.12.", "next monday afternoon") or
// pick it from the calendar, and the morning or the afternoon. Enter plans.
class PlanDayModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {string} path
   */
  constructor(app, plugin, path) {
    super(app);
    this.plugin = plugin;
    this.path = path;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-quick-add');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    /** @type {Partial<PlannerItem> & { title: string }} */
    const item = this.plugin.itemAt(this.path) || { title: titleFromBasename(basenameOf(this.path)) };
    contentEl.createDiv({ cls: 'iplan-kicker ik-meta', text: 'Plan on a day' });
    contentEl.createEl('h2', { cls: 'iplan-event-modal-title', text: item.title });
    const today = todayStr();
    /** @type {PlanDayState} */
    const state = { day: item.plannedDay || null, half: item.plannedHalf === 'pm' ? 'pm' : (item.plannedHalf === 'am' ? 'am' : null) };
    const input = contentEl.createDiv({ cls: 'ik-field iplan-add-field' }).createEl('input', {
      cls: 'iplan-add-input',
      attr: {
        type: 'text', placeholder: 'e.g. friday, 15.12., next monday afternoon',
        'aria-label': 'Which day', 'aria-describedby': 'iplan-plan-day-said', enterkeyhint: 'done', autocomplete: 'off', spellcheck: 'false',
      },
    });
    const said = contentEl.createDiv({ cls: 'iplan-quick-add-said', attr: { id: 'iplan-plan-day-said', 'aria-live': 'polite' } });
    /** @type {HTMLInputElement | null} */
    let dateEl = null;
    /** @type {HTMLSelectElement | null} */
    let halfEl = null;
    const show = () => {
      if (dateEl) dateEl.value = state.day || '';
      if (halfEl) halfEl.value = state.half || (state.day === today ? currentHalf(this.plugin.splitHour()) : 'am');
      said.setText(planDaySummary(state, today, this.plugin.splitHour()));
      said.toggleClass('is-read', !!state.day);
    };
    input.addEventListener('input', () => {
      const w = parseWhen(input.value, { today, splitHour: this.plugin.splitHour() });
      if (w.day) state.day = w.day;
      if (w.half && planDayNamesHalf(input.value)) state.half = w.half;
      show();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      void this.submit(state, said);
    });
    new Setting(contentEl).setName('Or pick the day').addText((t) => {
      dateEl = t.inputEl;
      t.inputEl.type = 'date';
      t.inputEl.setAttribute('aria-label', 'Pick the day');
      t.onChange((v) => { state.day = ISO_DAY_RE.test(v) ? v : null; show(); });
    });
    new Setting(contentEl).setName('Morning or afternoon').addDropdown((d) => {
      halfEl = d.selectEl;
      d.addOption('am', 'Morning').addOption('pm', 'Afternoon');
      d.selectEl.setAttribute('aria-label', 'Morning or afternoon');
      d.onChange((v) => { state.half = v === 'pm' ? 'pm' : 'am'; show(); });
    });
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => {
      b.setButtonText('Plan').setCta().onClick(() => this.submit(state, said));
      b.buttonEl.createSpan({ cls: 'ik-key', text: '\u21b5', attr: { 'aria-hidden': 'true' } });
    });
    inkFooter(actions);
    show();
    window.setTimeout(() => input.focus(), 0);
  }
  /** @param {PlanDayState} state @param {HTMLElement} said */
  async submit(state, said) {
    if (!state.day) { said.setText('Say a day (today, friday, 15.12.) or pick one.'); return; }
    await this.plugin.planOnAndSay(this.path, state.day, state.half);
    this.close();
  }
  onClose() { this.contentEl.empty(); }
}

// Whether typed words name a half of the day (morning, afternoon, a time),
// so the dialog's Morning or afternoon follows them only then.
/** @param {string | null | undefined} text */
function planDayNamesHalf(text) {
  return String(text == null ? '' : text).toLowerCase().split(/\s+/).some((w) => {
    const t = w.replace(/[,;.!?]+$/, '');
    return t in QA_HALVES || t === 'tonight' || qaHalfOfTime(t, 13) != null;
  });
}

// The line under the Plan on a day field: where the task will go.
/** @param {PlanDayState | null | undefined} state @param {string} today @param {number} splitHour */
function planDaySummary(state, today, splitHour) {
  if (!state || !state.day) return 'Type a day, or pick one below.';
  const half = state.half || (state.day === today ? currentHalf(splitHour) : 'am');
  const day = state.day === today ? 'today' : (state.day === addDays(today, 1) ? 'tomorrow' : fmtDayLabelShown(state.day));
  return `Planned ${day} · ${half === 'pm' ? 'afternoon' : 'morning'}`;
}

class RenameTaskModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {{ path: string, title: string }} item
   */
  constructor(app, plugin, item) {
    super(app);
    this.plugin = plugin;
    this.item = item;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-habit-modal');
    contentEl.addClass('iplan-settings');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    const kicker = contentEl.createDiv({ cls: 'iplan-kicker ik-meta' });
    kicker.createSpan({ text: 'Rename' });
    let value = this.item.title;
    /** @type {HTMLInputElement | null} */
    let input = null;
    new Setting(contentEl).setName('Task').addText((t) => {
      input = t.inputEl;
      t.setValue(value).onChange((v) => { value = v; });
      t.inputEl.setAttribute('aria-label', 'Task title');
      t.inputEl.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        void this.submit(value);
      });
    });
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => b.setButtonText('Save').setCta().onClick(() => this.submit(value)));
    inkFooter(actions);
    if (input) window.setTimeout(() => { input.focus(); input.select(); }, 0);
  }
  /** @param {string} value */
  async submit(value) {
    if (!String(value || '').trim()) return;
    await this.plugin.renameItem(this.item.path, value);
    this.close();
  }
  onClose() { this.contentEl.empty(); }
}

class DueDateModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {{ path: string, title: string, due?: string | null }} item
   */
  constructor(app, plugin, item) {
    super(app);
    this.plugin = plugin;
    this.item = item;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-habit-modal');
    contentEl.addClass('iplan-settings');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    const kicker = contentEl.createDiv({ cls: 'iplan-kicker ik-meta' });
    kicker.createSpan({ text: 'Due date' });
    contentEl.createEl('h2', { cls: 'iplan-event-modal-title', text: this.item.title });
    let value = this.item.due || todayStr();
    new Setting(contentEl).setName('Due').addText((t) => {
      t.inputEl.type = 'date';
      t.inputEl.setAttribute('aria-label', 'Due date');
      t.setValue(value).onChange((v) => { value = v; });
    });
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => b.setButtonText('Save').setCta().onClick(async () => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
      await this.plugin.setItemField(this.item.path, 'due', value);
      this.close();
    }));
    inkFooter(actions, { modEnter: true });
  }
  onClose() { this.contentEl.empty(); }
}

export {
  QuickAddModal, quickAddPlan, quickAddLandsText, dayPickLabel, quickAddChips, addedNoticeText, TextLineModal,
  WeeklyGoalSuggestModal, DurationSuggestModal, PlanDayModal, planDayNamesHalf, planDaySummary, RenameTaskModal,
  DueDateModal,
};
