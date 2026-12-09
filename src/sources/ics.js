/* ICOR Planner: Connector: calendars through ICS feeds. */
import { requestUrl } from '../obsidian.js';
import { trimmed, CONNECTORS, CALENDAR_SOURCES } from './registry.js';
import { feedUrl } from '../core/secrets.js';
import { pad2, localDayStr, addDays, dayInWeek, fmtTimeHM, zonedToUtc } from '../util/dates.js';
import { normalizeTzid, icsUtcOffsetToMinutes, resolveTzid, calendarTzWarning } from '../util/timezones.js';
import { icsUnescape } from '../util/text.js';
import { degraded, okResult } from './results.js';
import { outlookSignedIn } from './outlook.js';

/* ---- the calendar's shapes (2.0.4: JSDoc types, which the typed lint reads) ---- */
/**
 * @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('../util/timezones.js').TzContext} TzContext
 * @typedef {import('../util/timezones.js').VTimezone} VTimezone
 */
/**
 * @typedef {object} IcsDate A DTSTART or DTEND (or a Graph start or end), read.
 * @property {boolean} allDay
 * @property {string | null} day the day of an all-day date, YYYY-MM-DD
 * @property {Date | null} instant the moment (an all-day date: its local midnight); null only in a cached def
 *   whose instant did not survive
 * @property {string | null} [tzUnresolved] the TZID as written when no zone could be resolved for it
 */
/**
 * @typedef {object} CalendarDef One event as a feed states it (a VEVENT, or one Graph calendarView row), before it
 *   is expanded into the days of a week. The cache note stores these.
 * @property {string} uid
 * @property {string} title
 * @property {string} description
 * @property {string | null} location
 * @property {string | null} url
 * @property {string | null} [conferenceUrl] a meeting link the source stated as such
 * @property {IcsDate} start
 * @property {IcsDate | null} end
 * @property {Record<string, string> | null} rrule the RRULE's parts by name (FREQ, INTERVAL, BYDAY, ...)
 * @property {Set<string>} exdates the days left out of the series
 * @property {string | null} recurrenceDay the day of the occurrence an override (RECURRENCE-ID) replaces
 * @property {string | null} tzUnresolved
 * @property {boolean} [expanded] one row of a series the server already unrolled (Graph)
 * @property {string | null} [feedId] the feed it came from
 * @property {string | null} [feedName]
 * @property {number} [feedColor] the feed's lens, 1..4
 */
/**
 * @typedef {object} CalendarEvent One event on one day of a week, as the board, the agenda and the cache note show it.
 * @property {'event'} kind
 * @property {'calendar'} source
 * @property {string} uid
 * @property {string} title
 * @property {string} description
 * @property {string | null} start ISO instant; null for an all-day card
 * @property {string | null} end
 * @property {boolean} allDay
 * @property {string} day
 * @property {'am' | 'pm' | null} half
 * @property {string | null} location
 * @property {string | null} url
 * @property {string | null} conferenceUrl
 * @property {boolean} continues a later day of an event that started earlier
 * @property {string} masterUid
 * @property {boolean} recurring
 * @property {string} occStartUtc the original occurrence start, compact (the Google Calendar deep link)
 * @property {string | null} tzUnresolved
 * @property {string | null} feedId
 * @property {string | null} feedName
 * @property {number | null} feedColor
 */
/** @typedef {import('../core/structure.js').CalendarFeed} CalendarFeed One calendar in the settings, sanitised (normalizeCalendarFeed). */
/**
 * @typedef {object} CalendarFeedStatus One feed's line after a sync (the settings row reads it).
 * @property {boolean} ok
 * @property {string | null} reason
 * @property {string | null} message
 * @property {string | null} warning
 * @property {number} count
 * @property {string} at
 */
/** @typedef {{ name: string, params: Record<string, string>, value: string }} IcsProp One content line of a VEVENT. */
/** @typedef {import('./results.js').ConnectorResult<CalendarDef>} CalendarResult */
/**
 * @typedef {object} CalendarSettings What the feed readers need of the settings: the feeds, and the single iCal
 *   address of releases before 0.8.0.
 * @property {CalendarFeed[]} [calendars]
 * @property {string} [icsUrl]
 */

/* ========================================================================== *
 * Connector: Google Calendar via secret ICS URL (read-only, no OAuth).
 * Minimal RFC 5545 parser + best-effort RRULE expansion for the visible week:
 * FREQ=DAILY/WEEKLY/MONTHLY/YEARLY with INTERVAL, BYDAY (weekly, and
 * monthly with an optional ordinal such as 3SU or -1FR), UNTIL,
 * COUNT, EXDATE and RECURRENCE-ID overrides. Exotic rules degrade to "shows
 * the master occurrence only", never to a crash.
 * ========================================================================== */

// The parse context: VTIMEZONE blocks collected from the feed (keyed by their
// TZID, raw and normalized) and the calendar-level default zone from
// X-WR-TIMEZONE, itself resolved through the same chain as every TZID.
/**
 * @param {string | null | undefined} text
 * @returns {CalendarDef[]}
 */
