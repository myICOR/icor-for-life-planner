/* ICOR Planner: Habits. */
import { TFile } from '../obsidian.js';
import { HABIT_TYPE, HABIT_LOG_TYPE } from '../constants.js';
import { HABIT_GOAL_FIELD_DEFAULT } from '../core/structure.js';
import { todayStr, addDays } from '../util/dates.js';
import { splitLogLines, formatLogRow, parseLogTable, logRowFor, markerState, upsertLogRow } from './checklists.js';
import {
  WEEKDAY_CODES, capitalize, dayCode, normalizeWeekdays, routineDefaultsOf, routineWeekdaysDefaultOf,
  stripFrontmatter,
} from './routines.js';
import { PROJECT_TYPE } from '../projects/projects.js';

/* ========================================================================== *
 * Habits (2026-09-04; the My Life habit is the habit since 0.21.0)
 *
 * The habits module. A habit is one yes or no per day, and it is ONE object:
 * the person's `type: habit` note in My Life (the habit type's folder),
 * the way the ICOR method has it (a Goal is carried by Projects or Habits).
 * Its cadence, its days and its status are fields on that note; the HABITS
 * tab writes them there, through processFrontMatter, one field at a time.
 *
 * The check-ins live in the habit note too (1.9.0), the way a routine keeps
 * its log: a "## Check-ins" section at the END of the note, the habit-log
 * sentinel and the table under it (schema=streak: date, marker, note;
 * schema=process: date, marker, trigger), newest on top, streaks computed
 * and never stored. The section is added on the first check-in. The planner
 * writes rows in that one section and nothing else of the body: the
 * person's words above it stay as they are, byte for byte.
 *
 * Until 1.8.x the check-ins were a `type: habit-log` note per habit under
 * <planner folder>/Habits/ ("<habit> log"). Such a log is merged into its
 * habit note once, on load or when the habit is first touched, then goes to
 * the trash, and the emptied folder goes too: see moveHabitLogs. Nothing
 * makes that folder again.
 *
 * Until 0.20.0 a habit lived twice (a `planner-habit` note with the schedule
 * and the log, beside the My Life note). Such a vault moves them once from
 * the tab: see moveLegacyHabits.
 *
 * The board, the tray and the agenda read the habits only through
 * plugin.habits and plugin.habitsFor(day); the writes go through the plugin
 * methods under "habits" below. Nothing else reaches in, so this module could
 * become a plugin of its own.
 * ========================================================================== */

/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {Frontmatter[string]} FmValue A frontmatter value as Obsidian read it. */
/** @typedef {import('./routines.js').WeekdayCode} WeekdayCode */
/** @typedef {import('./checklists.js').LogRow} LogRow */
/** @typedef {import('./checklists.js').LogTable} LogTable */
/** @typedef {NonNullable<ReturnType<typeof habitFromFrontmatter>> & { file?: import('obsidian').TFile, oldLogPaths?: string[] }} Habit
 *  A My Life habit note, read (the plugin adds its file, and the paths of the old check-in log notes it read). */
/**
 * @typedef {object} HabitOccurrence A habit on one day.
 * @property {Habit} habit
 * @property {string} day
 * @property {string} marker the day's check-in marker ('' for none)
 * @property {boolean} checked
 * @property {boolean} missed
 * @property {boolean} disabled
 * @property {number | null} streak
 */
/**
 * @typedef {object} CheckinRow A check-in row while two logs are merged.
 * @property {string | null} date
 * @property {string} marker
 * @property {string[]} rest
 * @property {string} [raw] the line as it was, when the row did not change
 */
/** @typedef {{ date?: string | null, marker?: string | null, rest?: Array<string | number> | null, raw?: string }} CheckinRowIn */
/**
 * @typedef {object} HabitInput What the New habit dialog (or the import) hands in.
 * @property {FmValue} [name]
 * @property {FmValue} [cadence]
 * @property {FmValue} [cadenceDays]
 * @property {FmValue} [monthDay]
 * @property {FmValue} [startedOn]
 * @property {FmValue} [goals]
 * @property {string | null} [goalPath]
 */
/**
 * @typedef {{ type: string, name: string, status: string, cadence: string, cadence_days?: WeekdayCode[], month_day?: number, key_elements?: string[], started_on?: string, created?: string, tags?: string[], [field: string]: string | string[] | number | undefined }} HabitFrontmatter
 *   A new habit's frontmatter; the goal links go in the field the schema names.
 */

const LEGACY_HABIT_TYPE = 'planner-habit';
const HABIT_LOG_SENTINEL = 'habit-log';
// The habit note's check-ins section (1.9.0; "## Log" in the old log notes).
const HABIT_LOG_SECTION = { heading: '## Check-ins', schema: 'streak', header: ['Date', 'Y/N', 'Note'] };
const HABIT_CADENCES = ['daily', 'weekdays', 'weekly', 'monthly'];
/** @type {Readonly<Record<string, string>>} a cadence's name, by cadence */
const HABIT_CADENCE_NAMES = { daily: 'Daily', weekdays: 'Weekdays', weekly: 'Weekly', monthly: 'Monthly' };
// The My Life habit's statuses (the schema's values). The planner's old
// "archived" reads as abandoned.
const HABIT_STATUSES = ['active', 'paused', 'abandoned'];
// A monthly habit lands on one day of the month. 28 is the last day every
// month has, so 29, 30 and 31 are read as 28 rather than skipping February
// and the short months without a word.
const HABIT_MONTH_DAY_MAX = 28;
const HABIT_SKIP_NAMES = /^(index|readme)$/i;
// The schedule fields the tab writes on the habit note.
const HABIT_SCHEDULE_FIELDS = ['cadence', 'cadence_days', 'month_day'];
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// A day a caller of the API names (YYYY-MM-DD, a real calendar day), else
// null. Pure.
/** @param {FmValue} raw */
function apiDayOf(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!ISO_DAY_RE.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? s : null;
}
// The type the key_elements field links to, for the move.
const KEY_ELEMENT_TYPE = 'key-element';

