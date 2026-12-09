/* ICOR Planner: Item store: synced tasks as notes. */
import { TFile, TFolder } from '../obsidian.js';
import { localDayStr } from '../util/dates.js';
import { titleFromBasename, clampPriorityRank } from '../util/text.js';
import { QA_DURATION_MAX } from './quick-add.js';
import { ISO_DAY_RE, wikilinkBasename, wikilinkTarget, wikilinkOf } from './habits.js';
import { itemKindOf } from '../views/today.js';

/* ========================================================================== *
 * Item store - synced tasks live as markdown notes under <planner folder>/<Source>/.
 * Frontmatter is the plan database (the cockpit's plan_assignments analog):
 *   type: planner-item        source / external_id  - identity (idempotency key)
 *   status: open|done         - SOURCE truth, written by reconcile
 *   planned_day / planned_half / planned_order - the board placement
 *   done_local / weekly_goal  - planner-local flags (never written to source)
 *   linked_note               - plan-owned: the note this task is FOR
 * The AI team edits the same fields to move items; the board re-renders live.
 *
 * PLAN-OWNED FIELDS (PLAN_OWNED_ITEM_FIELDS) are the planner's own half of
 * the note. A sync run pulls what the source owns and never touches these:
 * updateItemFile goes through processFrontMatter and assigns by name, so a
 * field it does not name survives every pull by construction. That is a
 * property worth a test rather than a comment, and vault-writes.test.cjs
 * carries it.
 *
 * `linked_note` (0.14.0) is the same field name `planner-habit` already uses
 * for the same meaning: a wikilink to the note where the MEANING of the thing
 * lives, usually a Project or a Key Element in My Life. The planner never
 * writes into that note and never reads it for the board; it holds the
 * pointer so the vault's own scripts can count a week's committed time
 * against the project it belongs to.
 * ========================================================================== */

/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {Frontmatter[string]} FmValue A frontmatter value as Obsidian read it. */
/** @typedef {ReturnType<typeof normalizeOccurrences>[number]} ItemOccurrence A finished occurrence of a recurring task. */
/**
 * @typedef {NonNullable<ReturnType<typeof itemFromFrontmatter>> & { file?: import('obsidian').TFile }} PlannerItem
 *   A task note, read: what every surface reads (itemFromFrontmatter), with its file when it came from the vault.
 */

// The fields the planner owns on an item note. Sync pulls the rest and leaves
// every one of these alone.
const PLAN_OWNED_ITEM_FIELDS = [
  'planned_day', 'planned_half', 'planned_order', 'done_local', 'weekly_goal', 'linked_note',
  // How long the task takes (1.1.0), in minutes: the plan's estimate, for
  // the day's hours on the board. No source reads it or writes it.
  'duration_minutes',
  // 1.11.0: the calendar event a task comes after on its day (an event key,
  // calendarEventKey), set by a drop in the Calendar lens. Never a clock
  // time: the task keeps its half and order, the event is only its anchor.
  'planned_after',
  // 1.14.0 (ICOR-61): `status: done` was written by a tick here, not by the
  // source (setLocalDone). The sync reads the source's word without it.
  'done_here',
];

// A stored duration: a whole number of minutes above zero, or null.
/** @param {FmValue} raw @returns {number | null} */
function durationMinutesOf(raw) {
  if (raw == null || raw === '') return null;
  const n = Math.round(Number(raw));
  return Number.isFinite(n) && n > 0 && n <= QA_DURATION_MAX ? n : null;
}

// A linked-note value as it is STORED: `[[Note]]`, or null for none.
// Accepts a bare name, a wikilink, or a wikilink with an alias or a heading,
// and keeps the note it names WITH the folders it was given - the same shape
// habitFrontmatterOf writes. A typed-in path is the person saying which of
// two same-named notes they mean, so it is kept rather than flattened.
/** @param {FmValue} raw */
function normalizeLinkedNote(raw) {
  return wikilinkOf(wikilinkTarget(raw));
}

