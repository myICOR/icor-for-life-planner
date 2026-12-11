/* ICOR Planner: Connector results and the three-way merge for two-way fields. */
import { trimmed } from './registry.js';

/* ---- the shapes every connector shares (2.0.4: JSDoc types, which the typed lint reads) ---- */
/**
 * @typedef {object} SourceItem The normalized item a task connector emits: one open task (or starred or flagged
 *   mail) at its source, before it becomes a note. Every connector returns this shape and the sync reads nothing else.
 * @property {string} source the connector id ('todoist', 'clickup', 'asana', 'email', 'outlook')
 * @property {string} id the source's own id (an IMAP UID for email)
 * @property {string} title
 * @property {string} description
 * @property {string | null} due a day, YYYY-MM-DD
 * @property {number} priority the planner's rank, 1 (highest) .. 5 (none)
 * @property {string | null} url
 * @property {string[]} tags
 * @property {string | null} status the source's own status word, when it has one
 * @property {string | null} [listId] the ClickUp list, the Outlook folder
 * @property {boolean | null} recurring null: the source cannot say
 * @property {string | null} dueString
 * @property {string | null} [parentId]
 * @property {string | null} [projectId] the source's project (or list) it is in
 * @property {string | null} [projectName]
 * @property {string | null} [projectUrl] where that project opens in the app (ClickUp)
 * @property {string} [waitingFor] who a delegated task waits for
 * @property {boolean} [viaCreator] found by the creator query (ClickUp), not the assignee one
 * @property {string} [scope] a narrower question than the result's own (ClickUp's creator window)
 * @property {string | null} [messageId] the mail's Message-ID (email)
 */
/**
 * @typedef {object} SourceItemRef What a write to the source reads off a task: its id at the source, the list it is
 *   in (ClickUp) and its tags (Todoist's labels).
 * @property {string} id
 * @property {string | null} [listId]
 * @property {string[]} [tags]
 */
/**
 * @template [T=SourceItem]
 * @typedef {object} ConnectorResult What a fetch returns, never thrown: ok with the items (complete unless it says
 *   false), or degraded with the reason and a plain-words message. Connectors add what their sync needs beside it.
 * @property {boolean} ok
 * @property {string} source
 * @property {T[]} items
 * @property {string} [reason] 'no-token' | 'misconfigured' | 'unreachable' | 'unsupported' | a classifier's reason
 * @property {string} [message]
 * @property {string | null} [hint] what to do about a failure
 * @property {string | null} [docUrl]
 * @property {string} [warning] one line a healthy result carries
 * @property {false} [complete] the open set is a window, not the whole truth
 * @property {string[]} [openOutside] ids still open at the source that are not yours (Todoist, ClickUp, Asana)
 * @property {string} [todoistUserId]
 * @property {Record<string, string>} [projectNames] Todoist's project names by id
 * @property {string} [scope] the question the fetch asked (ClickUp, Asana)
 * @property {string} [uidValidity] the mailbox generation the UIDs belong to (email)
 * @property {Record<string, import('./ics.js').CalendarFeedStatus>} [perFeed] the calendar's per-feed status
 * @property {Record<string, import('./ics.js').CalendarDef[]>} [byFeed] the calendar's defs per feed
 * @property {import('./ics.js').CalendarFeed[]} [feeds] the calendar feeds fetched
 */
/**
 * @typedef {object} HttpRequest One request, the shape Obsidian's requestUrl takes.
 * @property {string} url
 * @property {string} [method]
 * @property {boolean} [throw]
 * @property {Record<string, string>} [headers]
 * @property {string} [body]
 * @property {string} [contentType]
 */
/**
 * @typedef {object} HttpResponse What requestUrl answers (or a test's script): the body as text, and as JSON when it
 *   is JSON. The JSON is read with the shape each API documents, cast where it is read.
 * @property {number} status
 * @property {unknown} json
 * @property {string} text
 * @property {Record<string, string>} headers
 */
/** @typedef {(req: HttpRequest) => Promise<HttpResponse>} RequestFn */
/**
 * @typedef {object} SourceDeps The injectable runtime every network path takes, so a test can script the wire; the
 *   real thing runs when nothing is handed in.
 * @property {RequestFn} [requestUrl]
 * @property {(ms: number) => Promise<void>} [sleep]
 * @property {() => number} [now]
 * @property {Crypto} [crypto]
 * @property {() => boolean} [cancelled] stops the device code poll
 * @property {string[]} [visibleWeekStarts] the weeks the board shows (the Outlook calendar's window)
 * @property {typeof import('node:tls')} [tls]
 * @property {typeof import('node:net')} [net]
 * @property {{ uidvalidity?: string | null }} [shadow] the item's shadow (the email probe reads its generation)
 */