// 'weekday' (a lived alias) reads as 'weekdays'; anything unknown, adhoc
// included, is weekly (with no days it lands nowhere, and the dropdown in
// the tab shows what to fix).
/** @param {FmValue} raw */
function normalizeCadence(raw) {
  const c = String(raw == null ? '' : raw).trim().toLowerCase();
  if (c === 'weekday') return 'weekdays';
  return HABIT_CADENCES.includes(c) ? c : 'weekly';
}
// The planner's old 'archived' reads as abandoned; anything unknown is active.
/** @param {FmValue} raw */
function habitStatusOf(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (s === 'archived') return 'abandoned';
  return HABIT_STATUSES.includes(s) ? s : 'active';
}
// A field with something in it: not absent, not null, not an empty string.
/** @param {FmValue} v */
function hasValue(v) { return v != null && String(v).trim() !== ''; }
// The day of the month a monthly habit lands on: 1 to 28, a larger day
// clamped to 28, anything else null (read as the 1st).
/** @param {FmValue} raw */
function monthDayOf(raw) {
  const n = Number.parseInt(String(raw == null ? '' : raw).trim(), 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(n, HABIT_MONTH_DAY_MAX);
}
/** @param {Frontmatter | null | undefined} fm */
function typeOf(fm) { return fm && typeof fm === 'object' ? String(fm.type == null ? '' : fm.type).trim().toLowerCase() : ''; }
// A habit: the My Life note with `type: habit`. The type says so, nothing else.
/** @param {Frontmatter | null | undefined} fm @returns {fm is Frontmatter} */
function isHabitFrontmatter(fm) { return typeOf(fm) === HABIT_TYPE; }
// Where a habit note can live: anywhere but the planner folder, the system
// folder (the templates are there) and Obsidian's templates folder.
/** @param {string | null | undefined} path @param {string | null | undefined} plannerRoot @param {string | null | undefined} templatesFolder */
function habitPlaceOk(path, plannerRoot, templatesFolder) {
  const p = String(path == null ? '' : path);
  /** @param {string | null | undefined} dir */
  const under = (dir) => !!dir && p.startsWith(`${String(dir).replace(/^\/+|\/+$/g, '')}/`);
  return !!p && !under(plannerRoot) && !under('_System') && !under(templatesFolder);
}
// An old check-in log (before 1.9.0), the planner's note under
// <planner>/Habits/: kept only to be merged into its habit note.
/** @param {Frontmatter | null | undefined} fm */
function isHabitLogFrontmatter(fm) { return typeOf(fm) === HABIT_LOG_TYPE; }
// The planner's own habit note from before 0.21.0, kept only to be moved.
/** @param {Frontmatter | null | undefined} fm */
function isLegacyHabitFrontmatter(fm) { return typeOf(fm) === LEGACY_HABIT_TYPE; }
// INDEX.md, README.md and _-prefixed names are folder furniture, not habits.
/** @param {string | null | undefined} basename */
function habitBasenameOk(basename) {
  const b = String(basename == null ? '' : basename);
  return !!b && !b.startsWith('_') && !HABIT_SKIP_NAMES.test(b);
}
/** @param {string | null | undefined} path @returns {string} */
function basenameOf(path) {
  return path ? String(path).split('/').pop().replace(/\.md$/i, '') : '';
}
// The note a wikilink names, as a basename: [[a/b|c]] and [[b#h]] are b. A
// bare name passes through. Null for nothing.
/** @param {FmValue} raw @returns {string | null} */
function wikilinkBasename(raw) {
  const s = String(raw == null ? '' : raw).trim();
  const m = /^\[\[([^\]]+)\]\]$/.exec(s);
  const inner = (m ? m[1] : s).split('|')[0].split('#')[0];
  return basenameOf(inner.trim()) || null;
}
// The note a wikilink names, as a link TARGET: the folders it carries are
// KEPT, the alias, the heading and a ".md" are not. [[a/b|c]] is a/b, a bare
// name is itself, a note path is the path without its extension. Null for
// nothing. The companion of wikilinkBasename, which answers the display
// question ("what is this note called") rather than the storage one ("which
// file does this name"). A habit lives in two notes that share a basename by
// design (before 0.21.0), so only the target can say which a link meant.
/** @param {FmValue} raw @returns {string | null} */
function wikilinkTarget(raw) {
  const s = String(raw == null ? '' : raw).trim();
  const m = /^\[\[([^\]]+)\]\]$/.exec(s);
  const inner = (m ? m[1] : s).split('|')[0].split('#')[0];
  const t = inner.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '').replace(/\.md$/i, '');
  return t || null;
}
// The stored shape of a link: `[[<target>]]`, or null for none.
/** @param {string | null | undefined} target @returns {string | null} */
function wikilinkOf(target) { return target ? `[[${target}]]` : null; }
// The file a stored link names, or null. The whole TARGET goes to the
// resolver, never the basename: Obsidian resolves a bare name by proximity
// to the note the link sits in, so a planner habit note asking for "Walk"
// got itself back instead of the My Life note it points at.
/** @param {import('obsidian').App | null | undefined} app @param {FmValue} raw @param {string | null | undefined} sourcePath @returns {import('obsidian').TFile | null} */
function linkedFileOf(app, raw, sourcePath) {
  const target = wikilinkTarget(raw);
  if (!target || !app || !app.metadataCache) return null;
  const file = app.metadataCache.getFirstLinkpathDest(target, sourcePath || '');
  return file instanceof TFile ? file : null;
}

