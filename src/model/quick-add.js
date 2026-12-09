/* ICOR Planner: Quick add parsing, the day's hours and the day's highlight. */
import { MANUAL_SOURCE, isSyncedSource, canPushToSource } from '../sources/registry.js';
import { DAY_NAMES } from '../core/secrets.js';
import { DEFAULT_SETTINGS } from '../core/structure.js';
import { localDayStr, todayStr, mondayOf, addDays, weekDays, fmtDayNum } from '../util/dates.js';
import { durationMinutesOf, isDone } from './items.js';
import { markerState } from './checklists.js';
import { capitalize } from './routines.js';
import { isoWeekOf } from './weeks.js';
import { kindOfParsed, summarySplitText } from '../views/today.js';

/* ========================================================================== *
 * Quick add (0.20.0): one line in, one task out
 *
 * The Planner on its own, with nothing connected, has to be as quick as a
 * task app: "Call the plumber tomorrow afternoon p2" is a task planned on
 * tomorrow's afternoon with priority 2, and the title is "Call the plumber".
 * One parser for every place a task is typed: the tray's field, the add row
 * on each lane and the Add a task command.
 *
 * What it reads, in English and German, as whole words only:
 *   - the day it is planned on: today, tomorrow, heute, morgen, übermorgen,
 *     tonight, a weekday (full name, or the three letters for Monday to
 *     Friday), "next <weekday>", "next week", "this weekend", "in 3 days",
 *     30.11., 30.11.2026, 2026-11-30. "on" and "am" in front of a day are
 *     part of it ("on friday", "am freitag").
 *   - the half: morning, afternoon, evening, vormittag(s), nachmittag(s),
 *     abends, or a time (15:00, 3pm) placed by the split time.
 *   - priority: p1 to p4, or !1 to !4.
 *   - a due date: "due", "bis" or "fällig" followed by any day form above.
 *   - how long it takes (1.1.0): 30m, 45min, 1h, 1h30, 1.5h, 2std.
 *   - the kind (1.5.2): "speedy" or "task", also "as a speedy", "as speedy",
 *     "as a task", "as task", any case. A kind word counts only where it
 *     reads as a label, not as a word of the title: when it stands at the
 *     end of the line (nothing after it but words read above: a day, a half,
 *     a time, a duration, a priority) or right next to a duration ("speedy
 *     10m", "10m speedy"). After "the", "a", "my" and the like it is part of
 *     the title ("Plan the task list review friday 1h" plans a task called
 *     "Plan the task list review"). One kind per line, the last one that
 *     counts. "#speedy" counts anywhere. The kind is never a day: it is
 *     neither in the title nor in api.parse's `when`.
 * What is read comes out of the title; anything else stays in it. Two-letter
 * German weekdays (do, so, mi) and bare am/pm are left alone on purpose: they
 * are everyday words ("do the dishes", "am Freitag").
 * ========================================================================== */

/** @typedef {import('./completion.js').BoardItem} BoardItem */
/** @typedef {{ today?: string | null, splitHour?: number, nowHour?: number } | null | undefined} QuickAddOptions */
/**
 * @typedef {object} QuickAddParse What a typed line plans (parseQuickAdd; parseWhen has no title).
 * @property {string} [title]
 * @property {string | null} day
 * @property {'am' | 'pm' | null} half
 * @property {number | null} priority
 * @property {string | null} due
 * @property {number | null} duration minutes
 * @property {'speedy' | 'task' | null} kind
 */
/** @typedef {ReturnType<typeof parseTaskLine>} TaskLineParse api.parse's answer. */
/** @typedef {{ minutes: number, timed: number, untimed: number }} DayLoad */
/** @typedef {{ deep: number, shallow: number, count: number }} DaySplitSummary Deep and shallow work on a day, and its count. */
/** @typedef {{ source: string, id: string, status: string, reopenPending: boolean }} ReconcileItem */

