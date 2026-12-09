/* ICOR Planner: The connector registry: every source and what the Planner knows about it. */
import { feedUrl } from '../core/secrets.js';
import { TWO_WAY_FIELDS } from './results.js';
import { todoistFetchOpen } from './todoist.js';
import { clickupFetchOpen } from './clickup.js';
import {
  todoistProbeGone, todoistSetClosed, todoistPushFields, todoistSetLabels, clickupSetTag, clickupSetClosed,
  clickupProbeGone, clickupPushFields,
} from './source-writes.js';
import { asanaFetchOpen, asanaSetClosed, asanaPushFields, asanaProbeGone } from './asana.js';
import {
  outlookSignedIn, outlookFetchOpen, outlookSetClosed, outlookProbeGone, outlookCalendarFetchFeed,
} from './outlook.js';
import { imapTransportOptions, emailFetchStarred, imapSetStarredRaw, emailProbeGone } from './imap.js';
import { calendarFeeds, enabledCalendarFeeds, calendarFeedConfigured, calendarFetchFeed } from './ics.js';
import { SPEEDY_LABEL, tagsWithSpeedy } from '../views/today.js';

// Connector registry. One object per source, and EVERYTHING the rest of the
// plugin knows about a source is derived from it: the presentation (label,
// folder, svg), whether a credential is present (`configured`), how its open
// set is fetched (`fetchOpen`), whether a completion can cross to it
// (`setClosed`), whether note edits can flow back (`pushFields`), and which
// platforms it runs on. Adding a source is adding one entry here plus a
// settings section; no list elsewhere needs to learn about it.
//
// `kind`: 'local' (nothing to fetch, nothing to write), 'task' (fetched into
// per-item notes, reconciled, writable), 'calendar' (fetched into the one
// cache note, always read-only).
//
// The svg paths are the verified single-path monochrome marks from the cockpit
// (SourceMark.tsx, fetched from simple-icons 2026-06-02).
/** @param {string | number | boolean | null | undefined} v */
const trimmed = (v) => String(v == null ? '' : v).trim();
/**
 * @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings
 * @typedef {import('./results.js').SourceItem} SourceItem
 * @typedef {import('./results.js').SourceItemRef} SourceItemRef
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('./results.js').FieldPushes} FieldPushes
 * @typedef {import('./results.js').TwoWayField} TwoWayField
 * @typedef {import('./ics.js').CalendarFeed} CalendarFeed
 * @typedef {import('./ics.js').CalendarDef} CalendarDef
 */
/**
 * @typedef {object} Connector One source and everything the Planner knows about it.
 * @property {string} id
 * @property {string} label
 * @property {string | null} folder the folder its item notes live in; null for a calendar (one cache note)
 * @property {'local' | 'task' | 'calendar'} kind
 * @property {string} svg the mark, one path
 * @property {(s: PlannerSettings) => boolean} configured is its credential present
 * @property {((s: PlannerSettings, deps?: SourceDeps) => Promise<import('./results.js').ConnectorResult>) | null} fetchOpen
 * @property {((s: PlannerSettings, item: SourceItemRef, closed: boolean, deps?: SourceDeps) => Promise<void>) | null} setClosed
 * @property {((s: PlannerSettings, item: SourceItemRef, pushes: FieldPushes, deps?: SourceDeps) => Promise<void>) | null} pushFields
 * @property {(s: PlannerSettings, item: SourceItemRef, on: boolean, deps?: SourceDeps) => Promise<void>} [setSpeedy]
 * @property {((s: PlannerSettings, item: SourceItemRef, deps?: SourceDeps) => Promise<boolean | 'open' | null>) | null} [probeGone]
 *   true: gone at the source; false: still there; 'open': there and open, only out of the query; null: cannot tell
 * @property {(closed: boolean) => string} [doneNotice]
 * @property {TwoWayField[]} [sharedFields] the shared fields it keeps; all of them when absent
 * @property {Array<'desktop' | 'mobile'>} platforms
 * @property {string} [feedKind] the kind of calendar feed it owns
 * @property {(s: PlannerSettings) => CalendarFeed[]} [feeds]
 * @property {(feed: CalendarFeed, s?: PlannerSettings) => boolean} [ready]
 * @property {(feed: CalendarFeed, s: PlannerSettings, deps?: SourceDeps) => Promise<import('./results.js').ConnectorResult<CalendarDef>>} [fetchFeed]
 */