// The habit a My Life note describes, or null. `fm` is the metadata cache's
// frontmatter of the habit note, `path` its path, `noteText` its text
// (frontmatter allowed): the check-ins are read from its "## Check-ins"
// table. `oldLogTexts` are old log notes (before 1.9.0) not merged yet, read
// beside the note's own rows (the note's row wins a date both have), so a
// log whose move could not be written still counts. A habit with no cadence
// has no rhythm yet: it is listed in the tab and lands on no day.
/** @param {Frontmatter | null | undefined} fm @param {string | null | undefined} path @param {string | null | undefined} noteText @param {Array<string | null | undefined> | null | undefined} [oldLogTexts] */
function habitFromFrontmatter(fm, path, noteText, oldLogTexts) {
  if (!isHabitFrontmatter(fm)) return null;
  const basename = basenameOf(path);
  if (!habitBasenameOk(basename)) return null;
  let log = parseLogTable(stripFrontmatter(noteText || ''), HABIT_LOG_SENTINEL);
  const olds = (Array.isArray(oldLogTexts) ? oldLogTexts : [])
    .map((t) => parseLogTable(stripFrontmatter(t || ''), HABIT_LOG_SENTINEL)).filter((p) => p.found && p.rows.length);
  if (olds.length) {
    let rows = log.rows;
    for (const o of olds) rows = mergeCheckinRows(rows, o.rows);
    log = { ...log, found: true, schema: log.found ? log.schema : olds[0].schema, header: log.header || olds[0].header, rows, direction: 'desc' };
  }
  const cadence = hasValue(fm.cadence) ? normalizeCadence(fm.cadence) : null;
  const startedOn = fm.started_on == null ? '' : String(fm.started_on).slice(0, 10);
  return {
    path: path || null,
    slug: basename,
    // A template's `name: {{title}}` reads as an object: the file name then.
    name: (typeof fm.name === 'string' || typeof fm.name === 'number') && String(fm.name).trim() ? String(fm.name).trim() : basename,
    cadence,
    cadenceDays: cadence === 'weekly' ? normalizeWeekdays(fm.cadence_days) : null,
    monthDay: cadence === 'monthly' ? monthDayOf(fm.month_day) : null,
    status: habitStatusOf(fm.status),
    startedOn: ISO_DAY_RE.test(startedOn) ? startedOn : null,
    logSchema: log.found ? (log.schema || 'streak') : null,
    log,
  };
}

// The weekdays a cadence lands on, for the toggle row: daily all seven,
// weekdays Monday to Friday, weekly the listed days, monthly none (it is a
// day of the month, not a weekday).
/** @param {FmValue} cadence @param {FmValue} cadenceDays @returns {WeekdayCode[]} */
function daysFromCadence(cadence, cadenceDays) {
  if (!hasValue(cadence)) return [];
  const c = normalizeCadence(cadence);
  if (c === 'daily') return WEEKDAY_CODES.slice();
  if (c === 'weekdays') return WEEKDAY_CODES.slice(0, 5);
  if (c === 'monthly') return [];
  return normalizeWeekdays(cadenceDays);
}
/** @param {Habit} habit */
function habitDays(habit) { return daysFromCadence(habit.cadence, habit.cadenceDays); }
/** @param {string} day */
function dayOfMonth(day) { return Number.parseInt(String(day).slice(8, 10), 10); }
// Whether an ACTIVE habit is scheduled on a day: monthly matches the day of
// the month (the 1st when none is set), the rest match the weekday. A
// paused or archived habit never lands anywhere.
/** @param {Habit | null | undefined} habit @param {string} day */
function habitLandsOn(habit, day) {
  if (!habit || habit.status !== 'active' || !habit.cadence) return false;
  if (habit.cadence === 'monthly') return dayOfMonth(day) === (habit.monthDay || 1);
  return habitDays(habit).includes(dayCode(day));
}
// The schedule as a predicate over a day, for the streak.
/** @param {Habit} habit @returns {(day: string) => boolean} */
function habitScheduleOf(habit) { return (day) => habitLandsOn(habit, day); }

// Consecutive scheduled days with a done marker, ending today or yesterday
// (today pending does not break it: the day is not over). Unscheduled days
// are skipped, so a weekday habit's Friday and Monday join across the
// weekend and a monthly habit's months join. `schedule` is a list of
// weekday codes or a predicate over a day. Computed at render, never
// written.
/** @param {LogTable | null | undefined} log @param {((day: string) => boolean) | string[] | string | null | undefined} schedule @param {string} today */
function streakOf(log, schedule, today) {
  /** @type {(day: string) => boolean} */
  let on = /** @type {(day: string) => boolean} */ (schedule);
  if (typeof schedule !== 'function') {
    const codes = normalizeWeekdays(schedule);
    if (!codes.length) return 0;
    on = (/** @type {string} */ d) => codes.includes(dayCode(d));
  }
  if (!log || !Array.isArray(log.rows)) return 0;
  /** @type {Map<string, string>} */
  const markers = new Map();
  for (const r of log.rows) if (r.date) markers.set(r.date, r.marker);
  const end = String(today);
  let d = end;
  let n = 0;
  for (let guard = 0; guard < 3660; guard++) {
    if (on(d)) {
      const state = markerState(markers.has(d) ? markers.get(d) : '');
      if (state === 'done') n++;
      else if (!(d === end && state === 'pending')) break;
    }
    d = addDays(d, -1);
  }
  return n;
}

// One row's state on the board: checked for a done marker, missed for a
// not-done marker, disabled when the day is still ahead (the week's plan is
// visible, nothing is logged early). Past days stay checkable.
/** @param {string} day @param {string} today @param {string | null | undefined} marker */
function habitRowState(day, today, marker) {
  const state = markerState(marker);
  return { checked: state === 'done', missed: state === 'missed', disabled: String(day) > String(today) };
}