/** @type {Record<string, number>} */
const QA_WEEKDAYS = {
  monday: 0, mon: 0, montag: 0,
  tuesday: 1, tue: 1, tues: 1, dienstag: 1,
  wednesday: 2, wed: 2, mittwoch: 2,
  thursday: 3, thu: 3, thur: 3, thurs: 3, donnerstag: 3,
  friday: 4, fri: 4, freitag: 4,
  saturday: 5, samstag: 5, sonnabend: 5,
  sunday: 6, sonntag: 6,
};
/** @type {Record<string, 'am' | 'pm'>} */
const QA_HALVES = {
  morning: 'am', vormittag: 'am', vormittags: 'am', morgens: 'am',
  afternoon: 'pm', evening: 'pm', nachmittag: 'pm', nachmittags: 'pm', abends: 'pm', abend: 'pm',
};
const QA_DUE_WORDS = new Set(['due', 'bis', 'fällig', 'faellig']);
// 1.4.0: "#speedy" makes the line a Speedy, wherever it stands. The bare
// kind words (1.5.2) count only where they read as a label: qaKindAt.
const QA_SPEEDY_WORDS = new Set(['#speedy']);
/** @type {Record<string, 'speedy' | 'task'>} */
const QA_KIND_WORDS = { speedy: 'speedy', task: 'task' };
// Words that make the next kind word part of the title: "the task list".
const QA_KIND_TITLE_WORDS = new Set(['a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your', 'our', 'their', 'his', 'her', 'its', 'one', 'each', 'every', 'next', 'last', 'first', 'new']);

// The kind phrase ending at norm[end]: "speedy", "as speedy", "as a speedy"
// (and "task"). Returns { kind, from } (the phrase is norm[from..end]) or null.
/** @param {string[]} norm @param {number} end @returns {{ kind: 'speedy' | 'task', from: number } | null} */
function qaKindPhraseEndingAt(norm, end) {
  const kind = QA_KIND_WORDS[norm[end]];
  if (!kind) return null;
  if (end >= 2 && norm[end - 2] === 'as' && (norm[end - 1] === 'a' || norm[end - 1] === 'an')) return { kind, from: end - 2 };
  if (end >= 1 && norm[end - 1] === 'as') return { kind, from: end - 1 };
  return { kind, from: end };
}
const QA_ON_WORDS = new Set(['on', 'am']);
const QA_NEXT_WORDS = new Set(['next', 'nächsten', 'nächster', 'nächste', 'naechsten', 'naechster', 'naechste']);

// The weekday `idx` (Mon=0) on or after `today`: "friday" on a Friday is
// today, the way a person means it when planning the day they are in.
/** @param {string} today @param {number} idx */
function qaWeekdayOnOrAfter(today, idx) {
  const todayIdx = (new Date(today + 'T12:00:00').getDay() + 6) % 7;
  return addDays(today, (idx - todayIdx + 7) % 7);
}

/** @param {number} y @param {number} m @param {number} d @returns {string | null} */
function qaValidDay(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return localDayStr(dt);
}

// A day expression starting at tokens[i]. Returns { day, half, used } or null.
/** @param {string[]} tokens @param {number} i @param {string} today @returns {{ day: string, half: 'am' | 'pm' | null, used: number } | null} */
function qaDayAt(tokens, i, today) {
  const t = tokens[i];
  const n1 = tokens[i + 1];
  const n2 = tokens[i + 2];
  if (t === undefined) return null;
  if (t === 'today' || t === 'heute') return { day: today, half: null, used: 1 };
  if (t === 'tonight') return { day: today, half: 'pm', used: 1 };
  if (t === 'tomorrow' || t === 'tmrw' || t === 'morgen') return { day: addDays(today, 1), half: null, used: 1 };
  if (t === 'übermorgen' || t === 'uebermorgen') return { day: addDays(today, 2), half: null, used: 1 };
  if (t in QA_WEEKDAYS) return { day: qaWeekdayOnOrAfter(today, QA_WEEKDAYS[t]), half: null, used: 1 };
  if (QA_NEXT_WORDS.has(t)) {
    if (n1 === 'week' || n1 === 'woche') return { day: addDays(mondayOf(today), 7), half: null, used: 2 };
    if (n1 in QA_WEEKDAYS) return { day: addDays(addDays(mondayOf(today), 7), QA_WEEKDAYS[n1]), half: null, used: 2 };
    return null;
  }
  if ((t === 'this' && n1 === 'weekend') || (t === 'dieses' && n1 === 'wochenende')) {
    const sat = qaWeekdayOnOrAfter(today, 5);
    const todayIdx = (new Date(today + 'T12:00:00').getDay() + 6) % 7;
    return { day: todayIdx === 6 ? today : sat, half: null, used: 2 };
  }
  if (t === 'in' && /^\d{1,3}$/.test(n1 || '') && (n2 === 'days' || n2 === 'day' || n2 === 'tagen' || n2 === 'tag')) {
    return { day: addDays(today, Number(n1)), half: null, used: 3 };
  }
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) { const day = qaValidDay(Number(m[1]), Number(m[2]), Number(m[3])); return day ? { day, half: null, used: 1 } : null; }
  // 30.11. or 30.11.2026 (never 30.11 alone: "2.5" is a number, not a day)
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})?$/.exec(t);
  if (m) {
    const [ty] = today.split('-').map(Number);
    let y = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : ty;
    let day = qaValidDay(y, Number(m[2]), Number(m[1]));
    // Without a year, a day already past this year is next year's.
    if (day && !m[3] && day < today) day = qaValidDay(y + 1, Number(m[2]), Number(m[1]));
    return day ? { day, half: null, used: 1 } : null;
  }
  return null;
}

