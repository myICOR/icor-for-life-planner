/* ICOR Planner: Time zone resolution for ICS feeds. */
import { tzOffsetMinutes } from './dates.js';

/* ========================================================================== *
 * Time zone resolution for ICS feeds (2026-09-04)
 *
 * Outlook, Exchange, and any calendar that re-exports a subscription to one
 * of them, write WINDOWS display names into TZID ("W. Australia Standard
 * Time"). Intl rejects those. Until now the rejection was caught and the wall
 * clock was reinterpreted in the machine's own zone, silently: a Perth 08:30
 * rendered as 08:30 on a Sydney machine, two hours early, with no marker.
 *
 * The resolver tries, in order: an IANA id, the CLDR Windows-to-IANA table,
 * a VTIMEZONE block from the feed itself, a fixed offset spelled inside the
 * id ("(UTC+08:00) Perth"). Whatever still fails is FLAGGED (tzUnresolved)
 * and rendered as written, never as a confident guess. A calendar-level
 * X-WR-TIMEZONE fills a MISSING TZID only; it never silently replaces an id
 * the feed did write, because a wrong zone stated with confidence is the
 * exact defect this block exists to remove.
 * ========================================================================== */

// CLDR windowsZones.xml, territory 001 rows only (the canonical IANA id per
// Windows zone). Generated from unicode-org/cldr main at commit c33a1f0a
// (2025-04-10), file typeVersion 2021a, by a one-line script over the XML.
// Regenerate the whole table rather than hand-editing rows.
/** @type {Record<string, string>} */
const WINDOWS_TZ_TO_IANA = {
  'Dateline Standard Time': 'Etc/GMT+12',
  'UTC-11': 'Etc/GMT+11',
  'Aleutian Standard Time': 'America/Adak',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Marquesas Standard Time': 'Pacific/Marquesas',
  'Alaskan Standard Time': 'America/Anchorage',
  'UTC-09': 'Etc/GMT+9',
  'Pacific Standard Time (Mexico)': 'America/Tijuana',
  'UTC-08': 'Etc/GMT+8',
  'Pacific Standard Time': 'America/Los_Angeles',
  'US Mountain Standard Time': 'America/Phoenix',
  'Mountain Standard Time (Mexico)': 'America/Mazatlan',
  'Mountain Standard Time': 'America/Denver',
  'Yukon Standard Time': 'America/Whitehorse',
  'Central America Standard Time': 'America/Guatemala',
  'Central Standard Time': 'America/Chicago',
  'Easter Island Standard Time': 'Pacific/Easter',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Canada Central Standard Time': 'America/Regina',
  'SA Pacific Standard Time': 'America/Bogota',
  'Eastern Standard Time (Mexico)': 'America/Cancun',
  'Eastern Standard Time': 'America/New_York',
  'Haiti Standard Time': 'America/Port-au-Prince',
  'Cuba Standard Time': 'America/Havana',
  'US Eastern Standard Time': 'America/Indianapolis',
  'Turks And Caicos Standard Time': 'America/Grand_Turk',
  'Paraguay Standard Time': 'America/Asuncion',
  'Atlantic Standard Time': 'America/Halifax',
  'Venezuela Standard Time': 'America/Caracas',
  'Central Brazilian Standard Time': 'America/Cuiaba',
  'SA Western Standard Time': 'America/La_Paz',
  'Pacific SA Standard Time': 'America/Santiago',
  'Newfoundland Standard Time': 'America/St_Johns',
  'Tocantins Standard Time': 'America/Araguaina',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'SA Eastern Standard Time': 'America/Cayenne',
  'Argentina Standard Time': 'America/Buenos_Aires',
  'Greenland Standard Time': 'America/Godthab',
  'Montevideo Standard Time': 'America/Montevideo',
  'Magallanes Standard Time': 'America/Punta_Arenas',
  'Saint Pierre Standard Time': 'America/Miquelon',
  'Bahia Standard Time': 'America/Bahia',
  'UTC-02': 'Etc/GMT+2',
  'Azores Standard Time': 'Atlantic/Azores',
  'Cape Verde Standard Time': 'Atlantic/Cape_Verde',
  'UTC': 'Etc/UTC',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'Sao Tome Standard Time': 'Africa/Sao_Tome',
  'Morocco Standard Time': 'Africa/Casablanca',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'W. Central Africa Standard Time': 'Africa/Lagos',
  'Jordan Standard Time': 'Asia/Amman',
  'GTB Standard Time': 'Europe/Bucharest',
  'Middle East Standard Time': 'Asia/Beirut',
  'Egypt Standard Time': 'Africa/Cairo',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'Syria Standard Time': 'Asia/Damascus',
  'West Bank Standard Time': 'Asia/Hebron',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'FLE Standard Time': 'Europe/Kiev',
  'Israel Standard Time': 'Asia/Jerusalem',
  'South Sudan Standard Time': 'Africa/Juba',
  'Kaliningrad Standard Time': 'Europe/Kaliningrad',
  'Sudan Standard Time': 'Africa/Khartoum',
  'Libya Standard Time': 'Africa/Tripoli',
  'Namibia Standard Time': 'Africa/Windhoek',
  'Arabic Standard Time': 'Asia/Baghdad',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Arab Standard Time': 'Asia/Riyadh',
  'Belarus Standard Time': 'Europe/Minsk',
  'Russian Standard Time': 'Europe/Moscow',
  'E. Africa Standard Time': 'Africa/Nairobi',
  'Iran Standard Time': 'Asia/Tehran',
  'Arabian Standard Time': 'Asia/Dubai',
  'Astrakhan Standard Time': 'Europe/Astrakhan',
  'Azerbaijan Standard Time': 'Asia/Baku',
  'Russia Time Zone 3': 'Europe/Samara',
  'Mauritius Standard Time': 'Indian/Mauritius',
  'Saratov Standard Time': 'Europe/Saratov',
  'Georgian Standard Time': 'Asia/Tbilisi',
  'Volgograd Standard Time': 'Europe/Volgograd',
  'Caucasus Standard Time': 'Asia/Yerevan',
  'Afghanistan Standard Time': 'Asia/Kabul',
  'West Asia Standard Time': 'Asia/Tashkent',
  'Ekaterinburg Standard Time': 'Asia/Yekaterinburg',
  'Pakistan Standard Time': 'Asia/Karachi',
  'Qyzylorda Standard Time': 'Asia/Qyzylorda',
  'India Standard Time': 'Asia/Calcutta',
  'Sri Lanka Standard Time': 'Asia/Colombo',
  'Nepal Standard Time': 'Asia/Katmandu',
  'Central Asia Standard Time': 'Asia/Bishkek',
  'Bangladesh Standard Time': 'Asia/Dhaka',
  'Omsk Standard Time': 'Asia/Omsk',
  'Myanmar Standard Time': 'Asia/Rangoon',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'Altai Standard Time': 'Asia/Barnaul',
  'W. Mongolia Standard Time': 'Asia/Hovd',
  'North Asia Standard Time': 'Asia/Krasnoyarsk',
  'N. Central Asia Standard Time': 'Asia/Novosibirsk',
  'Tomsk Standard Time': 'Asia/Tomsk',
  'China Standard Time': 'Asia/Shanghai',
  'North Asia East Standard Time': 'Asia/Irkutsk',
  'Singapore Standard Time': 'Asia/Singapore',
  'W. Australia Standard Time': 'Australia/Perth',
  'Taipei Standard Time': 'Asia/Taipei',
  'Ulaanbaatar Standard Time': 'Asia/Ulaanbaatar',
  'Aus Central W. Standard Time': 'Australia/Eucla',
  'Transbaikal Standard Time': 'Asia/Chita',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'North Korea Standard Time': 'Asia/Pyongyang',
  'Korea Standard Time': 'Asia/Seoul',
  'Yakutsk Standard Time': 'Asia/Yakutsk',
  'Cen. Australia Standard Time': 'Australia/Adelaide',
  'AUS Central Standard Time': 'Australia/Darwin',
  'E. Australia Standard Time': 'Australia/Brisbane',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'West Pacific Standard Time': 'Pacific/Port_Moresby',
  'Tasmania Standard Time': 'Australia/Hobart',
  'Vladivostok Standard Time': 'Asia/Vladivostok',
  'Lord Howe Standard Time': 'Australia/Lord_Howe',
  'Bougainville Standard Time': 'Pacific/Bougainville',
  'Russia Time Zone 10': 'Asia/Srednekolymsk',
  'Magadan Standard Time': 'Asia/Magadan',
  'Norfolk Standard Time': 'Pacific/Norfolk',
  'Sakhalin Standard Time': 'Asia/Sakhalin',
  'Central Pacific Standard Time': 'Pacific/Guadalcanal',
  'Russia Time Zone 11': 'Asia/Kamchatka',
  'New Zealand Standard Time': 'Pacific/Auckland',
  'UTC+12': 'Etc/GMT-12',
  'Fiji Standard Time': 'Pacific/Fiji',
  'Chatham Islands Standard Time': 'Pacific/Chatham',
  'UTC+13': 'Etc/GMT-13',
  'Tonga Standard Time': 'Pacific/Tongatapu',
  'Samoa Standard Time': 'Pacific/Apia',
  'Line Islands Standard Time': 'Pacific/Kiritimati',
};