// The day's habit instances: every active habit scheduled for that day, by
// name, each with its row state and (streak schema only, when asked) its
// streak as of that day.
/** @param {Habit[] | null | undefined} habits @param {string} day @param {string} today @param {{ streaks?: boolean } | null | undefined} [opts] */
function habitOccurrences(habits, day, today, opts) {
  const o = opts || {};
  /** @type {HabitOccurrence[]} */
  const out = [];
  for (const h of habits || []) {
    if (!habitLandsOn(h, day)) continue;
    const row = logRowFor(h.log, day);
    const marker = row ? row.marker : '';
    const asOf = String(day) > String(today) ? today : day;
    const streak = o.streaks !== false && h.logSchema === 'streak' ? streakOf(h.log, habitScheduleOf(h), asOf) : null;
    out.push({ habit: h, day, marker, ...habitRowState(day, today, marker), streak });
  }
  return out.sort((a, b) => a.habit.name.localeCompare(b.habit.name));
}

// The habit note after a check or an uncheck. Runs inside vault.process, on
// the bytes on disk. A check upserts Y (the note text a person wrote on the
// row survives; a process-schema trigger column is left for the check-in
// to fill); a note with no check-ins yet gains "## Check-ins", the sentinel
// and the header at its end, everything above kept byte for byte. An
// uncheck writes _ (pending: the day is not over and the session-close ask
// stays alive) when the row carries no text, N when it does. No row to
// uncheck: nothing to do. Only rows of that one table change.
/** @param {string | null | undefined} data @param {string} day @param {boolean} next */
function habitLogAfterCheck(data, day, next) {
  if (next) return upsertLogRow(data, HABIT_LOG_SENTINEL, { date: day, marker: 'Y', createWith: HABIT_LOG_SECTION });
  const row = logRowFor(parseLogTable(data, HABIT_LOG_SENTINEL), day);
  if (!row) return String(data == null ? '' : data);
  const noted = row.rest.some((c) => String(c).trim() !== '');
  return upsertLogRow(data, HABIT_LOG_SENTINEL, { date: day, marker: noted ? 'N' : '_' });
}

/* ---- the move of the old check-in logs into the habit note (1.9.0), pure - */

// Two lists of check-in rows as one, newest on top: one row per date. Where
// both have a date, `mine`'s marker stands (the habit note's row is the
// record) and the text of every column is kept: a cell only one row has
// comes over, two different cells are joined with "; ". Within one list a
// later row for a date wins its marker, the way logRowFor reads it. Rows
// with no date are kept, after the dated ones, in their order. A row that
// comes out as it went in keeps its `raw` line.
/** @param {CheckinRowIn[] | null | undefined} mine @param {CheckinRowIn[] | null | undefined} theirs @returns {CheckinRow[]} */
function mergeCheckinRows(mine, theirs) {
  /** @param {CheckinRowIn[] | null | undefined} rows */
  const fold = (rows) => {
    /** @type {Map<string, CheckinRow>} */
    const by = new Map();
    /** @type {CheckinRow[]} */
    const undated = [];
    for (const r of rows || []) {
      const row = { date: r.date || null, marker: r.marker == null ? '' : String(r.marker), rest: (r.rest || []).map(String), raw: r.raw };
      if (!row.date) { undated.push(row); continue; }
      by.set(row.date, by.has(row.date) ? combineCheckin(row, by.get(row.date)) : row);
    }
    return { by, undated };
  };
  const a = fold(mine);
  const b = fold(theirs);
  const out = new Map(a.by);
  for (const [date, row] of b.by) out.set(date, out.has(date) ? combineCheckin(out.get(date), row) : row);
  const dated = Array.from(out.values()).sort((x, y) => (x.date < y.date ? 1 : (x.date > y.date ? -1 : 0)));
  return dated.concat(a.undated, b.undated);
}
// One date's row from two: `win`'s marker, the cells of both.
/** @param {CheckinRow} win @param {CheckinRow} other @returns {CheckinRow} */
function combineCheckin(win, other) {
  const width = Math.max(win.rest.length, other.rest.length);
  /** @type {string[]} */
  const rest = [];
  for (let k = 0; k < width; k++) {
    const x = String(win.rest[k] == null ? '' : win.rest[k]).trim();
    const y = String(other.rest[k] == null ? '' : other.rest[k]).trim();
    rest.push(!x ? y : (!y || x === y ? x : `${x}; ${y}`));
  }
  const same = rest.every((c, k) => c === String(win.rest[k] == null ? '' : win.rest[k]).trim());
  return { date: win.date, marker: win.marker, rest, raw: same ? win.raw : undefined };
}

