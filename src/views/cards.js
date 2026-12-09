/* ICOR Planner: Shared card rendering (board and tray). */
import * as IcorKit from '../icor-kit/index.ts';
import { Notice, TFile, setIcon, Menu, Platform } from '../obsidian.js';
import { SOURCES, isSyncedSource } from '../sources/registry.js';
import { DAY_NAMES } from '../core/secrets.js';
import { pad2, todayStr, mondayOf, addDays, dueBucketOf, fmtDayNum, fmtDayNumNear } from '../util/dates.js';
import { fmtDayLabel } from '../util/text.js';
import { hashStr, clampSwatch, calendarFeedFor } from '../sources/ics.js';
import { durationMinutesOf, isDone } from '../model/items.js';
import { qaWeekdayOnOrAfter, fmtDuration, showsPriority, visibleWeekDays, cardEditCaps } from '../model/quick-add.js';
import { parentOf, childrenOfItem, subtaskCounter, subtaskCounterText, subtaskRowMeta } from '../model/subtasks.js';
import { checklistModel, renderChecklist } from '../model/checklists.js';
import { fmtMin, routineCardState, routineKicker } from '../model/routines.js';
import { linkedFileOf } from '../model/habits.js';
import { EventDetailModal } from './modals.js';
import { PlannerBoardView } from './board.js';
import { routineHoldsSpeedies, showSpeedyBlockMenu } from './today.js';
import { PlanDayModal, RenameTaskModal, DueDateModal } from './quick-add-modals.js';
import { weeklyGoalMissed, cardDescription } from '../interface/parts.js';

/** @typedef {import('../plugin.js').IcorPlannerPlugin} IcorPlannerPlugin */
/** @typedef {import('../model/completion.js').BoardItem} BoardItem */
/** @typedef {import('../model/subtasks.js').ItemIndex} ItemIndex */
/** @typedef {import('../sources/ics.js').CalendarEvent} CalendarEvent */
/** @typedef {import('../model/routines.js').RoutineOccurrence} RoutineOccurrence */
/** @typedef {import('../model/habits.js').HabitOccurrence} HabitOccurrence */
/** @typedef {import('../interface/parts.js').ItemPart} ItemPart */
/** @typedef {{ x: number, y: number }} MenuPos Where a menu opens, in client pixels. */
/**
 * @typedef {object} CardView The view a card is drawn in (the board, the tray, the Agenda, a task page, the Calendar
 *  lens): what the cards read of it, each part optional.
 * @property {ItemIndex | null} [index] buildItemIndex, per render: the parent kicker and the subtask counter
 * @property {Set<string>} [expanded] parent paths whose subtask list is open
 * @property {HTMLElement} [contentEl] the view's content, for its window's document
 * @property {string} [weekStart] the Monday of the week the view shows
 */
/**
 * @typedef {object} CardChip One chip of a card's meta row (cardChips).
 * @property {string} kind due, priority, time, goal, waiting, speedy or repeat
 * @property {string} cls
 * @property {string} text
 * @property {string} [lead] an icon before the words
 * @property {string} [icon] an icon instead of the words
 * @property {string} [label] the spoken label of an icon chip
 * @property {boolean} [toggle] the chip is a toggle (a Speedy's, back to a Task)
 */

/* ========================================================================== *
 * Shared card rendering (board + tray speak the same visual grammar)
 * ========================================================================== */

// The theme's plugin-surface contract: declare this subtree a plugin surface,
// so the INKLINE theme's own control rules stand down inside it. Without it the theme's input-well
// rule sits at (0,5,1) and beats every (0,2,0) rule in styles.css on
// background, border, font-family and both focus properties, and the tray's
// underline field renders as a filled well. Measured against the shipped theme
// bytes 2026-08-30. Reads the manifest, never a literal, so a rename cannot
// silently unhook it.
// A modal's footer of Setting buttons on the kit (0.25.0): every button an
// .ik-btn, the one call to action (.mod-cta) the view's marker, a warning
// the quiet one with the error ink of the theme.
// 1.3.0 (INKLINER for the plugins, 2 Dec 2026): calm first. The one call to
// action is a neutral button that shows its key (Enter), never a filled
// marker: the key makes it the primary, not the colour.
// Every dialog also takes Cmd/Ctrl+Enter for it; a dialog whose fields do
// not submit on Enter says so (`modEnter`) and shows that key instead.
/** @param {{ controlEl?: HTMLElement } | null | undefined} setting a Setting (only its controls are read) @param {{ modEnter?: boolean }} [opts] */
function inkFooter(setting, opts) {
  const root = setting && setting.controlEl;
  if (!root || typeof root.querySelectorAll !== 'function') return;
  const modEnter = !!(opts && opts.modEnter);
  /** @type {HTMLButtonElement | null} */
  let primary = null;
  for (const b of root.querySelectorAll('button')) {
    b.classList.add('ik-btn');
    if (b.classList.contains('mod-cta')) {
      b.classList.remove('mod-cta');
      b.classList.add('iplan-primary');
      primary = b;
      if (!b.querySelector('.ik-key')) b.createSpan({ cls: 'ik-key', text: modEnter ? modEnterKeyText() : '\u21b5', attr: { 'aria-hidden': 'true' } });
    } else if (!b.classList.contains('mod-warning')) b.classList.add('ik-btn--ghost');
  }
  const dialog = primary && typeof primary.closest === 'function' ? primary.closest('.modal') : null;
  if (dialog) {
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) { e.preventDefault(); primary.click(); }
    });
  }
}
function modEnterKeyText() { return Platform && Platform.isMacOS ? '\u2318\u21b5' : 'Ctrl \u21b5'; }

/** @param {HTMLElement | null | undefined} el @param {string | null | undefined} pluginId */
function markInkPlugin(el, pluginId) {
  if (el && el.dataset && pluginId) el.dataset.inkPlugin = pluginId;
}

// The source mark (1.10.0) is for synced tasks only: a task made here in
// Obsidian carries none, since every task without one is yours. Pure.
/** @param {string} source */
function showsSourceMark(source) { return isSyncedSource(source); }

