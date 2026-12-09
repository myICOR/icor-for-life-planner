/* ICOR Planner: Weeks: the weekly priorities and the daily highlights. */
import { weekDays } from '../util/dates.js';
import {
  checklistProgressText, splitLogLines, logSentinelRe, formatLogRow, parseLogTable, logRowFor, upsertLogRow,
} from './checklists.js';
import { stripFrontmatter } from './routines.js';
import { basenameOf } from './habits.js';

/* ========================================================================== *
 * Weeks (2026-09-15)
 *
 * One note per ISO week at <planner folder>/Weeks/YYYY-Www.md, `type:
 * planner-week`, with two sentinel blocks in the body. It answers the two
 * questions nothing in the vault could answer before: what am I trying to
 * achieve this week, and what is the one thing that would make today a win.
 *
 * The two words, ruled 2026-09-15:
 *
 *   Weekly priority - one line in this week's note, an outcome with a done
 *                     state. Heading "## Weekly priorities", sentinel
 *                     weekly-priorities.
 *   Daily highlight - one sentence per day, chosen in the morning and
 *                     confirmed in the evening. Heading "## Daily
 *                     highlights", sentinel daily-highlights.
 *
 * Neither is a Goal. A Goal is the note in My Life, and that word stays
 * there. The starred planner item is neither either: it is a task PINNED to
 * the week, and its frontmatter key (`weekly_goal`) is unchanged because a
 * key a plugin has already written under is a migration and a label is not.
 *
 * What the plugin may write in this note: the two sentinel blocks, and the
 * `week` field when the note is created. Nothing else. Everything a person
 * typed around the blocks comes back byte for byte, which is what
 * upsertLogRow and toggleChecklistItem are built for. The note may equally
 * be edited by hand or by the vault's own planner-week.py; the parser reads
 * the shape, never who wrote it.
 * ========================================================================== */

/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {{ line: number, done: boolean, text: string }} ChecklistBlockItem */
/** @typedef {{ found: boolean, schema: string | null, start: number, end: number, items: ChecklistBlockItem[] }} ChecklistBlock */
/** @typedef {{ date: string | null, text: string, done: string }} DayHighlight A daily highlight: its sentence and its marker. */
/** @typedef {NonNullable<ReturnType<typeof weekFromNote>>} WeekModel A week note, read. */

const WEEK_TYPE = 'planner-week';
const WEEK_PRIORITIES_SENTINEL = 'weekly-priorities';
const WEEK_PRIORITIES_SECTION = { heading: '## Weekly priorities', schema: 'checklist' };
const WEEK_HIGHLIGHTS_SENTINEL = 'daily-highlights';
const WEEK_HIGHLIGHTS_SECTION = { heading: '## Daily highlights', schema: 'highlight', header: ['Date', 'Highlight', 'Done'] };
const WEEK_ISO_RE = /^\d{4}-W\d{2}$/;
// The marker set is the habit log's, so one vocabulary covers every check in
// the plugin: Y done, N not done, _ or blank pending.
const WEEK_HIGHLIGHT_MARKERS = ['Y', 'N', '_'];

/** @param {number} n */
const p2 = (n) => String(n).padStart(2, '0');
const DAY_MS = 86400000;

// The ISO week a local day falls in, as YYYY-Www. Computed in UTC on purpose:
// the arithmetic is whole days and a local Date crossing a DST boundary can
// land an hour short of the next midnight.
/** @param {string | null | undefined} dayStr @returns {string | null} */
function isoWeekOf(dayStr) {
  const parts = String(dayStr == null ? '' : dayStr).split('-').map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (Number.isNaN(dt.getTime())) return null;
  // The Thursday of this week decides which year the week belongs to.
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7) + 3);
  const year = dt.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const firstThu = new Date(Date.UTC(year, 0, 4 - ((jan4.getUTCDay() + 6) % 7) + 3));
  const week = 1 + Math.round((dt.getTime() - firstThu.getTime()) / (7 * DAY_MS));
  return `${year}-W${p2(week)}`;
}

// The Monday of an ISO week, or null when the string is not one. A week
// number a year does not have (2026-W53) is null rather than a silent roll
// into January: the round trip through isoWeekOf is the check.
/** @param {string | null | undefined} iso @returns {string | null} */
function mondayOfIsoWeek(iso) {
  const s = String(iso == null ? '' : iso).trim();
  if (!WEEK_ISO_RE.test(s)) return null;
  const year = Number(s.slice(0, 4));
  const week = Number(s.slice(6));
  if (week < 1 || week > 53) return null;
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const mondayW1 = Date.UTC(year, 0, 4 - ((jan4.getUTCDay() + 6) % 7));
  const d = new Date(mondayW1 + (week - 1) * 7 * DAY_MS);
  const out = `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`;
  return isoWeekOf(out) === s ? out : null;
}

// The seven days of an ISO week, Monday first.
/** @param {string | null | undefined} iso @returns {string[]} */
function isoWeekDays(iso) {
  const monday = mondayOfIsoWeek(iso);
  return monday ? weekDays(monday) : [];
}

/* ---- the weekly-priorities checklist ------------------------------------- */

