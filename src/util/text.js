/* ICOR Planner: Text helpers. */
import { moment } from '../obsidian.js';
import { CONNECTORS } from '../sources/registry.js';
import { DAY_NAMES } from '../core/secrets.js';
import { pad2, displayFormats, fmtWithMoment, compactDayText } from './dates.js';
import { hashStr } from '../sources/ics.js';

/* ========================================================================== *
 * Text helpers
 * ========================================================================== */

// A vault-safe file basename from a task title. Windows-illegal + Obsidian-hot
// characters are stripped; length bounded so paths stay sane.
// The id part of a note name. A Todoist, ClickUp or IMAP id is short and
// plain; a Graph message id runs to 150 characters that share a long prefix
// per mailbox, so its first 70 would collide. Such an id is named by its
// tail and a hash of the whole, never truncated at the front.
/** @param {string | number | null | undefined} id */
function noteIdPart(id) {
  const s = String(id == null ? '' : id);
  if (s.length <= 40) return safeBasename(s);
  return `${safeBasename(s.slice(-16))}-${Math.abs(hashStr(s)).toString(36)}`;
}

// A task note's file name ends in its source and id, "Order toner (manual-mw54f4lc-67f0aa)"
// (createItemFile, with "-2" when the name was taken). Shown as a title, that
// tail is noise: the title without it (0.25.2).
/** @param {string | null | undefined} basename */
function titleFromBasename(basename) {
  const b = String(basename == null ? '' : basename);
  const sources = Object.keys(CONNECTORS).join('|');
  const out = b.replace(new RegExp(`\\s*\\((?:${sources})-[^()]+\\)(?:-\\d+)?$`), '').trim();
  return out || b;
}