/** @typedef {'title' | 'due' | 'priority' | 'description'} TwoWayField */
/** @typedef {string | number | null} TwoWayValue */
/** @typedef {Partial<Record<TwoWayField, TwoWayValue>>} TwoWayValues the shared fields of one side, by name */
/**
 * @typedef {object} FieldPushes The shared fields a push sends, each only when it changed here.
 * @property {string | null} [title]
 * @property {string | null} [due]
 * @property {number | null} [priority]
 * @property {string | null} [description]
 */

/* ========================================================================== *
 * Connector results (cockpit contract: never throw upward)
 * ========================================================================== */

// `hint` (optional) is the second line a failure may carry: what to DO about
// it, when the classifier knows. `warning` (optional) rides a HEALTHY result
// whose data is complete but deserves one line on the board.
/**
 * @param {string} source
 * @param {string} reason
 * @param {string} message
 * @param {string | null} [hint]
 * @param {string | null} [docUrl]
 * @returns {ConnectorResult<never>}
 */
function degraded(source, reason, message, hint, docUrl) {
  /** @type {ConnectorResult<never>} */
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
/**
 * @template T
 * @param {string} source
 * @param {T[]} items
 * @param {string | null} [warning]
 * @param {boolean} [complete]
 * @returns {ConnectorResult<T>}
 */
function okResult(source, items, warning, complete = true) {
  /** @type {ConnectorResult<T>} */
  const out = { ok: true, source, items };
  if (warning) out.warning = warning;
  if (complete === false) out.complete = false;
  return out;
}

// The line an incomplete walk shows on the board. It reports what WAS read,
// never a guess at what was missed: the cap is the exact point at which the
// connector stopped counting, so the remainder is unknown, not estimable.
/** @param {number} read */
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
/** @type {TwoWayField[]} */
const TWO_WAY_FIELDS = ['title', 'due', 'priority', 'description'];

/* 2.0.8 (Tom, 11 Dec 2026: Todoist gets just the name): a task's description
 * as a source app shows it. An object made in the description is a link in
 * the vault (`Order roof felt ![[Order roof felt]]`, `Call [[Priya Raman]]`);
 * Todoist, ClickUp and Asana get its name only (`Order roof felt`, `Call
 * Priya Raman`) and no block ids (`^mgneu9`). Markdown links [text](url) stay:
 * the apps read them. Pure. */
/** @param {string} target @param {string | undefined} shown */
function linkName(target, shown) {
  if (shown && shown.trim()) return shown.trim();
  const [path = '', ...part] = String(target).split(/[#^]/);
  const name = path.trim().slice(path.trim().lastIndexOf('/') + 1).replace(/\.md$/i, '');
  // a link inside the same note ([[#Prices]]): its heading's words
  return name || part.join(' ').trim();
}
/** @param {string} line */
function plainLine(line) {
  // block ids first: at a line's end, or a line of its own
  line = line.replace(/[ \t]+\^[A-Za-z0-9-]+[ \t]*$/, '');
  if (/^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/.test(line)) return '';
  // a line that became an object: its words, then the object's embed; the
  // words already say it, so the embed goes when its name is those words
  const titled = /^(.*\S)[ \t]+!\[\[([^\]|]+)(?:\|([^\]]*))?\]\][ \t]*$/.exec(line);
  if (titled) {
    const name = linkName(titled[2], titled[3]);
    const words = titled[1];
    if (words.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[.\][ \t]+)?/, '').trim().toLowerCase() === name.toLowerCase()) line = words;
  }
  // links become names, never inside a code span (`[[x]]` stays as written)
  return line.split(/(`[^`]*`)/).map((part, i) => (i % 2 ? part : part.replace(/!?\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g, (/** @type {string} */ _m, /** @type {string} */ t, /** @type {string | undefined} */ a) => linkName(t, a)))).join('');
}
/** @param {string | null | undefined} text @returns {string | null | undefined} */
function plainDescription(text) {
  if (text == null || text === '') return text;
  // trimmed at its end, as the sync reads a source's description
  return String(text).split('\n').map(plainLine).join('\n').replace(/\s+$/, '');
}
/* The description back from the source, with the vault's links kept: a line
 * the source left as it was (its plain words match a line of the vault's
 * description) is the vault's own line again, links and block id included; a
 * line edited at the source comes in as the source wrote it. Pure. */
/** @param {string | null | undefined} fromSource @param {string | null | undefined} local */
function relinkDescription(fromSource, local) {
  if (fromSource == null || fromSource === '' || local == null || local === '') return fromSource;
  /** @type {Map<string, string[]>} */
  const byPlain = new Map();
  for (const ln of String(local).split('\n')) {
    const k = plainLine(ln).replace(/\s+$/, '');
    if (!byPlain.has(k)) byPlain.set(k, []);
    /** @type {string[]} */ (byPlain.get(k)).push(ln);
  }
  return String(fromSource).split('\n').map((ln) => {
    // a space an app adds at a line's end changes nothing
    const own = byPlain.get(ln.replace(/\s+$/, ''));
    return own && own.length ? /** @type {string} */ (own.shift()) : ln;
  }).join('\n');
}
/** The value a source app is sent and compared with: the plain description.
 * @param {string} field @param {unknown} value */
function forSource(field, value) {
  if (field !== 'description') return value;
  const plain = plainDescription(/** @type {string | null | undefined} */ (value));
  // nothing left (only same-note links or block ids): no description, as an empty one reads
  return plain === '' ? null : plain;
}

// A title is the one shared field a source cannot be handed empty: a blank
// `title:` in a note is a hand-edit accident, and pushing it would wipe the
// task's name at the source. An empty local title keeps the source's.
/** @param {string | null | undefined} value */
function pushableTitle(value) {
  const t = trimmed(value);
  return t ? t : null;
}

// `fields` (1.7.0): the shared fields this source takes (sharedFieldsOf);
// all of TWO_WAY_FIELDS when absent. A field outside it is the vault's own:
// the note's value stays and becomes the baseline, nothing is pushed.
/**
 * @param {TwoWayValues} sourceVals
 * @param {TwoWayValues} localVals
 * @param {TwoWayValues | null | undefined} shadow
 * @param {boolean} pushEnabled
 * @param {readonly string[]} [fields]
 */
function threeWayMerge(sourceVals, localVals, shadow, pushEnabled, fields) {
  const shared = Array.isArray(fields) ? fields : TWO_WAY_FIELDS;
  /** @type {TwoWayValues} */
  const pushes = {};
  /** @type {TwoWayValues} */
  const finals = {};
  /** @type {TwoWayValues} */
  const nextShadow = {};
  // The member's own words that the source is about to replace. The source
  // still wins the note (it is a mirror), but a description the member
  // changed is never dropped: the caller keeps it in a note beside the task.
  /** @type {TwoWayValues} */
  const kept = {};
  for (const f of TWO_WAY_FIELDS) {
    const src = sourceVals[f] == null || sourceVals[f] === '' ? (f === 'priority' ? 5 : null) : sourceVals[f];
    // 2.0.8: the vault's own value (a description with its links), and that
    // value as the source sees it (forSource): compared and pushed plain
    const own = localVals[f] == null || localVals[f] === '' ? (f === 'priority' ? 5 : null) : localVals[f];
    const loc = forSource(f, own);
    if (!shared.includes(f)) { finals[f] = own; nextShadow[f] = own; continue; }
    // No baseline for this field: either no shadow at all, or a shadow
    // written before the field joined the shared set (every install carries
    // one of those for `title` after 0.15.0). Without a baseline there is no
    // way to tell a local edit from a value that was always there, so the
    // source seeds it. Getting this wrong would push every task's title back
    // to its source on the first sync after the upgrade.
    if (!shadow || !(f in shadow)) {
      // 2.0.8: a description the source holds as the vault's words without
      // their links keeps its links
      finals[f] = f === 'description' ? relinkDescription(/** @type {string | null} */ (src), /** @type {string | null} */ (own)) : src; nextShadow[f] = src; continue;
    }
    const base = shadow[f] == null || shadow[f] === '' ? (f === 'priority' ? 5 : null) : shadow[f];
    const srcChanged = src !== base;
    const locChanged = loc !== base;
    if (locChanged && !srcChanged && pushEnabled) {
      pushes[f] = loc; finals[f] = own; nextShadow[f] = loc;
    } else if (srcChanged) {
      // source wins (incl. conflicts); 2.0.8: lines it left as they were keep the vault's links
      finals[f] = f === 'description' ? relinkDescription(/** @type {string | null} */ (src), /** @type {string | null} */ (own)) : src;
      nextShadow[f] = src;
      if (f === 'description' && locChanged && loc && loc !== src) kept[f] = own;
    } else {
      finals[f] = own; nextShadow[f] = base;      // unchanged, or local kept unpushed
    }
  }
  return { pushes, finals, nextShadow, kept };
}

/* The note a member's replaced words go to: beside the task, named after it
 * and the day, never overwriting another file. type planner-kept, so
 * collectItems (planner-item only) never treats it as a task. Pure. */
/**
 * @param {string} basename
 * @param {string} dayIso
 * @param {(name: string) => boolean} taken
 */
function keptNoteName(basename, dayIso, taken) {
  const stem = `${basename} (your words, ${dayIso})`;
  let name = `${stem}.md`;
  for (let i = 2; taken(name); i++) name = `${stem} ${i}.md`;
  return name;
}

/**
 * @param {string} fromBasename
 * @param {string} keptAtIso
 * @param {string} words
 */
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
  degraded, okResult, truncatedWarning, TWO_WAY_FIELDS, pushableTitle, threeWayMerge, plainDescription, relinkDescription, forSource, keptNoteName, keptNoteText,
};