// The normalizer, pure and shared: one place decides what a frontmatter block
// MEANS, so a manual item and a synced item are the same shape by
// construction rather than by two code paths agreeing. Everything downstream
// (board, tray, drag, menus) reads this output and nothing else.
/** @param {Frontmatter | null | undefined} fm @param {string} path @param {string} basename */
function itemFromFrontmatter(fm, path, basename) {
  if (!fm || fm.type !== 'planner-item' || !fm.source || fm.external_id == null) return null;
  // priority: an ABSENT or EMPTY value means "no priority" (rank 5). Number(null)
  // and Number('') are both 0, which clampPriorityRank would floor up to 1 (the
  // TOP rank) - so the absent case must be caught before the coercion, never
  // after it. Manual items are the first items that can legitimately carry a
  // hand-cleared priority, which is how this surfaced.
  const rawPriority = fm.priority;
  const priority = (rawPriority == null || rawPriority === '')
    ? 5 : clampPriorityRank(Number(rawPriority));
  return {
    path,
    source: String(fm.source),
    id: String(fm.external_id),
    title: fm.title != null ? String(fm.title) : titleFromBasename(basename),
    // `status` here is the SOURCE's word (reconcile writes it). 1.14.0
    // (ICOR-61): a tick here writes `status: done` too, so a Base, Holista or
    // another AI reading the note sees a done task, and marks it `done_here`;
    // such a note is done here, still open at the source (doneLocal carries it).
    status: fm.status === 'done' && fm.done_here !== true ? 'done' : 'open',
    due: fm.due ? String(fm.due).slice(0, 10) : null,
    priority,
    url: fm.url ? String(fm.url) : null,
    tags: Array.isArray(fm.tags) ? fm.tags.map(String) : [],
    sourceStatus: fm.source_status != null ? String(fm.source_status) : null,
    listId: fm.list_id != null ? String(fm.list_id) : null,
    plannedDay: fm.planned_day ? String(fm.planned_day).slice(0, 10) : null,
    // When the task was made (2.0.5): `created_at` (a task made here), else `created` (a template's date), else null.
    createdAt: fm.created_at ? String(fm.created_at) : (fm.created ? String(fm.created) : null),
    plannedHalf: /** @type {'am' | 'pm' | null} */ (fm.planned_half === 'am' || fm.planned_half === 'pm' ? fm.planned_half : null),
    plannedOrder: Number.isFinite(Number(fm.planned_order)) ? Number(fm.planned_order) : 0,
    plannedAfter: typeof fm.planned_after === 'string' && fm.planned_after ? fm.planned_after : null,
    doneLocal: fm.done_local === true,
    // `weekly_goal` is the key; "pinned to the week" is what it MEANS and
    // what every surface says since 0.14.0. The key is not renamed: a
    // plugin-written field name is a migration, a label is not.
    weeklyGoal: fm.weekly_goal === true,
    // The note this task is for (0.14.0). Plan-owned: no sync run reads it,
    // writes it or clears it. Two readings, because there are two questions:
    // `linkedNote` is what to CALL it (the menu says "Open chaser", not
    // "Open 03 My Life/Projects/chaser"), `linkedNoteTarget` is
    // what to RESOLVE and what the editor starts from, folders and all.
    linkedNote: wikilinkBasename(fm.linked_note),
    linkedNoteTarget: wikilinkTarget(fm.linked_note),
    // How long it takes, in minutes, or null (1.1.0). Plan-owned.
    durationMinutes: durationMinutesOf(fm.duration_minutes),
    // A Speedy or a Task (1.4.0): `kind` when the note says, else a source
    // label "speedy" makes it one; everything else is a Task.
    kind: itemKindOf(fm.kind, fm.tags),
    // The shallow-work block a Speedy waits in, on its day (1.4.0).
    speedyBlock: fm.speedy_block != null && fm.speedy_block !== '' ? String(fm.speedy_block) : null,
    // Recurrence (2026-09-04). `recurring` is three-valued on purpose: true,
    // false, or null for "unknown" (a note from before the field existed, or
    // a ClickUp task, whose API has no flag). The occurrence rule treats
    // unknown as recurring; see occurrenceAdvanced.
    recurring: fm.recurring === true ? true : (fm.recurring === false ? false : null),
    dueString: fm.due_string != null && fm.due_string !== '' ? String(fm.due_string) : null,
    // The uncheck-after-sync signal: the card was reopened here and the
    // source has not confirmed yet. Reconcile must not re-close it meanwhile.
    reopenPending: fm.reopen_pending === true,
    lastCompletedDue: fm.last_completed_due ? String(fm.last_completed_due).slice(0, 10) : null,
    occurrences: normalizeOccurrences(fm.occurrences),
    // The parent's external id within the same source (2026-09-04), or null.
    parentId: fm.parent_id != null && fm.parent_id !== '' ? String(fm.parent_id) : null,
    // The local day it was ticked (1.10.0), from `done_at`, or null: a done
    // Weekly Goal with no planned day counts in the week it was done.
    doneAt: doneDayOf(fm.done_at),
  };
}