/** @param {string | null | undefined} title */
function safeBasename(title) {
  const cleaned = String(title || 'untitled')
    .replace(/[\\/:*?"<>|#^[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 70)
    .replace(/[. ]+$/, '');
  return cleaned || 'untitled';
}

// 1.13.0: a hand-made task's file is named by its title alone, so links,
// Linked mentions, the Quick Switcher and the tab show what people wrote.
// Identity is the note's (source, external_id), never its name, so nothing
// in the Planner reads the name. Only when the name is taken, anywhere in
// the vault (a project "Garden Shed" and a task "Garden Shed" would share
// [[Garden Shed]]) or in the folder in any letter case, a short " (2)" goes
// after it. `taken(basename)` says whether a name is in use. Pure.
/** @param {string | null | undefined} title @param {((basename: string) => boolean) | null} [taken] */
function manualTaskBasename(title, taken) {
  const base = safeBasename(title);
  const used = typeof taken === 'function' ? taken : () => false;
  if (!used(base)) return base;
  for (let n = 2; n < 100; n++) {
    const next = `${base} (${n})`;
    if (!used(next)) return next;
  }
  return `${base} (${Date.now().toString(36)})`;
}

// 1.14.0: Obsidian's Quick Switcher lists a note once by its file name and
// once more for every alias, even an alias that reads the same as the name.
// A task note named by its title and carrying that title as an alias (1.13.0)
// showed twice; one named the old way ("Draw the plan (manual-mx6a…)") showed
// once with its id and once by the alias. So the title is the file name and
// no longer an alias: these drop the Planner's title alias (the title, and the
// title an old name carries) and keep every alias someone added. Returns the
// aliases to write ([] when none is left), or null when nothing changes. Pure.
/** @param {string | Array<string | number> | null | undefined} aliases @param {Array<string | null | undefined> | null} [titles] @returns {string[] | null} */
function taskAliasesWithout(aliases, titles) {
  if (aliases == null) return null;
  const list = Array.isArray(aliases) ? aliases.map((a) => String(a))
    : (typeof aliases === 'string' && aliases.trim() ? [aliases.trim()] : []);
  const drop = new Set((titles || []).map((t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim()).filter(Boolean));
  const kept = list.filter((a) => !drop.has(a.replace(/\s+/g, ' ').trim()));
  return kept.length === list.length && Array.isArray(aliases) ? null : kept;
}

// Is a task note's name already its title? "Call the bank" and "Call the
// bank (2)" are; "Call the bank (manual-mx7maayf-5jb8jo)" is not. Pure.
/** @param {string | null | undefined} basename @param {string | null | undefined} title */
function taskNamedByTitle(basename, title) {
  const b = String(basename == null ? '' : basename);
  const base = safeBasename(title);
  if (b === base) return true;
  return b.startsWith(`${base} (`) && /^ \(\d+\)$/.test(b.slice(base.length));
}

// What "Name task notes by their titles" does to one note, as data: the new
// file name (null to keep it) and the aliases to write (null to keep them).
// `taken(basename)` says whether a name is in use by another note. Pure.
/** @typedef {{ title: string, rename: string | null, aliases: string[] | null }} TaskNamePlan What naming a task note by its title does to it. */
/**
 * @param {string} basename
 * @param {{ type?: unknown, title?: string | number | null, aliases?: string | Array<string | number> | null } | null | undefined} fm
 * @param {((basename: string) => boolean) | null} [taken]
 * @returns {TaskNamePlan | null}
 */
function taskNamePlan(basename, fm, taken) {
  if (!fm || fm.type !== 'planner-item') return null;
  const title = fm.title != null && String(fm.title).trim() ? String(fm.title).replace(/\s+/g, ' ').trim() : titleFromBasename(basename);
  const rename = taskNamedByTitle(basename, title) ? null : manualTaskBasename(title, (b) => b !== basename && !!(taken && taken(b)));
  const aliases = taskAliasesWithout(fm.aliases, [title, titleFromBasename(basename)]);
  if (!rename && aliases == null) return null;
  return { title, rename, aliases };
}

// RFC 2047 encoded-word decoder for mail subjects: =?charset?B|Q?data?=
/** @param {string | null | undefined} raw @returns {string} */
function decodeRfc2047(raw) {
  if (!raw || raw.indexOf('=?') === -1) return raw || '';
  return raw.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=(\s*(?==\?))?/g, (/** @type {string} */ _m, /** @type {string} */ charset, /** @type {string} */ enc, /** @type {string} */ data) => {
    try {
      let bytes;
      if (enc.toUpperCase() === 'B') {
        bytes = Buffer.from(data, 'base64');
      } else {
        const qp = data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (/** @type {string} */ _x, /** @type {string} */ h) =>
          String.fromCharCode(parseInt(h, 16)));
        bytes = Buffer.from(qp, 'binary');
      }
      const cs = charset.toLowerCase().split('*')[0];
      if (cs === 'utf-8' || cs === 'us-ascii') return bytes.toString('utf8');
      if (cs === 'iso-8859-1' || cs === 'latin1') return bytes.toString('latin1');
      return bytes.toString('utf8'); // best effort for anything else
    } catch {
      return raw;
    }
  });
}

// ICS TEXT unescaping per RFC 5545: \\n -> newline, \\, \\; \\\\ literals.
/** @param {string | null | undefined} s */
function icsUnescape(s) {
  return String(s || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\([,;\\])/g, '$1')
    .trim();
}

/**
 * @template F
 * @param {string | null | undefined} hm @param {F} fallback
 * @returns {number | F}
 */
function hmToMin(hm, fallback) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
}

// Height of the lunch band in px, scaled to its duration (cockpit break-fill:
// 28px floor so a short break still reads as a band).
/** @param {string | null | undefined} startHM @param {string | null | undefined} endHM */
function lunchBandHeight(startHM, endHM) {
  const mins = Math.max(0, hmToMin(endHM, 810) - hmToMin(startHM, 750));
  return Math.max(28, Math.round(mins * 0.55));
}