// 1.12.4: every kind of work wears one small square badge, so a glance tells
// a Task from a Speedy, a Weekly Goal, a routine or a habit (3 Dec: "more
// visual cues indicating the different task types ... with a small squared
// icon"). Routines and habits take their schema colour (Output); tasks stay
// neutral; gold is the Highlight's alone.
const TYPE_BADGES = Object.freeze({
  task: { icon: 'list-todo', label: 'Task' },
  speedy: { icon: 'zap', label: 'Speedy' },
  goal: { icon: 'star', label: 'Weekly Goal' },
  routine: { icon: 'list-checks', label: 'Routine' },
  habit: { icon: 'repeat', label: 'Habit' },
});
// Which badge a task wears: a Weekly Goal first, then a Speedy, else a Task. Pure.
/** @param {Pick<BoardItem, 'weeklyGoal' | 'kind'> | null | undefined} item @returns {'goal' | 'speedy' | 'task'} */
function taskBadgeKind(item) {
  if (item && item.weeklyGoal) return 'goal';
  if (item && item.kind === 'speedy') return 'speedy';
  return 'task';
}
// 1.18.0: the bare glyph a card's meta line starts with: a Weekly Goal's star, a Speedy's bolt, nothing for a plain
// task or the Highlight (whose gold star and word lead instead). Pure.
/** @param {Pick<BoardItem, 'weeklyGoal' | 'kind'> | null | undefined} item @param {boolean} [highlight] */
function cardKindGlyph(item, highlight) {
  if (highlight) return null;
  const k = taskBadgeKind(item);
  if (k === 'task') return null;
  return { icon: TYPE_BADGES[k].icon, cls: `iplan-card-kind is-${k}`, label: TYPE_BADGES[k].label };
}
// 1.14.0 (INKLINERL, state by shape): a task's state as one of the status
// glyphs. Done when ticked here or closed at the source; waiting when it is
// someone else's to do; started when its app says it is under way (ClickUp's
// or Asana's "in progress", "doing", "review"); open otherwise. Pure.
const TASK_STATUS_WORDS = Object.freeze({ open: 'Open', started: 'Started', waiting: 'Waiting', done: 'Done', dropped: 'Dropped' });
/** @param {BoardItem | null | undefined} item @param {string | null | undefined} [waitingFor] @returns {keyof typeof TASK_STATUS_WORDS} */
function taskStatusOf(item, waitingFor) {
  if (!item) return 'open';
  if (isDone(item)) return 'done';
  if (waitingFor) return 'waiting';
  if (item.sourceStatus && /progress|started|doing|review|active/i.test(String(item.sourceStatus))) return 'started';
  return 'open';
}
// The glyph itself (1.20.0, ICOR-70): the ICOR kit's statusGlyph (kit 1.8.0), INKLINE's seven work states drawn,
// never filled (rule 21): open a ring, started the done part drawn over a faint ring, waiting a dashed ring (paused),
// done a ring with a drawn tick (green), dropped a ring with one slash. Decorative: the button around it says what it
// does. The iplan-st class stays for the Planner's sizes. STATUS_GLYPH_SVG names the states the Planner draws.
const STATUS_GLYPH_SVG = Object.freeze({ open: 'open', waiting: 'paused', started: 'started', done: 'done', dropped: 'dropped' });
/* 1.22.0: the check button says which kind of state it shows: is-typed (an open task's ring in the type's colour) or
   is-done (the green tick); nothing else changes */
/** @param {HTMLElement} btn @param {string} state */
function markCheckState(btn, state) {
  btn.classList.toggle('is-typed', state === 'open');
  btn.classList.toggle('is-done-check', state === 'done');
}

