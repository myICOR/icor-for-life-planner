/* ICOR Planner: Completion and recurrence. */

/* ========================================================================== *
 * Completion and recurrence (2026-09-04)
 *
 * Three defects shared two causes. First, reconcile deleted the shadow of a
 * task that left the open set, and the push path needs a shadow to act, so an
 * uncheck after a sync had nowhere to send a reopen. Second, the plugin had
 * no notion of an OCCURRENCE: a recurring Todoist task keeps its id and only
 * moves its due forward, so a local check stayed forever and a plan stayed on
 * the day of an occurrence that was already finished.
 *
 * The decision is pure so the one place that writes completions to a source
 * can be tested for the double-close hazard: if the reset of the local check
 * ran AFTER the completion comparison, the comparison would see a checked
 * card against an unchecked shadow and close the task a second time, which
 * advances the recurrence twice. An advance therefore never pushes anything,
 * in either direction (a reopen on a recurring task reverts its due date).
 * ========================================================================== */

/** @typedef {import('./items.js').PlannerItem} PlannerItem */
/** @typedef {import('./items.js').ItemOccurrence} ItemOccurrence */
/** @typedef {PlannerItem & { ghost?: boolean, notePath?: string }} BoardItem An item as the board draws it: a ghost is a finished occurrence. */
/** @typedef {{ done?: boolean, doneAt?: number, due?: string | null }} ShadowState What a shadow says about completion: what the source last agreed to. */
/** @typedef {ReturnType<typeof syncCompletionPlan>} SyncCompletionPlan */

// Did the source's due move forward past the baseline? Unknown recurrence
// (an older note, or ClickUp) counts as recurring: the rule keys on the due
// having MOVED while a baseline existed, which a one-off task's edit also
// satisfies only when the user changed the date at the source, and for a
// one-off the fetch says recurring: false and the rule stands down.
/** @param {Pick<PlannerItem, 'recurring'>} prior @param {{ due?: string | null } | null | undefined} sourceItem @param {ShadowState | null | undefined} shadow */
function occurrenceAdvanced(prior, sourceItem, shadow) {
  return prior.recurring !== false
    && !!(shadow && shadow.due && sourceItem && sourceItem.due && sourceItem.due > shadow.due);
}

// The completion decision for one item that IS in the source's open set.
//   advanced         the due moved on: the old occurrence is finished
//   resetDoneLocal   clear the check, status open, done_at gone
//   movePlan         { day, half } to put the card on ('move' mode)
//   clearPlan        send the card back to the tray ('drop' mode)
//   occurrence       what to record about the finished occurrence, or null
//   pushClose        the ONE call to the source (a close), or nothing. There
//                    is no reopen here: the source is the winner, so a
//                    mismatch never writes an open status back to it, and
//                    `pushReopen` is false in every plan this can return.
//   nextShadowDone   the done flag the shadow should carry after this sync
//   clearReopenPending       the source confirmed the reopen (the item is open)
//   resetChildrenDoneLocal   an advance: the new occurrence's subtasks start
//                            unchecked here (upsertSource applies it)
/**
 * @param {{ prior: PlannerItem, sourceItem: { due?: string | null } | null | undefined, shadow: ShadowState | null | undefined, completeOnSource?: boolean, recurringAdvance?: string }} args
 */