/** @type {Record<string, Connector>} */
const CONNECTORS = {
  // 2026-08-30: manual items. No connector, no credential, no write-back target.
  // It is a first-class source so the board, the tray, the drag logic and the
  // card menu treat a hand-written task exactly like a synced one; everything
  // that would reach outward is gated on SYNCED_SOURCES, never on a negation
  // of 'manual', so a future local source inherits the same protection.
  manual: {
    // Shown as "My tasks" since 0.20.0: the planner works on its own, and
    // the tasks you add here are simply your tasks. The id, the folder and
    // `source: manual` in the notes stay, so nothing migrates.
    id: 'manual', label: 'My tasks', folder: 'Manual', kind: 'local',
    // A pencil, not a brand mark: the meta row's job is to say where this came
    // from, and "you wrote it" is the answer.
    svg: 'M2 22l1.5-5.5L14.9 5.1l4 4L7.5 20.5 2 22zM16.3 3.7l1.4-1.4a1.9 1.9 0 0 1 2.7 0l1.3 1.3a1.9 1.9 0 0 1 0 2.7l-1.4 1.4-4-4z',
    // Always configured: there is nothing to configure.
    configured: () => true,
    fetchOpen: null, setClosed: null, pushFields: null, probeGone: null,
    platforms: ['desktop', 'mobile'],
  },
  todoist: {
    id: 'todoist', label: 'Todoist', folder: 'Todoist', kind: 'task',
    configured: (s) => !!trimmed(s.todoistToken),
    fetchOpen: (s, deps) => todoistFetchOpen(s, deps),
    setClosed: (s, item, closed) => todoistSetClosed(trimmed(s.todoistToken), item.id, closed),
    pushFields: (s, item, pushes) => todoistPushFields(trimmed(s.todoistToken), item.id, pushes),
    // 1.4.0: the "speedy" label, the kind of the task at the source.
    setSpeedy: (s, item, on, deps) => todoistSetLabels(trimmed(s.todoistToken), item.id, tagsWithSpeedy(item.tags, on), deps),
    probeGone: (s, item, deps) => todoistProbeGone(trimmed(s.todoistToken), item.id, deps),
    doneNotice: (closed) => (closed ? 'Planner: closed in Todoist.' : 'Planner: reopened in Todoist.'),
    platforms: ['desktop', 'mobile'],
    svg: 'M21 0H3C1.35 0 0 1.35 0 3v3.858s3.854 2.24 4.098 2.38c.31.18.694.177 1.004 0 .26-.147 8.02-4.608 8.136-4.675.279-.161.58-.107.748-.01.164.097.606.348.84.48.232.134.221.502.013.622l-9.712 5.59c-.346.2-.69.204-1.048.002C3.478 10.907.998 9.463 0 8.882v2.02l4.098 2.38c.31.18.694.177 1.004 0 .26-.147 8.02-4.609 8.136-4.676.279-.16.58-.106.748-.008.164.096.606.347.84.48.232.133.221.5.013.62-.208.121-9.288 5.346-9.712 5.59-.346.2-.69.205-1.048.002C3.478 14.951.998 13.506 0 12.926v2.02l4.098 2.38c.31.18.694.177 1.004 0 .26-.147 8.02-4.609 8.136-4.676.279-.16.58-.106.748-.009.164.097.606.348.84.48.232.133.221.502.013.622l-9.712 5.59c-.346.199-.69.204-1.048.001C3.478 18.994.998 17.55 0 16.97V21c0 1.65 1.35 3 3 3h18c1.65 0 3-1.35 3-3V3c0-1.65-1.35-3-3-3z',
  },
  clickup: {
    id: 'clickup', label: 'ClickUp', folder: 'ClickUp', kind: 'task',
    configured: (s) => !!trimmed(s.clickupToken),
    fetchOpen: (s, deps) => clickupFetchOpen(s, deps),
    setClosed: (s, item, closed) => clickupSetClosed(trimmed(s.clickupToken), item.id, item.listId, closed),
    pushFields: (s, item, pushes) => clickupPushFields(trimmed(s.clickupToken), item.id, pushes),
    setSpeedy: (s, item, on, deps) => clickupSetTag(trimmed(s.clickupToken), item.id, SPEEDY_LABEL, on, deps),
    probeGone: (s, item, deps) => clickupProbeGone(trimmed(s.clickupToken), item.id, deps),
    doneNotice: (closed) => (closed ? 'Planner: closed in ClickUp.' : 'Planner: reopened in ClickUp.'),
    platforms: ['desktop', 'mobile'],
    svg: 'M2 18.439l3.69-2.828c1.961 2.56 4.044 3.739 6.363 3.739 2.307 0 4.33-1.166 6.203-3.704L22 18.405C19.298 22.065 15.941 24 12.053 24 8.178 24 4.788 22.078 2 18.439zM12.04 6.15l-6.568 5.66-3.036-3.52L12.055 0l9.543 8.296-3.05 3.509z',
  },
  // Asana (1.7.0): the open tasks assigned to me in one workspace, through a
  // personal access token. Complete on source sends `completed`, Push edits
  // sends the name, the notes and the due day. Asana keeps no priority, so
  // `sharedFields` leaves it out: a priority set here stays here, and a sync
  // never resets it. No setSpeedy: an Asana tag is a workspace object, and the
  // Planner creates nothing in a workspace; a tag named "speedy" set in Asana
  // still makes the task a Speedy here.
  asana: {
    id: 'asana', label: 'Asana', folder: 'Asana', kind: 'task',
    configured: (s) => !!trimmed(s.asanaToken),
    fetchOpen: (s, deps) => asanaFetchOpen(s, deps),
    setClosed: (s, item, closed, deps) => asanaSetClosed(trimmed(s.asanaToken), item.id, closed, deps),
    pushFields: (s, item, pushes, deps) => asanaPushFields(trimmed(s.asanaToken), item.id, pushes, deps),
    sharedFields: ['title', 'due', 'description'],
    probeGone: (s, item, deps) => asanaProbeGone(trimmed(s.asanaToken), item.id, deps),
    doneNotice: (closed) => (closed ? 'Planner: completed in Asana.' : 'Planner: reopened in Asana.'),
    platforms: ['desktop', 'mobile'],
    // Three dots, drawn here as three circles (Asana's mark is three dots).
    svg: 'M6.78 6.13a5.22 5.22 0 1 0 10.44 0a5.22 5.22 0 1 0-10.44 0zM0 17.87a5.22 5.22 0 1 0 10.44 0a5.22 5.22 0 1 0-10.44 0zM13.56 17.87a5.22 5.22 0 1 0 10.44 0a5.22 5.22 0 1 0-10.44 0z',
  },
  email: {
    id: 'email', label: 'Email', folder: 'Email', kind: 'task',
    configured: (s) => !!(trimmed(s.imapHost) && trimmed(s.imapUser) && trimmed(s.imapPassword)),
    fetchOpen: (s, deps) => emailFetchStarred(s, deps),
    // The star flag is the one write the mailbox ever sees; closing = unstar.
    setClosed: async (s, item, closed, deps) => {
      try {
        await imapSetStarredRaw(imapTransportOptions(s), trimmed(s.imapUser), trimmed(s.imapPassword), item.id, !closed, deps);
      } catch (e) {
        const err = /** @type {Error | null | undefined} */ (e);
        if (/tls unavailable/i.test((err && err.message) || '')) {
          throw new Error('the email star can only be written from the desktop app');
        }
        throw e;
      }
    },
    // Email takes the star flag only, never field writes.
    pushFields: null,
    probeGone: (s, item, deps) => emailProbeGone(s, item, deps),
    doneNotice: (closed) => (closed ? 'Planner: unstarred the email.' : 'Planner: starred the email again.'),
    // IMAP needs a raw TLS socket, which the mobile app does not have.
    platforms: ['desktop'],
    // Lucide-style mail outline drawn as a filled-stroke substitute is wrong for a
    // fill-rendered mark, so email uses a simple filled envelope path instead.
    svg: 'M1.5 4.5h21a1.5 1.5 0 0 1 1.5 1.5v12a1.5 1.5 0 0 1-1.5 1.5h-21A1.5 1.5 0 0 1 0 18V6a1.5 1.5 0 0 1 1.5-1.5zm10.5 8.25L2.25 6.375v11.25h19.5V6.375L12 12.75zM3.375 6l8.625 5.625L20.625 6H3.375z',
  },
  // Outlook (2026-09-06): flagged mail through Microsoft Graph, signed in
  // with the member's OWN Entra app registration (the client id is theirs,
  // the tokens are theirs, nothing passes through myICOR). The one write is
  // the flag status of a message, behind Complete on source, and it needs
  // the Mail.ReadWrite permission the sign-in asks for only once that
  // toggle is on. Runs on desktop and mobile: every call is requestUrl and
  // the redirect is the obsidian:// protocol handler, one path for both.
  outlook: {
    id: 'outlook', label: 'Outlook', folder: 'Outlook', kind: 'task',
    configured: (s) => outlookSignedIn(s),
    fetchOpen: (s, deps) => outlookFetchOpen(s, deps),
    setClosed: (s, item, closed, deps) => outlookSetClosed(s, item, closed, deps),
    // The flag is the one thing the mailbox takes; never field writes.
    pushFields: null,
    probeGone: (s, item, deps) => outlookProbeGone(s, item, deps),
    doneNotice: (closed) => (closed ? 'Planner: marked the email complete in Outlook.' : 'Planner: flagged the email again in Outlook.'),
    platforms: ['desktop', 'mobile'],
    // A flag, not a brand mark: a card from here IS a flagged email, and the
    // Microsoft marks are not in the icon set this file draws from.
    svg: 'M4 2h2v20H4V2zm3 1h12.5l-3.4 4.75L19.5 12.5H7V3z',
  },
  calendar: {
    id: 'calendar', label: 'Calendar', folder: null, kind: 'calendar', // no per-event notes; one cache file
    // A calendar connector carries FEEDS, not one credential: feeds(settings)
    // lists the feeds of its kind in settings order, ready(feed, settings)
    // says whether one of them can be fetched (an address here, a sign-in
    // for the Graph one), and fetchFeed(feed, settings, deps) fetches it.
    // calendarFetchAll walks every connector of kind 'calendar'; the feed's
    // `kind` names which connector owns it (calendarFeedConnector).
    feedKind: 'ics',
    feeds: (s) => calendarFeeds(s).filter((f) => f.kind === 'ics'),
    ready: (feed) => !!feedUrl(feed),
    configured: (s) => calendarFeedConfigured(s),
    fetchFeed: (feed) => calendarFetchFeed(feed),
    fetchOpen: null, setClosed: null, pushFields: null,
    platforms: ['desktop', 'mobile'],
    svg: 'M18.316 5.684H24v12.632h-5.684V5.684zM5.684 24h12.632v-5.684H5.684V24zM18.316 5.684V0H1.895A1.894 1.894 0 0 0 0 1.895v16.421h5.684V5.684h12.632zm-7.207 6.25v-.065c.272-.144.5-.349.687-.617s.279-.595.279-.982c0-.379-.099-.72-.3-1.025a2.05 2.05 0 0 0-.832-.714 2.703 2.703 0 0 0-1.197-.257c-.6 0-1.094.156-1.481.467-.386.311-.65.671-.793 1.078l1.085.452c.086-.249.224-.461.413-.633.189-.172.445-.257.767-.257.33 0 .602.088.816.264a.86.86 0 0 1 .322.703c0 .33-.12.589-.36.778-.24.19-.535.284-.886.284h-.567v1.085h.633c.407 0 .748.109 1.02.327.272.218.407.499.407.843 0 .336-.129.614-.387.832s-.565.327-.924.327c-.351 0-.651-.103-.897-.311-.248-.208-.422-.502-.521-.881l-1.096.452c.178.616.505 1.082.977 1.401.472.319.984.478 1.538.477a2.84 2.84 0 0 0 1.293-.291c.382-.193.684-.458.902-.794.218-.336.327-.72.327-1.149 0-.429-.115-.797-.344-1.105a2.067 2.067 0 0 0-.881-.689zm2.093-1.931l.602.913L15 10.045v5.744h1.187V8.446h-.827l-2.158 1.557zM22.105 0h-3.289v5.184H24V1.895A1.894 1.894 0 0 0 22.105 0zm-3.289 23.5l4.684-4.684h-4.684V23.5zM0 22.105C0 23.152.848 24 1.895 24h3.289v-5.184H0v3.289z',
  },
  // The Outlook calendar (2026-09-06): one feed of kind 'graph', created on
  // sign-in, fetched through calendarView, which already returns one row per
  // occurrence, so its defs are marked expanded and never enter the
  // recurrence expansion. Read-only like every calendar.
  'outlook-calendar': {
    id: 'outlook-calendar', label: 'Outlook calendar', folder: null, kind: 'calendar',
    feedKind: 'graph',
    feeds: (s) => calendarFeeds(s).filter((f) => f.kind === 'graph'),
    ready: (feed, s) => outlookSignedIn(s || {}),
    configured: (s) => enabledCalendarFeeds(s).some((f) => f.kind === 'graph'),
    fetchFeed: (feed, s, deps) => outlookCalendarFetchFeed(feed, s, deps),
    fetchOpen: null, setClosed: null, pushFields: null,
    platforms: ['desktop', 'mobile'],
    svg: 'M4 2h2v20H4V2zm3 1h12.5l-3.4 4.75L19.5 12.5H7V3z',
  },
};

