/* ICOR Planner: Routines. */
import { ROUTINE_TYPE } from '../constants.js';
import { DEFAULT_SETTINGS } from '../core/structure.js';
import { pad2 } from '../util/dates.js';
import { hmToMin } from '../util/text.js';
import {
  splitLogLines, formatLogRow, parseLogTable, logRowFor, markerState, upsertLogRow, removeLogRow,
} from './checklists.js';
import { routineHoldsSpeedies } from '../views/today.js';

/* ========================================================================== *
 * Routines (2026-09-04)
 *
 * A routine is a recurring block of steps that takes a place in the day:
 * from-to, one of three types (morning, afternoon, evening), on chosen
 * weekdays. It is not a task (never in the tray, never dragged, never synced
 * anywhere) and not a habit (a habit is one yes or no per day). It renders
 * in the lane as a time block whose steps check off one by one.
 *
 * One note per routine under <planner folder>/Routines/. The frontmatter is
 * the definition, the "## Steps" checklist is the list of steps (its boxes
 * are labels only, never state), and the "## Log" table under the
 * routine-log sentinel is the record: one row per day that had any
 * interaction, absence meaning nothing happened. Steps are identified by
 * position; editing the list mid-day changes that day's mapping, and the row
 * keeps the count that history needs.
 *
 * Nothing in sync touches a routine: itemFromFrontmatter refuses the type,
 * so collectItems, reconcile and the push path never see one.
 * ========================================================================== */

const ROUTINE_TYPES = ['morning', 'afternoon', 'evening'];
const ROUTINE_LOG_SENTINEL = 'routine-log';
const ROUTINE_LOG_SECTION = { heading: '## Log', schema: 'steps', header: ['Date', 'Done', 'Steps'] };
const WEEKDAY_CODES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const WEEKDAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

function capitalize(s) { const t = String(s == null ? '' : s); return t.charAt(0).toUpperCase() + t.slice(1); }

// 'mon'..'sun' for a YYYY-MM-DD, the same codes the vault's cadence_days uses.
function dayCode(dayStr) {
  const [y, m, d] = String(dayStr).split('-').map(Number);
  return WEEKDAY_CODES[(new Date(y, m - 1, d, 12).getDay() + 6) % 7];
}

// Valid codes only, canonical order, no duplicates. Accepts an array or a
// comma-separated string, any case, full names too ("Monday" -> mon).
function normalizeWeekdays(raw) {
  const list = Array.isArray(raw) ? raw : String(raw == null ? '' : raw).split(/[,\s]+/);
  const set = new Set();
  for (const v of list) {
    const code = String(v == null ? '' : v).trim().toLowerCase().slice(0, 3);
    if (WEEKDAY_CODES.includes(code)) set.add(code);
  }
  return WEEKDAY_CODES.filter((c) => set.has(c));
}

function routineTypeOf(raw) {
  const t = String(raw == null ? '' : raw).trim().toLowerCase();
  return ROUTINE_TYPES.includes(t) ? t : 'morning';
}

// HH:MM with hours 0-23 and minutes 0-59, zero-padded. A number is read as
// minutes since midnight (what a YAML reader makes of an unquoted 06:30 in
// some dialects). Anything else is null.
function normalizeHM(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw < 1440) {
    return `${pad2(Math.floor(raw / 60))}:${pad2(raw % 60)}`;
  }
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(raw == null ? '' : raw).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mm = Number(m[2]);
  if (h > 23 || mm > 59) return null;
  return `${pad2(h)}:${pad2(mm)}`;
}

function fmtMin(min) { return `${pad2(Math.floor(min / 60))}:${pad2(min % 60)}`; }

// The per-type default times: the stored map merged over the built-in one
// field by field, so a data.json that names one type or one field keeps the
// rest, and a malformed time falls back instead of breaking the settings tab.
function routineDefaultsOf(settings) {
  const base = DEFAULT_SETTINGS.routineDefaults;
  const raw = settings && settings.routineDefaults && typeof settings.routineDefaults === 'object' ? settings.routineDefaults : {};
  const out = {};
  for (const t of ROUTINE_TYPES) {
    const r = raw[t] && typeof raw[t] === 'object' ? raw[t] : {};
    out[t] = { start: normalizeHM(r.start) || base[t].start, end: normalizeHM(r.end) || base[t].end };
  }
  return out;
}

// The weekdays a new routine starts with. An explicit empty list stays
// empty (the person cleared it); only an absent or malformed setting falls
// back to the built-in default.
function routineWeekdaysDefaultOf(settings) {
  const raw = settings ? settings.routineWeekdaysDefault : undefined;
  if (Array.isArray(raw)) return normalizeWeekdays(raw);
  return DEFAULT_SETTINGS.routineWeekdaysDefault.slice();
}

