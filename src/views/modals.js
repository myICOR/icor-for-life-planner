/* ICOR Planner: Event detail, Outlook sign-in, new routine and habit dialogs. */
import { Setting, Modal } from '../obsidian.js';
import { feedUrl, DAY_NAMES } from '../core/secrets.js';
import { fmtDayNum, fmtTimeHM } from '../util/dates.js';
import { htmlishToText, linkifyInto } from '../util/text.js';
import { detectConferenceUrl } from '../sources/calendar-cache.js';
import { WEEKDAY_CODES, WEEKDAY_NAMES, capitalize, normalizeWeekdays } from '../model/routines.js';
import { inkFooter, markInkPlugin } from './cards.js';

/** @typedef {import('../sources/ics.js').CalendarEvent} CalendarEvent */
/** @typedef {import('../sources/ics.js').CalendarFeed} CalendarFeed */
/** @typedef {import('../model/routines.js').WeekdayCode} WeekdayCode */

/* ========================================================================== *
 * Event detail modal - a calendar chip opens this on click (read-only)
 * ========================================================================== */

// Deep link into Google Calendar's edit view for an event that arrived via a
// Google secret iCal feed. The feed URL carries the calendarId
// (https://calendar.google.com/calendar/ical/<calendarId>/private-<key>/basic.ics);
// Google's per-event id is the ICS UID's localpart (trailing @google.com
// stripped), suffixed for expanded recurrences with the occurrence start
// (UTC basic format for timed, YYYYMMDD for all-day). The edit URL's eid is
// base64url("<eventId> <calendarId>") with the = padding stripped.
// Returns null when the feed is not that Google shape (caller falls back to
// a day-view link).
/**
 * @param {Pick<CalendarEvent, 'masterUid' | 'recurring' | 'occStartUtc'> | null | undefined} ev
 * @param {string | null | undefined} icsUrl
 */