/** @param {Document | null | undefined} doc @param {string} state */
function statusGlyphEl(doc, state) {
  const d = doc || document;
  /** @type {keyof typeof STATUS_GLYPH_SVG} */
  const k = STATUS_GLYPH_SVG[/** @type {keyof typeof STATUS_GLYPH_SVG} */ (state)] ? /** @type {keyof typeof STATUS_GLYPH_SVG} */ (state) : 'open';
  const tmp = d.createElement('span');
  const svg = IcorKit.statusGlyph(tmp, STATUS_GLYPH_SVG[k]);
  svg.classList.add('iplan-st', `is-${k}`);
  // 1.22.0: an open task's ring wears the task type's colour (INKLINERL rule 22's one exception): said by a class, so
  // the check (and a reader of the DOM) knows it is the type's colour on purpose, not a state in a colour
  if (k === 'open') svg.classList.add('ik-status--typed');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

/** @param {Document | null | undefined} doc @param {string} kind @param {string} [extraCls] */
function typeBadgeEl(doc, kind, extraCls) {
  const b = TYPE_BADGES[/** @type {keyof typeof TYPE_BADGES} */ (kind)] || TYPE_BADGES.task;
  const k = TYPE_BADGES[/** @type {keyof typeof TYPE_BADGES} */ (kind)] ? kind : 'task';
  const s = (doc || document).createElement('span');
  s.className = `iplan-type-badge is-${k}${k === 'goal' ? ' iplan-wg-badge' : ''}${extraCls ? ` ${extraCls}` : ''}`;
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', b.label);
  s.setAttribute('title', b.label);
  setIcon(s, b.icon);
  return s;
}

/** @param {string} source */
function sourceMarkEl(source) {
  const meta = SOURCES[source] || SOURCES.todoist;
  const span = document.createElement('span');
  span.className = `iplan-source-mark iplan-source-${source}`;
  span.setAttribute('aria-label', meta.label);
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', meta.svg);
  svg.appendChild(path);
  span.appendChild(svg);
  return span;
}

/** @param {Pick<BoardItem, 'due'>} item @param {string} today */
function dueChipText(item, today) {
  if (!item.due) return null;
  const bucket = dueBucketOf(item.due, today);
  if (bucket === 'today') return 'Today';
  if (bucket === 'overdue') {
    const days = Math.round((new Date(today) - new Date(item.due)) / 86400000);
    return days === 1 ? '1 day over' : `${days} days over`;
  }
  return fmtDayNumNear(item.due, today);
}

// The chips in a card's meta row, in order, as data: due, priority, goal,
// repeat. A ghost's due is a date that has passed by design; "3D OVER" would
// be a lie about a finished occurrence, so it shows the date, neutrally. The
// repeat chip is a glyph with a spoken label (the recurrence phrase when the
// source gave one); it appears for a known recurrence only, never for the
// unknown case.
// `opts.showPriority` (1.10.0, the Advanced setting Show priority labels,
// off by default): ICOR plans by time, so the P chip shows only when asked.
/**
 * @param {BoardItem} item @param {string} today @param {boolean} [ghost]
 * @param {{ showPriority?: boolean, waitingFor?: string | null }} [opts]
 * @returns {CardChip[]}
 */
function cardChips(item, today, ghost, opts) {
  const o = opts || {};
  /** @type {CardChip[]} */
  const out = [];
  // 1.21.0: a done task's past date is history: the date, neutral (only an
  // open task's is "over", in the warning red).
  const pastDone = !ghost && item.due && isDone(item) && dueBucketOf(item.due, today) === 'overdue';
  const due = ghost || pastDone ? (item.due ? fmtDayNumNear(item.due, today) : null) : dueChipText(item, today);
  if (due) {
    out.push({
      kind: 'due', text: due,
      cls: ghost || pastDone ? 'iplan-chip ik-chip' : `iplan-chip ik-chip iplan-due-${dueBucketOf(item.due, today)}`,
    });
  }
  if (o.showPriority === true && item.priority <= 2) out.push({ kind: 'priority', cls: `iplan-chip ik-chip iplan-prio-${item.priority}`, text: `P${item.priority}` });
  // How long it takes (1.1.0): "30m", "1h 30m".
  const dur = durationMinutesOf(item.durationMinutes);
  if (dur) out.push({ kind: 'time', cls: 'iplan-chip ik-chip iplan-time-chip', text: fmtDuration(dur) });
  // 1.10.0: the chip says Weekly Goal, with its star (the ICOR method's
  // word: a task, up to five a week, one per workday). `kind` and the CSS
  // class keep their names - they are keys, not labels.
  if (item.weeklyGoal) out.push({ kind: 'goal', cls: 'iplan-chip ik-chip iplan-goal-chip', text: 'Weekly Goal', lead: 'star' });
  // 1.10.0: a task you gave to someone else (Also tasks I gave to others).
  if (o.waitingFor) out.push({ kind: 'waiting', cls: 'iplan-chip ik-chip iplan-waiting-chip', text: `Waiting for ${o.waitingFor}` });
  // 1.4.0: a Speedy says so; the chip is its toggle back to a Task.
  if (item.kind === 'speedy' && !ghost) out.push({ kind: 'speedy', cls: 'iplan-chip ik-chip iplan-speedy-chip', text: 'Speedy', toggle: true });
  if (item.recurring === true) {
    out.push({
      kind: 'repeat', cls: 'iplan-chip ik-chip iplan-repeat-chip', text: '', icon: 'repeat',
      label: `Repeats${item.dueString ? `, ${item.dueString}` : ''}`,
    });
  }
  return out;
}

// One read-only calendar chip's behavior, shared by the board lanes and the
// tray's AGENDA tab: stale look while defs come from the vault cache, the
// feed's lens on the left edge, an aria label, and click-through into the
// detail modal (with the feed, looked up from the settings, so the Google
// edit deep-link can be built when the feed is Google's).
/** @param {IcorPlannerPlugin} plugin @param {HTMLElement} chip @param {CalendarEvent} ev */
function wireEventChip(plugin, chip, ev) {
  if (plugin.calendarStale) chip.addClass('is-stale');
  // An unresolved zone is visible on the chip itself (dashed edge, a mark)
  // and spoken in the label; the modal names the zone.
  if (ev.tzUnresolved) chip.addClass('is-tz-unresolved');
  // The feed's lens is the chip's left edge and nothing else (never a text
  // ink, never a tint); the label speaks the feed's name, so colour is
  // never the only carrier.
  if (ev.feedColor) chip.addClass(`iplan-cal-${clampSwatch(ev.feedColor)}`);
  if (ev.feedId) chip.setAttribute('data-feed', ev.feedId);
  chip.setAttribute('aria-label',
    `${ev.title}${ev.location ? ', ' + ev.location : ''}${ev.feedName ? ', ' + ev.feedName : ''}${ev.tzUnresolved ? ', time zone not recognised, shown as written' : ''}`);
  chip.addEventListener('click', () => new EventDetailModal(plugin.app, ev, calendarFeedFor(plugin.withSecrets(), ev), plugin.manifest.id).open());
}

// One task card. mode: 'board' | 'tray'. `view.index` (buildItemIndex) is
// where the parent kicker and the subtask counter come from; `view.expanded`
// is the Set of parent paths whose list is open.
// The task card (1.12.0): a group named by its title, holding three real
// buttons side by side: the check ("Done: <title>"), the title (opens the
// task page) and the ⋯ ("More for <title>"). A hidden description says what
// the eye sees. On the board one title button takes Tab (the roving stop);
// the check and the ⋯ are reached by pointer, ⌘↵ and the menu keys.
// `opts`: { slot: in the Weekly Goals band, highlight: today's Highlight }.
let cardIdSeq = 0;
/**
 * @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {'board' | 'tray'} mode @param {CardView | null} [view]
 * @param {{ slot?: boolean, highlight?: boolean, tabStop?: boolean, afterTitle?: string | null }} [opts]
 */
function renderCard(plugin, item, mode, view, opts) {
  const o = opts || {};
  const today = todayStr();
  const index = view && view.index ? view.index : null;
  const parent = parentOf(item, index);
  const doc = (view && view.contentEl && view.contentEl.ownerDocument) || document;
  /** @type {<K extends keyof HTMLElementTagNameMap>(p: HTMLElement | null, tag: K, cls?: string | null, text?: string | null) => HTMLElementTagNameMap[K]} */
  const mk = (p, tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; if (p) p.appendChild(n); return n; };
  const card = mk(null, 'div', 'iplan-card');
  card.setAttribute('role', 'group');
  card.setAttribute('data-path', item.path);
  card.setAttribute('data-order', String(item.plannedOrder));
  card.setAttribute('data-source', item.source);
  // A ghost is a finished occurrence of a recurring task (ghostItemsFor):
  // struck, not draggable, no check action, no menu. It opens the note.
  const ghost = item.ghost === true;
  const notePath = item.notePath || item.path;
  card.draggable = !ghost;
  if (isDone(item)) card.classList.add('is-done');
  if (ghost) card.classList.add('is-ghost');
  if (item.weeklyGoal) card.classList.add('is-goal');
  if (o.slot) card.classList.add('is-slot');
  if (o.highlight) card.classList.add('is-highlight');

  if (!ghost) {
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', item.path);
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('is-dragging');
      doc.body.classList.add('iplan-dragging');
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('is-dragging');
      doc.body.classList.remove('iplan-dragging');
      doc.querySelectorAll('.iplan-drop-line').forEach((n) => n.remove());
    });
  }

  const id = `iplan-card-${++cardIdSeq}`;
  card.setAttribute('aria-labelledby', `${id}-t`);
  const check = mk(card, 'button', 'iplan-check');
  check.setAttribute('type', 'button');
  check.tabIndex = -1;
  if (ghost) {
    check.disabled = true;
    check.setAttribute('aria-label', 'Completed occurrence');
  } else {
    check.setAttribute('aria-label', `Done: ${item.title}`);
    check.setAttribute('aria-pressed', String(isDone(item)));
  }
  {
    // 1.14.0: the state by its shape (INKLINERL): open, started, waiting,
    // done. The check stays the button that ticks it.
    const waiting = !ghost && typeof plugin.waitingForOf === 'function' ? plugin.waitingForOf(item) : null;
    const state = ghost ? 'done' : taskStatusOf(item, waiting);
    check.setAttribute('data-status', state);
    markCheckState(check, state);
    check.appendChild(statusGlyphEl(doc, state));
    if (!ghost) {
      check.addEventListener('click', (e) => {
        e.preventDefault(); e.stopPropagation();
        void plugin.tickWithUndo(item.path);
      });
    }
  }

  const bodyEl = mk(card, 'div', 'iplan-card-body');
  // The parent kicker: a child card says which task it belongs to, in the
  // meta voice above its own title. Spoken as "Part of <parent>".
  if (parent) {
    const kicker = mk(bodyEl, 'div', 'iplan-card-parent');
    mk(kicker, 'span', 'iplan-sr-only', 'Part of ');
    kicker.appendChild(doc.createTextNode(parent.title));
  }
  // Only today's card in the band says what it is: "Highlight", with the
  // marker star (the one marker of the board).
  const titleEl = mk(bodyEl, 'button', 'iplan-card-title', item.title);
  titleEl.id = `${id}-t`;
  titleEl.setAttribute('type', 'button');
  titleEl.setAttribute('aria-describedby', `${id}-d`);
  titleEl.tabIndex = o.tabStop === false ? -1 : 0;
  const part = !ghost && typeof plugin.partOfItem === 'function' ? plugin.partOfItem(item) : null;
  const meta = mk(bodyEl, 'div', 'iplan-card-meta');
  /** @param {string} name @param {string | null} cls @param {string | null} [label] */
  const icon = (name, cls, label) => {
    const s = mk(meta, 'span', `iplan-card-icon${cls ? ` ${cls}` : ''}`);
    if (label) { s.setAttribute('role', 'img'); s.setAttribute('aria-label', label); } else s.setAttribute('aria-hidden', 'true');
    setIcon(s, name);
    return s;
  };
  // 1.12.2: a Weekly Goal wears a square badge with its star (3 Dec:
  // "a square badge with icon representing weekly goals"); gold stays the
  // Highlight's own colour.
  // 1.14.0: the Highlight's word and gold star lead the meta line, under
  // the title, as the mockup has it.
  if (o.highlight) {
    const lbl = mk(meta, 'span', 'iplan-card-label');
    lbl.setAttribute('aria-hidden', 'true');
    setIcon(mk(lbl, 'span', 'iplan-card-label-star'), 'star');
    mk(lbl, 'span', null, isDone(item) ? 'Highlight · done' : 'Highlight');
  }
  // 1.18.0 (ICOR-59): no badge square on a card. A Weekly Goal's star or a Speedy's bolt is a bare glyph that leads
  // the one meta line, as the mockup draws it; a plain task has none.
  const kindGlyph = cardKindGlyph(item, !!o.highlight);
  if (kindGlyph) icon(kindGlyph.icon, kindGlyph.cls, kindGlyph.label);
  if (o.slot && item.plannedHalf) icon(item.plannedHalf === 'pm' ? 'sunset' : 'sunrise', null, item.plannedHalf === 'pm' ? 'Afternoon' : 'Morning');
  const dur = durationMinutesOf(item.durationMinutes);
  if (dur) mk(meta, 'span', 'iplan-card-dur', fmtDuration(dur));
  for (const c of cardChips(item, today, ghost, { showPriority: showsPriority(plugin.settings), waitingFor: typeof plugin.waitingForOf === 'function' ? plugin.waitingForOf(item) : null })) {
    if (c.kind === 'time' || c.kind === 'goal' || c.kind === 'speedy') continue;
    const chip = mk(meta, 'span', c.cls);
    if (c.icon) { chip.setAttribute('role', 'img'); chip.setAttribute('aria-label', c.label); setIcon(chip, c.icon); } else chip.textContent = c.text;
  }
  // 1.18.0 (review): the words in a span of their own, so a short row ends them in an ellipsis, never cuts them bare.
  if (weeklyGoalMissed(item, today)) mk(mk(meta, 'span', 'iplan-card-flag is-missed'), 'span', 'iplan-card-flag-text', 'Not done');
  if (item.weeklyGoal && !part && !ghost) {
    const nl = mk(meta, 'span', 'iplan-card-flag');
    nl.setAttribute('title', 'A Weekly Goal moves a project or a habit. Link this one to see which.');
    setIcon(mk(nl, 'span', 'iplan-card-flag-icon'), 'unlink');
    mk(nl, 'span', null, 'Not linked');
  }
  if (showsSourceMark(item.source)) { const sm = sourceMarkEl(item.source); sm.classList.add('iplan-card-source'); meta.appendChild(sm); }
  // 1.12.1: only a real project gets the project, a habit its badge; any other linked note (a daily note, a topic)
  // shows nothing here. 1.18.0: on the meta line, after the time, as the mockup has it ("15m  Northshore
  // acquisition"), never a line of its own; a meta line with nothing on it is not drawn.
  const pline = cardPartLine(part);
  if (pline) {
    const pl = mk(meta, 'span', `iplan-card-project ${pline.cls}`);
    setIcon(mk(pl, 'span', 'iplan-card-project-icon'), pline.icon);
    mk(pl, 'span', 'iplan-card-project-name', pline.text);
  }
  if (!meta.children.length) meta.remove();
  // The subtask counter and its list, on a live parent card only.
  const counter = !ghost && plugin.settings.subtaskChecklist !== false ? subtaskCounter(item, index) : null;
  if (counter) renderSubtaskRow(plugin, item, index, counter, bodyEl, view);
  const desc = mk(card, 'span', 'iplan-sr-only', cardDescription(item, today, {
    highlight: !!o.highlight, part, after: o.afterTitle || null,
  }));
  desc.id = `${id}-d`;

  const open = () => {
    const file = plugin.app.vault.getAbstractFileByPath(notePath);
    if (file instanceof TFile) plugin.openTask(notePath);
  };
  // 1.19.0 (ICOR-71, decision 5): on the board a click or Enter selects the card and shows it in Context; a
  // double-click opens it. A ghost, and a card anywhere else (the Agenda's lists), opens at once as before.
  const onBoard = !ghost && view instanceof PlannerBoardView && typeof plugin.selectTask === 'function';
  if (onBoard && plugin.selTask === item.path) card.classList.add('is-selected');
  /** @param {'key' | 'click'} how */
  const pick = (how) => (onBoard ? plugin.selectTask(item.path, how) : open());
  titleEl.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pick(e.detail === 0 ? 'key' : 'click'); });
  // A click on the card's ground selects it too; its buttons act alone.
  card.addEventListener('click', (e) => {
    if (e.defaultPrevented) return;
    if (e.target && /** @type {Element} */ (e.target).closest && /** @type {Element} */ (e.target).closest('button') && /** @type {Element} */ (e.target).closest('button') !== titleEl) return;
    pick('click');
  });
  if (onBoard) {
    card.addEventListener('dblclick', (e) => {
      if (e.target && /** @type {Element} */ (e.target).closest && /** @type {Element} */ (e.target).closest('button') && /** @type {Element} */ (e.target).closest('button') !== titleEl) return;
      open();
    });
  }
  if (ghost) return card;

  let keyMenuAt = 0;
  let menuOpen = false;
  let menuHiddenAt = 0;
  /** @param {MenuPos} pos */
  const menuFrom = (pos) => {
    const menu = showCardMenu(plugin, item, view, pos);
    // Escape gives the focus back to the card's title, not to the page.
    if (menu && typeof menu.onHide === 'function') {
      menuOpen = true;
      menu.onHide(() => { menuOpen = false; menuHiddenAt = Date.now(); });
      menu.onHide(() => (doc.defaultView || window).setTimeout(() => {
        const a = doc.activeElement;
        if (titleEl.isConnected && (!a || a === doc.body)) titleEl.focus({ preventScroll: true });
      }, 0));
    }
    return menu;
  };
  const more = mk(card, 'button', 'iplan-card-more');
  more.setAttribute('type', 'button');
  more.tabIndex = -1;
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-label', `More for ${item.title}`);
  setIcon(more, 'more-horizontal');
  more.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const r = more.getBoundingClientRect();
    menuFrom({ x: r.left, y: r.bottom + 2 });
  });
  titleEl.setAttribute('aria-keyshortcuts', 'Shift+F10 .');
  card.addEventListener('focusin', () => plugin.noteFocusedCard(item.path, card));
  card.addEventListener('keydown', (e) => {
    // Escape that closes the card's menu ends there: Obsidian would also
    // take it as "back to the last note" and leave the board.
    if (e.key === 'Escape' && (menuOpen || Date.now() - menuHiddenAt < 100)) { e.preventDefault(); return; }
    if (e.target !== titleEl) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault(); e.stopPropagation();
      void plugin.tickWithUndo(item.path);
      return;
    }
    if (!cardMenuKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
    keyMenuAt = Date.now();
    const r = card.getBoundingClientRect();
    menuFrom({ x: r.left + 12, y: r.bottom + 2 });
  });
  card.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    // The menu key also fires contextmenu: one menu, not two.
    if (Date.now() - keyMenuAt < 400) return;
    menuFrom({ x: e.clientX, y: e.clientY });
  });

  wireLongPress(card, (pos) => menuFrom(pos));
  return card;
}