// `done_at` is an ISO timestamp (or a bare day): the local day it names, or
// null. Pure.
/** @param {FmValue} raw @returns {string | null} */
function doneDayOf(raw) {
  if (raw == null || raw === '') return null;
  const s = String(raw);
  if (ISO_DAY_RE.test(s)) return s;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : localDayStr(d);
}

// `occurrences` in frontmatter: the finished occurrences of a recurring task,
// oldest first, capped. Each row is { due, planned_day, planned_half, done_at }
// in the note and camelCase here; a malformed row is dropped, never thrown on.
/** @param {FmValue} raw */
function normalizeOccurrences(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {{ due: string | null, plannedDay: string | null, plannedHalf: 'am' | 'pm' | null, doneAt: string | null }[]} */
  const out = [];
  for (const o of /** @type {Array<Frontmatter | null>} */ (raw)) {
    if (!o || typeof o !== 'object') continue;
    out.push({
      due: o.due ? String(o.due).slice(0, 10) : null,
      plannedDay: o.planned_day ? String(o.planned_day).slice(0, 10) : null,
      plannedHalf: o.planned_half === 'am' || o.planned_half === 'pm' ? o.planned_half : null,
      doneAt: o.done_at ? String(o.done_at) : null,
    });
  }
  return out;
}

/** @param {import('obsidian').App} app @param {import('obsidian').TFile} file */
function itemFromFile(app, file) {
  const cache = app.metadataCache.getFileCache(file);
  /** @type {PlannerItem | null} */
  const item = itemFromFrontmatter(cache && cache.frontmatter, file.path, file.basename);
  if (item) item.file = file;
  return item;
}
/** @param {import('obsidian').App} app @param {string} rootPath */
function collectItems(app, rootPath) {
  const root = app.vault.getAbstractFileByPath(rootPath);
  /** @type {PlannerItem[]} */
  const items = [];
  /** @param {import('obsidian').TFolder} folder */
  const walk = (folder) => {
    for (const child of folder.children || []) {
      if (child instanceof TFolder) walk(child);
      else if (child instanceof TFile && child.extension === 'md') {
        const it = itemFromFile(app, child);
        if (it) items.push(it);
      }
    }
  };
  if (root instanceof TFolder) walk(root);
  return items;
}

// effective completion: struck when locally checked OR the source closed it
/** @param {Pick<PlannerItem, 'doneLocal' | 'status'>} item */
function isDone(item) { return item.doneLocal || item.status === 'done'; }

// 1.14.0 (ICOR-61): the one write for a tick here, on a frontmatter object.
// Ticked: `done_local: true` and `status: done`, so anyone reading the note
// sees a done task; when the status was not done yet, `done_here: true` says
// the status is this tick's, not the source's (itemFromFrontmatter keeps the
// source's word apart, so the sync reads exactly what it read before).
// Unticked: `done_local: false`, and a status this tick wrote goes back to
// open. A status the source closed is left to the source. Pure on `fm`.
/** @template {Frontmatter | null | undefined} F @param {F} fm @param {boolean} on @returns {F} */
function setLocalDone(fm, on) {
  if (!fm || typeof fm !== 'object') return fm;
  if (on) {
    fm.done_local = true;
    if (fm.status !== 'done') { fm.status = 'done'; fm.done_here = true; }
  } else {
    fm.done_local = false;
    if (fm.done_here === true) fm.status = 'open';
    delete fm.done_here;
  }
  return fm;
}

export {
  PLAN_OWNED_ITEM_FIELDS, durationMinutesOf, normalizeLinkedNote, itemFromFrontmatter, doneDayOf,
  normalizeOccurrences, itemFromFile, collectItems, isDone, setLocalDone,
};