// A time token placed in a half by the split hour: 15:00, 9:30, 3pm, 11am.
/** @param {string} t @param {number} splitHour @returns {'am' | 'pm' | null} */
function qaHalfOfTime(t, splitHour) {
  let m = /^(\d{1,2}):(\d{2})$/.exec(t);
  /** @type {number | null} */
  let h = null;
  if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) h = Number(m[1]);
  m = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/.exec(t);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) h = (Number(m[1]) % 12) + (m[3] === 'pm' ? 12 : 0);
  if (h == null) return null;
  return h < splitHour ? 'am' : 'pm';
}

// The half a task goes in when the line names a day but no half: the half we
// are in when that day is today, the morning on any other day.
/** @param {string} day @param {string} today @param {number} nowHour @param {number} splitHour @returns {'am' | 'pm'} */
function qaDefaultHalf(day, today, nowHour, splitHour) {
  return day === today && nowHour >= splitHour ? 'pm' : 'am';
}

// A duration token (1.1.0): 30m, 45min, 1h, 2std, 1h30, 1h30m, 1.5h.
// Minutes, or null. Never a time of day: "3pm" and "15:00" are times.
const QA_DURATION_MAX = 16 * 60;
/** @param {string | null | undefined} t @returns {number | null} */
function qaDurationOf(t) {
  const s = String(t == null ? '' : t).toLowerCase();
  /** @type {number | null} */
  let min = null;
  let m = /^(\d{1,3})(?:m|min|mins)$/.exec(s);
  if (m) min = Number(m[1]);
  m = /^(\d{1,2})(?:h|std)(?:(\d{1,2})(?:m|min)?)?$/.exec(s);
  if (m) min = Number(m[1]) * 60 + (m[2] ? Number(m[2]) : 0);
  m = /^(\d{1,2})[.,](\d)(?:h|std)$/.exec(s);
  if (m) min = Math.round((Number(m[1]) + Number(m[2]) / 10) * 60);
  if (min == null || !(min > 0) || min > QA_DURATION_MAX) return null;
  return min;
}