// The keys that open a focused card's menu: the menu key, Shift+F10 and
// "." (1.12.0: Enter opens the task, as a button does). Never with Cmd,
// Ctrl or Alt, never while composing.
/** @param {KeyboardEvent | null | undefined} e */
function cardMenuKey(e) {
  if (!e || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return false;
  if (e.key === 'ContextMenu') return true;
  if (e.key === '.') return true;
  return e.key === 'F10' && !!e.shiftKey;
}

// The "n of m subtasks" row on a parent card (2026-09-04): a chevron button
// (aria-expanded, aria-controls) opens the shared checklist of the children.
// Open state lives in `view.expanded` per parent path, so it survives the
// re-render that follows every write and is forgotten with the view. A
// child's check goes through toggleDoneLocal, the same path its own card
// uses; the list is a second view of the same notes. Dragging the card
// carries the parent only: the children keep their own plan.
/**
 * @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {ItemIndex | null} index
 * @param {{ done: number, total: number }} counter @param {HTMLElement} bodyEl @param {CardView | null | undefined} view
 */
function renderSubtaskRow(plugin, item, index, counter, bodyEl, view) {
  const kids = childrenOfItem(item, index);
  const listId = `iplan-subs-${Math.abs(hashStr(item.path)).toString(36)}`;
  const expanded = view && view.expanded instanceof Set ? view.expanded : null;
  let open = !!(expanded && expanded.has(item.path));
  const row = document.createElement('div');
  row.className = 'iplan-card-sub';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'iplan-card-sub-toggle';
  btn.setAttribute('aria-controls', listId);
  const chevron = document.createElement('span');
  chevron.className = 'iplan-card-sub-chevron';
  chevron.setAttribute('aria-hidden', 'true');
  setIcon(chevron, 'chevron-right');
  const text = document.createElement('span');
  text.textContent = subtaskCounterText(counter);
  btn.appendChild(chevron);
  btn.appendChild(text);
  row.appendChild(btn);
  bodyEl.appendChild(row);
  const list = document.createElement('div');
  list.id = listId;
  list.className = 'iplan-card-subs';
  bodyEl.appendChild(list);
  const paint = () => {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    btn.setAttribute('aria-label', `${open ? 'Hide' : 'Show'} subtasks of ${item.title}`);
    row.classList.toggle('is-open', open);
    list.hidden = !open;
  };
  const fill = () => {
    const model = checklistModel({
      rows: kids.map((k) => ({ id: k.path, label: k.title, checked: isDone(k), meta: subtaskRowMeta(k, item) })),
    });
    renderChecklist(list, model, {
      compact: true,
      progress: false,
      ariaLabel: `Subtasks of ${item.title}`,
      onToggle: (id) => plugin.toggleDoneLocal(String(id)),
      onProgress: (done, total) => { text.textContent = subtaskCounterText({ done, total }); },
    });
  };
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    open = !open;
    if (expanded) { if (open) expanded.add(item.path); else expanded.delete(item.path); }
    if (open && !list.childElementCount) fill();
    paint();
  });
  if (open) fill();
  paint();
}

