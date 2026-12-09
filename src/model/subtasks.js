/* ICOR Planner: Subtasks. */
import { fmtDayNum } from '../util/dates.js';
import { isDone } from './items.js';

/* ========================================================================== *
 * Subtasks (2026-09-04)
 *
 * A subtask is an ordinary item that names its parent (Todoist parent_id,
 * ClickUp parent), so the vault stays a flat list of notes and the hierarchy
 * is an index built once per render. Resolution is same-source only: a
 * ClickUp id equal to a Todoist parent id must never resolve. A child whose
 * parent is not in the vault (not assigned to me, filtered, another
 * workspace) is an ordinary card with no kicker, and a parent card lists its
 * children as a second view of the same notes, never a second note.
 * ========================================================================== */

/** @typedef {import('./completion.js').BoardItem} BoardItem */
/** @typedef {{ byKey: Map<string, BoardItem>, childrenOf: Map<string, BoardItem[]> }} ItemIndex */

/** @param {string} source @param {string} id */
function itemKey(source, id) { return `${source}:${id}`; }

// Open before done, then the lane order, then the title.
/** @param {BoardItem} a @param {BoardItem} b */
function subtaskOrder(a, b) {
  const d = (isDone(a) ? 1 : 0) - (isDone(b) ? 1 : 0);
  if (d) return d;
  if (a.plannedOrder !== b.plannedOrder) return a.plannedOrder - b.plannedOrder;
  return String(a.title).localeCompare(String(b.title));
}

// -> { byKey: Map<'source:id', item>, childrenOf: Map<'source:parentId', item[]> }
// Ghost entries (finished occurrences) are skipped: they share their live
// card's id and would otherwise shadow it.
/** @param {BoardItem[] | null | undefined} items @returns {ItemIndex} */
function buildItemIndex(items) {
  /** @type {ItemIndex['byKey']} */
  const byKey = new Map();
  /** @type {ItemIndex['childrenOf']} */
  const childrenOf = new Map();
  for (const it of items || []) {
    if (!it || it.ghost) continue;
    byKey.set(itemKey(it.source, it.id), it);
  }
  for (const it of items || []) {
    if (!it || it.ghost || !it.parentId) continue;
    const key = itemKey(it.source, it.parentId);
    if (!childrenOf.has(key)) childrenOf.set(key, []);
    childrenOf.get(key).push(it);
  }
  for (const list of childrenOf.values()) list.sort(subtaskOrder);
  return { byKey, childrenOf };
}

/** @param {BoardItem | null | undefined} item @param {ItemIndex | null | undefined} index @returns {BoardItem | null} */
function parentOf(item, index) {
  if (!item || !item.parentId || !index || !index.byKey) return null;
  return index.byKey.get(itemKey(item.source, item.parentId)) || null;
}
/** @param {BoardItem | null | undefined} item @param {ItemIndex | null | undefined} index */
function parentTitleFor(item, index) {
  const p = parentOf(item, index);
  return p ? p.title : null;
}
/** @param {BoardItem | null | undefined} item @param {ItemIndex | null | undefined} index @returns {BoardItem[]} */
function childrenOfItem(item, index) {
  if (!item || !index || !index.childrenOf) return [];
  return index.childrenOf.get(itemKey(item.source, item.id)) || [];
}
// -> { done, total } or null when the item has no children in the vault.
/** @param {BoardItem | null | undefined} item @param {ItemIndex | null | undefined} index */
function subtaskCounter(item, index) {
  const kids = childrenOfItem(item, index);
  if (!kids.length) return null;
  return { done: kids.filter(isDone).length, total: kids.length };
}
/** @param {{ done: number, total: number }} c */
function subtaskCounterText(c) { return `${c.done} of ${c.total} subtask${c.total === 1 ? '' : 's'}`; }
// The chip on a child's row in its parent's list: where the child sits when
// that is not where the parent sits. Same day (or both unplanned): nothing.
/** @param {Pick<BoardItem, 'plannedDay'> | null | undefined} child @param {Pick<BoardItem, 'plannedDay'> | null | undefined} parent */
function subtaskRowMeta(child, parent) {
  const c = (child && child.plannedDay) || null;
  const p = (parent && parent.plannedDay) || null;
  if (c === p) return null;
  return c ? fmtDayNum(c) : 'My tasks';
}

export { buildItemIndex, parentOf, parentTitleFor, childrenOfItem, subtaskCounter, subtaskCounterText, subtaskRowMeta };