function syncCompletionPlan({ prior, sourceItem, shadow, completeOnSource, recurringAdvance }) {
  const shadowDone = shadow ? !!shadow.done : false;
  /**
   * @type {{ advanced: boolean, resetDoneLocal: boolean, movePlan: { day: string, half: 'am' | 'pm' } | null, clearPlan: boolean,
   *   occurrence: { due: string | null, plannedDay: string | null, plannedHalf: 'am' | 'pm' | null } | null, lastCompletedDue: string | null,
   *   pushClose: boolean, pushReopen: boolean, nextShadowDone: boolean, clearReopenPending: boolean, resetChildrenDoneLocal: boolean }}
   */
  const base = {
    advanced: false, resetDoneLocal: false, movePlan: null, clearPlan: false,
    occurrence: null, lastCompletedDue: null,
    // `pushReopen` is permanently false and read by nobody since 0.14.3. It
    // is kept as part of the plan's shape so the invariant it now states is
    // asserted rather than assumed: a sync plan CANNOT carry a reopen,
    // because the source is the winner and only the person's own uncheck
    // (reopen_pending) ever reopens anything there.
    pushClose: false, pushReopen: false, nextShadowDone: shadowDone,
    clearReopenPending: prior.reopenPending === true,
    resetChildrenDoneLocal: false,
  };
  if (occurrenceAdvanced(prior, sourceItem, shadow)) {
    const mode = recurringAdvance === 'drop' ? 'drop' : 'move';
    // A plan on or after the new due was made for the NEXT occurrence and
    // stands in both modes; only a plan for a day before the new due belongs
    // to the occurrence that just finished.
    const plannedBefore = !!(prior.plannedDay && prior.plannedDay < sourceItem.due);
    return {
      ...base,
      advanced: true,
      resetDoneLocal: true,
      movePlan: mode === 'move' && plannedBefore ? { day: sourceItem.due, half: prior.plannedHalf || 'am' } : null,
      clearPlan: mode === 'drop' && plannedBefore,
      occurrence: {
        due: shadow.due,
        plannedDay: plannedBefore ? prior.plannedDay : null,
        plannedHalf: plannedBefore ? (prior.plannedHalf || null) : null,
      },
      lastCompletedDue: shadow.due,
      nextShadowDone: false,
      resetChildrenDoneLocal: true,
    };
  }
  // The caller only asks about items in the open set, so a pending reopen is
  // confirmed by the fetch itself: the source is open, nothing to push. The
  // same holds for a note whose status is done: the source reopened it (a
  // task closed and reopened there, or a subtask the parent's recurrence
  // brought back), so the local check goes with the status and nothing is
  // pushed in either direction; pushing the stale check would close it a
  // second time.
  const reopenedAtSource = prior.status === 'done';
  const sourceDone = (prior.reopenPending === true || reopenedAtSource) ? false : shadowDone;
  const wantDone = reopenedAtSource ? false : !!prior.doneLocal;
  // THE SOURCE IS THE WINNER (the ruling, 2026-09-17). A completion may
  // cross from here to the source; a REOPEN never crosses from a mismatch.
  // This item is IN the open set, so the source already says open: a shadow
  // still reading done is a stale baseline, and writing an open status back
  // to the source so it agrees with the note is exactly the flip that reset
  // published ClickUp tasks to `not started` (PM-12518, 2026-09-16). The one
  // reopen that ever reaches a source is the person's own uncheck, which
  // toggleDoneLocal marks with reopen_pending and the absent-item loop in
  // upsertSource sends.
  // The shadow is "what the source last agreed to", and this fetch just
  // returned the item in the OPEN set. So unless we are keeping a close we
  // already sent (wantDone, which is also the guard against closing a
  // recurring task twice), the shadow heals to open here. That healing is
  // what the removed reopen push used to achieve as a side effect of writing
  // to the source; now it happens in the shadow alone, where it belongs.
  return {
    ...base, resetDoneLocal: reopenedAtSource,
    nextShadowDone: wantDone ? sourceDone : false,
    pushClose: !!completeOnSource && wantDone && !sourceDone,
  };
}

// What unchecking a struck card means, given where the "done" came from.
//   local-only     done_local flips; nothing else is involved
//   push           the source closed it: reopen here now, tell the source
//   refuse-local   the source closed it and nothing may reach the source:
//                  say so, change nothing
/** @param {{ statusDone: boolean, completeOnSource: boolean, synced: boolean }} args @returns {'local-only' | 'push' | 'refuse-local'} */
function reopenDecision({ statusDone, completeOnSource, synced }) {
  if (!statusDone || !synced) return 'local-only';
  return completeOnSource ? 'push' : 'refuse-local';
}

/* ---- self-write suppression (0.14.3) ------------------------------------
 * Obsidian's metadataCache `changed` event says that a file changed and
 * never who changed it. A sync run writes the SOURCE's own truth into a
 * note (`status: done` from reconcile, the pulled fields from
 * updateItemFile), the event fires on that write, and the push check then
 * reads the plugin's own hand as a local edit and sends it back out. That
 * is the whole of PM-12518: reconcile wrote `status: done`, the push check
 * saw a note that looked unchecked against a shadow that said done, and
 * PUT the list's first open status to ClickUp 1.1 seconds later.
 *
 * So every sync-run write stamps its path, and the push check ignores an
 * event for a stamped path inside the window. It is deliberately NOT a
 * blanket mute: a card action (a check, a plan move) is the person acting
 * and stamps nothing, and toggleDoneLocal clears any stamp on its path, so
 * a check one tick after a sync write still pushes at once.
 *
 * The signal is the FILE's own mtime, not a clock window (0.15.1, Flint's
 * Q1). `processFrontMatter` and `vault.process` both resolve after the
 * adapter has reconciled the index, so the live `TFile.stat.mtime` right
 * after the await IS the mtime of the write that just landed. Record it; in
 * the handler, a file still carrying that exact mtime is one nobody else has
 * touched, and anything else is somebody's edit.
 *
 * A window had to guess how late the `changed` event might be, and the cache
 * indexes from a queue: a large startup index, an Obsidian Sync burst or an
 * iOS suspend can push the event past any window, while a hand edit typed
 * inside the window was deferred to the next sync for nothing. The mtime
 * answers both without a clock.
 *
 * It is not load-bearing either way. If an adapter ever updated the stat
 * after the write resolved, the stamp would simply read as "not ours" and
 * the push check would run, where the note and the shadow already agree
 * after every sync write and a reopen needs the explicit flag. The signal
 * saves work; the invariant is carried by the other two layers.
 */
