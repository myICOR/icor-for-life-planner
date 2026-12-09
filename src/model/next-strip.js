/* ICOR Planner: Next-event strip helpers. */
import { pad2, localDayStr } from '../util/dates.js';
import { detectConferenceUrl } from '../sources/calendar-cache.js';

/* ========================================================================== *
 * Next-event strip helpers (0.5.0 as a ribbon badge, 0.9.1 as the strip)
 * ========================================================================== */

// Inside this window the countdown carries the marker: state ink, on the
// number only. Under NEXT_SECONDS_MS the label switches to M:SS and the tick
// to one second.
/**
 * @typedef {Parameters<typeof detectConferenceUrl>[0] & { allDay?: boolean, start?: Date | string | null, end?: Date | string | null, continues?: boolean, title?: string | null }} StripEvent
 *   A per-day calendar event as the strip reads it.
 */
/** @typedef {{ title: string, start: string, end: string, joinUrl: string | null }} TimedEntry Anything else with a clock time. */
/** @typedef {{ title: string, start: number, end: number, joinUrl: string | null }} StripEntry */
/** @typedef {NonNullable<ReturnType<typeof nextBadgeModel>>} NextBadgeModel */

const NEXT_URGENT_MS = 15 * 60000;
const NEXT_SECONDS_MS = 5 * 60000;