// The habit note after an old log's rows are merged into its check-ins.
// Runs inside vault.process, on the bytes on disk; `oldText` is the old log
// note (frontmatter allowed) or a bare sentinel block. No duplicate dates,
// the notes of both kept, newest on top (mergeCheckinRows). A note with no
// check-ins yet gains the section at its end, under the old log's header and
// schema; one that has them changes only the rows of that table. A row
// that does not change keeps its bytes, and so does everything else in the
// note. Unchanged when the old log has no rows.
/** @param {string | null | undefined} data @param {string | null | undefined} oldText */
function habitNoteWithOldCheckins(data, oldText) {
  const text = String(data == null ? '' : data);
  const oldBody = stripFrontmatter(oldText || '');
  const old = parseLogTable(oldBody, HABIT_LOG_SENTINEL);
  if (!old.found || !old.rows.length) return text;
  const oldLines = splitLogLines(oldBody);
  const lines = splitLogLines(text);
  const cur = parseLogTable(text, HABIT_LOG_SENTINEL);
  /** @param {LogRow[]} rows @param {string[]} src */
  const withRaw = (rows, src) => rows.map((r) => ({ ...r, raw: src[r.line].replace(/\r$/, '') }));
  const merged = mergeCheckinRows(cur.found ? withRaw(cur.rows, lines) : [], withRaw(old.rows, oldLines));
  const header = (cur.found && cur.header) || old.header || HABIT_LOG_SECTION.header;
  const width = Math.max(header.length, 2);
  /** @param {CheckinRow} r */
  const lineOf = (r) => {
    if (r.raw != null) return r.raw;
    const cells = [r.date || '', r.marker].concat(r.rest);
    while (cells.length < width) cells.push('');
    return formatLogRow(cells);
  };
  if (!cur.found) {
    const eol = text.includes('\r\n') ? '\r' : '';
    const section = [
      '',
      HABIT_LOG_SECTION.heading,
      `<!-- ${HABIT_LOG_SENTINEL}: schema=${old.schema || HABIT_LOG_SECTION.schema} -->`,
      '',
      formatLogRow(header),
      formatLogRow(header.map(() => '---')),
    ].concat(merged.map(lineOf));
    let base = text;
    if (base.length && !base.endsWith('\n')) base += `${eol}\n`;
    return base + section.join(`${eol}\n`) + `${eol}\n`;
  }
  /** @param {number} idx */
  const eolAt = (idx) => (idx >= 0 && idx < lines.length && lines[idx].endsWith('\r') ? '\r' : '');
  if (cur.headerLine < 0) {
    const eol = eolAt(cur.start);
    lines.splice(cur.start + 1, 0, eol, formatLogRow(header) + eol, formatLogRow(header.map(() => '---')) + eol,
      ...merged.map((r) => lineOf(r) + eol));
    return lines.join('\n');
  }
  const eol = eolAt(cur.headerLine);
  const from = cur.separatorLine >= 0 ? cur.separatorLine + 1 : cur.headerLine + 1;
  const kept = cur.end > from ? lines.slice(from, cur.end) : [];
  const next = merged.map((r) => lineOf(r) + eol);
  if (kept.length === next.length && kept.every((l, k) => l === next[k])) return text;
  lines.splice(from, cur.end - from, ...next);
  return lines.join('\n');
}

// Whether a habit note holds every row of an old log: each dated row's date
// and as many undated rows. The move checks the note it wrote with this
// before the old log goes to the trash.
/** @param {string | null | undefined} noteText @param {string | null | undefined} oldText */
function checkinsHold(noteText, oldText) {
  const old = parseLogTable(stripFrontmatter(oldText || ''), HABIT_LOG_SENTINEL);
  if (!old.found || !old.rows.length) return true;
  const cur = parseLogTable(String(noteText == null ? '' : noteText), HABIT_LOG_SENTINEL);
  if (!cur.found) return false;
  const dates = new Set(cur.rows.filter((r) => r.date).map((r) => r.date));
  if (!old.rows.filter((r) => r.date).every((r) => dates.has(r.date))) return false;
  return cur.rows.filter((r) => !r.date).length >= old.rows.filter((r) => !r.date).length;
}

/* ---- the HABITS tab: its model, its writes and the new-habit note, pure -- */

// One row of the tab: the toggles show the implied days for daily and
// weekdays (inert), the chosen days for weekly (live), and give way to a
// day-of-month field for monthly (monthDayField). The field's value is
// the note's month_day, or null when the note has none: the board reads
// that as the 1st, and the field shows empty so the person can set it
// rather than reading a 1 the note never said. A paused or archived row
// is quiet, and so is one with no rhythm yet (its cadence field offers one).
/** @param {Habit} habit */
function habitRowModel(habit) {
  const monthly = habit.cadence === 'monthly';
  return {
    weekdays: habitDays(habit),
    weekdaysEditable: habit.cadence === 'weekly',
    monthDayField: monthly,
    monthDay: monthly ? (habit.monthDay == null ? null : habit.monthDay) : null,
    noRhythm: !habit.cadence,
    quiet: habit.status !== 'active' || !habit.cadence,
    statusLabel: habit.cadence ? capitalize(String(habit.status)) : 'No rhythm yet',
  };
}

// The frontmatter after a cadence switch, applied in place (inside
// processFrontMatter in the plugin, on a plain object in the tests): the
// cadence, the field the new cadence reads kept or seeded, the field it
// does not read removed. Nothing else is touched.
/** @param {Frontmatter} fm @param {FmValue} cadence */
function applyHabitCadence(fm, cadence) {
  const c = normalizeCadence(cadence);
  fm.cadence = c;
  if (c === 'weekly') {
    fm.cadence_days = normalizeWeekdays(fm.cadence_days);
    delete fm.month_day;
  } else if (c === 'monthly') {
    fm.month_day = monthDayOf(fm.month_day) || 1;
    delete fm.cadence_days;
  } else {
    delete fm.cadence_days;
    delete fm.month_day;
  }
  return fm;
}

// The New habit dialog's checks, pure so the sentences are testable. The
// import runs them lenient: a My Life adhoc habit arrives as weekly with no
// days, which the dialog would not let a person create.
/** @param {HabitInput | null | undefined} input @param {{ lenient?: boolean } | null | undefined} [opts] */
function validateHabitInput(input, opts) {
  const i = input || {};
  const o = opts || {};
  if (!String(i.name == null ? '' : i.name).trim()) return { ok: false, error: 'Give the habit a name.' };
  const c = String(i.cadence == null ? '' : i.cadence).trim().toLowerCase();
  if (!HABIT_CADENCES.includes(c)) return { ok: false, error: 'Pick a cadence: daily, weekdays, weekly or monthly.' };
  if (c === 'weekly' && !o.lenient && !normalizeWeekdays(i.cadenceDays).length) return { ok: false, error: 'Pick at least one weekday.' };
  if (c === 'monthly') {
    const raw = String(i.monthDay == null ? '' : i.monthDay).trim();
    // The import (lenient) may bring a monthly habit with no day: it stays
    // absent and reads as the 1st. A day that IS given must be a day.
    const absent = raw === '';
    const n = Number.parseInt(raw, 10);
    if (!(o.lenient && absent) && (!Number.isFinite(n) || n < 1 || n > HABIT_MONTH_DAY_MAX)) return { ok: false, error: `The day of the month is 1 to ${HABIT_MONTH_DAY_MAX}.` };
  }
  const s = String(i.startedOn == null ? '' : i.startedOn).trim();
  if (s && !ISO_DAY_RE.test(s)) return { ok: false, error: 'The start date is YYYY-MM-DD.' };
  return { ok: true, error: null };
}