/** @param {number | null | undefined} recordedMtime @param {number | null | undefined} liveMtime */
function syncWriteIsOwn(recordedMtime, liveMtime) {
  if (!Number.isFinite(recordedMtime) || !Number.isFinite(liveMtime)) return false;
  return recordedMtime === liveMtime;
}
// The stamp map is per note path and every sync write overwrites its own
// entry, so it is bounded by the notes one sync touches. The cap is belt on
// top of braces for a vault that renames notes out from under it: oldest
// insertion first, which Map iteration gives for free.
const SYNC_WRITE_MAX_PATHS = 500;

// Newest last, oldest dropped past the cap.
const OCCURRENCE_CAP = 30;
/** @template T @param {T[] | null | undefined} list @param {T} occurrence @param {number} [cap] @returns {T[]} */
function appendOccurrence(list, occurrence, cap) {
  const max = Number.isFinite(cap) && cap > 0 ? cap : OCCURRENCE_CAP;
  const out = (Array.isArray(list) ? list : []).concat([occurrence]);
  return out.length > max ? out.slice(out.length - max) : out;
}

// Finished occurrences as READ-ONLY board entries: one per recorded occurrence
// that had a plan, on the day and half it was planned, struck. An occurrence
// without a plan is history only and renders nothing. The tray never shows
// these; the board renders them through renderCard with `ghost` set, which
// disables the check, the drag and the menu. `path` is made distinct so lane
// sequencing never confuses a ghost with its live card; `notePath` opens it.
/** @param {PlannerItem[] | null | undefined} items */
function ghostItemsFor(items) {
  /** @type {BoardItem[]} */
  const out = [];
  for (const it of items || []) {
    (it.occurrences || []).forEach((occ, i) => {
      if (!occ.plannedDay || !occ.plannedHalf) return;
      out.push({
        ...it,
        ghost: true,
        path: `${it.path}#occurrence-${i}`,
        notePath: it.path,
        due: occ.due || it.due,
        plannedDay: occ.plannedDay,
        plannedHalf: occ.plannedHalf,
        plannedOrder: 0,
        doneLocal: true,
        status: 'done',
        reopenPending: false,
        weeklyGoal: false,
        occurrences: [],
      });
    });
  }
  return out;
}

// Shadows are the memory of "what the source last agreed to" AND of "did we
// already close or reopen this there". They now survive reconcile (a task
// that left the open set keeps its shadow with done: true), so they are
// pruned by two rules instead: no note carries the id any more, or the done
// shadow is older than `maxDoneAgeMs`. Returns the keys to drop.
const DONE_SHADOW_MAX_AGE_MS = 90 * 86400000;
/**
 * @param {Record<string, ShadowState | null | undefined> | null | undefined} shadowMap
 * @param {string} source
 * @param {Set<string>} existingIds
 * @param {Set<string>} openIds
 * @param {number} nowMs
 * @param {number} [maxDoneAgeMs]
 * @returns {string[]}
 */
function pruneShadows(shadowMap, source, existingIds, openIds, nowMs, maxDoneAgeMs) {
  const maxAge = Number.isFinite(maxDoneAgeMs) ? /** @type {number} */ (maxDoneAgeMs) : DONE_SHADOW_MAX_AGE_MS;
  /** @type {string[]} */
  const drop = [];
  const prefix = `${source}:`;
  for (const key of Object.keys(shadowMap || {})) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length);
    /** @type {ShadowState} */
    const sh = shadowMap[key] || {};
    if (!existingIds.has(id) && !openIds.has(id)) { drop.push(key); continue; }
    if (sh.done === true && Number.isFinite(sh.doneAt) && nowMs - sh.doneAt > maxAge) drop.push(key);
  }
  return drop;
}

export {
  occurrenceAdvanced, syncCompletionPlan, reopenDecision, syncWriteIsOwn, SYNC_WRITE_MAX_PATHS, OCCURRENCE_CAP,
  appendOccurrence, ghostItemsFor, DONE_SHADOW_MAX_AGE_MS, pruneShadows,
};