// Strip the decorations feeds wrap around a zone id: surrounding quotes, a
// leading slash, the Mozilla and libical registry prefixes, doubled spaces.
/** @param {string | null | undefined} raw */
function normalizeTzid(raw) {
  let s = String(raw == null ? '' : raw).trim();
  s = s.replace(/^"(.*)"$/, '$1').trim();
  s = s.replace(/^\/(mozilla\.org\/[^/]+\/|freeassociation\.sourceforge\.net\/(Tzfile\/)?)/i, '');
  s = s.replace(/^\//, '');
  return s.replace(/\s+/g, ' ').trim();
}

// "(UTC+08:00) Perth" -> 480, "(UTC-03:30) Newfoundland" -> -210,
// "(UTC) Coordinated Universal Time" -> 0, anything else -> null.
/** @param {string | null | undefined} raw */
function tzidUtcPrefixOffset(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (/^\(UTC\)/i.test(s)) return 0;
  const m = /^\(UTC([+-])(\d{2}):(\d{2})\)/i.exec(s);
  if (!m) return null;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

// RFC 5545 UTC-OFFSET ("+0800", "-0330", "+053000") -> minutes east of UTC.
/** @param {string | null | undefined} s */
function icsUtcOffsetToMinutes(s) {
  const m = /^([+-])(\d{2})(\d{2})?(\d{2})?$/.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0));
}

