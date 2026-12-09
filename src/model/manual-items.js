/* ICOR Planner: Manual items. */
import { MANUAL_SOURCE } from '../sources/registry.js';

/* ========================================================================== *
 * Manual items (2026-08-30)
 *
 * A task typed straight into the tray. It is a planner-item like any other,
 * with source: manual and an external_id that CANNOT collide with a synced
 * one: the id is namespaced by the literal 'manual-' prefix, which no Todoist
 * id (digits or a 16-char base62 token), ClickUp id (base36, no hyphen) or
 * IMAP UID (digits) can ever produce. Identity is the (source, external_id)
 * pair, so the prefix is belt on top of braces - it means a hand-edited
 * `source:` field still cannot make a manual note shadow a synced one.
 *
 * Two hard rules, both enforced by SYNCED_SOURCES rather than by testing for
 * the string 'manual':
 *   - a sync run never deletes, closes or overwrites a manual item
 *     (reconcileStaleIds returns nothing for a source it does not own)
 *   - two-way sync never tries to push a manual item anywhere
 *     (canPushToSource / canCompleteOnSource are both false for it)
 * ========================================================================== */

// `manual-<base36 ms>-<6 base36 chars>`. Time-ordered so the ids sort the way
// they were created, random-tailed so two entries in the same millisecond do
// not collide. The caller may inject now/rand to make this deterministic.
/**
 * @typedef {object} ManualItemFrontmatter A new manual item's frontmatter, every field of the contract.
 * @property {string} type
 * @property {string} source
 * @property {string} external_id
 * @property {string} title
 * @property {string} status
 * @property {string | null} due
 * @property {number} priority
 * @property {string | null} url
 * @property {string[]} tags
 * @property {string | null} source_status
 * @property {string | null} planned_day
 * @property {'am' | 'pm' | null} planned_half
 * @property {number} planned_order
 * @property {boolean} weekly_goal
 * @property {boolean} done_local
 * @property {string | null} linked_note
 * @property {number | null} duration_minutes
 * @property {string} kind
 * @property {string} created_at
 */

/** @param {number} [now] @param {() => number} [rand] */
function manualExternalId(now, rand) {
  const ms = Number.isFinite(now) ? /** @type {number} */ (now) : Date.now();
  const r = typeof rand === 'function' ? rand : Math.random;
  let tail = '';
  for (let i = 0; i < 6; i++) tail += Math.floor(r() * 36).toString(36);
  return `manual-${ms.toString(36)}-${tail}`;
}

// The frontmatter object for a new manual item. Every field of the README
// contract is present and explicit: a manual note must be readable by anything
// that reads a synced note, and an ABSENT field is a different thing from a
// null one to the frontmatter parser.
//
// `priority: 5` is written literally rather than left null. 5 is "no
// priority"; see the coercion note in itemFromFrontmatter.
/** @param {string} title @param {string} id @param {string} nowIso @returns {ManualItemFrontmatter} */
function manualItemFrontmatter(title, id, nowIso) {
  return {
    type: 'planner-item',
    source: MANUAL_SOURCE,
    external_id: String(id),
    title: String(title),
    status: 'open',
    due: null,
    priority: 5,
    url: null,
    tags: [],
    source_status: null,
    planned_day: null,
    planned_half: null,
    planned_order: 0,
    weekly_goal: false,
    done_local: false,
    // Written as null rather than left out: an ABSENT field and a null one
    // are different things to the frontmatter parser, and a manual note must
    // be readable by anything that reads a synced note.
    linked_note: null,
    // How long it takes (1.1.0): minutes, or null for not said.
    duration_minutes: null,
    // A Task or a Speedy (1.4.0).
    kind: 'task',
    // Manual items are never synced, so `synced_at` would be a lie. This is
    // the manual-only field, documented in the README contract table.
    created_at: nowIso,
  };
}

// The note text of a new manual item, from manualItemFrontmatter's object:
// every field written, in that order, so the note on disk and the object
// the tests read cannot drift apart (before 1.1.0 the note left out
// linked_note). Strings are JSON-quoted where they are free text.
/** @param {ManualItemFrontmatter} fm */
function manualItemText(fm) {
  /** @template T @param {T | null | undefined} x @returns {T | 'null'} */
  const v = (x) => (x === null || x === undefined ? 'null' : x);
  return [
    '---',
    'type: planner-item',
    `source: ${fm.source}`,
    `external_id: "${fm.external_id}"`,
    `title: ${JSON.stringify(fm.title)}`,
    `status: ${fm.status}`,
    `due: ${v(fm.due)}`,
    `priority: ${fm.priority}`,
    'url: null',
    'tags: []',
    'source_status: null',
    `planned_day: ${v(fm.planned_day)}`,
    `planned_half: ${v(fm.planned_half)}`,
    `planned_order: ${fm.planned_order}`,
    `weekly_goal: ${fm.weekly_goal}`,
    `done_local: ${fm.done_local}`,
    `linked_note: ${fm.linked_note ? JSON.stringify(fm.linked_note) : 'null'}`,
    `duration_minutes: ${v(fm.duration_minutes)}`,
    `kind: ${fm.kind === 'speedy' ? 'speedy' : 'task'}`,
    `created_at: ${fm.created_at}`,
    '---',
    '',
  ].join('\n');
}

export { manualExternalId, manualItemFrontmatter, manualItemText };