// The frontmatter a new My Life habit starts with: the scaffold's habit
// template, in its order, with the rhythm the dialog chose. `opts.today`
// pins the local calendar day for started_on (when none is given) and
// created.
/**
 * @param {HabitInput | null | undefined} input
 * @param {{ today?: string | null, lenient?: boolean, goalField?: { field: string, many: boolean } | null } | null | undefined} [opts]
 */
function habitFrontmatterOf(input, opts) {
  const i = input || {};
  const o = opts || {};
  const today = ISO_DAY_RE.test(String(o.today == null ? '' : o.today)) ? String(o.today) : todayStr();
  const cadence = normalizeCadence(i.cadence);
  const started = String(i.startedOn == null ? '' : i.startedOn).trim().slice(0, 10);
  /** @type {HabitFrontmatter} */
  const fm = {
    type: HABIT_TYPE,
    name: String(i.name == null ? '' : i.name).trim() || 'Habit',
    status: 'active',
    cadence,
  };
  if (cadence === 'weekly') fm.cadence_days = normalizeWeekdays(i.cadenceDays);
  if (cadence === 'monthly') {
    const md = monthDayOf(i.monthDay);
    if (md !== null) fm.month_day = md;
    else if (!o.lenient) fm.month_day = 1;
  }
  // The goals it carries (1.2.0): the links the dialog chose, in the field
  // the vault's schema names for habit -> goal (habitGoalFieldOf).
  const gf = o.goalField && typeof o.goalField.field === 'string' && o.goalField.field ? o.goalField : HABIT_GOAL_FIELD_DEFAULT;
  const goalLinks = (Array.isArray(i.goals) ? i.goals : []).map((g) => String(g == null ? '' : g).trim()).filter(Boolean);
  fm[gf.field] = gf.many === false ? (goalLinks[0] || '') : goalLinks;
  fm.key_elements = [];
  fm.started_on = ISO_DAY_RE.test(started) ? started : today;
  fm.created = today;
  fm.tags = [];
  return fm;
}

// The note a new habit starts as: the frontmatter above and the template's
// three sections. No title heading: Obsidian shows the file name.
/** @param {HabitInput | null | undefined} input @param {Parameters<typeof habitFrontmatterOf>[1]} [opts] */
function habitTemplate(input, opts) {
  const fm = habitFrontmatterOf(input, opts);
  const lines = ['---'];
  // A word stays bare (mon, wed); a link or anything with marks is quoted,
  // so ["[[Run a marathon]]"] reads back as a link, not a nested list.
  /** @param {string} x */
  const yamlItem = (x) => (/^[A-Za-z0-9_-]+$/.test(String(x)) ? String(x) : JSON.stringify(String(x)));
  for (const [k, v] of Object.entries(fm)) {
    if (Array.isArray(v)) lines.push(`${k}: [${v.map(yamlItem).join(', ')}]`);
    else if (k === 'name' || (typeof v === 'string' && v.startsWith('[['))) lines.push(`${k}: ${JSON.stringify(v)}`);
    else lines.push(`${k}: ${v}`);
  }
  lines.push('---', '## Why it matters', '', '## What counts as done', '', "## How it's going", '');
  return lines.join('\n');
}

// A name edited in place (1.21.0, ICOR-77): `span` becomes a text field with
// its words selected; ↵ or leaving commits (empty: the name it had), Esc
// commits the name it had. Used by the routines list and the Projects rows.
/**
 * @param {HTMLElement} span
 * @param {{ value?: string, draft?: string | null, label?: string, onInput?: (value: string) => void, onCommit: (name: string) => unknown }} o
 */
function inlineNameEdit(span, o) {
  const doc = span.ownerDocument;
  const input = doc.createElement('input');
  input.type = 'text';
  input.className = `${span.className} iplan-name-edit`;
  input.value = o.draft != null ? String(o.draft) : (o.value || '');
  input.setAttribute('aria-label', o.label || 'Name');
  if (typeof o.onInput === 'function') input.addEventListener('input', () => o.onInput(input.value));
  input.spellcheck = false;
  span.replaceWith(input);
  let done = false;
  /** @param {string} typed */
  const commit = (typed) => {
    if (done) return;
    done = true;
    const t = String(typed == null ? '' : typed).trim();
    void o.onCommit(t && t !== o.value ? t : '');
  };
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); commit(input.value); }
    else if (ev.key === 'Escape') { ev.preventDefault(); commit(''); }
  });
  input.addEventListener('click', (ev) => ev.stopPropagation());
  // A view drawn again takes the field away: that is no commit (the words
  // typed so far come back through o.draft).
  input.addEventListener('blur', () => { if (input.isConnected) commit(input.value); });
  const win = doc.defaultView || window;
  win.setTimeout(() => { if (input.isConnected) { input.focus(); input.select(); } }, 0);
  return input;
}

// The open task circle (1.21.0): the variable the Planner sets from the
// schema's colour for this type; the stylesheet reads it, never a hex.
const TASK_RING_VAR = '--icp-task-ring';
const TASK_RING_TYPE = 'planner-item';