// Touch long-press opens the same menu as right-click: mobile webviews fire
// neither contextmenu nor HTML5 drag events, so this is the whole mobile
// write path for a card. Shared by task cards and routine cards. The click
// that ends the press is swallowed (capture, once) so it neither opens the
// note nor flips a step under the menu.
/** @param {HTMLElement} el @param {(pos: MenuPos) => unknown} onMenu */
function wireLongPress(el, onMenu) {
  let lpTimer = /** @type {number | null} */ (null), lpStart = /** @type {MenuPos | null} */ (null);
  const lpCancel = () => { if (lpTimer != null) { window.clearTimeout(lpTimer); lpTimer = null; } };
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    lpStart = { x: e.clientX, y: e.clientY };
    lpCancel();
    lpTimer = window.setTimeout(() => {
      lpTimer = null;
      el.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); },
        { once: true, capture: true });
      onMenu(lpStart);
    }, 480);
  });
  el.addEventListener('pointermove', (e) => {
    if (lpTimer != null && lpStart
      && Math.hypot(e.clientX - lpStart.x, e.clientY - lpStart.y) > 8) lpCancel();
  });
  el.addEventListener('pointerup', lpCancel);
  el.addEventListener('pointercancel', lpCancel);
}

// The habits block (2026-09-04): under the afternoon lane, all-day, one row
// per habit scheduled for that weekday. Not a lane (nothing drops here, it
// is never wired as one) and not a card (nothing here drags). The head
// carries the count in the day-head voice; the shared checklist carries the
// rows, a future day's rows disabled; a streak chip on the row when the
// habit's log is the streak schema. Right-click or long-press a row opens
// the habit note.
/**
 * @param {IcorPlannerPlugin} plugin @param {HabitOccurrence[]} occs @param {string} day @param {string} today
 * @param {CardView | null} [view]
 */