// A duration as people write it: 30m, 1h, 1h 30m.
/** @param {number | string | null | undefined} min */
function fmtDuration(min) {
  const n = Math.round(Number(min));
  if (!Number.isFinite(n) || n <= 0) return '0h';
  const h = Math.floor(n / 60);
  const m = n % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

// The same duration in words, for a screen reader: "1 hour 30 minutes".
/** @param {number | string | null | undefined} min */
function fmtDurationWords(min) {
  const n = Math.max(0, Math.round(Number(min) || 0));
  const h = Math.floor(n / 60);
  const m = n % 60;
  const parts = [];
  if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
  if (m || !h) parts.push(`${m} minute${m === 1 ? '' : 's'}`);
  return parts.join(' ');
}

// The reader every typed line goes through: what it plans and which of its
// words it used. parseQuickAdd keeps the rest as the title; parseWhen (the
// API's `when`) has no title and ignores what it did not read.
/** @param {string | null | undefined} text @param {QuickAddOptions} opts */
function qaRead(text, opts) {
  const o = opts || {};
  const today = o.today || todayStr();
  const splitHour = Number.isFinite(o.splitHour) ? o.splitHour : 13;
  const raw = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
  // Compare lower case, trailing commas and full stops off ("Friday," "morgen.");
  // a date's own trailing dot ("30.11.") is kept.
  const norm = raw.map((w) => {
    const l = w.toLowerCase();
    return /^\d{1,2}\.\d{1,2}\.(\d{2,4})?$/.test(l) ? l : l.replace(/[,;.!?]+$/, '');
  });
  // `!1` keeps its mark: it is the priority, not punctuation.
  const prioTok = raw.map((w) => w.toLowerCase().replace(/[,;.]+$/, ''));
  const used = /** @type {boolean[]} */ (new Array(raw.length).fill(false));
  // 1.5.2: the words that said the kind; they are read, but they plan nothing.
  const kindUsed = /** @type {boolean[]} */ (new Array(raw.length).fill(false));
  /** @type {QuickAddParse} */
  const out = { title: '', day: null, half: null, priority: null, due: null, duration: null, kind: null };
  /** @param {number} from @param {number} count */
  const take = (from, count) => { for (let k = from; k < from + count; k++) used[k] = true; };

  for (let i = 0; i < raw.length; i++) {
    if (used[i]) continue;
    const t = norm[i];
    // a Speedy (1.4.0): the tag itself
    if (QA_SPEEDY_WORDS.has(t) && out.kind == null) { out.kind = 'speedy'; take(i, 1); kindUsed[i] = true; continue; }
    // priority
    const pm = /^[p!]([1-4])$/.exec(prioTok[i]);
    if (pm && out.priority == null) { out.priority = Number(pm[1]); take(i, 1); continue; }
    // duration (1.1.0)
    const dur = out.duration == null ? qaDurationOf(t) : null;
    if (dur != null) { out.duration = dur; take(i, 1); continue; }
    // due <day>
    if (QA_DUE_WORDS.has(t) && out.due == null) {
      const d = qaDayAt(norm, i + 1, today);
      if (d) { out.due = d.day; take(i, 1 + d.used); i += d.used; continue; }
    }
    // on/am <day>
    if (QA_ON_WORDS.has(t) && out.day == null) {
      const d = qaDayAt(norm, i + 1, today);
      if (d) { out.day = d.day; if (d.half && !out.half) out.half = d.half; take(i, 1 + d.used); i += d.used; continue; }
    }
    // <day>
    if (out.day == null) {
      const d = qaDayAt(norm, i, today);
      if (d) { out.day = d.day; if (d.half && !out.half) out.half = d.half; take(i, d.used); i += d.used - 1; continue; }
    }
    // half word or time
    if (out.half == null) {
      if (t in QA_HALVES) { out.half = QA_HALVES[t]; take(i, 1); continue; }
      const th = qaHalfOfTime(t, splitHour);
      if (th) { out.half = th; take(i, 1); continue; }
    }
  }
  // The kind (1.5.2), once the planning words are known: the last kind
  // phrase that stands at the end (only read words after it) or right
  // next to the duration, and not after "the", "a", "my"...
  if (out.kind == null) {
    /** @param {number} k */
    const isDur = (k) => k >= 0 && k < raw.length && used[k] && out.duration != null && qaDurationOf(norm[k]) != null;
    for (let end = raw.length - 1; end >= 0; end--) {
      if (used[end]) continue;
      const ph = qaKindPhraseEndingAt(norm, end);
      if (!ph) continue;
      let from = ph.from;
      // "as" / "as a" in front only when they are free words.
      while (from < end && used[from]) from++;
      const bare = from === end;
      if (bare && end > 0 && !used[end - 1] && QA_KIND_TITLE_WORDS.has(norm[end - 1])) continue;
      let trailing = true;
      for (let k = end + 1; k < raw.length; k++) if (!used[k]) { trailing = false; break; }
      if (!trailing && !isDur(from - 1) && !isDur(end + 1)) continue;
      out.kind = ph.kind;
      for (let k = from; k <= end; k++) { used[k] = true; kindUsed[k] = true; }
      break;
    }
  }
  return { raw, used, kindUsed, out };
}

// The day and half a read line settles on: a half without a day is today's
// half, a day without a half gets the default one.
/** @param {QuickAddParse} out @param {QuickAddOptions} opts */
function qaSettle(out, opts) {
  const o = opts || {};
  const today = o.today || todayStr();
  const splitHour = Number.isFinite(o.splitHour) ? o.splitHour : 13;
  const nowHour = Number.isFinite(o.nowHour) ? o.nowHour : new Date().getHours();
  if (out.half && !out.day) out.day = today;
  if (out.day && !out.half) out.half = qaDefaultHalf(out.day, today, nowHour, splitHour);
  return out;
}

/** @param {string | null | undefined} text @param {QuickAddOptions} [opts] @returns {QuickAddParse} */
function parseQuickAdd(text, opts) {
  const { raw, used, out } = qaRead(text, opts);
  out.title = raw.filter((_, k) => !used[k]).join(' ').trim();
  // A line that is nothing but a date is a task called that, not an empty task.
  if (!out.title) return { title: raw.join(' '), day: null, half: null, priority: null, due: null, duration: null, kind: null };
  return qaSettle(out, opts);
}

// The `when` of api.addTask (1.1.0): the same words the field reads, with
// no title around them. "tomorrow morning", "friday p1 30m", "15.12.".
// Words it does not know are left out; nothing is guessed from them.
/** @param {string | null | undefined} text @param {QuickAddOptions} [opts] @returns {QuickAddParse} */
function parseWhen(text, opts) {
  const { out } = qaRead(text, opts);
  delete out.title;
  return qaSettle(out, opts);
}

// A note's line as plain words (1.2.0), for api.parse: a wikilink is the
// words it shows ([[Garden Shed]] -> Garden Shed, [[Projects/Garden Shed|the
// shed]] -> the shed, [[Garden Shed#Plan]] -> Garden Shed), an embed the
// same, a Markdown link its text, and a list or task mark at the start of
// the line ("- ", "- [ ] ", "1. ") left off.
/** @param {string | null | undefined} text */
function plainLineText(text) {
  let s = String(text == null ? '' : text);
  s = s.replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(?:\[[ xX/-]\]\s+)?/, '');
  s = s.replace(/!?\[\[([^\]|]*?)(?:\|([^\]]*))?\]\]/g, (/** @type {string} */ m, /** @type {string} */ target, /** @type {string | undefined} */ alias) => {
    if (alias && alias.trim()) return alias.trim();
    const t = String(target).split('#')[0].split('^')[0];
    const base = t.split('/').pop().replace(/\.md$/i, '').trim();
    return base || String(target).replace(/^[#^]+/, '').trim();
  });
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  return s.replace(/\s+/g, ' ').trim();
}