// Does Intl know this id? Memoized: the probe constructs a formatter.
/** @type {Map<string, boolean>} */
const _ianaProbe = new Map();
/** @param {string | null | undefined} tz @returns {boolean} */
function isIanaZone(tz) {
  if (!tz) return false;
  if (_ianaProbe.has(tz)) return /** @type {boolean} */ (_ianaProbe.get(tz));
  let ok = false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); ok = true; } catch { ok = false; }
  _ianaProbe.set(tz, ok);
  return ok;
}

// A VTIMEZONE reduced to its two offsets (minutes east of UTC) names a zone
// only by its behaviour, so the search is over the IANA ids the CLDR table
// knows: the first one whose January and July offsets are the same pair, in
// either order (the southern hemisphere has its standard time in July).
/** @type {Map<string, string | null>} */
const _offsetPairMatch = new Map();
/** @param {number} standardOffset @param {number} daylightOffset @returns {string | null} */
function ianaForOffsets(standardOffset, daylightOffset) {
  const key = `${standardOffset}/${daylightOffset}`;
  if (_offsetPairMatch.has(key)) return /** @type {string | null} */ (_offsetPairMatch.get(key));
  const year = new Date().getFullYear();
  const jan = new Date(Date.UTC(year, 0, 15, 12));
  const jul = new Date(Date.UTC(year, 6, 15, 12));
  /** @type {string | null} */
  let hit = null;
  for (const tz of new Set(Object.values(WINDOWS_TZ_TO_IANA))) {
    if (!isIanaZone(tz)) continue;
    const a = tzOffsetMinutes(jan, tz);
    const b = tzOffsetMinutes(jul, tz);
    if ((a === standardOffset && b === daylightOffset) || (b === standardOffset && a === daylightOffset)) {
      hit = tz;
      break;
    }
  }
  _offsetPairMatch.set(key, hit);
  return hit;
}