function renderHabitsBlock(plugin, occs, day, today, view) {
  const block = document.createElement('div');
  block.className = 'iplan-habits';
  if (String(day) > String(today)) block.classList.add('is-future');
  const head = document.createElement('div');
  head.className = 'iplan-habits-head';
  const word = document.createElement('span');
  word.className = 'iplan-habits-word';
  word.textContent = 'Habits';
  const count = document.createElement('span');
  count.className = 'iplan-habits-count';
  /** @param {number} n @param {number} m */
  const say = (n, m) => { count.textContent = `${n} of ${m}`; };
  say(occs.filter((o) => o.checked).length, occs.length);
  head.appendChild(typeBadgeEl(document, 'habit', 'iplan-habits-badge'));
  head.appendChild(word);
  head.appendChild(count);
  block.appendChild(head);
  const model = checklistModel({
    rows: occs.map((o) => ({
      id: o.habit.path, label: o.habit.name, checked: o.checked, missed: o.missed, disabled: o.disabled,
      meta: o.streak > 0 ? `Streak ${o.streak}` : null,
    })),
  });
  renderChecklist(block, model, {
    ariaLabel: `Habits for ${fmtDayLabel(day)}`,
    progress: false,
    onToggle: (id, next) => plugin.toggleHabit(String(id), day, next),
    onProgress: say,
  });
  /** @param {EventTarget | null} target @param {MenuPos} pos */
  const rowMenu = (target, pos) => {
    const row = target instanceof Element ? target.closest('.iplan-checklist-row') : null;
    if (!row) return;
    const path = row.getAttribute('data-id');
    const menu = new Menu();
    menu.addItem((mi) => mi.setTitle('Open habit note').setIcon('file-text').onClick(() => {
      const file = plugin.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) void plugin.app.workspace.getLeaf('tab').openFile(file);
    }));
    menu.showAtPosition(pos);
  };
  block.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    rowMenu(e.target, { x: e.clientX, y: e.clientY });
  });
  wireLongPress(block, (pos) => rowMenu(document.elementFromPoint(pos.x, pos.y), pos));
  return block;
}

// What a card says it is part of: a project (folder) or a habit (its
// badge), else nothing. `part` is plugin.partOfItem's answer. Pure.
/** @param {ItemPart | null | undefined} part */
function cardPartLine(part) {
  if (!part || !part.name) return null;
  return part.kind === 'habit'
    ? { kind: 'habit', icon: 'repeat', cls: 'is-habit', text: part.name }
    : { kind: 'project', icon: 'folder', cls: 'is-project', text: part.name };
}

// 1.12.1: on the board (Week and Day) a routine is one line, "8:00
// Morning routine": dotted, neutral, its steps on its page (the tray
// still shows them as a card). Pure.
/** @param {RoutineOccurrence} occ */
function routineRowModel(occ) {
  const routine = occ.routine || {};
  const kicker = routineKicker(occ);
  const name = String(routine.name || '').trim();
  const text = !name || /routine/i.test(name) ? (name || kicker) : kicker;
  const state = routineCardState(occ);
  const steps = occ.total > 0 ? `, ${occ.done || 0} of ${occ.total} steps` : '';
  const time = `${Math.floor(occ.startMin / 60)}:${pad2(occ.startMin % 60)}`;
  return {
    time, text, done: state.done, ghost: state.ghost,
    label: `${kicker}${name && text !== name ? `: ${name}` : ''}, ${fmtMin(occ.startMin)}\u2013${fmtMin(occ.endMin)}${steps}${state.ghost ? ', skipped' : ''}`,
  };
}

/** @param {IcorPlannerPlugin} plugin @param {RoutineOccurrence} occ @param {CardView | null} [view] */
function renderRoutineRow(plugin, occ, view) {
  const m = routineRowModel(occ);
  const doc = (view && view.contentEl && view.contentEl.ownerDocument) || document;
  const row = doc.createElement('button');
  row.className = 'iplan-routine-row';
  row.setAttribute('type', 'button');
  row.setAttribute('data-routine', occ.routine.path);
  row.setAttribute('data-order', String(occ.startMin));
  row.setAttribute('aria-label', m.label);
  row.setAttribute('title', m.label);
  if (m.done) row.classList.add('is-done');
  if (m.ghost) row.classList.add('is-ghost');
  const ic = typeBadgeEl(doc, 'routine', 'iplan-routine-row-icon');
  ic.setAttribute('aria-hidden', 'true');
  const t = doc.createElement('span');
  t.className = 'iplan-routine-row-time';
  t.textContent = m.time;
  const n = doc.createElement('span');
  n.className = 'iplan-routine-row-name';
  n.textContent = m.text;
  row.appendChild(ic);
  row.appendChild(t);
  row.appendChild(n);
  row.addEventListener('click', () => plugin.openTask(occ.routine.path));
  row.addEventListener('contextmenu', (e) => { e.preventDefault(); showRoutineMenu(plugin, occ, view, { x: e.clientX, y: e.clientY }); });
  wireLongPress(row, (pos) => showRoutineMenu(plugin, occ, view, pos));
  return row;
}

// The routine menu, shared by right-click and long-press. Skip writes an S
// row for the day; Unskip and Reset delete the day's row.
/** @param {IcorPlannerPlugin} plugin @param {RoutineOccurrence} occ @param {CardView | null | undefined} view @param {MenuPos} pos */
function showRoutineMenu(plugin, occ, view, pos) {
  const menu = new Menu();
  const path = occ.routine.path;
  if (occ.skipped) {
    menu.addItem((mi) => mi.setTitle('Unskip today').setIcon('rotate-ccw')
      .onClick(() => plugin.unskipRoutine(path, occ.day)));
  } else {
    menu.addItem((mi) => mi.setTitle('Skip today').setIcon('skip-forward')
      .onClick(() => plugin.skipRoutine(path, occ.day)));
  }
  menu.addItem((mi) => mi.setTitle('Reset today').setIcon('eraser')
    .onClick(() => plugin.resetRoutineDay(path, occ.day)));
  // 1.4.0: a routine can be a shallow-work block for Speedies.
  menu.addItem((mi) => mi.setTitle('Holds Speedies').setIcon('layers').setChecked(occ.routine.holdsSpeedies !== false && routineHoldsSpeedies({ speedies: occ.routine.holdsSpeedies }, occ.routine.routineType))
    .onClick(() => plugin.setRoutineSpeedies(path, !routineHoldsSpeedies({ speedies: occ.routine.holdsSpeedies }, occ.routine.routineType))));
  menu.addItem((mi) => mi.setTitle('Open routine page').setIcon('list-checks').onClick(() => plugin.openTask(path)));
  menu.addItem((mi) => mi.setTitle('Open as note').setIcon('file-text').onClick(() => plugin.openTaskNote(path)));
  menu.showAtPosition(pos);
}

// The card menu, shared by right-click (desktop) and long-press (touch).
// A menu item's key, as a cap beside its words (1.12.0). Obsidian's Menu
// has no place for one, so the cap goes into the item's own element when
// there is one; the words never depend on it. 1.13.2 (ICOR-33): the kit's
// quiet cap, small and muted, like a native menu's shortcut.
/** @param {import('obsidian').MenuItem} mi @param {string} key */
function menuKeyCap(mi, key) {
  const dom = mi && (/** @type {import('obsidian').MenuItem & { dom?: HTMLElement, domEl?: HTMLElement }} */ (mi).dom || /** @type {import('obsidian').MenuItem & { dom?: HTMLElement, domEl?: HTMLElement }} */ (mi).domEl);
  if (!dom || typeof dom.appendChild !== 'function' || !dom.ownerDocument) return mi;
  const cap = dom.ownerDocument.createElement('span');
  cap.className = 'ik-key ik-key--quiet iplan-menu-cap';
  cap.setAttribute('aria-hidden', 'true');
  cap.textContent = key;
  dom.appendChild(cap);
  return mi;
}
const MOD_KEY = () => (Platform && Platform.isMacOS ? '⌘' : 'Ctrl');
// 1.23.3 (validation week 2, m7): one key for "Make it a Weekly Goal" everywhere: W on a card on the board, in the
// card's menu and in Context's task part. On the board W with no card in focus still shows the week.
const WEEKLY_GOAL_KEY = 'W';

