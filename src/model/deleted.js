/* ICOR Planner: Deleted at the source. */
import { CONNECTORS } from '../sources/registry.js';

/* ========================================================================== *
 * Deleted at the source (0.15.0)
 *
 * the rule: the planner notes are a MIRROR of the connected sources. A task
 * deleted there is deleted here. Until now absence from the open fetch meant
 * one thing, "completed", so a deleted task stayed in the vault as a card
 * that answered 404 to every write and said so in a toast on every sync.
 *
 * Absence cannot tell the two apart, so the plugin asks: one GET per absent
 * id that is not already done. Three hard limits on that question, because
 * it is the only place the plugin spends requests it did not have to:
 *
 *   - bounded per sync (GONE_PROBE_MAX_PER_SYNC). An absent task past the
 *     budget is NOT asked about and takes the completion path: its note is
 *     marked done, exactly as before this release, and it is never probed
 *     again, because a note that is done is no longer absent-and-open and
 *     so never enters a later batch. A vault with more than 25 tasks
 *     vanishing from one source in one pass therefore mirrors the deletion
 *     of the first 25 and reads the rest as completed.
 *   - asked once per id per sync, never per call site.
 *   - POSITIVE EVIDENCE ONLY. A probe that fails, times out, is refused or
 *     is not implemented for a connector reads as "still there". Marking a
 *     task done writes nothing anywhere and is one click to undo; moving a
 *     note to the trash is not, so a note is never trashed on a guess.
 * ========================================================================== */

const GONE_PROBE_MAX_PER_SYNC = 25;

// Which absent items get the confirming GET this sync, in the order they
// were given, up to the budget. Pure so the budget is a test and not a hope.
/** @template T @param {T[] | null | undefined} items @param {number} [max] @returns {T[]} */
function goneProbeBatch(items, max) {
  const cap = Number.isFinite(max) && /** @type {number} */ (max) >= 0 ? /** @type {number} */ (max) : GONE_PROBE_MAX_PER_SYNC;
  return (items || []).slice(0, cap);
}

// What an absent item is, given what the probe found.
//   true  -> 'gone'  the source answered "no such task": trash the note
//   false -> 'done'  it is there and simply not open: the rule as it was
//   null  -> 'done'  we could not tell, so we do the harmless thing
//   'open' -> 'open' it is there and still open: it left the query, not the
//                    work, so the note is left exactly as it is
/** @param {boolean | 'open' | null | undefined} probe @returns {'gone' | 'open' | 'done'} */
function absenceVerdict(probe) { return probe === true ? 'gone' : probe === 'open' ? 'open' : 'done'; }

// The look back at DONE notes. Until 0.15.0 absence meant "completed" and
// nothing else, so a task deleted at the source before then left a note
// marked done, and a done note never enters the batch above. Each source asks
// about its done notes once, in id order, out of the same per-sync budget;
// `mark` is the persisted progress (settings.goneSweep[source]): absent
// before the first pass, the last id asked while there is more, true when
// finished. Task sources only: a mail id is renumbered by a mailbox rebuild
// or a move, and an older done note has no recorded mailbox generation to
// tell "deleted" from "renumbered", so a UID not found there is no evidence.
const DONE_SWEEP_SOURCES = ['todoist', 'clickup'];
/**
 * @param {string} source
 * @param {import('./items.js').PlannerItem[] | null | undefined} allItems
 * @param {Set<string>} openIds
 * @param {string | boolean | null | undefined} mark the persisted progress: absent, the last id asked, or true when finished
 * @param {number} [max]
 * @returns {{ batch: import('./items.js').PlannerItem[], next: string | boolean | null | undefined }}
 */