// The presentation view of the registry (id, label, folder, svg): what the
// board, the tray and the card menu read. Derived, never hand-kept.
const SOURCES = Object.fromEntries(Object.values(CONNECTORS).map((c) => [
  c.id, { id: c.id, label: c.label, folder: c.folder, svg: c.svg },
]));

// The task sources that have a connector: they own a credential, they are
// fetched, they reconcile, and they can be written back to. MANUAL is
// absent by construction (kind 'local'), and every outward-facing decision
// in the plugin asks this list rather than testing for 'manual' by hand.
const SYNCED_SOURCES = Object.values(CONNECTORS).filter((c) => c.kind === 'task' && c.fetchOpen).map((c) => c.id);
const MANUAL_SOURCE = 'manual';
// Everything that is fetched at all, the calendar included: what the sync
// scheduler asks before it starts a run.
const FETCHED_SOURCES = Object.values(CONNECTORS).filter((c) => c.kind !== 'local').map((c) => c.id);
// The calendar connectors: each carries feeds, and a sync fetches every
// enabled feed of every one of them (calendarFetchAll).
const CALENDAR_SOURCES = Object.values(CONNECTORS).filter((c) => c.kind === 'calendar').map((c) => c.id);
// Tray render order. Manual leads: it is the one section that works on a vault
// with no keys at all, and the add control lives in it.
const TASK_SOURCES = [MANUAL_SOURCE, ...SYNCED_SOURCES];