function parseIcs(text) {
  // Unfold: CRLF (or LF) followed by space/tab continues the line.
  const unfolded = String(text || '').replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);
  /** @type {Array<{ props: IcsProp[] }>} */
  const events = [];
  /** @type {{ vtimezones: Record<string, VTimezone>, defaultTz: string | null }} */
  const ctx = { vtimezones: {}, defaultTz: null };
  /** @type {{ props: IcsProp[] } | null} */
  let cur = null;       // the open VEVENT
  /** @type {{ tzid: string | null, standardOffset: number | null, daylightOffset: number | null } | null} */
  let vtz = null;       // the open VTIMEZONE
  /** @type {string | null} */
  let vtzPart = null;   // 'STANDARD' | 'DAYLIGHT' while inside one
  /** @type {string | null} */
  let wrTimezone = null;
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') { cur = { props: [] }; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (line === 'BEGIN:VTIMEZONE') { vtz = { tzid: null, standardOffset: null, daylightOffset: null }; vtzPart = null; continue; }
    if (line === 'END:VTIMEZONE') {
      if (vtz && vtz.tzid) {
        ctx.vtimezones[vtz.tzid] = vtz;
        ctx.vtimezones[normalizeTzid(vtz.tzid)] = vtz;
      }
      vtz = null; vtzPart = null;
      continue;
    }
    if (vtz && (line === 'BEGIN:STANDARD' || line === 'BEGIN:DAYLIGHT')) { vtzPart = line.slice(6); continue; }
    if (vtz && (line === 'END:STANDARD' || line === 'END:DAYLIGHT')) { vtzPart = null; continue; }
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const left = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const [name, ...paramParts] = left.split(';');
    /** @type {Record<string, string>} */
    const params = {};
    for (const p of paramParts) {
      const eq = p.indexOf('=');
      if (eq !== -1) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1);
    }
    const upper = name.toUpperCase();
    if (vtz) {
      if (upper === 'TZID' && !vtzPart) vtz.tzid = value.trim();
      // Feeds with full history list several STANDARD / DAYLIGHT blocks, oldest
      // first; the last one listed is the rule in force now.
      else if (upper === 'TZOFFSETTO' && vtzPart) {
        const off = icsUtcOffsetToMinutes(value);
        if (off != null) vtz[vtzPart === 'DAYLIGHT' ? 'daylightOffset' : 'standardOffset'] = off;
      }
      continue;
    }
    if (!cur) {
      if (upper === 'X-WR-TIMEZONE') wrTimezone = value.trim();
      continue;
    }
    cur.props.push({ name: upper, params, value });
  }
  if (wrTimezone) ctx.defaultTz = resolveTzid(wrTimezone, ctx).tz || null;
  return /** @type {CalendarDef[]} */ (events.map((ev) => icsEventDef(ev, ctx)).filter(Boolean));
}

// DTSTART value + params -> { instant: Date|null, day: 'YYYY-MM-DD'|null,
// allDay, tzUnresolved: the TZID as written when no zone could be resolved
// for it (the instant is then the wall clock in the machine's zone) }.
/**
 * @param {string} value
 * @param {Record<string, string>} params
 * @param {TzContext | null} ctx
 * @returns {IcsDate | null}
 */
function icsParseDate(value, params, ctx) {
  const isDate = (params.VALUE === 'DATE') || /^\d{8}$/.test(value);
  if (isDate) {
    const y = Number(value.slice(0, 4)), m = Number(value.slice(4, 6)), d = Number(value.slice(6, 8));
    return { allDay: true, day: `${y}-${pad2(m)}-${pad2(d)}`, instant: new Date(y, m - 1, d), tzUnresolved: null };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, hh, mm, ss, z] = m;
  if (z === 'Z') {
    return { allDay: false, day: null, instant: new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mm, +ss)), tzUnresolved: null };
  }
  /** @type {TzContext} */
  const c = ctx || {};
  const tzid = params.TZID != null && String(params.TZID).trim() !== '' ? String(params.TZID) : null;
  // A missing TZID on a timed value is a floating time; the calendar's own
  // default zone is the right reading of it when the feed states one.
  const res = tzid
    ? resolveTzid(tzid, c)
    : (c.defaultTz ? { tz: c.defaultTz, fixedOffsetMin: null, unresolved: null } : null);
  if (res && res.tz) {
    try {
      return { allDay: false, day: null, instant: zonedToUtc(+y, +mo, +d, +hh, +mm, +ss, res.tz), tzUnresolved: null };
    } catch { /* the probe passed but the formatter did not: flagged below */ }
  }
  if (res && res.fixedOffsetMin != null) {
    const utc = Date.UTC(+y, +mo - 1, +d, +hh, +mm, +ss) - res.fixedOffsetMin * 60000;
    return { allDay: false, day: null, instant: new Date(utc), tzUnresolved: null };
  }
  // Floating (no TZID, no calendar default) or unresolved: the wall clock in
  // the machine's zone. Only the unresolved case carries a flag; a floating
  // time IS a local time by definition.
  return {
    allDay: false, day: null,
    instant: new Date(+y, +mo - 1, +d, +hh, +mm, +ss),
    tzUnresolved: tzid ? tzid.trim() : null,
  };
}

/**
 * @param {{ props: IcsProp[] }} ev
 * @param {TzContext} ctx
 * @returns {CalendarDef | null}
 */