// The card's menu (1.12.0, the order the design gives): plan it, move it,
// the star and the link, how long, Speedy, open it; then Delete for your
// own tasks or "Open in <app>" for synced ones. Every item with a key
// shows it.
/** @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {CardView | null | undefined} view @param {MenuPos} pos */
function showCardMenu(plugin, item, view, pos) {
  const menu = new Menu();
  const today = todayStr();
  // Every move says so, with Undo (1.12.0).
  /** @param {string} day @param {string} said */
  const move = (day, said) => plugin.withUndo(item.path, said, () => plugin.planOn(item.path, day));
  menu.addItem((mi) => mi.setTitle('Today').setIcon('calendar-check')
    .onClick(() => move(today, 'Planned today.')));
  menu.addItem((mi) => mi.setTitle('Tomorrow').setIcon('sunrise')
    .onClick(() => move(addDays(today, 1), 'Planned tomorrow.')));
  menu.addItem((mi) => mi.setTitle('Next week').setIcon('calendar-plus')
    .onClick(() => move(addDays(mondayOf(today), 7), 'Planned next week.')));
  menu.addItem((mi) => mi.setTitle('Move to…')
    .setIcon('calendar').onClick(() => showPlanMenu(plugin, item, view, pos)));
  if (item.plannedDay) {
    const other = item.plannedHalf === 'pm' ? 'am' : 'pm';
    menu.addItem((mi) => mi.setTitle(other === 'pm' ? 'Move to the afternoon' : 'Move to the morning')
      .setIcon(other === 'pm' ? 'sunset' : 'sunrise')
      .onClick(() => plugin.withUndo(item.path, other === 'pm' ? 'Moved to the afternoon.' : 'Moved to the morning.',
        () => plugin.assignItem(item.path, item.plannedDay, other, Date.now()))));
    menu.addItem((mi) => mi.setTitle('Back to My tasks')
      .setIcon('inbox').onClick(() => plugin.withUndo(item.path, 'Back in My tasks.', () => plugin.unassignItem(item.path))));
  }
  menu.addSeparator();
  menu.addItem((mi) => menuKeyCap(mi.setTitle(item.weeklyGoal ? 'Not a Weekly Goal' : 'Make it a Weekly Goal')
    .setIcon('star').onClick(() => plugin.starTask(item.path)), WEEKLY_GOAL_KEY));
  menu.addItem((mi) => menuKeyCap(mi.setTitle('Link a project or habit…')
    .setIcon('link').onClick(() => plugin.promptLink(item.path)), 'L'));
  if (item.linkedNote) {
    menu.addItem((mi) => mi.setTitle(`Open ${item.linkedNote}`)
      .setIcon('file-symlink').onClick(() => {
        const file = linkedFileOf(plugin.app, item.linkedNoteTarget, item.path);
        if (file instanceof TFile) void plugin.app.workspace.getLeaf('tab').openFile(file);
        else new Notice(`No note named ${item.linkedNote} in this vault.`);
      }));
  }
  menu.addItem((mi) => mi.setTitle(item.durationMinutes ? `How long… (${fmtDuration(item.durationMinutes)})` : 'How long…')
    .setIcon('timer').onClick(() => showDurationMenu(plugin, item, pos)));
  menu.addItem((mi) => mi.setTitle(item.kind === 'speedy' ? 'Make it a Task' : 'Make it a Speedy')
    .setIcon(item.kind === 'speedy' ? 'list-todo' : 'zap').onClick(() => plugin.setItemKind(item.path, item.kind === 'speedy' ? 'task' : 'speedy')));
  if (item.kind === 'speedy') {
    menu.addItem((mi) => mi.setTitle('Move to a Speedy block…').setIcon('layers')
      .onClick(() => showSpeedyBlockMenu(plugin, item, pos)));
  }
  // What the menu may change on this task: everything on your own, only
  // what goes back to the source on a synced one (cardEditCaps). Priority
  // is kept and shown only with the Advanced setting.
  const caps = cardEditCaps(item, plugin.settings);
  if (caps.priority && showsPriority(plugin.settings)) {
    menu.addItem((mi) => mi.setTitle(item.priority <= 4 ? `Priority (P${item.priority})…` : 'Priority…')
      .setIcon('flag').onClick(() => showPriorityMenu(plugin, item, pos)));
  }
  if (caps.due) {
    menu.addItem((mi) => mi.setTitle(item.due ? `Due date (${fmtDayNum(item.due)})…` : 'Due date…')
      .setIcon('calendar-clock').onClick(() => showDueMenu(plugin, item, pos)));
  }
  if (caps.title) {
    menu.addItem((mi) => mi.setTitle('Rename…')
      .setIcon('pencil').onClick(() => new RenameTaskModal(plugin.app, plugin, item).open()));
  }
  menu.addSeparator();
  menu.addItem((mi) => menuKeyCap(mi.setTitle('Open the task')
    .setIcon('square-check').onClick(() => plugin.openTask(item.path)), '↵'));
  menu.addItem((mi) => menuKeyCap(mi.setTitle(isDone(item) ? 'Reopen' : 'Mark done')
    .setIcon('check').onClick(() => plugin.tickWithUndo(item.path)), `${MOD_KEY()}↵`));
  menu.addItem((mi) => mi.setTitle('Open as note')
    .setIcon('file-text').onClick(() => plugin.openTaskNote(item.path)));
  const parent = parentOf(item, view && view.index);
  if (parent) {
    menu.addItem((mi) => mi.setTitle('Open parent note')
      .setIcon('corner-left-up').onClick(() => {
        const file = plugin.app.vault.getAbstractFileByPath(parent.path);
        if (file instanceof TFile) void plugin.app.workspace.getLeaf('tab').openFile(file);
      }));
  }
  if (item.url && isSyncedSource(item.source)) {
    menu.addSeparator();
    menu.addItem((mi) => mi.setTitle(`Open in ${(SOURCES[item.source] || {}).label || item.source}`)
      .setIcon('external-link').onClick(() => window.open(item.url, '_external')));
  }
  if (caps.delete) {
    menu.addSeparator();
    menu.addItem((mi) => {
      mi.setTitle('Delete').setIcon('trash-2').onClick(() => plugin.deleteManualItem(item.path));
      if (typeof mi.setWarning === 'function') mi.setWarning(true);
    });
  }
  menu.showAtPosition(pos);
  return menu;
}

// The times a task can be given from a menu (1.1.0), in minutes. Any other
// time is typed: "1h45" in Add a task.
const DURATION_CHOICES = [15, 30, 45, 60, 90, 120, 180, 240];