/** @param {string} source */
function isSyncedSource(source) { return SYNCED_SOURCES.includes(source); }
// Can an edit in the note be pushed outward? Exactly the sources whose
// connector accepts field writes; email takes the star flag only; manual has
// nowhere to go.
/** @param {string} source */
function canPushToSource(source) { return !!(CONNECTORS[source] && CONNECTORS[source].pushFields); }
// Can checking the card close something at the source? Exactly the sources
// whose connector can close.
/** @param {string} source */
function canCompleteOnSource(source) { return !!(CONNECTORS[source] && CONNECTORS[source].setClosed); }
// The shared fields one source takes (1.7.0): its `sharedFields`, else all
// of TWO_WAY_FIELDS. A field a source does not keep (Asana has no priority)
// is the vault's own: never pushed, never pulled over.
/** @param {string} source */
function sharedFieldsOf(source) {
  const c = CONNECTORS[source];
  return c && Array.isArray(c.sharedFields) ? c.sharedFields : TWO_WAY_FIELDS;
}

// Is this source's credential actually present? The ONE authority on the
// question, so the tray, the board notice and the sync scheduler can never
// disagree about whether a source exists. Manual is always configured: there
// is nothing to configure.
//
// Each connector's `configured` mirrors, field for field, the no-token guard
// at the top of its fetch (todoistFetchOpen, clickupFetchOpen,
// emailFetchStarred, calendarFetchDefs). The fetch guard decides whether a
// FETCH runs; this decides what the UI is allowed to claim before any fetch
// has run. They must agree, and the test suite asserts they do.
/**
 * @param {PlannerSettings | null | undefined} settings
 * @param {string} source
 */
function sourceConfigured(settings, source) {
  const c = CONNECTORS[source];
  return c ? !!c.configured(settings || {}) : false;
}

export {
  trimmed, CONNECTORS, SOURCES, SYNCED_SOURCES, MANUAL_SOURCE, FETCHED_SOURCES, CALENDAR_SOURCES, TASK_SOURCES,
  isSyncedSource, canPushToSource, canCompleteOnSource, sharedFieldsOf, sourceConfigured,
};