function icsEventDef(ev, ctx) {
  /** @param {string} n */
  const prop = (n) => ev.props.find((p) => p.name === n) || null;
  const dtstart = prop('DTSTART');
  if (!dtstart) return null;
  const start = icsParseDate(dtstart.value, dtstart.params, ctx);
  if (!start) return null;
  const dtend = prop('DTEND');
  const end = dtend ? icsParseDate(dtend.value, dtend.params, ctx) : null;
  const rruleProp = prop('RRULE');
  const rrule = rruleProp ? Object.fromEntries(
    rruleProp.value.split(';').map((kv) => {
      const eq = kv.indexOf('=');
      return eq === -1 ? [kv, ''] : [kv.slice(0, eq).toUpperCase(), kv.slice(eq + 1)];
    })
  ) : null;
  /** @type {Set<string>} */
  const exdates = new Set();
  for (const p of ev.props.filter((x) => x.name === 'EXDATE')) {
    for (const v of p.value.split(',')) {
      const parsed = icsParseDate(v.trim(), p.params, ctx);
      if (parsed) exdates.add(parsed.allDay ? parsed.day : localDayStr(parsed.instant));
    }
  }
  const recurrenceId = prop('RECURRENCE-ID');
  return {
    uid: (prop('UID') || { value: `${dtstart.value}-${Math.abs(hashStr(ev.props.map((p) => p.value).join('|')))}` }).value,
    title: icsUnescape((prop('SUMMARY') || { value: '(no title)' }).value) || '(no title)',
    description: icsUnescape((prop('DESCRIPTION') || { value: '' }).value),
    location: icsUnescape((prop('LOCATION') || { value: '' }).value) || null,
    url: ((prop('URL') || { value: '' }).value || '').trim() || null,
    start, end, rrule, exdates,
    // The TZID as written when start or end could not be resolved; the board,
    // the modal and the cache all carry it so the fallback is never silent.
    tzUnresolved: start.tzUnresolved || (end && end.tzUnresolved) || null,
    recurrenceDay: recurrenceId ? (() => {
      const r = icsParseDate(recurrenceId.value, recurrenceId.params, ctx);
      return r ? (r.allDay ? r.day : localDayStr(r.instant)) : null;
    })() : null,
  };
}

/** @param {string} s */
function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) { h = ((h << 5) - h + s.charCodeAt(i)) | 0; }
  return h;
}

/** @type {Record<string, number>} */
const ICS_BYDAY = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };

// Expand one event def into occurrence start Dates within [winStart, winEnd).
/**
 * @param {CalendarDef} def
 * @param {Date} winStart
 * @param {Date} winEnd
 * @returns {Date[]}
 */
function expandOccurrences(def, winStart, winEnd) {
  const startInstant = def.start.instant;
  // An expanded def (one calendarView row) is one occurrence by definition:
  // the server already unrolled the series, and unrolling again would
  // duplicate it. Never enters the recurrence branch, whatever it carries.
  if (def.expanded || !def.rrule) {
    return (startInstant < winEnd) ? [startInstant] : [];
  }
  const freq = def.rrule.FREQ;
  const interval = Math.max(1, Number(def.rrule.INTERVAL || 1));
  const count = def.rrule.COUNT ? Number(def.rrule.COUNT) : null;
  /** @type {Date | null} */
  let until = null;
  if (def.rrule.UNTIL) {
    const u = icsParseDate(def.rrule.UNTIL, {}, null); // UNTIL is UTC or date-only by spec
    until = u ? (u.allDay ? new Date(u.instant.getTime() + 86400000) : u.instant) : null;
  }
  /** @type {Date[]} */
  const out = [];
  let produced = 0;
  /** @param {Date} d */
  const push = (d) => {
    if (until && d > until) return false;
    produced += 1;
    if (count && produced > count) return false;
    if (d >= winStart && d < winEnd) out.push(d);
    return true;
  };
  const HARD_CAP = 2000;
  if (freq === 'DAILY') {
    for (let i = 0, d = new Date(startInstant); i < HARD_CAP && d < winEnd; i++, d = new Date(d.getTime() + interval * 86400000)) {
      if (!push(new Date(d))) break;
    }
  } else if (freq === 'WEEKLY') {
    const bydays = def.rrule.BYDAY
      ? def.rrule.BYDAY.split(',').map((x) => ICS_BYDAY[x.trim()]).filter((x) => x != null)
      : [(startInstant.getDay() + 6) % 7];
    // Walk week by week from the start's Monday.
    let weekAnchor = new Date(startInstant);
    weekAnchor.setDate(weekAnchor.getDate() - ((weekAnchor.getDay() + 6) % 7));
    for (let w = 0; w < HARD_CAP / 7; w++) {
      let stop = false;
      for (const wd of [...bydays].sort((a, b) => a - b)) {
        const d = new Date(weekAnchor);
        d.setDate(d.getDate() + wd);
        d.setHours(startInstant.getHours(), startInstant.getMinutes(), startInstant.getSeconds(), 0);
        if (d < startInstant) continue;
        if (d >= winEnd && !until && !count) { stop = true; break; }
        if (!push(d)) { stop = true; break; }
      }
      if (stop) break;
      weekAnchor = new Date(weekAnchor.getTime() + interval * 7 * 86400000);
      if (weekAnchor >= winEnd) break;
    }
  } else if (freq === 'MONTHLY') {
    // BYDAY on a monthly rule names weekdays of the month, each with an
    // optional ordinal: 3SU is the third Sunday, -1FR the last Friday, SU
    // every Sunday. Without BYDAY the start's day-of-month repeats.
    const bydays = def.rrule.BYDAY
      ? /** @type {RegExpExecArray[]} */ (def.rrule.BYDAY.split(',').map((x) => /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(x.trim())).filter(Boolean))
      : null;
    const dom = startInstant.getDate();
    for (let i = 0; i < 240; i++) {
      const d = new Date(startInstant);
      if (bydays && bydays.length) {
        d.setDate(1);
        d.setMonth(d.getMonth() + i * interval);
        const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
        /** @type {Set<number>} */
        const days = new Set();
        for (const [, n, wd] of bydays) {
          /** @type {number[]} */
          const all = [];
          for (let day = 1; day <= last; day++) {
            if (new Date(d.getFullYear(), d.getMonth(), day).getDay() === (ICS_BYDAY[wd] + 1) % 7) all.push(day);
          }
          // A fifth weekday the month does not have picks nothing: the month is skipped.
          for (const day of n ? [all[+n > 0 ? +n - 1 : all.length + +n]] : all) if (day != null) days.add(day);
        }
        let stop = false;
        for (const day of [...days].sort((a, b) => a - b)) {
          const occ = new Date(d);
          occ.setDate(day);
          if (occ < startInstant) continue;
          if (occ >= winEnd && !until && !count) { stop = true; break; }
          if (!push(occ)) { stop = true; break; }
        }
        if (stop) break;
        continue;
      }
      d.setMonth(d.getMonth() + i * interval);
      if (d.getDate() !== dom) continue; // month overflow (e.g. 31st) - skip
      if (d >= winEnd && !until && !count) break;
      if (!push(d)) break;
    }
  } else if (freq === 'YEARLY') {
    for (let i = 0; i < 50; i++) {
      const d = new Date(startInstant);
      d.setFullYear(d.getFullYear() + i * interval);
      if (d >= winEnd && !until && !count) break;
      if (!push(d)) break;
    }
  } else {
    return (startInstant >= winStart && startInstant < winEnd) ? [startInstant] : [];
  }
  return out;
}