// api.parse (1.2.0): a line as Add a task reads it, for a caller that
// pre-fills its own task dialog (ICOR Objects, from a daily note's line).
// `title` is the line without the date, half, duration and priority words
// (wikilinks as plain words); `when` is the words that plan it, in the
// line's order, so api.addTask({ title, when }) plans it the same (the
// duration is apart, as durationMinutes); `plannedDay` and `plannedHalf`
// are where it lands, settled the way the field settles them. A line that
// is nothing but a date is a task called that, planned nowhere.
/** @param {string | null | undefined} text @param {QuickAddOptions} [opts] */
function parseTaskLine(text, opts) {
  const plain = plainLineText(text);
  /** @type {{ title: string, when: string | null, plannedDay: string | null, plannedHalf: 'am' | 'pm' | null, durationMinutes: number | null, priority: number | null, kind: 'speedy' | 'task' | null }} */
  const none = { title: plain, when: null, plannedDay: null, plannedHalf: null, durationMinutes: null, priority: null, kind: null };
  if (!plain) return none;
  const { raw, used, kindUsed, out } = qaRead(plain, opts);
  const title = raw.filter((_, k) => !used[k]).join(' ').replace(/[\s,;:]+$/, '').trim();
  if (!title) return none;
  /** @param {string} w */
  const isDuration = (w) => qaDurationOf(w.toLowerCase().replace(/[,;.!?]+$/, '')) != null;
  // 1.5.2: the kind words are the kind, never part of `when`.
  const whenWords = raw
    .filter((w, k) => used[k] && !kindUsed[k] && !(out.duration != null && isDuration(w)))
    .map((w) => (/^\d{1,2}\.\d{1,2}\.(\d{2,4})?$/.test(w) ? w : w.replace(/[,;.!?]+$/, '')));
  const settled = qaSettle(out, opts);
  return {
    title,
    when: whenWords.length ? whenWords.join(' ') : null,
    plannedDay: settled.day || null,
    plannedHalf: settled.half === 'am' || settled.half === 'pm' ? settled.half : null,
    durationMinutes: durationMinutesOf(settled.duration),
    priority: Number.isFinite(settled.priority) ? settled.priority : null,
    // 1.4.0: 'speedy' when the line says so or takes under 15 minutes;
    // 1.5.2: 'task' when the line says "task" (it wins over the minutes).
    kind: out.kind === 'task' ? 'task' : (kindOfParsed(settled) === 'speedy' ? 'speedy' : null),
  };
}