// Google Calendar descriptions arrive as HTML soup. Flatten to readable
// text: brs/blocks to newlines, anchors to "text url", tags stripped,
// entities decoded. Pure regex (no DOM) so it is headless-testable.
/** @param {string | null | undefined} raw */
function htmlishToText(raw) {
  let x = String(raw || '');
  if (!/<[a-z!/][^>]*>/i.test(x)) return x;
  x = x
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|li|tr|h[1-6]|ul|ol)>/gi, '\n')
    .replace(/<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (/** @type {string} */ _m, /** @type {string} */ _q, /** @type {string} */ href, /** @type {string} */ inner) => {
      const txt = inner.replace(/<[^>]+>/g, '').trim();
      return txt && txt !== href ? `${txt} ${href}` : href;
    })
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
  return x.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Render text into el with bare URLs as clickable anchors.
/** @param {HTMLElement} el @param {string | null | undefined} text */
function linkifyInto(el, text) {
  const parts = String(text || '').split(/(https?:\/\/[^\s<>"']+)/g);
  for (const part of parts) {
    if (/^https?:\/\//.test(part)) {
      const clean = part.replace(/[).,;:!?]+$/, '');
      const trail = part.slice(clean.length);
      const a = el.createEl('a', { text: clean, href: clean });
      a.addEventListener('click', (e) => { e.preventDefault(); window.open(clean, '_external'); });
      if (trail) el.appendChild(document.createTextNode(trail));
    } else if (part) {
      el.appendChild(document.createTextNode(part));
    }
  }
}

const DAY_TITLES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** @param {string} day @param {string} [today] */
function fmtDayTitle(day, today) {
  if (day === today) return 'Today';
  const [y, m, d] = day.split('-').map(Number);
  return DAY_TITLES[(new Date(y, m - 1, d, 12).getDay() + 6) % 7];
}
// The weekday stays in front; the date after it follows the display format.
// "Wednesday 2 December": the Today list's title (1.4.0).
/** @param {string} day */
function todayLongText(day) {
  const [y, m, d] = String(day).split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12);
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${DAY_TITLES[(dt.getDay() + 6) % 7].replace(/\.$/, '')} ${d} ${months[m - 1]}`;
}

/** @param {string} day */
function fmtDayLabel(day) {
  const [y, m, d] = day.split('-').map(Number);
  const idx = (new Date(y, m - 1, d, 12).getDay() + 6) % 7;
  const compact = compactDayText(m, d, y);
  const fmt = displayFormats().date;
  const date = fmt ? fmtWithMoment(moment(day, 'YYYY-MM-DD', true), fmt, compact) : compact;
  return `${DAY_NAMES[idx]} ${date}`;
}

// The day label as the eye reads it (0.25.0): the weekday in sentence case.
// fmtDayLabel stays as it was for the notes and the notices it writes.
/** @param {string} day */
function fmtDayLabelShown(day) {
  const label = fmtDayLabel(day);
  return label.replace(/^([A-Z])([A-Z]+)/, (/** @type {string} */ all, /** @type {string} */ a, /** @type {string} */ b) => a + b.toLowerCase());
}

// Live pass 2026-08-30: with one task the board footer read "1 OPEN ITEMS",
// and one task is exactly what the first session has. One helper owns the
// string; a gate asserts no second call site hand-builds it.
/** @param {number} count */
function fmtOpenItems(count) {
  return count === 1 ? '1 open item' : `${count} open items`;
}

/** @param {number} mins */
function fmtLeft(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${pad2(m)}m left` : `${m}m left`;
}

/** @param {number | null | undefined} n */
function clampPriorityRank(n) {
  if (n == null || !Number.isFinite(n)) return 5;
  return Math.min(5, Math.max(1, Math.round(n)));
}

export {
  noteIdPart, titleFromBasename, safeBasename, manualTaskBasename, taskAliasesWithout, taskNamedByTitle,
  taskNamePlan, decodeRfc2047, icsUnescape, hmToMin, lunchBandHeight, htmlishToText, linkifyInto, fmtDayTitle,
  todayLongText, fmtDayLabel, fmtDayLabelShown, fmtOpenItems, fmtLeft, clampPriorityRank,
};