// Expand parsed defs to per-day event cards for one week.
/**
 * @param {CalendarDef[]} defs
 * @param {string} weekStart the week's Monday, YYYY-MM-DD
 * @param {number} splitHour
 * @returns {CalendarEvent[]}
 */
function icsEventsForWeek(defs, weekStart, splitHour) {
  const winStart = (() => { const [y, m, d] = weekStart.split('-').map(Number); return new Date(y, m - 1, d); })();
  const winEnd = new Date(winStart.getTime() + 7 * 86400000);
  /** @type {CalendarEvent[]} */
  const out = [];
  /** @type {Map<string, CalendarDef>} */
  const overrides = new Map(); // uid::day -> def (RECURRENCE-ID edits)
  /** @type {Map<string, CalendarDef[]>} */
  const overridesByUid = new Map(); // uid -> [def], for edits moved across the week's edge
  for (const def of defs) {
    if (!def.recurrenceDay) continue;
    overrides.set(`${def.uid}::${def.recurrenceDay}`, def);
    if (!overridesByUid.has(def.uid)) overridesByUid.set(def.uid, []);
    overridesByUid.get(def.uid).push(def);
  }
  for (const def of defs) {
    if (def.recurrenceDay) continue; // rendered via its master's expansion
    const durationMs = (def.end && def.end.instant && def.start.instant)
      ? Math.max(0, def.end.instant.getTime() - def.start.instant.getTime())
      : (def.start.allDay ? 86400000 : 0);
    const occurrences = expandOccurrences(def, winStart, winEnd);
    // An occurrence moved INTO this week from a day outside it: the master
    // never produces that original day in this window, so expand the master
    // on the original day alone and let the override below replace it.
    if (def.rrule && !def.expanded) {
      for (const ov of overridesByUid.get(def.uid) || []) {
        const [y, m, d] = ov.recurrenceDay.split('-').map(Number);
        const origDay = new Date(y, m - 1, d);
        if (origDay >= winStart && origDay < winEnd) continue; // expanded above
        const ovStart = ov.start.instant;
        const ovEnd = ov.end ? ov.end.instant : ovStart;
        if (ovStart >= winEnd || (ovStart < winStart && ovEnd <= winStart)) continue;
        occurrences.push(...expandOccurrences(def, origDay, new Date(y, m - 1, d + 1)));
      }
      occurrences.sort((a, b) => a - b);
    }
    for (const occStart of occurrences) {
      const occDay = def.start.allDay && !def.rrule ? def.start.day : localDayStr(occStart);
      if (def.exdates.has(occDay)) continue;
      const ov = overrides.get(`${def.uid}::${occDay}`);
      const eff = ov || def;
      const effStart = ov ? ov.start.instant : occStart;
      const effEnd = ov && ov.end ? ov.end.instant : new Date(effStart.getTime() + durationMs);
      const allDay = eff.start.allDay;
      // Raw pieces for the Google Calendar deep link (built lazily in the
      // detail modal): master UID, whether this is an expanded recurrence,
      // and the ORIGINAL occurrence start (the recurrence id Google keys on;
      // an override's edited start is deliberately not used here).
      const recurring = !!def.rrule;
      const occStartUtc = allDay
        ? occDay.replace(/-/g, '')
        : occStart.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
      const tzUnresolved = eff.tzUnresolved || def.tzUnresolved || null;
      // The feed identity rides the MASTER def: an override edits one
      // occurrence of the same event, it does not move it to another feed.
      const feedId = def.feedId || null;
      const feedName = def.feedName || null;
      const feedColor = def.feedColor ? clampSwatch(def.feedColor) : null;
      if (allDay) {
        // DTEND is exclusive for all-day events; emit one card per spanned day.
        const startDay = ov ? ov.start.day : occDay;
        const nDays = Math.max(1, Math.round(durationMs / 86400000));
        for (let i = 0; i < nDays; i++) {
          const day = addDays(startDay, i);
          if (!dayInWeek(day, weekStart)) continue;
          out.push({
            kind: 'event', source: 'calendar',
            uid: `${def.uid}::${day}`, title: eff.title, description: eff.description,
            start: null, end: null, allDay: true, day, half: null,
            location: eff.location, url: eff.url, conferenceUrl: eff.conferenceUrl || null, continues: i > 0,
            masterUid: def.uid, recurring, occStartUtc, tzUnresolved,
            feedId, feedName, feedColor,
          });
        }
      } else {
        const startDay = localDayStr(effStart);
        const endDayInclusive = localDayStr(new Date(Math.max(effStart.getTime(), effEnd.getTime() - 1)));
        let day = startDay;
        let first = true;
        while (day <= endDayInclusive) {
          if (dayInWeek(day, weekStart)) {
            out.push({
              kind: 'event', source: 'calendar',
              uid: `${def.uid}::${occStart.toISOString()}${first ? '' : `::${day}`}`,
              title: eff.title, description: eff.description,
              start: effStart.toISOString(), end: effEnd.toISOString(),
              allDay: !first, day,
              half: first ? (effStart.getHours() < splitHour ? 'am' : 'pm') : null,
              location: eff.location, url: eff.url, conferenceUrl: eff.conferenceUrl || null, continues: !first,
              masterUid: def.uid, recurring, occStartUtc, tzUnresolved,
              feedId, feedName, feedColor,
            });
          }
          day = addDays(day, 1);
          first = false;
        }
      }
    }
  }
  out.sort((a, b) => {
    if (a.day !== b.day) return a.day < b.day ? -1 : 1;
    if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
    return String(a.start) < String(b.start) ? -1 : 1;
  });
  return out;
}