// -> { found, schema, start, end, items: [{ line, done, text }] }
// `start` is the sentinel's line index; `end` is where a new item goes (just
// past the last checkbox, or just past the sentinel when there is none). The
// block runs to the next heading, and a line inside it that is not a checkbox
// is ignored and left exactly as it is - a person's note between two
// priorities is not the plugin's to rewrite.
/** @param {string | null | undefined} body @param {string} sentinelName @returns {ChecklistBlock} */
function parseChecklistBlock(body, sentinelName) {
  const lines = splitLogLines(body);
  const re = logSentinelRe(sentinelName);
  /** @type {ChecklistBlock} */
  const none = { found: false, schema: null, start: -1, end: -1, items: [] };
  let start = -1;
  /** @type {string | null} */
  let schema = null;
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i]);
    if (!m) continue;
    start = i;
    const sm = /schema=([A-Za-z0-9_-]+)/.exec(m[1] || '');
    schema = sm ? sm[1] : null;
    break;
  }
  if (start < 0) return none;
  /** @type {ChecklistBlockItem[]} */
  const items = [];
  let end = start + 1;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, '');
    if (/^#{1,6}\s/.test(line)) break;
    const m = CHECKLIST_ITEM_RE.exec(line);
    if (!m) continue;
    items.push({ line: i, done: m[2].toLowerCase() === 'x', text: m[4] });
    end = i + 1;
  }
  return { found: true, schema, start, end, items };
}

const CHECKLIST_ITEM_RE = /^(\s*(?:[-*+])\s+\[)([ xX])(\]\s+)(.*?)\s*$/;

// Flips ONE box, in place, keeping the line's own bullet, indent, wording and
// line ending. Anything else in the file comes back byte for byte.
/** @param {string | null | undefined} body @param {string} sentinelName @param {number} index */
function toggleChecklistItem(body, sentinelName, index) {
  const text = String(body == null ? '' : body);
  const parsed = parseChecklistBlock(text, sentinelName);
  const item = parsed.items[index];
  if (!item) return text;
  const lines = splitLogLines(text);
  const raw = lines[item.line];
  const eol = raw.endsWith('\r') ? '\r' : '';
  const flipped = raw.replace(/\r$/, '').replace(CHECKLIST_ITEM_RE,
    (/** @type {string} */ _all, /** @type {string} */ head, /** @type {string} */ _box, /** @type {string} */ tail, /** @type {string} */ label) => `${head}${item.done ? ' ' : 'x'}${tail}${label}`);
  lines[item.line] = flipped + eol;
  return lines.join('\n');
}

// Appends one unchecked item at the end of the block, or creates the whole
// section from `createWith` when the note has no such block yet. An empty or
// blank text is refused (nothing is written), because a blank priority is a
// row nobody can act on.
/** @param {string | null | undefined} body @param {string} sentinelName @param {string | null | undefined} text @param {{ heading?: string, schema?: string } | null | undefined} [createWith] */
function addChecklistItem(body, sentinelName, text, createWith) {
  const base = String(body == null ? '' : body);
  const clean = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!clean) return base;
  const parsed = parseChecklistBlock(base, sentinelName);
  if (!parsed.found) {
    if (!createWith) return base;
    const eol = base.includes('\r\n') ? '\r' : '';
    let head = base;
    if (head.length && !head.endsWith('\n')) head += `${eol}\n`;
    const section = [
      '',
      createWith.heading || '## Weekly priorities',
      `<!-- ${sentinelName}: schema=${createWith.schema || 'checklist'} -->`,
      `- [ ] ${clean}`,
    ];
    return head + section.join(`${eol}\n`) + `${eol}\n`;
  }
  const lines = splitLogLines(base);
  const anchor = parsed.items.length ? parsed.items[parsed.items.length - 1].line : parsed.start;
  const eol = lines[anchor] && lines[anchor].endsWith('\r') ? '\r' : '';
  lines.splice(parsed.end, 0, `- [ ] ${clean}${eol}`);
  return lines.join('\n');
}

/* ---- the daily-highlights table ------------------------------------------ */