// What the parser understood, as one line under the field: "Planned
// tomorrow · afternoon · P2 · Due Fri 4.12." Empty when it read nothing.
// `opts.showPriority` (1.10.0): p1 to p4 is still read from the line, and
// said back only when the Advanced setting Show priority labels is on.
/** @param {QuickAddParse | null | undefined} parsed @param {string} today @param {{ showPriority?: boolean } | null | undefined} [opts] */
function quickAddSummary(parsed, today, opts) {
  if (!parsed) return '';
  const showPriority = !!(opts && opts.showPriority === true);
  /** @type {string[]} */
  const parts = [];
  /** @param {string} d */
  const dayWord = (d) => {
    if (d === today) return 'today';
    if (d === addDays(today, 1)) return 'tomorrow';
    const idx = (new Date(d + 'T12:00:00').getDay() + 6) % 7;
    return `${capitalize(DAY_NAMES[idx].toLowerCase())} ${fmtDayNum(d)}`;
  };
  if (parsed.day) parts.push(`Planned ${dayWord(parsed.day)}`);
  if (parsed.half) parts.push(parsed.half === 'am' ? 'morning' : 'afternoon');
  if (parsed.priority && showPriority) parts.push(`P${parsed.priority}`);
  if (parsed.duration) parts.push(fmtDuration(parsed.duration));
  if (kindOfParsed(parsed) === 'speedy') parts.push(parsed.kind === 'speedy' ? 'Speedy' : 'Speedy (under 15 min)');
  if (parsed.due) parts.push(`Due ${dayWord(parsed.due)}`);
  return parts.join(' · ');
}

// The add fields' hints (1.10.0): "p1 to p4" only while priority labels
// show; the line is read the same either way. Pure.
/** @param {boolean} showPriority */
function quickAddHint(showPriority) {
  return `Say when: today, tomorrow, friday, next week, 15.12. Add morning or afternoon,${showPriority ? ' p1 to p4,' : ''} how long (30m, 1h30), or due friday.`;
}
/** @param {boolean} showPriority */
function projectAddHint(showPriority) {
  return `Say when: today, tomorrow, friday, 15.12. Add morning or afternoon,${showPriority ? ' p1 to p4,' : ''} how long (30m, 1h30).`;
}
// Whether the interface shows priority labels (1.10.0): off unless the
// Advanced setting says so. Pure.
/** @param {{ showPriorityLabels?: boolean } | null | undefined} settings */
function showsPriority(settings) { return !!(settings && settings.showPriorityLabels === true); }
// The priority rank a task's check is drawn with: its own while labels
// show, else the neutral one (5). Pure.
/** @param {{ priority: number } | null | undefined} item @param {{ showPriorityLabels?: boolean } | null | undefined} settings */
function shownPriorityRank(item, settings) { return showsPriority(settings) && item ? item.priority : 5; }

// The half we are in now, for "plan it today" from a menu or Left over.
/** @param {number} splitHour @param {number} [nowHour] @returns {'am' | 'pm'} */
function currentHalf(splitHour, nowHour) {
  const h = Number.isFinite(nowHour) ? nowHour : new Date().getHours();
  return h >= (Number.isFinite(splitHour) ? splitHour : 13) ? 'pm' : 'am';
}

// Open tasks planned on a day before today: what Todoist calls overdue. The
// planner keeps them on their old day; the tray lists them under LEFT OVER
// with one action to bring them all to today. Ghosts are history, not work.
/** @param {BoardItem[]} items @param {string} today */
function leftOverItems(items, today) {
  return items
    .filter((i) => i.plannedDay && i.plannedDay < today && !isDone(i) && i.ghost !== true)
    .sort((a, b) => (a.plannedDay === b.plannedDay
      ? (a.plannedHalf === b.plannedHalf ? a.plannedOrder - b.plannedOrder : (a.plannedHalf === 'am' ? -1 : 1))
      : a.plannedDay.localeCompare(b.plannedDay)));
}