/* ---- calendar feeds (v0.8.0) ---------------------------------------------
 * A calendar is a LIST of feeds, each with an identity the board can colour,
 * label, isolate and dedupe by. The colour is an index into the four lenses
 * styles.css declares (--iplan-cal-1 .. --iplan-cal-4); the user picks a
 * swatch, never a hex. The settings hold each feed's URL; nothing else does:
 * the defs a fetch returns carry the feed's id, name and colour only, so the
 * cache note and every render path are secret-free by construction.
 */
const CALENDAR_SWATCHES = 4;
// Spoken names for the four lenses (the picker's aria labels).
const CALENDAR_SWATCH_NAMES = ['Indigo', 'Sage', 'Plum', 'Ink'];

// A swatch index is 1..4, whatever data.json says; anything else is lens 1.
/** @param {unknown} n */
function clampSwatch(n) {
  const i = Math.round(Number(n));
  return Number.isFinite(i) && i >= 1 && i <= CALENDAR_SWATCHES ? i : 1;
}

// The lens a new feed takes: the least-used one, lowest index on a tie, so
// two feeds never share a lens until all four are spoken for.
/** @param {ReadonlyArray<{ color?: unknown } | null | undefined> | null | undefined} feeds */
function leastUsedSwatch(feeds) {
  const used = new Array(CALENDAR_SWATCHES + 1).fill(0);
  for (const f of feeds || []) used[clampSwatch(f && f.color)] += 1;
  let best = 1;
  for (let i = 2; i <= CALENDAR_SWATCHES; i++) if (used[i] < used[best]) best = i;
  return best;
}

// An id no existing feed carries.
/** @param {ReadonlyArray<{ id?: unknown } | null | undefined> | null | undefined} existing */
function newCalendarId(existing) {
  const taken = new Set((existing || []).map((f) => f && f.id));
  /** @type {string} */
  let id;
  do {
    id = `cal-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36).padStart(2, '0')}`;
  } while (taken.has(id));
  return id;
}