// The steps: list items under "## Steps" until the next heading. A box is
// read as a label, never as state; a plain "- item" counts too.
function routineSteps(body) {
  const out = [];
  let inSteps = false;
  for (const raw of splitLogLines(body)) {
    const line = raw.replace(/\r$/, '');
    if (/^#{1,6}\s/.test(line)) { inSteps = /^#{1,6}\s+steps\s*$/i.test(line); continue; }
    if (!inSteps) continue;
    const m = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+?)\s*$/.exec(line);
    if (m) out.push({ index: out.length + 1, label: m[1] });
  }
  return out;
}

// A note's text with its body replaced and its frontmatter kept as written.
function withTaskBody(data, text) {
  const m = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(String(data == null ? '' : data));
  let head = m ? m[0] : '';
  if (head && !head.endsWith('\n')) head += '\n';
  const body = String(text == null ? '' : text).replace(/\s+$/, '');
  return head + (body ? `${body}\n` : '');
}

function stripFrontmatter(text) {
  return String(text == null ? '' : text).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

// The routine a note describes, or null for any other note. `fm` is the
// metadata cache's frontmatter, `body` the note text (frontmatter allowed).
function parseRoutineNote(fm, body, path) {
  if (!fm || fm.type !== ROUTINE_TYPE) return null;
  const basename = path ? String(path).split('/').pop().replace(/\.md$/i, '') : '';
  const name = fm.name != null && String(fm.name).trim() ? String(fm.name).trim() : (basename || 'Routine');
  const text = stripFrontmatter(body);
  return {
    path: path || null,
    name,
    routineType: routineTypeOf(fm.routine_type),
    // 1.4.0: a shallow-work block for Speedies (routineHoldsSpeedies).
    holdsSpeedies: routineHoldsSpeedies(fm, routineTypeOf(fm.routine_type)),
    start: normalizeHM(fm.start),
    end: normalizeHM(fm.end),
    weekdays: normalizeWeekdays(fm.weekdays),
    active: fm.active !== false,
    createdAt: fm.created_at ? String(fm.created_at) : null,
    steps: routineSteps(text),
    log: parseLogTable(text, ROUTINE_LOG_SENTINEL),
  };
}

// What a log row says about the day: skipped, or which step indices are
// done. The Steps column is the record; the Done column ("3/3") is the
// human-readable count and is recomputed on every write. A row with a done
// marker and no indices (an agent wrote a habit-style Y) means every step.
function routineRowState(row, total) {
  if (!row) return { skipped: false, done: [] };
  const marker = String(row.marker == null ? '' : row.marker).trim();
  const kind = markerState(marker);
  if (kind === 'skipped') return { skipped: true, done: [] };
  const all = () => Array.from({ length: total }, (_, i) => i + 1);
  const list = String((row.rest && row.rest[0]) || '').trim();
  if (list) {
    const set = new Set(list.split(/[,\s]+/).map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= total));
    return { skipped: false, done: Array.from(set).sort((a, b) => a - b) };
  }
  if (kind === 'done') return { skipped: false, done: all() };
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(marker);
  if (frac && total > 0 && Number(frac[1]) >= total) return { skipped: false, done: all() };
  return { skipped: false, done: [] };
}

// AM when the routine starts before the split, PM from the split onward.
// Both arguments are HH:MM strings; minutes since midnight are accepted too.
function routineHalf(start, splitTime) {
  const s = typeof start === 'number' ? start : hmToMin(normalizeHM(start), 0);
  const split = typeof splitTime === 'number' ? splitTime : hmToMin(normalizeHM(splitTime), 13 * 60);
  return s < split ? 'am' : 'pm';
}

function routineOccurrence(routine, day, splitTime, defaults) {
  const d = (defaults && defaults[routine.routineType]) || DEFAULT_SETTINGS.routineDefaults[routine.routineType];
  const startMin = hmToMin(routine.start, hmToMin(d.start, 0));
  const endMin = hmToMin(routine.end, hmToMin(d.end, startMin));
  const state = routineRowState(logRowFor(routine.log, day), routine.steps.length);
  const steps = routine.steps.map((s) => ({ index: s.index, label: s.label, done: state.done.includes(s.index) }));
  return {
    routine, day, half: routineHalf(startMin, splitTime), startMin, endMin, steps,
    done: steps.filter((s) => s.done).length, total: steps.length, skipped: state.skipped,
  };
}

// The instances for one day: every active routine whose weekdays include
// the day, in start order. A skipped day is an instance that renders as a
// ghost; a day with no row is an instance with nothing checked yet.
function routineOccurrences(routines, day, splitTime, defaults) {
  const code = dayCode(day);
  return (routines || [])
    .filter((r) => r && r.active && Array.isArray(r.weekdays) && r.weekdays.includes(code))
    .map((r) => routineOccurrence(r, day, splitTime, defaults))
    .sort((a, b) => (a.startMin - b.startMin) || a.routine.name.localeCompare(b.routine.name));
}