// The days of a week the board shows: Monday to Friday, the weekend when the
// setting says so, and today always. On a Saturday with weekends hidden the
// board used to show a week that had no today in it.
/** @param {string} weekStart @param {boolean} showWeekend @param {string} today */
function visibleWeekDays(weekStart, showWeekend, today) {
  return weekDays(weekStart).filter((d, i) => showWeekend || i < 5 || d === today);
}

/* ---- the day's hours (1.1.0) ----------------------------------------------
 * A task can say how long it takes (duration_minutes). Each day on the
 * board adds up the tasks planned on it, done ones included (they were part
 * of the day's plan), finished occurrences of a series left out (they are
 * history, drawn as ghosts), and shows the sum against the hours a day
 * holds, a setting. Events and routines have their own times on the board
 * and are not counted: the check is the 4 to 6 hours of task work a day.
 */
/** @param {{ dayCapacityHours?: number | string | null } | null | undefined} settings */
function dayCapacityHoursOf(settings) {
  const n = Number(settings && settings.dayCapacityHours);
  return Number.isFinite(n) && n > 0 && n <= 24 ? n : DEFAULT_SETTINGS.dayCapacityHours;
}

// -> { minutes, timed, untimed } for one day.
/** @param {Array<BoardItem | null | undefined> | null | undefined} items @param {string} day @returns {DayLoad} */
function dayLoad(items, day) {
  let minutes = 0;
  let timed = 0;
  let untimed = 0;
  for (const it of items || []) {
    if (!it || it.ghost === true || it.plannedDay !== day) continue;
    const m = durationMinutesOf(it.durationMinutes);
    if (m) { minutes += m; timed += 1; } else untimed += 1;
  }
  return { minutes, timed, untimed };
}

// What the day's head says about its hours, or null when no task on it has
// a time yet (a "0h" on every day is noise, not a check).
/** @param {DayLoad | null | undefined} load @param {number} capacityHours @param {DaySplitSummary | null} [summary] */
function dayLoadChip(load, capacityHours, summary) {
  if (!load || !load.minutes) return null;
  const capMin = Math.round(capacityHours * 60);
  const over = load.minutes > capMin;
  const capText = fmtDuration(capMin);
  const text = over ? `${fmtDuration(load.minutes)} of ${capText}, over` : `${fmtDuration(load.minutes)} of ${capText}`;
  let label = `${fmtDurationWords(load.minutes)} of tasks planned, of ${fmtDurationWords(capMin)} a day`;
  if (over) label += `: ${fmtDurationWords(load.minutes - capMin)} too many`;
  if (load.untimed) label += `. ${load.untimed} task${load.untimed === 1 ? '' : 's'} without a time`;
  // 1.4.0: deep work (Tasks) and shallow work (Speedies), and the count.
  if (summary) label += `. ${summarySplitText(summary)}`;
  return { text, over, label };
}

/* ---- the day's highlight on the board (1.1.0) ------------------------------
 * The week note keeps one highlight a day. The board shows it on its day:
 * today's and tomorrow's take input (tomorrow's so it can be set the evening
 * before), every other day shows what it says and nothing more.
 */
/** @param {string} day @param {string} today */
function highlightEditable(day, today) {
  return day === today || day === addDays(today, 1);
}

// The ISO weeks a board needs the notes of: every day it shows, and today
// and tomorrow, whose highlights it can set.
/** @param {string[] | null | undefined} days @param {string} today */
function boardWeeks(days, today) {
  /** @type {string[]} */
  const out = [];
  for (const d of [...(days || []), today, addDays(today, 1)]) {
    const iso = isoWeekOf(d);
    if (iso && !out.includes(iso)) out.push(iso);
  }
  return out;
}

// The highlight row of a day out of loaded week models (iso -> model|null):
// { date, text, done } with empty text when nothing is set.
/** @param {Map<string | null, import('./weeks.js').WeekModel | null> | null | undefined} models @param {string} day @returns {import('./weeks.js').DayHighlight} */
function highlightOn(models, day) {
  const model = models && models.get ? models.get(isoWeekOf(day)) : null;
  const hit = model && Array.isArray(model.highlights) ? model.highlights.find((h) => h.date === day) : null;
  return hit ? { date: day, text: hit.text || '', done: hit.done || '' } : { date: day, text: '', done: '' };
}