// A name for a migrated feed, read off the shape of its URL.
/** @param {string | null | undefined} url */
function calendarNameForUrl(url) {
  const u = String(url || '').trim();
  if (/^(https|webcal):\/\/calendar\.google\.com\//i.test(u)) return 'Google Calendar';
  if (/^(https|webcal):\/\/[^/]*icloud\.com\//i.test(u)) return 'iCloud Calendar';
  if (/^(https|webcal):\/\/[^/]*proton\.me\//i.test(u)) return 'Proton Calendar';
  if (/^(https|webcal):\/\/[^/]*(outlook\.(live|office)|office365)\.com\//i.test(u)) return 'Outlook Calendar';
  return 'Calendar';
}

// One feed, sanitised: every field present and typed, whatever data.json said.
/**
 * @param {unknown} raw
 * @param {number} [index]
 * @returns {CalendarFeed}
 */
function normalizeCalendarFeed(raw, index) {
  const f = /** @type {Partial<Record<keyof CalendarFeed, unknown>>} */ (raw && typeof raw === 'object' ? raw : {});
  const i = Number(index) || 0;
  return {
    id: typeof f.id === 'string' && f.id.trim() ? f.id.trim() : `cal-${i + 1}`,
    name: typeof f.name === 'string' && f.name.trim() ? f.name.trim() : `Calendar ${i + 1}`,
    url: typeof f.url === 'string' ? f.url.trim() : '',
    color: clampSwatch(f.color),
    enabled: f.enabled !== false,
    kind: typeof f.kind === 'string' && f.kind ? f.kind : 'ics',
  };
}

// The feeds in settings order, sanitised. Settings without a `calendars`
// array (a data.json from before 0.8.0, or a bare object in a test) are read
// through the same migration the plugin applies on load, so every caller
// sees one shape and the old icsUrl still counts as a configured calendar.
/**
 * @param {CalendarSettings | null | undefined} settings
 * @returns {CalendarFeed[]}
 */
function calendarFeeds(settings) {
  /** @type {CalendarSettings} */
  const s = settings || {};
  /** @type {unknown[]} */
  const list = Array.isArray(s.calendars) ? s.calendars : migrateCalendarSettings(s).calendars;
  return list.map(normalizeCalendarFeed);
}
// The connector that owns a feed of this kind; an unknown kind is read as an
// iCal feed, the shape every entry had before there was a second kind.
/** @param {string} kind */
function calendarFeedConnector(kind) {
  return CALENDAR_SOURCES.map((id) => CONNECTORS[id]).find((c) => c.feedKind === kind) || CONNECTORS.calendar;
}
// Can this feed be fetched at all: an address for an iCal feed, a sign-in
// for the Graph one. The connector answers, so every reader agrees.
/**
 * @param {CalendarFeed | null | undefined} feed
 * @param {PlannerSettings | null | undefined} [settings]
 */
function calendarFeedReady(feed, settings) {
  return !!(feed && calendarFeedConnector(feed.kind).ready(feed, settings || {}));
}
/** @param {PlannerSettings} settings */
function enabledCalendarFeeds(settings) {
  return calendarFeeds(settings).filter((f) => f.enabled && calendarFeedReady(f, settings));
}
// The iCal calendar counts as configured when at least one of its feeds is
// on AND has an address. Mirrors the guard in calendarFetchAll, field for
// field.
/** @param {PlannerSettings} settings */
function calendarFeedConfigured(settings) { return enabledCalendarFeeds(settings).some((f) => f.kind === 'ics'); }

// The Outlook calendar entry, added once on sign-in (removable; a later
// sign-in adds it again). Takes the least-used lens like a pasted feed.
const GRAPH_FEED_ID = 'outlook-graph';
/** @param {CalendarSettings} settings */
function ensureGraphCalendarFeed(settings) {
  const s = settings || {};
  if (!Array.isArray(s.calendars)) s.calendars = calendarFeeds(s);
  if (s.calendars.some((f) => f && f.kind === 'graph')) return false;
  s.calendars.push({ id: GRAPH_FEED_ID, name: 'Outlook calendar', url: '', color: leastUsedSwatch(s.calendars), enabled: true, kind: 'graph' });
  return true;
}

// 0.7.x -> 0.8.0: the one icsUrl becomes the one feed, on lens 1. Returns
// the SAME object when `calendars` already exists (nothing to do, nothing
// touched), otherwise a copy carrying the new array. icsUrl stays in place
// for one release and is read nowhere else.
/**
 * @template {CalendarSettings} S
 * @param {S} settings
 * @returns {S & { calendars: CalendarFeed[] }}
 */
function migrateCalendarSettings(settings) {
  const s = settings || {};
  if (Array.isArray(s.calendars)) return /** @type {S & { calendars: CalendarFeed[] }} */ (s);
  const url = trimmed(s.icsUrl);
  const calendars = url
    ? [{ id: 'cal-1', name: calendarNameForUrl(url), url, color: 1, enabled: true, kind: 'ics' }]
    : [];
  return Object.assign({}, s, { calendars });
}

// The feed an expanded event came from, from the CURRENT settings (the
// event carries the id only; name and URL are looked up, never copied into
// the event, so the URL never rides an event object).
/**
 * @param {PlannerSettings} settings
 * @param {{ feedId?: string | null } | null | undefined} ev
 */
function calendarFeedFor(settings, ev) {
  const id = ev && ev.feedId;
  return id ? calendarFeeds(settings).find((f) => f.id === id) || null : null;
}

// Stamp the feed's identity on every def a fetch returned. Id, name and
// colour only: the URL stops here.
/**
 * @template {CalendarDef} D
 * @param {D[]} defs
 * @param {{ id: string | null, name: string | null, color?: unknown }} feed
 * @returns {D[]}
 */
function tagCalendarDefs(defs, feed) {
  for (const d of defs || []) {
    d.feedId = feed.id;
    d.feedName = feed.name;
    d.feedColor = clampSwatch(feed.color);
  }
  return defs;
}

// Fetch ONE feed. Same body every release had for the single URL: webcal
// rewritten, https enforced, the ICS parsed; the defs come back tagged.
/**
 * @param {CalendarFeed} feed
 * @returns {Promise<CalendarResult>}
 */
async function calendarFetchFeed(feed) {
  let raw = feedUrl(feed);
  if (!raw) return degraded('calendar', 'no-token', 'Calendar is not connected (no iCal URL).');
  if (/^webcal:\/\//i.test(raw)) raw = raw.replace(/^webcal:\/\//i, 'https://');
  if (!/^https:\/\//i.test(raw)) {
    return degraded('calendar', 'misconfigured', 'Calendar URL must be https:// (or webcal://).');
  }
  try {
    const res = await requestUrl({ url: raw, method: 'GET', throw: false, headers: { Accept: 'text/calendar' } });
    if (res.status < 200 || res.status >= 300) {
      return degraded('calendar', 'unreachable', `Calendar feed returned HTTP ${res.status}.`);
    }
    const defs = tagCalendarDefs(parseIcs(res.text || ''), feed);
    // Healthy fetch, but some zones could not be resolved: the result stays
    // ok (the events render, as written) and carries ONE warning line.
    return okResult('calendar', defs, calendarTzWarning(defs));
  } catch {
    return degraded('calendar', 'unreachable', 'Calendar feed unreachable.');
  }
}

// Every enabled feed of every calendar connector, fetched at once. One
// feed's failure never touches another's result: allSettled, and a fetch
// that throws anyway becomes a degraded result for that feed alone.
// Returns { feeds, results } with results keyed by feed id in feed order.
/**
 * @param {PlannerSettings} settings
 * @param {SourceDeps} [deps]
 */
async function calendarFetchAll(settings, deps) {
  /** @type {Array<{ feed: CalendarFeed, connector: import('./registry.js').Connector }>} */
  const jobs = [];
  for (const id of CALENDAR_SOURCES) {
    const c = CONNECTORS[id];
    for (const feed of c.feeds(settings)) if (feed.enabled && c.ready(feed, settings)) jobs.push({ feed, connector: c });
  }
  const settled = await Promise.allSettled(jobs.map(({ feed, connector }) => connector.fetchFeed(feed, settings, deps)));
  /** @type {Record<string, CalendarResult>} */
  const results = {};
  jobs.forEach(({ feed }, i) => {
    const r = settled[i];
    results[feed.id] = r.status === 'fulfilled' && r.value
      ? r.value
      : degraded('calendar', 'unreachable', 'Calendar feed unreachable.');
  });
  return { feeds: jobs.map((j) => j.feed), results };
}

// The same event in two feeds (an Outlook calendar subscribed in Google, a
// shared family calendar) shows once: keyed on uid plus the recurrence day,
// the first feed in settings order wins. Returns the kept defs and a count.
/** @param {ReadonlyArray<CalendarDef | null | undefined> | null | undefined} defs */
function dedupeCalendarDefs(defs) {
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {CalendarDef[]} */
  const out = [];
  let duplicates = 0;
  for (const d of defs || []) {
    if (!d) continue;
    const key = `${d.uid}::${d.recurrenceDay || ''}`;
    if (seen.has(key)) { duplicates += 1; continue; }
    seen.add(key);
    out.push(d);
  }
  return { defs: out, duplicates };
}

// The board's def list from the per-feed map: the feeds in the given order
// (settings order), flattened, deduplicated.
/**
 * @param {Record<string, CalendarDef[]> | null | undefined} byFeed
 * @param {string[]} [feedIds]
 */
function calendarDefsFromByFeed(byFeed, feedIds) {
  /** @type {CalendarDef[]} */
  const all = [];
  for (const id of feedIds || Object.keys(byFeed || {})) if (byFeed && byFeed[id]) all.push(...byFeed[id]);
  return dedupeCalendarDefs(all);
}

// Merge one sync's per-feed results over the previous per-feed defs. A
// healthy feed replaces its own entry; a failed feed keeps its previous one
// (never prune on a blip); a feed absent from the results (disabled or
// removed since) drops out. Results are keyed by feed id in feed order.
/**
 * @param {Record<string, CalendarDef[]> | null | undefined} prevByFeed
 * @param {Record<string, CalendarResult>} results
 */
function mergeCalendarFeeds(prevByFeed, results) {
  const ids = Object.keys(results || {});
  /** @type {Record<string, CalendarDef[]>} */
  const byFeed = {};
  /** @type {string[]} */
  const failed = [];
  /** @type {string[]} */
  const live = [];
  for (const id of ids) {
    const r = results[id];
    if (r && r.ok) { byFeed[id] = r.items || []; live.push(id); continue; }
    failed.push(id);
    if (prevByFeed && Array.isArray(prevByFeed[id])) byFeed[id] = prevByFeed[id];
  }
  const { defs, duplicates } = calendarDefsFromByFeed(byFeed, ids);
  return { byFeed, defs, duplicates, failed, live };
}

// One status for the consumers that want one (the board notice, the badge)
// plus the per-feed rows the settings tab shows. A single failing feed is a
// WARNING on an ok result (the others are live), named by the feed; every
// feed failing is a failure carrying the first feed's reason.
/**
 * @param {CalendarFeed[]} feeds
 * @param {Record<string, CalendarResult>} results
 * @param {ReturnType<typeof mergeCalendarFeeds>} merged
 * @param {Date} [now]
 */
function calendarAggregateStatus(feeds, results, merged, now) {
  const at = (now || new Date()).toISOString();
  /** @type {Record<string, CalendarFeedStatus>} */
  const perFeed = {};
  /** @param {string} id */
  const nameOf = (id) => (/** @type {Partial<CalendarFeed>} */ ((feeds || []).find((f) => f.id === id) || {})).name || id;
  for (const f of feeds || []) {
    const r = results && results[f.id];
    const kept = merged && merged.byFeed && merged.byFeed[f.id];
    perFeed[f.id] = {
      ok: !!(r && r.ok), reason: r ? r.reason || null : null, message: r ? r.message || null : null,
      warning: (r && r.warning) || null,
      count: r && r.ok ? (r.items || []).length : (kept ? kept.length : 0),
      at,
    };
  }
  if (!feeds || !feeds.length) {
    return { ok: false, reason: 'no-token', message: 'Calendar is not connected (no iCal URL).', warning: null, perFeed };
  }
  const failedLines = (merged.failed || []).map((id) => `${nameOf(id)}: ${perFeed[id].message || 'failed.'}`);
  if (!merged.live || !merged.live.length) {
    const first = /** @type {Partial<CalendarResult>} */ (results[merged.failed[0]] || {});
    return { ok: false, reason: first.reason || 'unreachable', message: failedLines.join(' '), warning: null, perFeed };
  }
  const warnings = failedLines.slice();
  for (const id of merged.live) {
    if (perFeed[id].warning) warnings.push(feeds.length > 1 ? `${nameOf(id)}: ${perFeed[id].warning}` : perFeed[id].warning);
  }
  if (merged.duplicates) {
    const n = merged.duplicates;
    warnings.push(`${n} event${n === 1 ? ' appears' : 's appear'} in more than one feed; shown once.`);
  }
  return { ok: true, reason: null, message: null, warning: warnings.length ? warnings.join(' ') : null, perFeed };
}

// The settings row's status sentence for one feed, from its last sync.
// `vault` is optional: the settings tab passes it so a feed whose address
// lives in the store still reads as connected.
// `settings` (optional, resolved) is what the Graph feed's readiness reads.
/**
 * @param {CalendarFeed | null | undefined} feed
 * @param {CalendarFeedStatus | null | undefined} st
 * @param {import('../core/secrets.js').SecretVault | null} [vault]
 * @param {PlannerSettings} [settings]
 */
function calendarFeedStatusText(feed, st, vault, settings) {
  if (feed && feed.kind === 'graph') {
    if (!outlookSignedIn(settings || {})) return 'Sign in to your Microsoft account under Outlook to connect this calendar.';
  } else if (!feed || !feedUrl(feed, vault)) return 'Paste the iCal address to connect this calendar.';
  if (feed.enabled === false) return 'Off: its events are hidden until it is switched on.';
  if (!st) return 'Not synced yet this session.';
  if (!st.ok) return `Failed: ${st.message || 'no reply.'}`;
  const n = Number(st.count) || 0;
  let text = `${n} event${n === 1 ? '' : 's'}`;
  if (st.at) text += `, synced ${fmtTimeHM(st.at)}`;
  return st.warning ? `${text}. ${st.warning}` : `${text}.`;
}

// The calendar's ConnectorResult for the sync loop: every feed fetched,
// merged over the previous per-feed defs, one status. Items are the merged,
// deduplicated defs; byFeed and perFeed ride along for the plugin state.
/**
 * @param {PlannerSettings} settings
 * @param {Record<string, CalendarDef[]> | null} [prevByFeed]
 * @param {SourceDeps} [deps]
 * @returns {Promise<CalendarResult>}
 */
async function calendarFetchDefs(settings, prevByFeed, deps) {
  const { feeds, results } = await calendarFetchAll(settings, deps);
  const merged = mergeCalendarFeeds(prevByFeed || {}, results);
  const status = calendarAggregateStatus(feeds, results, merged);
  const out = status.ok
    ? okResult('calendar', merged.defs, status.warning)
    : /** @type {CalendarResult} */ (Object.assign(degraded('calendar', status.reason, status.message), { items: merged.defs }));
  out.perFeed = status.perFeed;
  out.byFeed = merged.byFeed;
  out.feeds = feeds;
  return out;
}

export {
  parseIcs, icsParseDate, hashStr, expandOccurrences, icsEventsForWeek, CALENDAR_SWATCHES, CALENDAR_SWATCH_NAMES,
  clampSwatch, leastUsedSwatch, newCalendarId, calendarNameForUrl, normalizeCalendarFeed, calendarFeeds,
  calendarFeedConnector, calendarFeedReady, enabledCalendarFeeds, calendarFeedConfigured, GRAPH_FEED_ID,
  ensureGraphCalendarFeed, migrateCalendarSettings, calendarFeedFor, tagCalendarDefs, calendarFetchFeed,
  calendarFetchAll, dedupeCalendarDefs, calendarDefsFromByFeed, mergeCalendarFeeds, calendarAggregateStatus,
  calendarFeedStatusText, calendarFetchDefs,
};