// The countdown two ways: the label the strip paints (mono, short) and the
// spoken form the screen reader gets. startMs and nowMs are epoch millis.
/** @param {number} startMs @param {number} nowMs @returns {{ label: string, spoken: string }} */
function fmtNextCountdown(startMs, nowMs) {
  const leftMs = startMs - nowMs;
  if (leftMs <= 0) return { label: 'now', spoken: 'running now' };
  if (leftMs <= NEXT_SECONDS_MS) {
    const totalSec = Math.max(0, Math.round(leftMs / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return { label: `in ${m}:${pad2(s)}`, spoken: m > 0 ? `in ${m} ${m === 1 ? 'minute' : 'minutes'}` : `in ${s} seconds` };
  }
  const mins = Math.round(leftMs / 60000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  /** @param {number} n @param {string} word */
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (d > 0) return { label: h > 0 ? `in ${d}d ${h}h` : `in ${d}d`, spoken: `in ${plural(d, 'day')}${h > 0 ? ` ${plural(h, 'hour')}` : ''}` };
  if (h > 0) return { label: m > 0 ? `in ${h}h ${m}m` : `in ${h}h`, spoken: `in ${plural(h, 'hour')}${m > 0 ? ` ${plural(m, 'minute')}` : ''}` };
  return { label: `in ${m} min`, spoken: `in ${plural(m, 'minute')}` };
}

// Routine instances as timed entries for the model: a routine is the one
// planner thing besides a calendar event that owns a clock time (tasks carry
// a date only). Skipped and finished instances are not upcoming.
/** @param {import('./routines.js').RoutineOccurrence[] | null | undefined} occs */
function routineTimedEntries(occs) {
  /** @type {TimedEntry[]} */
  const out = [];
  for (const occ of occs || []) {
    if (!occ || !occ.day || occ.skipped) continue;
    if (occ.total > 0 && occ.done === occ.total) continue;
    const [y, mo, d] = String(occ.day).split('-').map(Number);
    const start = new Date(y, mo - 1, d, 0, occ.startMin, 0, 0);
    const end = new Date(y, mo - 1, d, 0, Math.max(occ.endMin, occ.startMin + 1), 0, 0);
    out.push({ title: occ.routine && occ.routine.name ? occ.routine.name : 'Routine', start: start.toISOString(), end: end.toISOString(), joinUrl: null });
  }
  return out;
}

// The next thing on today's clock, as the strip shows it. Pure.
//   events  expanded per-day calendar events (icsEventsForWeek); all-day
//           rows and continuation rows are skipped, the meeting link comes
//           from detectConferenceUrl
//   items   timed entries { title, start, end, joinUrl } from anything else
//           with a clock time (routineTimedEntries)
//   now     a Date
// A RUNNING entry wins (label "now"). Otherwise the earliest start that is
// still ahead TODAY. Anything starting on another day is ignored, so the
// strip is absent rather than reading "in 3d 2h" all week.
// Returns null when nothing qualifies, else
//   { label, spoken, title, joinUrl, urgent, running, imminent, key }
// where urgent is the 15 minute marker window, imminent the 5 minute M:SS
// window, and key identifies the entry so the live region speaks only when
// the entry changes, never on a tick.
/** @param {Array<StripEvent | null | undefined> | null | undefined} events @param {Array<TimedEntry | null | undefined> | null | undefined} items @param {Date} now */
function nextBadgeModel(events, items, now) {
  const t = now.getTime();
  const today = localDayStr(now);
  /** @type {StripEntry | null} */
  let running = null;
  /** @type {StripEntry | null} */
  let next = null;
  /** @param {string | null | undefined} title @param {Date | string} startIso @param {Date | string} endIso @param {string | null | undefined} joinUrl */
  const consider = (title, startIso, endIso, joinUrl) => {
    const s = new Date(startIso).getTime();
    const e = new Date(endIso).getTime();
    if (!Number.isFinite(s) || !Number.isFinite(e)) return;
    const entry = { title: String(title || ''), start: s, end: e, joinUrl: joinUrl || null };
    if (s <= t && t < e) {
      if (!running || s < running.start) running = entry;
    } else if (s > t && localDayStr(new Date(s)) === today) {
      if (!next || s < next.start) next = entry;
    }
  };
  for (const ev of events || []) {
    if (!ev || ev.allDay || !ev.start || !ev.end || ev.continues) continue;
    consider(ev.title, ev.start, ev.end, detectConferenceUrl(ev));
  }
  for (const it of items || []) {
    if (!it || !it.start || !it.end) continue;
    consider(it.title, it.start, it.end, it.joinUrl);
  }
  const pick = /** @type {StripEntry | null} */ (running || next);
  if (!pick) return null;
  const msLeft = pick.start - t;
  const { label, spoken } = fmtNextCountdown(pick.start, t);
  return {
    label, spoken, title: pick.title, joinUrl: pick.joinUrl,
    urgent: msLeft > 0 && msLeft <= NEXT_URGENT_MS,
    imminent: msLeft > 0 && msLeft <= NEXT_SECONDS_MS,
    running: msLeft <= 0,
    key: `${pick.start}|${pick.title}`,
  };
}

// Where the strip mounts, as { place, parent, before } or null.
//
// THE LOGO. The theme paints the banner as the file explorer's
// .nav-header::before, and the Connect plugin may swap in a real
// a.micor-banner inside that same .nav-header. A pseudo-element is always
// the first thing painted in its box, so nothing inserted INTO .nav-header
// can sit above it: "above the logo" means before .nav-header itself, as
// the first child of the explorer's leaf content. That holds for both
// shapes of the banner and for a vault with neither (the strip then simply
// tops the file tree). The leaf content exists on desktop and on the phone
// drawer alike, which is why the strip no longer refuses mobile.
//
// A FILE EXPLORER STILL ASLEEP. Obsidian defers a sidebar leaf until its tab
// is first shown: a vault that opens with another tab in front (ICOR Agents'
// Bots, Search) has the explorer's tab header, data-type "file-explorer",
// but an empty leaf content whose data-type is "undefined". The strip waits
// for it (null); the left split's observer mounts it the moment the leaf
// loads. Before 0.24.1 this case fell through to the fallback below, which
// then sat above the tab headers, at the very top of the window, over the
// macOS traffic lights.
//
// WITHOUT A FILE EXPLORER (core plugin off), the left split's active tab
// group, BELOW its tab headers and above the leaf, so the strip still shows
// and stays inside the sidebar. Never above the headers: on macOS that row
// is the window's title bar, where the traffic lights sit.
const NEXT_STRIP_LOGO_HOST = '.workspace-leaf-content[data-type="file-explorer"]';
const NEXT_STRIP_EXPLORER_TAB = '.workspace-tab-header[data-type="file-explorer"]';
const NEXT_STRIP_SPLIT_HOST = '.workspace-split.mod-left-split .workspace-tabs';
/** @param {ParentNode | null | undefined} root @returns {{ place: 'logo' | 'split', parent: Element, before: Element | null } | null} */
function nextStripMountPoint(root) {
  /** @param {ParentNode | null | undefined} el @param {string} sel @returns {Element | null} */
  const q = (el, sel) => (el && typeof el.querySelector === 'function') ? el.querySelector(sel) : null;
  const explorer = q(root, NEXT_STRIP_LOGO_HOST);
  if (explorer) {
    const header = q(explorer, '.nav-header');
    return { place: 'logo', parent: explorer, before: header || explorer.firstElementChild || null };
  }
  if (q(root, NEXT_STRIP_EXPLORER_TAB)) return null;
  const tabs = q(root, NEXT_STRIP_SPLIT_HOST);
  const leaves = q(tabs, ':scope > .workspace-tab-container');
  if (tabs && leaves) return { place: 'split', parent: tabs, before: leaves };
  return null;
}

// THE RIBBON ICON (0.18.1). The board's entry point is Obsidian's own
// ribbon on the left (2026-11-23), where a member can reorder or hide it
// in Settings, Appearance, Ribbon menu. From 0.9.2 to 0.18.0 a second button
// sat in the file explorer's toolbar under the sidebar logo; that row now
// holds only Obsidian's own controls. The Open weekly planner command is the
// other route to the same board.
const PLANNER_RIBBON_ICON = 'calendar-days';
const PLANNER_RIBBON_LABEL = 'Open the Planner';

export {
  NEXT_URGENT_MS, NEXT_SECONDS_MS, fmtNextCountdown, routineTimedEntries, nextBadgeModel, NEXT_STRIP_LOGO_HOST,
  NEXT_STRIP_EXPLORER_TAB, NEXT_STRIP_SPLIT_HOST, nextStripMountPoint, PLANNER_RIBBON_ICON, PLANNER_RIBBON_LABEL,
};