/* ---- instant creation (1.21.0, ICOR-77): no dialog before a new habit,
 * routine or project. 5 Dec 2026: "creating new notes or journal
 * entries and probably also other content should never show an upfront
 * panel like those. it blocks quick capture start." The defaults are the
 * ones the old dialogs started with; everything else is a property, filled
 * in later or never. Pure, so the tests read them. ---- */

// What New habit starts with: the old dialog's defaults (every day, from
// today, active), the temporary name as `name`, the goal it was started
// from (a goal note's path), if any.
/** @param {string | null | undefined} name @param {string | null | undefined} today @param {string | null | undefined} [goalPath] */
function habitInstantInput(name, today, goalPath) {
  return { name: String(name || 'Untitled habit'), cadence: 'daily', startedOn: ISO_DAY_RE.test(String(today || '')) ? String(today) : todayStr(), goalPath: goalPath || null };
}

// What New routine starts with: the old dialog's defaults, a morning routine
// at the settings' morning times (07:00 to 08:00 built in), on the default
// weekdays (Monday to Friday built in), one placeholder step.
/** @param {string | null | undefined} name @param {import('../core/structure.js').PlannerSettings | null | undefined} settings */
function routineInstantInput(name, settings) {
  const times = routineDefaultsOf(settings).morning;
  return { name: String(name || 'Untitled routine'), type: 'morning', start: times.start, end: times.end, weekdays: routineWeekdaysDefaultOf(settings), steps: [] };
}

// Spec decision 5: a note goes on the fresh list (trashed when left
// untouched) only when the Planner made it plain. Made from a group with a
// goal or a status other than draft, the caller filled it in: never
// remembered, never trashed.
/** @param {{ goalPath?: string | null, status?: string | null } | null | undefined} o */
function instantRemembered(o) {
  const x = o || {};
  if (x.goalPath) return false;
  if (x.status && x.status !== 'draft') return false;
  return true;
}

// The arguments for ICOR Objects' api.createInstant (Objects 1.18.0) from a
// Projects group: its status (draft is the default anyway) and its goal.
/** @param {string | null | undefined} status @param {string | null | undefined} goalPath */
function projectInstantArgs(status, goalPath) {
  /** @type {{ open: string, values?: { status: string }, links?: { goal: string[] } }} */
  const args = { open: 'tab' };
  if (status && status !== 'draft') args.values = { status };
  if (goalPath) args.links = { goal: [goalPath] };
  return args;
}

// A new project note's text: the vault's project template ({{date}} and
// {{title}} filled in) with `status: draft` and the goal link, or, without a
// template, the fields the Planner always wrote.
/** @param {string | null | undefined} template @param {{ today?: string | null, goalLink?: string | null, title?: string | null } | null | undefined} o */
function projectInstantText(template, o) {
  const x = o || {};
  const today = ISO_DAY_RE.test(String(x.today || '')) ? String(x.today) : todayStr();
  const goal = x.goalLink ? JSON.stringify(String(x.goalLink)) : '';
  const tpl = typeof template === 'string' && /^---\r?\n[\s\S]*?\r?\n---/.test(template) ? template : null;
  if (!tpl) return `---\ntype: project\nstatus: draft\ngoal: ${goal}\nkey_elements: []\ncreated: ${today}\n---\n`;
  const filled = tpl.replace(/\{\{\s*date(?::[^}]*)?\s*\}\}/g, today).replace(/\{\{\s*title\s*\}\}/g, String(x.title || ''));
  const m = /^(---\r?\n)([\s\S]*?)(\r?\n---)/.exec(filled);
  let head = m[2];
  /** @param {string} key @param {string} value */
  const setLine = (key, value) => {
    const re = new RegExp(`^${key}:.*$`, 'm');
    head = re.test(head) ? head.replace(re, `${key}: ${value}`.trimEnd()) : `${head}\n${key}: ${value}`.trimEnd();
  };
  if (!/^type:/m.test(head)) setLine('type', PROJECT_TYPE);
  setLine('status', 'draft');
  setLine('goal', goal);
  return `${m[1]}${head}${filled.slice(m[1].length + m[2].length)}`;
}

// The field a habit links its goals in (1.2.0), read from the vault's
// schema (_System/schema.json, type habit, the link whose `to` is goal);
// `goals`, a list, when the schema is missing or says nothing.
// The goals the New habit dialog offers (1.2.0): every `type: goal` note
// outside the planner, _System and the templates folder, by name. `entries`
// is [{ path, basename, type }].
/**
 * @param {Array<{ path?: string, basename?: string, type?: string } | null | undefined> | null | undefined} entries
 * @param {string | null | undefined} plannerRoot
 * @param {string | null | undefined} templatesFolder
 */
