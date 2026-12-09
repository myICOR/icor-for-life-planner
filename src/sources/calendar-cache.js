/* ICOR Planner: Calendar event cache. */
import { localDayStr, mondayOf, addDays, fmtTimeHM } from '../util/dates.js';
import { fmtDayLabel } from '../util/text.js';
import { icsEventsForWeek, clampSwatch, tagCalendarDefs } from './ics.js';

/**
 * @typedef {import('./ics.js').CalendarDef} CalendarDef
 * @typedef {import('./ics.js').IcsDate} IcsDate
 * @typedef {import('./ics.js').CalendarFeed} CalendarFeed
 */
/** @typedef {{ allDay: boolean, day: string | null, instant: string | null }} SerializedIcsDate An IcsDate in the cache's JSON. */
/**
 * @typedef {object} SerializedCalendarDef One def as the cache note's JSON block stores it: plain JSON, instants as
 *   ISO strings, the exdates as an array.
 * @property {string} uid
 * @property {string} title
 * @property {string} description
 * @property {string | null} location
 * @property {string | null} url
 * @property {string | null} conferenceUrl
 * @property {SerializedIcsDate | null} start
 * @property {SerializedIcsDate | null} end
 * @property {Record<string, string> | null} rrule
 * @property {string[]} exdates
 * @property {string | null} recurrenceDay
 * @property {string | null} tzUnresolved
 * @property {true} [expanded]
 */
/** @typedef {{ id: string | null, name: string | null, color: number, updatedAt: string | null }} CachedFeed A feed entry of the cache, as read back. */

/* ========================================================================== *
 * Calendar event cache (v0.5.0, v2 layout since v0.8.0) - the parsed defs
 * mirror into ONE vault file (the cache note under the planner folder) so
 * relaunch renders instantly from the last healthy fetch. File shape: YAML
 * frontmatter, a human/AI-readable list of the next ~14 days, then a fenced
 * ```json block holding { version: 2, updated_at, feeds: [{ id, name, color,
 * updated_at, defs }] }: one entry per feed, each carrying that feed's FULL
 * serialized defs for exact rehydration (Date instants as ISO strings; rrule
 * / exdates / overrides preserved so icsEventsForWeek reproduces identical
 * output). The v1 shape (a bare defs array) still reads; its defs belong to
 * the first feed in the settings.
 * HARD RULE: the cache never contains a feed URL or its private key - a feed
 * is named by id, name and colour only, and event data is all the rest. A
 * malformed cache is ignored; the next fetch rebuilds it.
 * ========================================================================== */

