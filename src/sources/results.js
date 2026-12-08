/* ICOR Planner: Connector results and the three-way merge for two-way fields. */
import { trimmed } from './registry.js';

/* ========================================================================== *
 * Connector results (cockpit contract: never throw upward)
 * ========================================================================== */

// `hint` (optional) is the second line a failure may carry: what to DO about
// it, when the classifier knows. `warning` (optional) rides a HEALTHY result
// whose data is complete but deserves one line on the board.
function degraded(source, reason, message, hint, docUrl) {
  const out = { ok: false, source, reason, message, items: [] };
  if (hint) out.hint = hint;
  if (docUrl) out.docUrl = docUrl;
  return out;
}
// `complete` is the third state a HEALTHY result needs. A page walk that
// stopped at its own cap, and a mailbox read that took only the newest N of a
// larger flagged set, both return real items and no error, and the open set
// they return is still a WINDOW rather than the whole truth. Reconcile reads
// this flag: absence from an incomplete set proves nothing, so nothing is
// marked done from it. It is deliberately NOT `degraded`, because a degraded
// source skips the upsert altogether and would freeze a member's board for
// good the moment their account passed the ceiling.
function okResult(source, items, warning, complete = true) {
  const out = { ok: true, source, items };
  if (warning) out.warning = warning;
  if (complete === false) out.complete = false;
  return out;
}

// The line an incomplete walk shows on the board. It reports what WAS read,
// never a guess at what was missed: the cap is the exact point at which the
// connector stopped counting, so the remainder is unknown, not estimable.
function truncatedWarning(read) {
  const n = Number(read) || 0;
  return `sync incomplete, stopped after ${n} item${n === 1 ? '' : 's'} with more still open, so nothing was marked done.`;
}

/* ========================================================================== *
 * Three-way merge for two-way fields (due, priority, description).
 * shadow = the value both sides agreed on at the last sync. Per field:
 *   local changed, source unchanged -> PUSH local (keep local in the note)
 *   source changed (local too or not) -> PULL source (source wins conflicts)
 *   neither changed -> nothing
 * No shadow yet (first sync of an item) -> pull everything, seed the shadow.
 * ========================================================================== */

// The SHARED fields: the ones that round-trip. Everything else on a note is
// either source-owned and pulled (url, tags, source_status, list_id,
// parent_id, recurring) or plan-owned and never sent anywhere
// (PLAN_OWNED_ITEM_FIELDS). This split is what keeps the sync boring and
// reliable, and the Planner keeps it. `title` joined the set in 0.15.0 on
// the rule. Subtasks, comments and time tracking stay local.
const TWO_WAY_FIELDS = ['title', 'due', 'priority', 'description'];

// A title is the one shared field a source cannot be handed empty: a blank
// `title:` in a note is a hand-edit accident, and pushing it would wipe the
// task's name at the source. An empty local title keeps the source's.
function pushableTitle(value) {
  const t = trimmed(value);
  return t ? t : null;
}

// `fields` (1.7.0): the shared fields this source takes (sharedFieldsOf);
// all of TWO_WAY_FIELDS when absent. A field outside it is the vault's own:
// the note's value stays and becomes the baseline, nothing is pushed.
function threeWayMerge(sourceVals, localVals, shadow, pushEnabled, fields) {
  const shared = Array.isArray(fields) ? fields : TWO_WAY_FIELDS;
  const pushes = {};
  const finals = {};
  const nextShadow = {};
  // The member's own words that the source is about to replace. The source
  // still wins the note (it is a mirror), but a description the member
  // changed is never dropped: the caller keeps it in a note beside the task.
  const kept = {};
  for (const f of TWO_WAY_FIELDS) {
    const src = sourceVals[f] == null || sourceVals[f] === '' ? (f === 'priority' ? 5 : null) : sourceVals[f];
    const loc = localVals[f] == null || localVals[f] === '' ? (f === 'priority' ? 5 : null) : localVals[f];
    if (!shared.includes(f)) { finals[f] = loc; nextShadow[f] = loc; continue; }
    // No baseline for this field: either no shadow at all, or a shadow
    // written before the field joined the shared set (every install carries
    // one of those for `title` after 0.15.0). Without a baseline there is no
    // way to tell a local edit from a value that was always there, so the
    // source seeds it. Getting this wrong would push every task's title back
    // to its source on the first sync after the upgrade.
    if (!shadow || !(f in shadow)) { finals[f] = src; nextShadow[f] = src; continue; }
    const base = shadow[f] == null || shadow[f] === '' ? (f === 'priority' ? 5 : null) : shadow[f];
    const srcChanged = src !== base;
    const locChanged = loc !== base;
    if (locChanged && !srcChanged && pushEnabled) {
      pushes[f] = loc; finals[f] = loc; nextShadow[f] = loc;
    } else if (srcChanged) {
      finals[f] = src; nextShadow[f] = src;      // source wins (incl. conflicts)
      if (f === 'description' && locChanged && loc && loc !== src) kept[f] = loc;
    } else {
      finals[f] = loc; nextShadow[f] = base;      // unchanged, or local kept unpushed
    }
  }
  return { pushes, finals, nextShadow, kept };
}

/* The note a member's replaced words go to: beside the task, named after it
 * and the day, never overwriting another file. type planner-kept, so
 * collectItems (planner-item only) never treats it as a task. Pure. */
function keptNoteName(basename, dayIso, taken) {
  const stem = `${basename} (your words, ${dayIso})`;
  let name = `${stem}.md`;
  for (let i = 2; taken(name); i++) name = `${stem} ${i}.md`;
  return name;
}

function keptNoteText(fromBasename, keptAtIso, words) {
  const safe = String(fromBasename).replace(/"/g, "'");
  return [
    '---',
    'type: planner-kept',
    `kept_from: "[[${safe}]]"`,
    `kept_at: ${keptAtIso}`,
    '---',
    '',
    String(words).trim(),
    '',
  ].join('\n');
}

export {
  degraded, okResult, truncatedWarning, TWO_WAY_FIELDS, pushableTitle, threeWayMerge, keptNoteName, keptNoteText,
};