function googleCalendarEventUrl(ev, icsUrl) {
  const normalized = String(icsUrl || '').trim().replace(/^webcal:\/\//i, 'https://');
  const m = /^https:\/\/calendar\.google\.com\/calendar\/ical\/([^/?#]+)\//i.exec(normalized);
  if (!m || !ev || !ev.masterUid) return null;
  const calendarId = decodeURIComponent(m[1]);
  let eventId = ev.masterUid.replace(/@google\.com$/i, '');
  if (ev.recurring && ev.occStartUtc) eventId += `_${ev.occStartUtc}`;
  let b64;
  try { b64 = btoa(`${eventId} ${calendarId}`); } catch { return null; } // non-Latin1 uid
  const eid = b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `https://calendar.google.com/calendar/u/0/r/eventedit/${eid}`;
}

class EventDetailModal extends Modal {
  // `feed` is the settings entry the event came from ({ id, name, url }),
  // or null for an event with no feed identity. The URL is read here for
  // ONE purpose: deciding whether a Google edit link can be built.
  /**
   * @param {import('obsidian').App} app
   * @param {CalendarEvent} ev
   * @param {CalendarFeed | null | undefined} feed
   * @param {string} [inkPluginId]
   */
  constructor(app, ev, feed, inkPluginId) {
    super(app);
    this.ev = ev;
    this.feed = feed && typeof feed === 'object' ? feed : null;
    this.inkPluginId = inkPluginId || '';
  }
  onOpen() {
    const { contentEl } = this;
    const ev = this.ev;
    contentEl.addClass('iplan-event-modal');
    markInkPlugin(contentEl, this.inkPluginId);
    const kicker = contentEl.createDiv({ cls: 'iplan-kicker ik-meta' });
    // The kicker names the calendar the event came from.
    kicker.createSpan({ text: String((this.feed && this.feed.name) || 'Calendar') });
    contentEl.createEl('h2', { cls: 'iplan-event-modal-title', text: ev.title });
    const meta = contentEl.createDiv({ cls: 'iplan-event-modal-meta' });
    const dayLabel = (() => {
      const [y, m, d] = ev.day.split('-').map(Number);
      const idx = (new Date(y, m - 1, d, 12).getDay() + 6) % 7;
      return `${capitalize(DAY_NAMES[idx].toLowerCase())} ${fmtDayNum(ev.day)}`;
    })();
    // Labeled property rows: when / location / conference are first-class
    // fields, never only buried in the description text.
    /** @param {string} label @param {string} value @param {string} [href] */
    const metaRow = (label, value, href) => {
      const rowEl = meta.createDiv({ cls: 'iplan-event-modal-row' });
      rowEl.createSpan({ cls: 'iplan-event-modal-row-label', text: label });
      if (href) {
        const a = rowEl.createEl('a', { cls: 'iplan-event-modal-row-value', text: value, href });
        a.addEventListener('click', (e) => { e.preventDefault(); window.open(href, '_external'); });
      } else {
        rowEl.createSpan({ cls: 'iplan-event-modal-row-value', text: value });
      }
    };
    metaRow('When', ev.allDay && !ev.start
      ? `${dayLabel}, all day`
      : `${dayLabel} ${fmtTimeHM(ev.start)} - ${fmtTimeHM(ev.end)}`);
    if (ev.continues) meta.createDiv({ cls: 'iplan-event-modal-when', text: 'Continued from an earlier day' });
    if (ev.tzUnresolved) metaRow('Time zone', `${ev.tzUnresolved} (not recognised, shown as written)`);
    if (ev.location) metaRow('Where', ev.location);
    const confUrl = detectConferenceUrl(ev);
    if (confUrl) metaRow('Conference', confUrl, confUrl);
    const descText = htmlishToText(ev.description);
    if (descText) {
      const desc = contentEl.createDiv({ cls: 'iplan-event-modal-desc' });
      linkifyInto(desc, descText);
    }
    const row = contentEl.createDiv({ cls: 'iplan-event-modal-actions' });
    // JOIN MEETING is the primary action when the event carries a meeting URL.
    if (confUrl) {
      const btn = row.createEl('button', { cls: 'iplan-event-modal-open is-primary iplan-primary ik-btn', text: 'Join meeting', attr: { type: 'button' } });
      btn.addEventListener('click', () => window.open(confUrl, '_external'));
    }
    // The edit deep link exists only for a feed whose address is Google's
    // iCal shape; an iCloud, Proton or Outlook feed has no web edit URL, so
    // there is no calendar button to invent for it. The event's own URL
    // property, when it has one, is the fallback link.
    const gcalUrl = this.feed ? googleCalendarEventUrl(ev, feedUrl(this.feed)) : null;
    if (gcalUrl) {
      const btn = row.createEl('button', { cls: 'iplan-event-modal-open ik-btn', text: 'Edit in Google Calendar', attr: { type: 'button' } });
      btn.addEventListener('click', () => window.open(gcalUrl, '_external'));
    }
    // A URL property on a Google event points back at the event itself; the
    // edit button above already covers it, so only render a second button for
    // genuinely external links (and not for the meeting link again).
    if (ev.url && ev.url !== confUrl && !(gcalUrl && /google\.com\/calendar/i.test(ev.url))) {
      const btn = row.createEl('button', { cls: `iplan-event-modal-open ik-btn${gcalUrl ? ' is-secondary ik-btn--ghost' : ''}`, text: 'Open event link', attr: { type: 'button' } });
      btn.addEventListener('click', () => window.open(ev.url, '_external'));
    }
  }
  onClose() { this.contentEl.empty(); }
}

/* ========================================================================== *
 * Outlook sign-in modal (2026-09-06). Open while the browser round-trip is
 * out; offers the page again, the device code, and cancel. The status line
 * is a live region so the outcome is heard, not hunted for.
 * ========================================================================== */

class OutlookSignInModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {{ url?: string }} [opts]
   */
  constructor(app, plugin, opts) {
    super(app);
    this.plugin = plugin;
    this.url = (opts && opts.url) || '';
    this.closed = false;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-event-modal');
    contentEl.addClass('iplan-auth-modal');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    const kicker = contentEl.createDiv({ cls: 'iplan-kicker ik-meta' });
    kicker.createSpan({ text: 'Microsoft sign-in' });
    contentEl.createEl('h2', { cls: 'iplan-event-modal-title', text: 'Sign in to Outlook' });
    this.statusEl = contentEl.createDiv({ cls: 'iplan-auth-status', attr: { role: 'status', 'aria-live': 'polite' } });
    this.setStatus('Your browser opened Microsoft\'s sign-in page. Sign in there and approve the permissions; you will be brought back here.', false);
    this.bodyEl = contentEl.createDiv({ cls: 'iplan-auth-body' });
    const row = contentEl.createDiv({ cls: 'iplan-event-modal-actions' });
    const again = row.createEl('button', { cls: 'iplan-event-modal-open is-primary iplan-primary ik-btn', text: 'Open the sign-in page again', attr: { type: 'button' } });
    again.addEventListener('click', () => window.open(this.url, '_external'));
    const code = row.createEl('button', { cls: 'iplan-event-modal-open ik-btn', text: 'Use a code instead', attr: { type: 'button' } });
    code.addEventListener('click', () => { code.disabled = true; void this.plugin.outlookDeviceSignIn(); });
    const cancel = row.createEl('button', { cls: 'iplan-event-modal-open is-secondary ik-btn ik-btn--ghost', text: 'Cancel', attr: { type: 'button' } });
    cancel.addEventListener('click', () => this.close());
    again.focus();
  }
  /** @param {string} text @param {boolean} failed */
  setStatus(text, failed) {
    if (!this.statusEl) return;
    this.statusEl.empty();
    this.statusEl.setText(text);
    this.statusEl.toggleClass('is-failed', !!failed);
  }
  // The device code view: the page to open, the code to type, a copy button.
  /** @param {{ userCode: string, verificationUri?: string }} dc the device code Microsoft gave (deviceCodeStart) */
  showDeviceCode(dc) {
    this.bodyEl.empty();
    this.bodyEl.createDiv({ cls: 'iplan-auth-lead', text: 'Open this page on any device and enter the code:' });
    const uri = dc.verificationUri || 'https://microsoft.com/devicelogin';
    const link = this.bodyEl.createEl('a', { cls: 'iplan-auth-link', text: uri, href: uri });
    link.addEventListener('click', (e) => { e.preventDefault(); window.open(uri, '_external'); });
    this.bodyEl.createEl('code', {
      cls: 'iplan-auth-code', text: dc.userCode,
      attr: { 'aria-label': `Device code ${String(dc.userCode).split('').join(' ')}` },
    });
    const copy = this.bodyEl.createEl('button', { cls: 'iplan-event-modal-open ik-btn ik-btn--sm', text: 'Copy code', attr: { type: 'button' } });
    copy.addEventListener('click', () => { void (async () => {
      try {
        await navigator.clipboard.writeText(dc.userCode);
        this.setStatus('Code copied. Waiting for Microsoft to confirm the sign-in...', false);
      } catch { this.setStatus('Could not copy; type the code by hand. Waiting for Microsoft to confirm the sign-in...', true); }
    })(); });
    this.setStatus('Waiting for Microsoft to confirm the sign-in...', false);
  }
  onClose() {
    this.closed = true;
    this.contentEl.empty();
    if (this.plugin._outlookModal === this) this.plugin._outlookModal = null;
  }
}

/* ========================================================================== *
 * New routine modal (2026-09-04) and the weekday row it shares with settings
 * ========================================================================== */

// Seven toggle buttons, M T W T F S S, each with aria-pressed and the full
// day name as its label. `get()` returns the current codes, `set(codes)`
// keeps them (may be async); the buttons repaint from get() after a press.
// Seven aria-pressed toggles, one tab stop per row (the toolbar pattern):
// arrow keys, Home and End move inside the row. `opts.disabled` keeps the
// row reachable and inert (aria-disabled, no write), for a habit that takes
// no weekday edit.
/**
 * @param {HTMLElement} container @param {() => string[]} get @param {(codes: WeekdayCode[]) => unknown} set
 * @param {string} groupLabel @param {{ disabled?: boolean }} [opts]
 */
function weekdayToggleRow(container, get, set, groupLabel, opts) {
  const o = opts || {};
  const group = container.createDiv({
    cls: 'iplan-seg ik-seg iplan-settings-presets iplan-weekdays',
    attr: { role: 'group', 'aria-label': groupLabel },
  });
  if (o.disabled) group.setAttribute('aria-disabled', 'true');
  /** @type {HTMLButtonElement[]} */
  const buttons = [];
  const paint = () => {
    const on = get();
    for (const b of buttons) {
      const is = on.includes(b.dataset.day);
      b.classList.toggle('is-active', is);
      b.setAttribute('aria-pressed', is ? 'true' : 'false');
    }
  };
  /** @param {HTMLButtonElement} to */
  const rove = (to) => {
    for (const x of buttons) x.setAttribute('tabindex', x === to ? '0' : '-1');
    to.focus();
  };
  WEEKDAY_CODES.forEach((code, i) => {
    const b = group.createEl('button', {
      cls: 'iplan-seg-btn', text: WEEKDAY_NAMES[code].charAt(0),
      attr: {
        type: 'button', 'aria-label': WEEKDAY_NAMES[code], 'aria-pressed': 'false', 'data-day': code,
        tabindex: i === 0 ? '0' : '-1',
      },
    });
    if (o.disabled) b.setAttribute('aria-disabled', 'true');
    b.addEventListener('click', () => { void (async () => {
      if (o.disabled) return;
      const on = new Set(get());
      if (on.has(code)) on.delete(code); else on.add(code);
      await set(normalizeWeekdays(Array.from(on)));
      paint();
    })(); });
    b.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return;
      e.preventDefault();
      const k = buttons.indexOf(b);
      if (e.key === 'Home') rove(buttons[0]);
      else if (e.key === 'End') rove(buttons[buttons.length - 1]);
      else rove(buttons[(k + (e.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length]);
    });
    buttons.push(b);
  });
  paint();
  return group;
}

/* ========================================================================== *
 * Habit modals (0.10.0; 0.21.0; 1.21.0): rename. New habit has no dialog (1.21.0). Validation speaks in a live
 * region; no browser dialog anywhere.
 * ========================================================================== */

// One field, Enter submits. The note is renamed with the name through
// Obsidian's own rename, so every link to it follows.
class RenameHabitModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('../plugin.js').IcorPlannerPlugin} plugin
   * @param {import('../model/habits.js').Habit} habit
   * @param {() => void} [onDone]
   */
  constructor(app, plugin, habit, onDone) {
    super(app);
    this.plugin = plugin;
    this.habit = habit;
    this.onDone = typeof onDone === 'function' ? onDone : null;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.addClass('iplan-habit-modal');
    contentEl.addClass('iplan-settings');
    markInkPlugin(contentEl, this.plugin.manifest.id);
    const state = { name: this.habit.name };
    /** @type {HTMLDivElement | null} */
    let error = null;
    /** @type {import('obsidian').ButtonComponent | null} */
    let btn = null;
    const kicker = contentEl.createDiv({ cls: 'iplan-kicker ik-meta' });
    kicker.createSpan({ text: 'Rename habit' });
    contentEl.createEl('h2', { cls: 'iplan-event-modal-title', text: this.habit.name });
    /** @type {HTMLInputElement | null} */
    let input = null;
    new Setting(contentEl)
      .setName('Name')
      .setDesc('Your habit note is renamed with it; links to it follow.')
      .addText((t) => {
        input = t.inputEl;
        t.setValue(state.name).onChange((v) => { state.name = v; });
        t.inputEl.setAttribute('aria-label', 'Habit name');
        t.inputEl.addEventListener('keydown', (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          void this.submit(state, error, btn);
        });
      });
    error = contentEl.createDiv({ cls: 'iplan-routine-modal-error', attr: { 'aria-live': 'polite' } });
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => { btn = b; b.setButtonText('Rename').setCta().onClick(() => this.submit(state, error, b)); });
    inkFooter(actions);
    if (input) window.setTimeout(() => { input.focus(); input.select(); }, 0);
  }
  /**
   * @param {{ name: string }} state @param {HTMLElement | null} errorEl
   * @param {import('obsidian').ButtonComponent | null} btn
   */
  async submit(state, errorEl, btn) {
    const clean = String(state.name == null ? '' : state.name).trim();
    if (!clean) { if (errorEl) errorEl.setText('Give the habit a name.'); return; }
    if (btn) btn.setDisabled(true);
    try {
      await this.plugin.renameHabit(this.habit.path, clean);
      this.close();
      if (this.onDone) this.onDone();
    } catch (e) {
      const err = /** @type {Error} */ (e);
      if (errorEl) errorEl.setText(`Could not rename: ${(err && err.message) || err}`);
      if (btn) btn.setDisabled(false);
    }
  }
  onClose() { this.contentEl.empty(); }
}

export { googleCalendarEventUrl, EventDetailModal, OutlookSignInModal, weekdayToggleRow, RenameHabitModal };