function doneSweepBatch(source, allItems, openIds, mark, max) {
  if (mark === true || !DONE_SWEEP_SOURCES.includes(source)) return { batch: [], next: true };
  const after = typeof mark === 'string' ? mark : null;
  const due = (allItems || [])
    .filter((it) => it.source === source && it.status === 'done' && it.reopenPending !== true
      && !openIds.has(it.id) && (after === null || String(it.id) > after))
    .sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  const batch = goneProbeBatch(due, max);
  if (batch.length === due.length) return { batch, next: true };
  return { batch, next: batch.length ? String(batch[batch.length - 1].id) : mark };
}

// Can this source be asked at all? A connector without a probe (manual, the
// calendars) is never asked and never has an item trashed under this rule.
/** @param {string} source */
function canProbeGone(source) {
  const c = CONNECTORS[source];
  return !!(c && typeof c.probeGone === 'function');
}

/* ---- re-mapping a note onto a new id (0.15.1) ---------------------------
 * A mailbox rebuild renumbers every message, so the mail the vault already
 * has a note for comes back as a NEW item under a new UID. Trashing the old
 * note and creating a new one loses the whole planner half of it: the day,
 * the half, the order, the week pin, the linked note.
 *
 * The Message-ID survives the rebuild, so the pairing is available: an item
 * the vault does not know, whose Message-ID matches the shadow of a note
 * whose id the fetch no longer returns, IS that note under a new number.
 * The same pairing rescues an ordinary move out of INBOX and back, which
 * also mints a new UID.
 *
 * Pure, so the pairing is a test and not a hope. Returns
 * [{ from, to, item, prior }] in the order the fetch gave.
 */
/**
 * @template {{ id: string, messageId?: string | null }} I
 * @template P
 * @param {string} source
 * @param {Array<I | null | undefined> | null | undefined} items
 * @param {Map<string, P>} existing the notes the vault has, by id
 * @param {Record<string, { messageId?: string | null } | null | undefined> | null | undefined} shadowMap
 */
function remapByMessageId(source, items, existing, shadowMap) {
  /** @type {{ from: string, to: string, item: I, prior: P | undefined }[]} */
  const out = [];
  /** @type {Map<string, string>} */
  const byMessageId = new Map();
  const prefix = `${source}:`;
  for (const key of Object.keys(shadowMap || {})) {
    if (!key.startsWith(prefix)) continue;
    const mid = (shadowMap[key] || {}).messageId;
    const id = key.slice(prefix.length);
    // Only a note that still exists and that the fetch no longer knows.
    if (!mid || !existing || !existing.has(id)) continue;
    if (!byMessageId.has(mid)) byMessageId.set(mid, id);
  }
  /** @type {Set<string>} */
  const claimed = new Set();
  for (const t of (items || [])) {
    const mid = t && t.messageId;
    if (!mid || existing.has(t.id)) continue;
    const from = byMessageId.get(mid);
    // One note per mail: a second item carrying the same Message-ID is a
    // second mail, and gets a note of its own.
    if (!from || claimed.has(from) || from === t.id) continue;
    claimed.add(from);
    out.push({ from, to: t.id, item: t, prior: existing.get(from) });
  }
  return out;
}

// The one notice for a sync that renumbered notes, in plain words.
/** @param {string} label @param {number} n */
function remapNotice(label, n) {
  if (!n) return null;
  return n === 1
    ? `Planner: ${label} renumbered its messages, so a note was re-matched to its mail.`
    : `Planner: ${label} renumbered its messages, so ${n} notes were re-matched to their mail.`;
}

// The one notice for a sync that trashed notes, in plain words. Never one
// toast per task, and never the 404 the member cannot act on.
/** @param {string} label @param {number} n */
function goneNotice(label, n) {
  if (!n) return null;
  return n === 1
    ? `Planner: a task was deleted in ${label}, so its note moved to the trash.`
    : `Planner: ${n} tasks were deleted in ${label}, so their notes moved to the trash.`;
}

export {
  GONE_PROBE_MAX_PER_SYNC, goneProbeBatch, absenceVerdict, doneSweepBatch, canProbeGone, remapByMessageId,
  remapNotice, goneNotice,
};
