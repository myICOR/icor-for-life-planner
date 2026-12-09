/* ICOR Planner 2.0.3 (API version "1.4"): another plugin edits a task through the Planner's own pickers.
 *
 * Tom, 9 Dec 2026: on Home (ICOR Focus) and in its "Selected in Focus" panel a task showed Status, Due and Project, and
 * none of them could be changed. A task is the Planner's, so the Planner keeps the pickers and the writes; a caller only
 * asks:
 *
 *   api.task(path)               the task as the API gives it, plus `editable`: { status, due, plan, link } (what the
 *                                Planner lets anyone change on it: a synced task's due date only when its app takes it)
 *   api.editTask(path, field, at) opens the Planner's own picker for `field` beside `at` (an element, or { x, y }):
 *                                'status'  Open / Done (⌘↵ in the Planner), with Undo
 *                                'due'     Today, Tomorrow, Friday, Next week, Another day…, No due date
 *                                'plan'    the Planned row's menu: Today, Tomorrow, Next week, Plan on…, back to the tray
 *                                'link'    "Which project or habit does this move?" (a dialog, not beside `at`): find one,
 *                                          make a new project, or No project
 *                                Answers true when the picker opened, false when the field cannot be changed.
 *   api.setTask(path, { due })    a due date ("YYYY-MM-DD") or none (null), when the task takes one.
 *
 * The pure half (taskEditable, editAnchor, statusChoices) is for the tests. */

import { Menu } from '../obsidian.js';
import { isDone } from '../model/items.js';
import { cardEditCaps } from '../model/quick-add.js';
import { buildItemIndex } from '../model/subtasks.js';
import { plannerItems } from '../model/vault-index.js';
import { todayStr, mondayOf } from '../util/dates.js';
import { apiTaskOf } from '../projects/projects.js';
import { showDueMenu, menuKeyCap, MOD_KEY } from '../views/cards.js';
import { showTaskPlanMenu } from '../views/task-detail.js';

/** @typedef {import('../model/items.js').PlannerItem} PlannerItem */
/** @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {'status' | 'due' | 'plan' | 'link'} EditField */
/** @typedef {{ status: boolean, due: boolean, plan: boolean, link: boolean }} TaskEditable */
/** @typedef {{ x: number, y: number }} EditPos */
/** Where a caller asks a picker to open: an element (anything with a rectangle), or a point.
 *  @typedef {{ getBoundingClientRect?: () => DOMRect, x?: number, y?: number }} EditAt */
/** A task as an API caller names it: its path or id, or an object that carries one.
 *  @typedef {string | { path?: string, id?: string }} ApiTaskRef */

/** @type {readonly EditField[]} */
const EDIT_FIELDS = Object.freeze(['status', 'due', 'plan', 'link']);

// What a caller may change on a task: the status, the day it is planned on and its project always; the due date only
// on your own task or on a synced one whose app takes the change (the card menu's rule, cardEditCaps). Pure.
/**
 * @param {(PlannerItem & { ghost?: boolean }) | null | undefined} item
 * @param {PlannerSettings | null | undefined} settings
 * @returns {TaskEditable}
 */
function taskEditable(item, settings) {
  if (!item || item.ghost) return { status: false, due: false, plan: false, link: false };
  const caps = cardEditCaps(item, settings || {});
  return { status: true, due: !!caps.due, plan: true, link: true };
}

// Where a picker opens: under an element (its left edge, 4 px below), at { x, y }, or at the middle of the window. Pure
// but for the element's rectangle.
/**
 * @param {EditAt | null | undefined} at
 * @param {Window | null} [win]
 * @returns {EditPos}
 */
function editAnchor(at, win) {
  if (at && typeof at.getBoundingClientRect === 'function') {
    const r = at.getBoundingClientRect();
    return { x: r.left, y: r.bottom + 4 };
  }
  if (at && Number.isFinite(at.x) && Number.isFinite(at.y)) return { x: at.x, y: at.y };
  const w = win || (typeof window !== 'undefined' ? window : null);
  return { x: w ? Math.round(w.innerWidth / 2) : 0, y: w ? Math.round(w.innerHeight / 3) : 0 };
}

// The Status picker's rows: a Planner task is open or done (the other shapes come from its app or a waiting-for).
// Pure: [{ id, title, icon, checked, key }].
/**
 * @param {boolean} done
 * @param {string} modKey
 * @returns {{ id: string, title: string, icon: string, checked: boolean, key: string | null }[]}
 */
function statusChoices(done, modKey) {
  return [
    { id: 'open', title: 'Open', icon: 'circle', checked: !done, key: done ? `${modKey}↵` : null },
    { id: 'done', title: 'Done', icon: 'circle-check', checked: !!done, key: done ? null : `${modKey}↵` },
  ];
}

// Added to IcorPlannerPlugin.prototype by src/main.js.
/** @satisfies {ThisType<import('../plugin.js').IcorPlannerPlugin>} */
const editApiPluginHalf = {
  // api.task(path): the API's task with what may be changed on it, or null for a path (or id) that is no task.
  /** @param {ApiTaskRef} task */
  apiTask(task) {
    const path = this.apiTaskPath(task);
    const item = path ? this.itemAt(path) : null;
    if (!item) return null;
    const ctx = this.apiContext();
    return Object.assign(apiTaskOf(item, ctx.linked.get(item.path)), { editable: taskEditable(item, this.settings) });
  },

  // api.editTask(path, field, at): the Planner's own picker for one field. False when it cannot be changed.
  /**
   * @param {ApiTaskRef} task
   * @param {EditField} field
   * @param {EditAt | null | undefined} at
   * @returns {boolean}
   */
  apiEditTask(task, field, at) {
    const path = this.apiTaskPath(task);
    const item = path ? this.itemAt(path) : null;
    if (!item || !EDIT_FIELDS.includes(field)) return false;
    if (!taskEditable(item, this.settings)[field]) return false;
    const pos = editAnchor(at);
    // the Planner's ⌘↵ is not the caller's key (in ICOR Focus ⌘↵ opens the item), so no key cap here
    if (field === 'status') { this.showStatusMenu(item, pos, { caps: false }); return true; }
    if (field === 'due') { showDueMenu(this, item, pos); return true; }
    if (field === 'plan') {
      const plugin = this;
      const view = { get index() { return buildItemIndex(plannerItems(plugin)); }, weekStart: mondayOf(item.plannedDay || todayStr()) };
      showTaskPlanMenu(this, item, view, pos);
      return true;
    }
    this.promptLink(item.path, { create: true });
    return true;
  },

  // The Status menu: Open and Done, the current one ticked; a change is a tick with Undo, as ⌘↵ on a card.
  /**
   * @param {PlannerItem} item
   * @param {EditPos} pos
   * @param {{ caps?: boolean }} [o]
   * @returns {Menu}
   */
  showStatusMenu(item, pos, o) {
    const caps = !(o && o.caps === false);
    const menu = new Menu();
    for (const c of statusChoices(isDone(item), MOD_KEY())) {
      menu.addItem((mi) => {
        mi.setTitle(c.title).setIcon(c.icon).setChecked(c.checked).onClick(() => {
          if (c.checked) return;
          void this.tickWithUndo(item.path);
        });
        if (c.key && caps) menuKeyCap(mi, c.key);
      });
    }
    menu.showAtPosition(pos);
    return menu;
  },
};

export { EDIT_FIELDS, taskEditable, editAnchor, statusChoices, editApiPluginHalf };