function goalChoicesOf(entries, plannerRoot, templatesFolder) {
  /** @param {string} p @param {string | null | undefined} dir */
  const under = (p, dir) => !!dir && (p === dir || p.startsWith(`${dir}/`));
  return (entries || [])
    .filter((e) => e && e.type === 'goal' && typeof e.path === 'string'
      && !under(e.path, plannerRoot) && !under(e.path, '_System') && !under(e.path, templatesFolder))
    .map((e) => ({ path: e.path, name: e.basename || basenameOf(e.path) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* ---- moving planner habits onto My Life (0.21.0), pure ------------------ */
//
// A vault from before 0.21.0 kept each habit twice: a planner-habit note
// under <planner>/Habits with the schedule and the log, and (when imported)
// the My Life note with the meaning, a pointer line in its body and maybe a
// planner_habit field. The move puts the schedule and the status onto the
// My Life note, the log into its check-ins, and the planner note in the
// trash. These helpers say what to write; the plugin writes it.

const HABIT_POINTER_PREFIX = 'Schedule and check-ins: ';

// The My Life note's body without the pointer line the old import wrote:
// the sentence followed by one link, and nothing else on the line. A line a
// person shaped by hand is left alone; so is every other byte. A blank line
// the pointer leaves at the very end goes with it.
/** @param {string | null | undefined} body */
function withoutHabitPointer(body) {
  const text = String(body == null ? '' : body);
  const lines = text.split('\n');
  const out = lines.filter((l) => {
    const t = l.replace(/\r$/, '');
    return !(t.startsWith(HABIT_POINTER_PREFIX) && /^\[\[[^\]]+\]\]\s*$/.test(t.slice(HABIT_POINTER_PREFIX.length)));
  });
  if (out.length === lines.length) return text;
  while (out.length > 1 && out[out.length - 1].trim() === '' && out[out.length - 2].trim() === '') out.pop();
  return out.join('\n');
}

// The sentinel block of a note: the sentinel line through the last table
// row, byte for byte (line endings included), or null without one.
/** @param {string | null | undefined} body */
function habitLogBlockOf(body) {
  const text = String(body == null ? '' : body);
  const parsed = parseLogTable(text, HABIT_LOG_SENTINEL);
  if (!parsed.found) return null;
  return splitLogLines(text).slice(parsed.start, parsed.end).join('\n');
}

// The fields the move writes on the My Life habit, from the planner note.
// What the My Life note already says about its rhythm is the person's and
// stays; what it lacks comes over. The status comes over always: the
// planner's was the one in use. `opts.keyElement` is the basename of the
// Key Element the planner note's linked_note pointed at, added to
// key_elements when it is not there yet.
/** @param {Frontmatter | null | undefined} legacyFm @param {Frontmatter | null | undefined} targetFm @param {{ keyElement?: string | null } | null | undefined} [opts] */
function habitMovePatch(legacyFm, targetFm, opts) {
  /** @type {Frontmatter} */
  const l = legacyFm || {};
  /** @type {Frontmatter} */
  const t = targetFm || {};
  const o = opts || {};
  /** @type {Frontmatter} */
  const patch = {};
  if (!isHabitFrontmatter(t)) patch.type = HABIT_TYPE;
  if (!hasValue(t.name) && hasValue(l.name)) patch.name = String(l.name).trim();
  if (!hasValue(t.cadence) && hasValue(l.cadence)) {
    const c = normalizeCadence(l.cadence);
    patch.cadence = c;
    if (c === 'weekly') patch.cadence_days = normalizeWeekdays(l.cadence_days);
    if (c === 'monthly' && monthDayOf(l.month_day) !== null) patch.month_day = monthDayOf(l.month_day);
  }
  const started = String(l.started_on == null ? '' : l.started_on).slice(0, 10);
  if (!hasValue(t.started_on) && ISO_DAY_RE.test(started)) patch.started_on = started;
  if (hasValue(l.status)) patch.status = habitStatusOf(l.status);
  if (o.keyElement) {
    const list = Array.isArray(t.key_elements) ? t.key_elements.map(String) : (hasValue(t.key_elements) ? [String(t.key_elements)] : []);
    if (!list.some((x) => wikilinkBasename(x) === o.keyElement)) patch.key_elements = list.concat([`[[${o.keyElement}]]`]);
  }
  return patch;
}

// What the move found, said in one Notice.
/** @param {{ moved: number, created?: number, failed?: string[] }} r */
function habitMoveSummaryText(r) {
  const n = r.moved;
  const parts = [`Moved ${n} habit${n === 1 ? '' : 's'} onto My Life`];
  if (r.created) parts.push(`${r.created} of them new in My Life`);
  let text = `${parts.join(', ')}.`;
  if (r.failed && r.failed.length) text += ` Could not move: ${r.failed.join('; ')}.`;
  return text;
}

// The settings count line.
/** @param {Habit[] | null | undefined} habits @param {string} folder */
function habitsCountText(habits, folder) {
  const list = habits || [];
  if (!list.length) return `No habits yet. A habit is a note with type: habit, usually in ${folder}.`;
  /** @param {string} s */
  const count = (s) => list.filter((h) => h.status === s && h.cadence).length;
  const active = count('active');
  const parts = [`${active} active habit${active === 1 ? '' : 's'}`];
  if (count('paused')) parts.push(`${count('paused')} paused`);
  if (count('abandoned')) parts.push(`${count('abandoned')} abandoned`);
  const none = list.filter((h) => !h.cadence).length;
  if (none) parts.push(`${none} with no rhythm yet`);
  return `${parts.join(', ')}.`;
}

export {
  LEGACY_HABIT_TYPE, HABIT_LOG_SENTINEL, HABIT_LOG_SECTION, HABIT_CADENCES, HABIT_CADENCE_NAMES, HABIT_STATUSES,
  HABIT_MONTH_DAY_MAX, HABIT_SCHEDULE_FIELDS, ISO_DAY_RE, apiDayOf, KEY_ELEMENT_TYPE, normalizeCadence,
  habitStatusOf, hasValue, monthDayOf, typeOf, isHabitFrontmatter, habitPlaceOk, isHabitLogFrontmatter,
  isLegacyHabitFrontmatter, habitBasenameOk, basenameOf, wikilinkBasename, wikilinkTarget, wikilinkOf, linkedFileOf,
  habitFromFrontmatter, daysFromCadence, habitDays, dayOfMonth, habitLandsOn, habitScheduleOf, streakOf,
  habitRowState, habitOccurrences, habitLogAfterCheck, mergeCheckinRows, combineCheckin, habitNoteWithOldCheckins,
  checkinsHold, habitRowModel, applyHabitCadence, validateHabitInput, habitFrontmatterOf, habitTemplate,
  inlineNameEdit, TASK_RING_VAR, TASK_RING_TYPE, habitInstantInput, routineInstantInput, instantRemembered,
  projectInstantArgs, projectInstantText, goalChoicesOf, HABIT_POINTER_PREFIX, withoutHabitPointer, habitLogBlockOf,
  habitMovePatch, habitMoveSummaryText, habitsCountText,
};