// -> { tz: IANA id | null, fixedOffsetMin: minutes | null, unresolved: the id
// as written | null }. Exactly one of tz / fixedOffsetMin / unresolved is set
// for a non-empty id. `ctx.vtimezones` is what parseIcs collected from the
// feed, keyed by the VTIMEZONE's own TZID (raw and normalized).
/** @typedef {{ tzid?: string | null, standardOffset: number | null, daylightOffset: number | null }} VTimezone A feed's VTIMEZONE, reduced to its offsets (minutes east of UTC). */
/** @typedef {{ vtimezones?: Record<string, VTimezone>, defaultTz?: string | null }} TzContext What parseIcs collected from the feed. */
/** @typedef {{ tz: string | null, fixedOffsetMin: number | null, unresolved: string | null }} ResolvedTz A zone id resolved: an IANA id, a fixed offset, or the id as written. */
/** @param {string | null | undefined} tzid @param {TzContext | null | undefined} ctx @returns {ResolvedTz} */
function resolveTzid(tzid, ctx) {
  /** @type {TzContext} */
  const c = ctx || {};
  const raw = String(tzid == null ? '' : tzid).trim();
  const name = normalizeTzid(raw);
  const none = { tz: null, fixedOffsetMin: null, unresolved: null };
  if (!name) return none;
  if (isIanaZone(name)) return { tz: name, fixedOffsetMin: null, unresolved: null };
  const mapped = WINDOWS_TZ_TO_IANA[name];
  if (mapped) return { tz: mapped, fixedOffsetMin: null, unresolved: null };
  const vt = c.vtimezones ? (c.vtimezones[raw] || c.vtimezones[name] || null) : null;
  if (vt) {
    if (vt.standardOffset != null && vt.daylightOffset != null) {
      const tz = ianaForOffsets(vt.standardOffset, vt.daylightOffset);
      if (tz) return { tz, fixedOffsetMin: null, unresolved: null };
    }
    // STANDARD only, or a pair no known zone produces: a fixed offset, no DST.
    if (vt.standardOffset != null) return { tz: null, fixedOffsetMin: vt.standardOffset, unresolved: null };
  }
  const prefixed = tzidUtcPrefixOffset(name);
  if (prefixed != null) return { tz: null, fixedOffsetMin: prefixed, unresolved: null };
  return { tz: null, fixedOffsetMin: null, unresolved: raw };
}

// The one warning line the board shows after a sync with unresolved zones.
// One line for the whole feed, never a Notice per event.
/** @param {Array<{ tzUnresolved?: string | null } | null | undefined> | null | undefined} defs */
function calendarTzWarning(defs) {
  const flagged = (defs || []).filter((d) => d && d.tzUnresolved);
  if (!flagged.length) return null;
  const n = flagged.length;
  return `${n} event${n === 1 ? ' uses' : 's use'} an unknown time zone (${flagged[0].tzUnresolved}); times are shown as written.`;
}

export {
  WINDOWS_TZ_TO_IANA, normalizeTzid, tzidUtcPrefixOffset, icsUtcOffsetToMinutes, isIanaZone, ianaForOffsets,
  resolveTzid, calendarTzWarning,
};