// done: every step checked, and there is at least one. ghost: skipped.
function routineCardState(occ) {
  return { ghost: !!occ.skipped, done: !occ.skipped && occ.total > 0 && occ.done === occ.total };
}

function routineKicker(occ) { return `${capitalize(occ.routine.routineType)} routine`; }
function routineTimeLabel(occ) { return `${fmtMin(occ.startMin)} - ${fmtMin(occ.endMin)}`; }

// The next body after one step is checked or unchecked. Reads the day's row
// from the bytes it is given (it runs inside vault.process, so two fast
// taps cannot clobber each other), toggles the index and writes the row
// back with the recomputed count.
function routineLogAfterStep(data, day, index, next, total) {
  const state = routineRowState(logRowFor(parseLogTable(data, ROUTINE_LOG_SENTINEL), day), total);
  const set = new Set(state.done);
  if (next) set.add(index); else set.delete(index);
  const idx = Array.from(set).filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
  return upsertLogRow(data, ROUTINE_LOG_SENTINEL, {
    date: day, marker: `${idx.length}/${total}`, rest: [idx.join(',')], createWith: ROUTINE_LOG_SECTION,
  });
}
function routineLogSkipped(data, day) {
  return upsertLogRow(data, ROUTINE_LOG_SENTINEL, { date: day, marker: 'S', rest: [''], createWith: ROUTINE_LOG_SECTION });
}
function routineLogReset(data, day) { return removeLogRow(data, ROUTINE_LOG_SENTINEL, day); }

// The New routine dialog's checks, pure so the sentences are testable.
function validateRoutineInput(input) {
  const i = input || {};
  if (!String(i.name == null ? '' : i.name).trim()) return { ok: false, error: 'Give the routine a name.' };
  const start = normalizeHM(i.start);
  const end = normalizeHM(i.end);
  if (!start || !end) return { ok: false, error: 'Times are HH:MM, for example 06:30.' };
  if (hmToMin(end, 0) <= hmToMin(start, 0)) return { ok: false, error: 'The end must be after the start.' };
  if (!normalizeWeekdays(i.weekdays).length) return { ok: false, error: 'Pick at least one weekday.' };
  return { ok: true, error: null };
}

// The note a new routine starts as. Every contract field is written and
// explicit. `defaults` is the { start, end } pair for the type, or the whole
// per-type map. `opts.steps` seeds the list (one placeholder when empty),
// `opts.nowIso` pins created_at.
function routineTemplate(name, type, weekdays, defaults, opts) {
  const o = opts || {};
  const t = routineTypeOf(type);
  const times = defaults && defaults.start
    ? {
      start: normalizeHM(defaults.start) || DEFAULT_SETTINGS.routineDefaults[t].start,
      end: normalizeHM(defaults.end) || DEFAULT_SETTINGS.routineDefaults[t].end,
    }
    : routineDefaultsOf({ routineDefaults: defaults })[t];
  const clean = String(name == null ? '' : name).trim() || 'Routine';
  let days = normalizeWeekdays(weekdays);
  if (!days.length) days = DEFAULT_SETTINGS.routineWeekdaysDefault.slice();
  const steps = (Array.isArray(o.steps) ? o.steps : []).map((s) => String(s == null ? '' : s).trim()).filter(Boolean);
  const nowIso = o.nowIso || new Date().toISOString();
  return [
    '---',
    `type: ${ROUTINE_TYPE}`,
    `name: ${JSON.stringify(clean)}`,
    `routine_type: ${t}`,
    `start: "${times.start}"`,
    `end: "${times.end}"`,
    `weekdays: [${days.join(', ')}]`,
    'active: true',
    `created_at: ${nowIso}`,
    '---',
    '',
    '## Steps',
    ...(steps.length ? steps : ['First step']).map((s) => `- [ ] ${s}`),
    '',
    ROUTINE_LOG_SECTION.heading,
    `<!-- ${ROUTINE_LOG_SENTINEL}: schema=${ROUTINE_LOG_SECTION.schema} -->`,
    '',
    formatLogRow(ROUTINE_LOG_SECTION.header),
    formatLogRow(ROUTINE_LOG_SECTION.header.map(() => '---')),
    '',
  ].join('\n');
}

export {
  ROUTINE_TYPES, ROUTINE_LOG_SENTINEL, ROUTINE_LOG_SECTION, WEEKDAY_CODES, WEEKDAY_NAMES, capitalize, dayCode,
  normalizeWeekdays, routineTypeOf, normalizeHM, fmtMin, routineDefaultsOf, routineWeekdaysDefaultOf, routineSteps,
  withTaskBody, stripFrontmatter, parseRoutineNote, routineRowState, routineHalf, routineOccurrence,
  routineOccurrences, routineCardState, routineKicker, routineTimeLabel, routineLogAfterStep, routineLogSkipped,
  routineLogReset, validateRoutineInput, routineTemplate,
};