// How long a task takes: the choices above, or none.
/** @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {MenuPos} pos */
function showDurationMenu(plugin, item, pos) {
  const menu = new Menu();
  for (const m of DURATION_CHOICES) {
    menu.addItem((mi) => mi.setTitle(fmtDuration(m)).setIcon('timer').setChecked(item.durationMinutes === m)
      .onClick(() => plugin.setItemDuration(item.path, m)));
  }
  menu.addItem((mi) => mi.setTitle('No time').setIcon('timer-off').setChecked(!item.durationMinutes)
    .onClick(() => plugin.setItemDuration(item.path, null)));
  menu.showAtPosition(pos);
}

// Priority, P1 (top) to P4, or none: the planner's rank 1 to 4 and 5.
/** @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {MenuPos} pos */
function showPriorityMenu(plugin, item, pos) {
  const menu = new Menu();
  for (const p of [1, 2, 3, 4]) {
    menu.addItem((mi) => mi.setTitle(`P${p}`).setIcon('flag').setChecked(item.priority === p)
      .onClick(() => plugin.setItemField(item.path, 'priority', p)));
  }
  menu.addItem((mi) => mi.setTitle('No priority').setIcon('flag-off').setChecked(item.priority >= 5)
    .onClick(() => plugin.setItemField(item.path, 'priority', 5)));
  menu.showAtPosition(pos);
}

// A due date: a deadline, apart from the day the task is planned on.
/** @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {MenuPos} pos */
function showDueMenu(plugin, item, pos) {
  const today = todayStr();
  const menu = new Menu();
  /** @param {string} title @param {string} icon @param {string} day */
  const pick = (title, icon, day) => menu.addItem((mi) => mi.setTitle(title).setIcon(icon)
    .setChecked(item.due === day).onClick(() => plugin.setItemField(item.path, 'due', day)));
  pick(`Today (${fmtDayNum(today)})`, 'calendar-check', today);
  pick(`Tomorrow (${fmtDayNum(addDays(today, 1))})`, 'sunrise', addDays(today, 1));
  const fri = qaWeekdayOnOrAfter(today, 4);
  pick(`Friday (${fmtDayNum(fri)})`, 'calendar-range', fri);
  pick(`Next week (${fmtDayNum(addDays(mondayOf(today), 7))})`, 'calendar-plus', addDays(mondayOf(today), 7));
  menu.addItem((mi) => mi.setTitle('Another day...').setIcon('calendar')
    .onClick(() => new DueDateModal(plugin.app, plugin, item).open()));
  if (item.due) {
    menu.addItem((mi) => mi.setTitle('No due date').setIcon('x')
      .onClick(() => plugin.setItemField(item.path, 'due', null)));
  }
  menu.showAtPosition(pos);
}

// Tap-to-plan: pick a day and half of the board's current week. The card
// lands at the end of the lane (order = wall-clock ms, past every hand
// order); the next drag renormalizes via orderForInsert.
/** @param {IcorPlannerPlugin} plugin @param {BoardItem} item @param {CardView | null | undefined} view @param {MenuPos} pos */
function showPlanMenu(plugin, item, view, pos) {
  const weekStart = (view && view.weekStart) || mondayOf(todayStr());
  const today = todayStr();
  const days = visibleWeekDays(weekStart, plugin.settings.showWeekend, today);
  const menu = new Menu();
  days.forEach((day) => {
    const i = (new Date(day + 'T12:00:00').getDay() + 6) % 7;
    const label = `${DAY_NAMES[i]} ${fmtDayNum(day)}${day === today ? ' (today)' : ''}`;
    for (const half of ['am', 'pm']) {
      menu.addItem((mi) => mi
        .setTitle(`${label} · ${half === 'am' ? 'morning' : 'afternoon'}`)
        .setIcon(half === 'am' ? 'sunrise' : 'sunset')
        .onClick(() => plugin.assignItem(item.path, day, half, Date.now())));
    }
  });
  // 1.6.4 (R3-28): any later day: the Plan on a day dialog, with a date
  // field and typed days ("15.12.", "next monday afternoon").
  menu.addSeparator();
  menu.addItem((mi) => mi.setTitle(PICK_A_DAY_LABEL).setIcon('calendar-search')
    .onClick(() => new PlanDayModal(plugin.app, plugin, item.path).open()));
  menu.showAtPosition(pos);
}
const PICK_A_DAY_LABEL = 'Pick a day...';

// Wire one element as a drop lane. onDrop(path, index) receives the insertion
// index among the lane's current sequence: timed event chips AND non-dragged
// task cards in DOM order (the same order laneSequence() rendered them in), so
// a task can be dropped above, between or below calendar events. Event chips
// are never draggable; they only take part as positions.
/** @param {HTMLElement} laneEl @param {(path: string, index: number) => unknown} onDrop */
function wireDropLane(laneEl, onDrop) {
  const clearLine = () => laneEl.querySelectorAll('.iplan-drop-line').forEach((el) => el.remove());
  // Ghost cards (finished occurrences) sit after the live sequence and take
  // no part in it, so they are excluded here exactly as they are excluded
  // from the sequence the drop handler ranks over. A routine block IS in the
  // sequence, skipped (ghost) or not, so it is a position like an event chip.
  const cardsOf = () => Array.from(laneEl.querySelectorAll('.iplan-event, .iplan-card.iplan-routine, .iplan-routine-row, .iplan-card:not(.is-dragging):not(.is-ghost)'));
  /** @param {number} y */
  const indexForY = (y) => {
    const cards = cardsOf();
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (y < r.top + r.height / 2) return i;
    }
    return cards.length;
  };
  laneEl.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    laneEl.classList.add('is-drop-target');
    clearLine();
    const idx = indexForY(e.clientY);
    const line = document.createElement('div');
    line.className = 'iplan-drop-line';
    const cards = cardsOf();
    if (idx >= cards.length) laneEl.appendChild(line);
    else laneEl.insertBefore(line, cards[idx]);
  });
  laneEl.addEventListener('dragleave', (e) => {
    if (laneEl.contains(e.relatedTarget)) return;
    laneEl.classList.remove('is-drop-target');
    clearLine();
  });
  laneEl.addEventListener('drop', (e) => {
    e.preventDefault();
    laneEl.classList.remove('is-drop-target');
    const idx = indexForY(e.clientY);
    clearLine();
    const path = e.dataTransfer.getData('text/plain');
    if (path) onDrop(path, idx);
  });
}

export {
  inkFooter, markInkPlugin, showsSourceMark, TYPE_BADGES, taskBadgeKind, cardKindGlyph, TASK_STATUS_WORDS,
  taskStatusOf, STATUS_GLYPH_SVG, markCheckState, statusGlyphEl, typeBadgeEl, sourceMarkEl, cardChips, wireEventChip,
  renderCard, cardMenuKey, wireLongPress, renderHabitsBlock, cardPartLine, routineRowModel, renderRoutineRow,
  WEEKLY_GOAL_KEY, showCardMenu, DURATION_CHOICES, showDurationMenu, showPriorityMenu, showDueMenu, showPlanMenu,
  PICK_A_DAY_LABEL, wireDropLane, menuKeyCap, MOD_KEY,
};