// Ticking a highlight on the board: done when it is not, back to open when
// it is. "Not done" is the week tab's third state; from there a tick is done.
/** @param {string | null | undefined} done */
function highlightTickMarker(done) {
  return markerState(done) === 'done' ? '_' : 'Y';
}

// What the card menu may change on this task. A hand-made task: everything.
// A synced one: only what goes back to its source (Push edits to source on,
// a source that takes edits), because the next sync would undo anything
// else; the due date only when the task is known not to repeat, since moving
// one occurrence of a series is the source's business. Delete is for a
// hand-made task only: a synced one is deleted where it lives.
/** @param {Pick<BoardItem, 'source' | 'recurring'> | null | undefined} item @param {{ pushEdits?: boolean, showPriorityLabels?: boolean } | null | undefined} settings */
function cardEditCaps(item, settings) {
  const manual = item && item.source === MANUAL_SOURCE;
  const pushes = !!(item && settings && settings.pushEdits && isSyncedSource(item.source) && canPushToSource(item.source));
  return {
    title: manual || pushes,
    // 1.10.0: no priority labels unless Show priority labels is on.
    priority: (manual || pushes) && showsPriority(settings),
    due: manual || (pushes && item.recurring === false),
    delete: manual,
  };
}

// Which of `allItems` a HEALTHY fetch of `source` proves are finished.
//
// The guard that matters is the first one: a source only ever reconciles its
// OWN items. A manual item is invisible to every sync run, including one whose
// external_id happens to look like the id of a task that just vanished from
// Todoist. Extracted as a pure function so that invariant is a test and not a
// comment.
/**
 * @template {ReconcileItem} T
 * @param {string} source
 * @param {T[] | null | undefined} allItems
 * @param {Set<string>} openIds
 * @param {(item: T) => boolean} [inScope]
 * @returns {T[]}
 */
function reconcileStaleIds(source, allItems, openIds, inScope) {
  if (!isSyncedSource(source)) return [];
  /** @type {T[]} */
  const out = [];
  for (const it of allItems || []) {
    if (it.source !== source) continue;
    if (openIds.has(it.id)) continue;
    if (it.status === 'done') continue;
    // Reopened here, not yet confirmed by the source: re-marking it done now
    // would undo the uncheck before the reopen has round-tripped.
    if (it.reopenPending === true) continue;
    // Outside what the fetch just asked for: its absence is the filter
    // talking, not the source. Optional, because only ClickUp has a query
    // the member can narrow.
    if (typeof inScope === 'function' && !inScope(it)) continue;
    out.push(it);
  }
  return out;
}

// Does an absent item's shadow speak for the query that just ran?
//
// A shadow is rewritten with the current scope every time the source returns
// the item, so a shadow carrying a DIFFERENT scope was last confirmed under a
// different question: switching ClickUp subtasks off, pinning a workspace, or
// putting a token for another account in the settings all make items vanish
// from the open set without anything having been completed.
//
// No scope on either side is a yes: a source whose query never narrows passes
// none, and a shadow written before scopes existed has none. That second case
// is a one-sync window on upgrade only, because every item the source still
// returns is stamped before reconcile runs in the same pass.
/** @param {{ scope?: string | null } | null | undefined} shadow @param {string | null | undefined} scope */
function scopeAgrees(shadow, scope) {
  if (!scope) return true;
  const was = shadow && shadow.scope;
  if (!was) return true;
  return was === scope;
}

export {
  QA_HALVES, qaWeekdayOnOrAfter, qaHalfOfTime, QA_DURATION_MAX, qaDurationOf, fmtDuration, fmtDurationWords,
  parseQuickAdd, parseWhen, plainLineText, parseTaskLine, quickAddSummary, quickAddHint, projectAddHint,
  showsPriority, shownPriorityRank, currentHalf, leftOverItems, visibleWeekDays, dayCapacityHoursOf, dayLoad,
  dayLoadChip, highlightEditable, boardWeeks, highlightOn, highlightTickMarker, cardEditCaps, reconcileStaleIds,
  scopeAgrees,
};