// Meeting-URL detection: scan location, then description, then the URL
// property; inside a field, pattern order decides (first match wins). The
// character class stops at whitespace and quotes so URLs inside Google's
// HTML-soup descriptions come out clean.
const CONFERENCE_URL_PATTERNS = [
  /https?:\/\/[^\s<>"']*zoom\.us\/(?:j|my)\/[^\s<>"']+/i,
  /https?:\/\/meet\.google\.com\/[^\s<>"']+/i,
  /https?:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s<>"']+/i,
  /https?:\/\/teams\.live\.com\/[^\s<>"']+/i,
  /https?:\/\/[^\s<>"']*webex\.com\/(?:meet|join)\/[^\s<>"']+/i,
  /https?:\/\/whereby\.com\/[^\s<>"']+/i,
  /https?:\/\/meet\.jit\.si\/[^\s<>"']+/i,
];

// ev needs only { location, description, url } - works for defs AND for the
// expanded per-day events. Returns the clean URL or null.
/** @param {{ conferenceUrl?: string | null, location?: string | null, description?: string | null, url?: string | null } | null | undefined} ev */
function detectConferenceUrl(ev) {
  if (!ev) return null;
  // A meeting link the source stated as such (Graph's onlineMeeting.joinUrl)
  // beats anything scanned out of the text.
  if (ev.conferenceUrl) return String(ev.conferenceUrl);
  for (const field of [ev.location, ev.description, ev.url]) {
    if (!field) continue;
    const text = String(field);
    for (const re of CONFERENCE_URL_PATTERNS) {
      const m = re.exec(text);
      if (m) return m[0].replace(/[).,;:!?]+$/, '');
    }
  }
  return null;
}

/**
 * @param {IcsDate | null | undefined} x
 * @returns {SerializedIcsDate | null}
 */
function serializeIcsDate(x) {
  if (!x) return null;
  return {
    allDay: !!x.allDay,
    day: x.day || null,
    instant: x.instant instanceof Date && !isNaN(x.instant) ? x.instant.toISOString() : null,
  };
}
/**
 * @param {Partial<SerializedIcsDate> | null | undefined} x as read from the JSON, maybe malformed
 * @returns {IcsDate | null}
 */
function reviveIcsDate(x) {
  if (!x || typeof x !== 'object') return null;
  return {
    allDay: !!x.allDay,
    day: x.day || null,
    instant: x.instant ? new Date(x.instant) : null,
  };
}

// defs (from parseIcs) -> plain-JSON array. conferenceUrl is derived and
// stored per def so the vault copy carries it explicitly for the AI team.
/**
 * @param {CalendarDef[] | null | undefined} defs
 * @returns {SerializedCalendarDef[]}
 */
function serializeCalendarDefs(defs) {
  return (defs || []).map((def) => ({
    uid: def.uid,
    title: def.title,
    description: def.description || '',
    location: def.location || null,
    url: def.url || null,
    conferenceUrl: detectConferenceUrl(def),
    start: serializeIcsDate(def.start),
    end: serializeIcsDate(def.end),
    rrule: def.rrule || null,
    exdates: Array.from(def.exdates || []),
    recurrenceDay: def.recurrenceDay || null,
    tzUnresolved: def.tzUnresolved || null,
    // Only an expanded def carries the flag, so an iCal def's row is
    // byte-identical to what every earlier release wrote.
    ...(def.expanded ? { expanded: true } : {}),
  }));
}

// plain-JSON array -> defs identical (for expansion purposes) to parseIcs
// output. Returns null when the payload is not an array; skips broken rows.
/**
 * @param {unknown} raw
 * @returns {CalendarDef[] | null}
 */
function reviveCalendarDefs(raw) {
  if (!Array.isArray(raw)) return null;
  /** @type {CalendarDef[]} */
  const out = [];
  for (const d of /** @type {Array<Partial<SerializedCalendarDef> | null>} */ (raw)) {
    if (!d || typeof d !== 'object' || !d.start) continue;
    const start = reviveIcsDate(d.start);
    if (!start || (!start.allDay && !(start.instant instanceof Date && !isNaN(start.instant)))) continue;
    out.push({
      uid: String(d.uid || ''),
      title: String(d.title || '(no title)'),
      description: String(d.description || ''),
      location: d.location || null,
      url: d.url || null,
      conferenceUrl: d.conferenceUrl || null,
      start,
      end: reviveIcsDate(d.end),
      rrule: d.rrule && typeof d.rrule === 'object' ? d.rrule : null,
      exdates: new Set(Array.isArray(d.exdates) ? d.exdates : []),
      recurrenceDay: d.recurrenceDay || null,
      tzUnresolved: d.tzUnresolved ? String(d.tzUnresolved) : null,
      ...(d.expanded === true ? { expanded: true } : {}),
    });
  }
  return out;
}

// Defs grouped by the feed they carry, first-seen order. Untagged defs (a
// def with no feed identity) form one group with a null id.
/** @param {ReadonlyArray<CalendarDef | null | undefined> | null | undefined} defs */
function groupDefsByFeed(defs) {
  /** @type {Map<string | null, { id: string | null, name: string | null, color: number, defs: CalendarDef[] }>} */
  const groups = new Map();
  for (const d of defs || []) {
    if (!d) continue;
    const id = d.feedId || null;
    let g = groups.get(id);
    if (!g) {
      g = { id, name: d.feedName || null, color: clampSwatch(d.feedColor), defs: [] };
      groups.set(id, g);
    }
    g.defs.push(d);
  }
  return Array.from(groups.values());
}

// Cached defs meet the CURRENT settings. The cache is a mirror, never an
// authority: a feed's name and colour come from the settings; defs of a
// feed no longer enabled (or gone) are dropped; untagged defs (a 0.7.x
// cache) belong to the first enabled feed when there is one, else nowhere.
/**
 * @param {ReadonlyArray<CalendarDef | null | undefined> | null | undefined} defs
 * @param {CalendarFeed[] | null | undefined} feeds
 */
function adoptCacheDefs(defs, feeds) {
  const list = feeds || [];
  const byId = new Map(list.map((f) => [f.id, f]));
  const first = list[0] || null;
  /** @type {CalendarDef[]} */
  const out = [];
  for (const d of defs || []) {
    if (!d) continue;
    const feed = d.feedId ? byId.get(d.feedId) : first;
    if (!feed) continue;
    out.push(tagCalendarDefs([d], feed)[0]);
  }
  return out;
}

// The full cache file content. `defs` is the merged list the board renders
// (each def tagged with its feed); `now` is injectable so tests are
// deterministic; `feedMeta` maps a feed id to its last LIVE fetch time so a
// feed kept from an earlier sync keeps its own, older, updated_at.
/**
 * @param {CalendarDef[]} defs
 * @param {Date} now
 * @param {string | null} [plannerFolder]
 * @param {Record<string, string> | null} [feedMeta]
 */
function buildCalendarCacheContent(defs, now, plannerFolder, feedMeta) {
  const groups = groupDefsByFeed(defs);
  const feedsOut = groups.map((g) => ({
    id: g.id, name: g.name, color: g.color,
    updated_at: (feedMeta && g.id && feedMeta[g.id]) || now.toISOString(),
    defs: serializeCalendarDefs(g.defs),
  }));
  const total = feedsOut.reduce((n, f) => n + f.defs.length, 0);
  const today = localDayStr(now);
  const lines = [
    '---',
    'type: calendar-cache',
    'source: ics',
    `updated_at: ${now.toISOString()}`,
    `events: ${total}`,
    `feeds: ${feedsOut.length}`,
    // So an agent reading this note knows where the item notes live.
    ...(plannerFolder ? [`planner_folder: ${JSON.stringify(plannerFolder)}`] : []),
    '---',
    '',
    '# Calendar Events',
    '',
    'Last synced calendar state, written by the ICOR Planner plugin on every',
    'healthy fetch (may be minutes stale). Safe to read for schedule context;',
    'it never contains a calendar feed URL or any secret. Do not edit: the',
    'next sync overwrites this file.',
    '',
    ...(feedsOut.length > 1 || (feedsOut[0] && feedsOut[0].name)
      ? ['## Calendars', '', ...feedsOut.map((f) => `- ${f.name || 'Calendar'} (${f.defs.length} event${f.defs.length === 1 ? '' : 's'}, synced ${f.updated_at})`), '']
      : []),
    `## Upcoming (${today} to ${addDays(today, 13)})`,
    '',
  ];
  // Reuse the board's own expansion so the readable list and the board agree.
  const w0 = mondayOf(today);
  const events = icsEventsForWeek(defs, w0, 13)
    .concat(icsEventsForWeek(defs, addDays(w0, 7), 13))
    .concat(icsEventsForWeek(defs, addDays(w0, 14), 13))
    .filter((ev) => ev.day >= today && ev.day < addDays(today, 14));
  /** @type {string | null} */
  let lastDay = null;
  for (const ev of events) {
    if (ev.day !== lastDay) {
      lines.push(`### ${fmtDayLabel(ev.day)}`);
      lastDay = ev.day;
    }
    const when = ev.allDay || !ev.start
      ? (ev.continues ? 'CONT.' : 'ALL DAY')
      : `${fmtTimeHM(ev.start)}-${fmtTimeHM(ev.end)}`;
    const conf = detectConferenceUrl(ev);
    // [tz?]: the feed named a zone the plugin could not resolve; the time is
    // the wall clock as written, in the machine's zone. [<feed>]: which
    // calendar the event came from, when it carries one.
    const bits = [`- ${when} ${ev.title}${ev.tzUnresolved ? ' [tz?]' : ''}${ev.feedName ? ` [${ev.feedName}]` : ''}`];
    if (ev.location) bits.push(`  - location: ${ev.location}`);
    if (conf) bits.push(`  - conference: ${conf}`);
    lines.push(...bits);
  }
  if (!events.length) lines.push('No events in the next 14 days.');
  const payload = { version: 2, updated_at: now.toISOString(), feeds: feedsOut };
  lines.push('', '## Serialized defs (for the plugin - do not edit)', '', '```json', JSON.stringify(payload), '```', '');
  return lines.join('\n');
}

// Cache file content -> { version, defs, feeds }, or null on any malformed
// shape. v2: one entry per feed, its defs revived and tagged with the
// entry's id, name and colour. v1: a bare array, revived untagged (the
// caller assigns it to a feed via adoptCacheDefs). `feeds` lists each
// entry's id and its own updated_at.
/** @param {string | null | undefined} text */
function parseCalendarCache(text) {
  const m = /```json\s*\n([\s\S]*?)\n```/.exec(String(text || ''));
  if (!m) return null;
  /** @type {{ feeds?: unknown } | unknown[] | null} */
  let raw;
  try { raw = /** @type {{ feeds?: unknown } | unknown[] | null} */ (JSON.parse(m[1])); } catch { return null; }
  if (Array.isArray(raw)) {
    const defs = reviveCalendarDefs(raw);
    return defs ? { version: 1, defs, feeds: [] } : null;
  }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.feeds)) return null;
  /** @type {CalendarDef[]} */
  const defs = [];
  /** @type {CachedFeed[]} */
  const feeds = [];
  for (const f of /** @type {Array<{ id?: string | number | null, name?: string | null, color?: unknown, updated_at?: unknown, defs?: unknown } | null>} */ (raw.feeds)) {
    if (!f || typeof f !== 'object') continue;
    const feed = {
      id: f.id != null ? String(f.id) : null,
      name: f.name != null ? String(f.name) : null,
      color: clampSwatch(f.color),
      updatedAt: typeof f.updated_at === 'string' ? f.updated_at : null,
    };
    feeds.push(feed);
    const revived = reviveCalendarDefs(f.defs) || [];
    for (const d of revived) {
      d.feedId = feed.id;
      d.feedName = feed.name;
      d.feedColor = feed.color;
    }
    defs.push(...revived);
  }
  return { version: 2, defs, feeds };
}

// Cache file content -> revived defs (both layouts), or null when malformed.
/** @param {string | null | undefined} text */
function parseCalendarCacheContent(text) {
  const parsed = parseCalendarCache(text);
  return parsed ? parsed.defs : null;
}

export {
  CONFERENCE_URL_PATTERNS, detectConferenceUrl, serializeCalendarDefs, reviveCalendarDefs, groupDefsByFeed,
  adoptCacheDefs, buildCalendarCacheContent, parseCalendarCache, parseCalendarCacheContent,
};