// One line of plain text for a table cell. A pipe would end the cell and a
// newline would end the row, so both are removed rather than escaped: the
// parser splits on a bare pipe, and a cell nobody can read back is worse
// than a sentence missing one character.
/** @param {string | null | undefined} raw */
function highlightCellText(raw) {
  return String(raw == null ? '' : raw).replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// The row for a date, read out of the Date | Highlight | Done shape: the
// generic table reader calls cell 1 the marker, and here cell 1 is the
// sentence and cell 2 is the marker.
/** @param {import('./checklists.js').LogTable} parsed @param {string} date @returns {DayHighlight | null} */
function highlightRowFor(parsed, date) {
  const row = logRowFor(parsed, date);
  if (!row) return null;
  return { date, text: row.marker, done: (row.rest && row.rest[0]) || '' };
}

/** @param {string | null | undefined} body @returns {DayHighlight[]} */
function weekHighlights(body) {
  const parsed = parseLogTable(body, WEEK_HIGHLIGHTS_SENTINEL);
  return parsed.rows.filter((r) => r.date)
    .map((r) => ({ date: r.date, text: r.marker, done: (r.rest && r.rest[0]) || '' }));
}

// The next body after the day's sentence is set. The marker is carried over
// untouched: setting the words is not confirming the day.
/** @param {string} data @param {string} date @param {string | null | undefined} text */
function weekHighlightAfterSet(data, date, text) {
  const row = highlightRowFor(parseLogTable(data, WEEK_HIGHLIGHTS_SENTINEL), date);
  return upsertLogRow(data, WEEK_HIGHLIGHTS_SENTINEL, {
    date,
    marker: highlightCellText(text),
    rest: [row && row.done ? row.done : '_'],
    createWith: WEEK_HIGHLIGHTS_SECTION,
  });
}

// The next body after the day is marked. The sentence is carried over
// untouched, and a day with no sentence yet is still markable (an empty
// first cell, which the table reads back as an empty highlight).
/** @param {string} data @param {string} date @param {string | null | undefined} marker */
function weekHighlightAfterMark(data, date, marker) {
  const m = String(marker == null ? '' : marker).trim().toUpperCase();
  const row = highlightRowFor(parseLogTable(data, WEEK_HIGHLIGHTS_SENTINEL), date);
  return upsertLogRow(data, WEEK_HIGHLIGHTS_SENTINEL, {
    date,
    marker: row ? row.text : '',
    rest: [WEEK_HIGHLIGHT_MARKERS.includes(m) ? m : '_'],
    createWith: WEEK_HIGHLIGHTS_SECTION,
  });
}

/* ---- the note ------------------------------------------------------------ */

/** @param {Frontmatter | null | undefined} fm @returns {fm is Frontmatter} */
function isPlannerWeekFrontmatter(fm) {
  return !!fm && typeof fm === 'object' && String(fm.type == null ? '' : fm.type).trim() === WEEK_TYPE;
}

// The week a note describes, or null for any other note. The `week` field
// wins; a note whose field is missing or malformed falls back to its own
// filename, which is the ISO week by construction.
/** @param {Frontmatter | null | undefined} fm @param {string | null | undefined} body @param {string | null | undefined} path */
function weekFromNote(fm, body, path) {
  if (!isPlannerWeekFrontmatter(fm)) return null;
  const field = String(fm.week == null ? '' : fm.week).trim();
  const base = basenameOf(path);
  const iso = WEEK_ISO_RE.test(field) ? field : (WEEK_ISO_RE.test(base) ? base : null);
  if (!iso) return null;
  const text = stripFrontmatter(body);
  const priorities = parseChecklistBlock(text, WEEK_PRIORITIES_SENTINEL);
  return {
    path: path || null,
    week: iso,
    monday: mondayOfIsoWeek(iso),
    priorities: priorities.items.map((i, k) => ({ index: k, done: i.done, text: i.text })),
    doneCount: priorities.items.filter((i) => i.done).length,
    highlights: weekHighlights(text),
  };
}

// The note a new week starts as: the frontmatter of record, the two headings,
// the two sentinels, and the highlights header. No rows: an empty week is an
// empty week, and a seeded placeholder is a row nobody wrote.
/** @param {string} iso @param {string | null} [nowIso] */
function weekTemplate(iso, nowIso) {
  return [
    '---',
    `type: ${WEEK_TYPE}`,
    `week: ${iso}`,
    `created_at: ${nowIso || new Date().toISOString()}`,
    'tags: []',
    '---',
    '',
    `# ${iso}`,
    '',
    WEEK_PRIORITIES_SECTION.heading,
    `<!-- ${WEEK_PRIORITIES_SENTINEL}: schema=${WEEK_PRIORITIES_SECTION.schema} -->`,
    '',
    WEEK_HIGHLIGHTS_SECTION.heading,
    `<!-- ${WEEK_HIGHLIGHTS_SENTINEL}: schema=${WEEK_HIGHLIGHTS_SECTION.schema} -->`,
    formatLogRow(WEEK_HIGHLIGHTS_SECTION.header),
    formatLogRow(WEEK_HIGHLIGHTS_SECTION.header.map(() => '---')),
    '',
  ].join('\n');
}

// "2 of 3 done", or the empty week in words.
/** @param {WeekModel | null | undefined} week */
function weekPriorityProgress(week) {
  const total = week && week.priorities ? week.priorities.length : 0;
  if (!total) return 'No priorities yet.';
  return `${checklistProgressText(week.doneCount, total)} done`;
}

export {
  WEEK_TYPE, WEEK_PRIORITIES_SENTINEL, WEEK_PRIORITIES_SECTION, WEEK_HIGHLIGHTS_SENTINEL, WEEK_HIGHLIGHTS_SECTION,
  WEEK_ISO_RE, WEEK_HIGHLIGHT_MARKERS, isoWeekOf, mondayOfIsoWeek, isoWeekDays, parseChecklistBlock,
  toggleChecklistItem, addChecklistItem, highlightCellText, highlightRowFor, weekHighlights, weekHighlightAfterSet,
  weekHighlightAfterMark, isPlannerWeekFrontmatter, weekFromNote, weekTemplate, weekPriorityProgress,
};
