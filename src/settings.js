/* ICOR Planner: Settings: the settings tab. */
import * as IcorKit from './icor-kit/index.ts';
import {
  ItemView, PluginSettingTab, Setting, Notice, TFile, TFolder, setIcon, Menu, Platform, setTooltip, Scope, Modal,
  FuzzySuggestModal,
} from './obsidian.js';
import { DEFAULT_ENV_FILE_PATH } from './constants.js';
import { trimmed, sourceConfigured } from './sources/registry.js';
import {
  feedUrl, setFeedUrl, forgetFeedSecret, readSecret, writeSecret, normalizeSecretsBackend, secretsBackendLabel,
  normalizeEnvFilePath, secretPresence, secretSlots,
} from './core/secrets.js';
import { DEFAULT_SETTINGS } from './core/structure.js';
import { normalizePlannerFolder, normalizeHabitsFolder, plannerFolderChangePlan } from './core/planner-folder.js';
import {
  ASANA_TOKEN_URL, asanaChooseWorkspace, asanaConnect, TODOIST_TOKEN_URL, CLICKUP_TOKEN_URL, todoistConnect,
  clickupConnect, agoText, serviceView,
} from './sources/asana.js';
import {
  OUTLOOK_TENANTS, OUTLOOK_NOTICE, OUTLOOK_GUIDE_URL, OUTLOOK_REVOKE_URLS, outlookTenant, outlookSignedIn,
  outlookHasWriteScope,
} from './sources/outlook.js';
import {
  imapProviderOf, IMAP_PRESETS, imapPresetFields, imapActivePreset, isLoopbackHost, imapProbe,
} from './sources/imap.js';
import {
  CALENDAR_SWATCH_NAMES, clampSwatch, leastUsedSwatch, newCalendarId, calendarNameForUrl, calendarFeeds,
  calendarFeedStatusText,
} from './sources/ics.js';
import { PLANNER_RIBBON_ICON } from './model/next-strip.js';
import { fmtDuration, dayCapacityHoursOf } from './model/quick-add.js';
import {
  ROUTINE_TYPES, WEEKDAY_CODES, WEEKDAY_NAMES, capitalize, routineDefaultsOf, routineWeekdaysDefaultOf,
} from './model/routines.js';
import { basenameOf, inlineNameEdit, habitsCountText } from './model/habits.js';
import { inkFooter, markInkPlugin } from './views/cards.js';
import { normalizeSpeedyBlocks } from './views/today.js';
import { normalizeProjectSources, projectSourceLabel } from './projects/projects.js';
import { CONTEXT_SETTING_SUB } from './context/daily-side.js';

/** @typedef {import('./core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('./core/structure.js').CalendarFeed} CalendarFeed */
/** @typedef {import('./core/secrets.js').SecretField} SecretField */
/** @typedef {import('./sources/asana.js').ConnectAnswer} ConnectAnswer */
/** @typedef {import('./icor-kit/index.ts').KitSetting} KitSetting */
/** @typedef {import('./icor-kit/index.ts').KitToggle} KitToggle */
/** @typedef {import('./icor-kit/index.ts').ConnectBlock} ConnectBlock */
/** @typedef {import('./icor-kit/index.ts').ConnectState} ConnectState */
/** @typedef {import('./icor-kit/index.ts').Action} KitAction */
/** @typedef {import('./icor-kit/index.ts').SearchRow} SearchRow */
/** @typedef {'completeOnSource' | 'pushEdits'} TwinKey The two write-back switches every service block shows. */
/**
 * @typedef {object} TokenService A service connected with a pasted token (drawTokenService).
 * @property {string} service the kit's block id and the syncStatus key
 * @property {string} name
 * @property {string} logo
 * @property {SecretField} field the settings field that keeps the token
 * @property {'todoistAccount' | 'clickupAccount' | 'asanaAccount'} account the field that keeps "Connected as"
 * @property {string} label
 * @property {string} placeholder
 * @property {Array<string | import('./icor-kit/index.ts').ConnectStep>} steps
 * @property {(token: string) => Promise<ConnectAnswer>} connect
 * @property {(r: ConnectAnswer) => unknown} [connected]
 * @property {() => string} [extra]
 * @property {(body: HTMLElement) => void} [rows]
 */
/** @typedef {{ name: string, url: string, color: number, enabled: boolean }} CalendarDraft A calendar as its dialog edits it. */
/** @typedef {{ feed?: CalendarFeed | null, provider?: string, onDone?: () => void }} CalendarFeedOptions */

/* ========================================================================== *
 * Settings
 * ========================================================================== */

/* ========================================================================== *
 * The settings tab (1.8.0): the ICOR kit's settings page, the INKLINER way.
 *
 * In the order a member needs it: the header, "Connections" (one block per
 * service: Todoist, ClickUp, Asana, Starred email, Outlook, then the
 * calendars), what the board and the day show, routines, habits, Speedies,
 * projects, and a folded Advanced last (where keys are kept, folders, the
 * sync interval, your own date and time patterns). Every stored setting key
 * keeps its name and its value; only where a row shows has changed.
 *
 * Everything is drawn through the kit (IcorKit, at the top of this file) and
 * through the element (el.doc), never the global document or window: Obsidian
 * 1.16 draws phone settings in a document of their own.
 * ========================================================================== */

const PLANNER_MANUAL_URL = 'https://myicor.com/obsidian';
const PLANNER_CHANGES_URL = 'https://github.com/myICOR/icor-for-life-planner/releases';
const PLANNER_SETTINGS_LEDE = 'Plan your week on one board.';
// 1.10.0: the three new rows, in the page's and the search's words.
const PRIORITY_LABELS_COPY = Object.freeze({
  name: 'Show priority labels',
  sub: 'p1 to p4 on cards, menus and task pages.',
  info: 'ICOR plans by time, not labels: Weekly Goals and a day for each. Turn this on if you still want p1 to p4.',
});
const DELEGATED_COPY = Object.freeze({
  name: 'Also tasks I gave to others',
  sub: 'Tasks you assigned to someone else come in, waiting for them.',
  info: 'Yours: assigned to you, or unassigned and created by you or in a project only you use. Assigned to someone else stays out, unless you created it and this is on. A task already here is never removed by this rule.',
});
const APP_PROJECTS_COPY = Object.freeze({
  name: 'Projects from your apps',
  sub: 'Projects and lists in Todoist, ClickUp or Asana with a task of yours.',
  info: 'They show in the Projects sidebar under From your apps, where one click links one to a project note or makes a Draft project with its link. No project note is made on its own.',
});

// How dates and times read on the board: a few shapes with an example each.
// '' follows Obsidian's Templates setting (and with that blank, 3.12.).
/** @type {Array<[string, string]>} */
const DATE_FORMAT_PRESETS = [['', 'Same as Obsidian'], ['D.MM.', '3.12.'], ['DD.MM.', '03.12.'], ['D MMM', '3 Dec'], ['MMM D', 'Dec 3'], ['M/D', '12/3'], ['YYYY-MM-DD', '2026-12-03']];
/** @type {Array<[string, string]>} */
const TIME_FORMAT_PRESETS = [['', 'Same as Obsidian'], ['HH:mm', '18:15'], ['h:mm A', '6:15 PM'], ['h:mm a', '6:15 pm']];
// The options of one format select: the presets, and the member's own
// pattern (set under Advanced) when it is none of them. Pure.
/** @param {string | null | undefined} value @param {Array<[string, string]>} presets @returns {Array<[string, string]>} */
function formatOptions(value, presets) {
  const v = trimmed(value);
  /** @type {Array<[string, string]>} */
  const opts = presets.map(([k, l]) => [k, l]);
  if (v && !presets.some(([k]) => k === v)) opts.push([v, `Your own (${v})`]);
  return opts;
}

// The email providers the block offers. Proton Bridge and every other host
// are "Other", with the server details open.
/** @type {Array<[string, string]>} */
const EMAIL_PROVIDER_CHOICES = [['gmail', 'Gmail'], ['icloud', 'iCloud'], ['fastmail', 'Fastmail'], ['other', 'Other']];
/** @type {Record<string, { text: string, href: string }>} */
const EMAIL_APP_PASSWORD = {
  gmail: { text: 'Make one at Google', href: 'https://myaccount.google.com/apppasswords' },
  icloud: { text: 'Make one at Apple', href: 'https://account.apple.com/account/manage' },
  fastmail: { text: 'Make one at Fastmail', href: 'https://app.fastmail.com/settings/security/apps' },
};
// Which provider the saved host is. Pure.
/** @param {PlannerSettings | null | undefined} settings */
function emailProviderOf(settings) {
  const p = imapActivePreset(settings || {});
  return p === 'gmail' || p === 'icloud' || p === 'fastmail' ? p : 'other';
}

// Where to find a calendar's address, one line and one link per provider:
// the dialog Add calendar opens shows them.
const CALENDAR_HELP = [
  { name: 'Google Calendar', text: 'copy the secret address', href: 'https://calendar.google.com/calendar/r/settings' },
  { name: 'Outlook', text: 'publish the calendar, copy the ICS link', href: 'https://outlook.live.com/calendar/0/options/calendar/SharedCalendars' },
  { name: 'iCloud', text: 'share the calendar publicly, copy its link', href: 'https://www.icloud.com/calendar/' },
  { name: 'Proton', text: 'share the calendar by link', href: 'https://calendar.proton.me/' },
];

// Weekday codes and the kit's day numbers (0 Sunday … 6 Saturday).
/** @type {Record<string, number>} */
const DAY_NUMBER_OF = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
/** @param {string[] | null | undefined} codes @returns {number[]} */
const dayCodesToNumbers = (codes) => (codes || []).map((c) => DAY_NUMBER_OF[c]).filter((n) => n !== undefined);
/** @param {number[] | null | undefined} nums */
const dayNumbersToCodes = (nums) => WEEKDAY_CODES.filter((c) => (nums || []).includes(DAY_NUMBER_OF[c]));

// The one switch for every connected app, in each service's words. Pure.
/** @param {string} name @param {string} key @returns {{ name: string, sub: string, info: string }} */
function writeBackCopy(name, key) {
  if (key === 'pushEdits') {
    return {
      name: `Send edits to ${name}`,
      sub: `A changed title, date or description goes back to ${name}.`,
      info: name === 'Asana'
        ? 'One switch for every connected app. Only what you changed since the last sync is sent; if both sides changed, Asana wins. Asana has no priority, so a priority stays here.'
        : `One switch for every connected app. Only what you changed since the last sync is sent, priority too; if both sides changed, ${name} wins.`,
    };
  }
  if (name === 'Starred email') return { name: 'Unstar when done', sub: 'Checking a task here also unstars the email.', info: 'One switch for every connected app. Off, a task you check stays done here only. Reading the mailbox never changes it.' };
  if (name === 'Outlook') return { name: 'Complete the flag', sub: 'Checking a task here also completes the flag in Outlook.', info: 'One switch for every connected app. For Outlook it needs one more permission, asked for when you turn it on. Off, a task you check stays done here only.' };
  return {
    name: `Complete in ${name} too`,
    sub: `Checking a task here also completes it in ${name}.`,
    info: `One switch for every connected app. It never reopens a task ${name} closed: the source always wins. Off, a task you check stays done here only.`,
  };
}

// Where the Planner's keys are kept, as the kit's Keys row reads it.
/** @param {PlannerSettings} s @returns {import('./icor-kit/index.ts').KeyStore} */
function plannerKeyStore(s) {
  return { where: normalizeSecretsBackend(s.secretsBackend), envFile: s.envFilePath || DEFAULT_ENV_FILE_PATH };
}
/** @param {unknown[]} list */
function asanaWorkspaceSub(list) {
  return list.length === 1 ? 'Your only workspace, so it is chosen for you.' : 'Where your Asana tasks come from.';
}
/** @param {boolean} loop */
function selfSignedSub(loop) {
  return loop ? 'The host is on this computer, so its own certificate can be accepted.' : 'Only for a host on this computer. A remote host is always verified.';
}

class IcorPlannerSettingTab extends PluginSettingTab {
  /**
   * @param {import('obsidian').App} app
   * @param {import('./plugin.js').IcorPlannerPlugin} plugin
   */
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
    // The email block's "Other", until the host is changed (a session's choice).
    this._emailOther = false;
    /** @type {Awaited<ReturnType<typeof imapProbe>> | null} */
    this._emailProbe = null;
  }

  // Draws the page again where it was: the scroll position stays. Only the
  // kit's page goes; on Obsidian 1.13+ its own rows for the settings search
  // are in the tab too, and stay (never display() there).
  redraw() {
    const el = this.containerEl;
    const top = el.scrollTop || 0;
    for (const c of Array.from(el.children)) if (c.classList.contains('ik-set')) c.remove();
    this.drawPage(el);
    el.scrollTop = top;
  }

  // An element in the tab's own document (never the global one).
  /**
   * @template {keyof HTMLElementTagNameMap} K
   * @param {HTMLElement} parent @param {K} tag @param {string} [cls] @param {string} [text]
   * @returns {HTMLElementTagNameMap[K]}
   */
  mk(parent, tag, cls, text) {
    const e = IcorKit.docOf(parent).createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
  }
  /** @param {HTMLElement} parent @param {string} label @param {string} [kind] */
  button(parent, label, kind) {
    const b = this.mk(parent, 'button', `ik-btn${kind ? ` ${kind.split(' ').map((k) => `ik-btn--${k}`).join(' ')}` : ''}`, label);
    b.type = 'button';
    return b;
  }

  // A secret written through the layer, then saved. In env-file mode the
  // save moves the key into the file; when that write failed the key stayed
  // in data.json, and the member is told once per failure.
  /** @param {SecretField} field @param {string} value */
  async saveSecret(field, value) {
    writeSecret(this.plugin.settings, this.plugin.secrets, field, value);
    await this.plugin.saveSettings();
    const err = this.plugin.secrets.mode === 'env-file' ? this.plugin.envStore.error : '';
    if (err && err !== this._envWriteWarned) new Notice('Planner: the env file could not be written; the key stays in data.json until it can. See Keys under Advanced in the Planner settings.', 8000);
    /** @type {string} the env file's error last told, so it is told once */
    this._envWriteWarned = err;
  }

  // Obsidian before 1.13: the page alone.
  display() {
    this.containerEl.textContent = '';
    this.drawPage(this.containerEl);
  }

  // Obsidian 1.13 and newer: the page, and every setting beside it for
  // Obsidian's settings search (ICOR kit 1.1.4). display() is not called there.
  getSettingDefinitions() {
    return IcorKit.searchableSettings(this, { name: 'Planner', draw: (el) => this.drawPage(el), rows: this.searchRows() });
  }

  /** @param {string} key */
  getControlValue(key) {
    const s = this.plugin.settings;
    switch (key) {
      case 'subtaskChecklist': case 'taskPages': case 'routinesEnabled': case 'habitsEnabled': case 'habitStreaks': case 'offerAppProjects': return s[key] !== false;
      case 'completeOnSource': case 'pushEdits': case 'clickupIncludeSubtasks': case 'showPriorityLabels': case 'includeDelegated': return s[key] === true;
      case 'showWeekend': case 'showNextBadge': case 'lunchEnabled': return !!s[key];
      case 'recurringAdvance': return s.recurringAdvance === 'drop' ? 'drop' : 'move';
      case 'imapSecurity': return s.imapSecurity === 'starttls' ? 'starttls' : 'tls';
      case 'outlookTenant': return outlookTenant(s);
      case 'dayCapacityHours': return dayCapacityHoursOf(s);
      case 'syncMinutes': return Math.max(2, Number(s.syncMinutes) || 10);
      case 'imapPort': return Number(s.imapPort) || 993;
      default: return trimmed(s[/** @type {'dateFormat' | 'timeFormat' | 'clickupTeamId' | 'outlookClientId' | 'imapUser' | 'imapHost'} */ (key)]);
    }
  }

  /** @param {string} key @param {string | number | boolean} value */
  async setControlValue(key, value) {
    await this.setSetting(key, value);
  }

  // One setting changed, from the page or a search result: the value as the
  // page keeps it, saved, and what it changes at once.
  /** @param {string} key @param {string | number | boolean} v */
  async setSetting(key, v) {
    const plugin = this.plugin;
    const s = plugin.settings;
    if (key === 'completeOnSource' || key === 'pushEdits') { await this.setTwin(key, v === true); return; }
    switch (key) {
      case 'showWeekend': case 'showNextBadge': case 'subtaskChecklist': case 'taskPages': case 'lunchEnabled':
      case 'routinesEnabled': case 'habitsEnabled': case 'habitStreaks': case 'clickupIncludeSubtasks':
      case 'showPriorityLabels': case 'includeDelegated': case 'offerAppProjects':
        s[key] = v === true; break;
      case 'recurringAdvance': s.recurringAdvance = v === 'drop' ? 'drop' : 'move'; break;
      case 'imapSecurity': s.imapSecurity = v === 'starttls' ? 'starttls' : 'tls'; break;
      case 'outlookTenant': s.outlookTenant = OUTLOOK_TENANTS.includes(v) ? v : 'common'; break;
      case 'dateFormat': case 'timeFormat': s[key] = String(v || '').trim(); break;
      case 'clickupTeamId': case 'outlookClientId': s[key] = trimmed(v); break;
      case 'imapUser': s.imapUser = trimmed(v); this._emailProbe = null; break;
      case 'imapHost': s.imapHost = trimmed(v); this._emailOther = emailProviderOf(s) === 'other'; this._emailProbe = null; break;
      case 'dayCapacityHours': { const n = Number(v); if (!Number.isFinite(n) || n <= 0) return; s.dayCapacityHours = n; break; }
      case 'syncMinutes': { const n = Number(v); if (!Number.isFinite(n)) return; s.syncMinutes = Math.max(2, Math.round(n)); break; }
      case 'imapPort': { const n = Number(v); if (!Number.isInteger(n) || n < 1 || n > 65535) return; s.imapPort = n; break; }
      default: return;
    }
    await plugin.saveSettings();
    if (key === 'showNextBadge') { if (s.showNextBadge) plugin.setupNextBadge(); else plugin.removeNextBadge(); }
    if (key === 'dayCapacityHours' || key === 'dateFormat' || key === 'timeFormat' || key === 'showPriorityLabels' || key === 'offerAppProjects') plugin.emitModelChanged();
  }

  // Every setting the page shows, as Obsidian's settings search lists it:
  // the same name and subline, with the control Obsidian draws in a result
  // where the setting has a plain one. Lists (calendars, routines, Speedy
  // blocks, projects) are not settings and stay on the page.
  /** @returns {SearchRow[]} */
  searchRows() {
    const plugin = this.plugin;
    const s = plugin.settings;
    const desktop = () => !!Platform.isDesktopApp;
    const outlookOff = () => !outlookSignedIn(plugin.withSecrets());
    const toggle = (/** @type {string} */ key) => ({ type: 'toggle', key });
    const dropdown = (/** @type {string} */ key, /** @type {Array<[string, string]>} */ options) => ({ type: 'dropdown', key, options: Object.fromEntries(options) });
    const text = (/** @type {string} */ key, /** @type {string} */ placeholder) => ({ type: 'text', key, ...(placeholder ? { placeholder } : {}) });
    const number = (/** @type {string} */ key, /** @type {number} */ min, /** @type {number} */ max) => ({ type: 'number', key, min, max });
    /** @param {TwinKey} key @param {string} name @param {() => boolean} [visible] @returns {SearchRow} */
    const twin = (key, name, visible) => {
      const c = writeBackCopy(name, key);
      return { name: c.name, sub: c.sub, aliases: [name], control: toggle(key), ...(visible ? { visible } : {}) };
    };
    // kit 1.1.5: each service's Token row is its own setting (group), and the write-back switches, shown in every
    // block, are listed once by the kit with the other blocks' names as search words
    const token = (/** @type {string} */ name) => ({ name: 'Token', sub: 'Kept on this device, sent only to ' + name + '.', aliases: [name, `${name} token`], group: name });
    // 1.8.3: the search lists each shared switch once, under a name that fits every service (marked primary, so
    // the kit lists it instead of the first block's row); the page keeps its rows in each block
    const shared = [
      { name: 'Complete in the app too', sub: 'Checking a task here also completes it in Todoist, ClickUp or Asana.', aliases: ['Todoist', 'ClickUp', 'Asana', 'Starred email', 'Outlook'], control: toggle('completeOnSource'), primary: true },
      { name: 'Send edits to the app', sub: 'A changed title, date or description goes back to the app it came from.', aliases: ['Todoist', 'ClickUp', 'Asana'], control: toggle('pushEdits'), primary: true },
    ];
    const clickups = Array.isArray(s.clickupWorkspaces) ? s.clickupWorkspaces : [];
    const team = trimmed(s.clickupTeamId);
    /** @type {Array<[string, string]>} */
    const teams = [['', 'Every workspace (recommended)'], ...clickups.map((w) => /** @type {[string, string]} */ ([w.id, w.name || w.id]))];
    if (team && !clickups.some((w) => w.id === team)) teams.push([team, `Workspace ${team}`]);
    const asanas = Array.isArray(s.asanaWorkspaces) ? s.asanaWorkspaces : [];
    const loop = isLoopbackHost(s.imapHost);
    const habits = plugin.habits || [];
    const legacy = this.legacyKeysCopy();
    const elsewhere = this.keysElsewhere();
    return [
      // Connections
      ...shared,
      token('Todoist'), twin('completeOnSource', 'Todoist'), twin('pushEdits', 'Todoist'),
      token('ClickUp'),
      { name: 'Workspace', sub: 'Where your ClickUp tasks come from.', aliases: ['ClickUp'], control: dropdown('clickupTeamId', teams), group: 'ClickUp' },
      { name: 'Include subtasks', sub: 'Subtasks assigned to you become cards too.', aliases: ['ClickUp'], control: toggle('clickupIncludeSubtasks') },
      twin('completeOnSource', 'ClickUp'), twin('pushEdits', 'ClickUp'),
      token('Asana'),
      { name: 'Workspace', sub: asanaWorkspaceSub(asanas), aliases: ['Asana'], group: 'Asana' },
      twin('completeOnSource', 'Asana'), twin('pushEdits', 'Asana'),
      { name: 'Provider', sub: 'Star or flag an email and it becomes a task.', aliases: ['Starred email', 'Gmail', 'iCloud', 'Fastmail'], visible: desktop },
      { name: 'Email address', aliases: ['Starred email'], control: text('imapUser', 'you@example.com'), visible: desktop },
      { name: 'App password', sub: 'Never your normal password.', aliases: ['Starred email'], visible: desktop },
      { name: 'IMAP host', sub: 'Your mail server, for example imap.example.com.', aliases: ['Starred email', 'Server details'], control: text('imapHost'), visible: desktop },
      { name: 'Port', sub: '993 for most providers; 1143 for Proton Bridge.', aliases: ['Starred email', 'IMAP port'], control: number('imapPort', 1, 65535), visible: desktop },
      { name: 'Security', sub: 'How the connection is encrypted.', aliases: ['Starred email', 'TLS', 'STARTTLS'], control: dropdown('imapSecurity', [['tls', 'TLS (recommended)'], ['starttls', 'STARTTLS']]), visible: desktop },
      { name: 'Accept a self-signed certificate', sub: selfSignedSub(loop), aliases: ['Starred email'], visible: desktop },
      { name: 'Proton Mail', sub: 'Through Proton Bridge, which must be running.', aliases: ['Starred email', 'Proton Bridge'], visible: desktop },
      twin('completeOnSource', 'Starred email', desktop),
      { name: 'Your Outlook calendar', sub: 'Publish it in Outlook and add its link under Calendars.', aliases: ['Outlook'], visible: outlookOff },
      { name: 'The setup guide', sub: 'About ten minutes, once, in your Microsoft account.', aliases: ['Outlook', 'Microsoft app'], visible: outlookOff },
      { name: 'Application (client) ID', sub: 'From your app\'s overview page at Microsoft.', aliases: ['Outlook', 'Microsoft app'], control: text('outlookClientId'), visible: outlookOff },
      { name: 'Account type', sub: 'As you chose when you registered the app.', aliases: ['Outlook', 'Microsoft app'], control: dropdown('outlookTenant', [['common', 'Any Microsoft account'], ['organizations', 'Work or school only'], ['consumers', 'Personal only']]), visible: outlookOff },
      twin('completeOnSource', 'Outlook'),
      // Board
      { name: 'Open the sidebar when I select something', sub: CONTEXT_SETTING_SUB, aliases: ['Context', 'Sidebar', 'Agenda'] },
      { name: 'Show weekend', sub: 'Saturday and Sunday as columns.', control: toggle('showWeekend') },
      { name: 'Hours per day', sub: 'Each day shows the hours of its tasks against this.', control: number('dayCapacityHours', 0.5, 24) },
      { name: 'Next event strip', sub: 'What is next today, with a countdown, above the sidebar.', control: toggle('showNextBadge') },
      { name: 'Subtasks on cards', sub: 'A card shows "2 of 5 subtasks" and opens their list.', control: toggle('subtaskChecklist') },
      { name: 'Task pages', sub: 'A task note opens as its page, with its details beside it.', control: toggle('taskPages') },
      { name: 'Recurring tasks', sub: 'Where the card goes when its next date comes.', control: dropdown('recurringAdvance', [['move', 'To the new date (recommended)'], ['drop', 'Back to the tray']]) },
      { name: 'Date format', sub: 'How dates read on the board.', control: dropdown('dateFormat', formatOptions(s.dateFormat, DATE_FORMAT_PRESETS)) },
      { name: 'Time format', sub: 'How times read on the board.', control: dropdown('timeFormat', formatOptions(s.timeFormat, TIME_FORMAT_PRESETS)) },
      // Day
      { name: 'Workday', sub: 'Today\'s progress line runs between these times.' },
      { name: 'Afternoon starts', sub: 'Events before this time go in the morning.' },
      { name: 'Midday point', sub: 'Not done this morning, without an afternoon routine.', aliases: ['Daily page', 'Midday'] },
      { name: 'Lunch break', sub: 'A lunch band between morning and afternoon.', control: toggle('lunchEnabled') },
      { name: 'Lunch time', sub: 'With the lunch break on, the afternoon starts after it.' },
      // Routines
      { name: 'Show routines', sub: 'Blocks of steps at a time of day, on the board.', control: toggle('routinesEnabled') },
      ...ROUTINE_TYPES.map((type) => ({ name: `${capitalize(type)} routine`, aliases: ['New routines'] })),
      { name: 'Weekdays', sub: 'The days a new routine is on.', aliases: ['New routines'] },
      // Habits
      { name: 'Show habits', sub: 'Your habits on the board, under each day they are due.', control: toggle('habitsEnabled') },
      { name: 'Your habits', sub: habits.length ? habitsCountText(habits, plugin.habitsImportFolder()) : 'No habits yet.', aliases: ['New habit'] },
      { name: 'Streaks', sub: 'Days in a row, beside each habit.', aliases: ['Habits'], control: toggle('habitStreaks') },
      // Advanced
      { name: 'Keys', sub: IcorKit.keyStoreText(plannerKeyStore(s)), aliases: ['Where keys live', 'Where keys are kept'] },
      { name: 'Key file', sub: this.envFileSaid(), visible: () => plugin.secrets.mode === 'env-file' },
      ...(legacy ? [{ name: 'Old keys file', sub: legacy.sub, visible: () => plugin.secrets.mode === 'env-file' }] : []),
      ...(elsewhere ? [{ name: 'Keys in another place', sub: elsewhere.sub }] : []),
      { name: 'Planner folder', sub: 'Rename it in the file list and the Planner follows.' },
      { name: 'My Life Habits folder', sub: 'Where New habit puts a habit.' },
      { name: 'Sync every', sub: 'How often the Planner asks your apps for changes.', control: number('syncMinutes', 2, 1440) },
      { name: PRIORITY_LABELS_COPY.name, sub: PRIORITY_LABELS_COPY.sub, aliases: ['Priority', 'p1', 'Labels'], control: toggle('showPriorityLabels') },
      { name: DELEGATED_COPY.name, sub: DELEGATED_COPY.sub, aliases: ['Waiting for', 'Delegated', 'Todoist', 'ClickUp'], control: toggle('includeDelegated') },
      { name: APP_PROJECTS_COPY.name, sub: APP_PROJECTS_COPY.sub, aliases: ['Projects', 'From your apps', 'Todoist', 'ClickUp', 'Asana'], control: toggle('offerAppProjects') },
      { name: 'Date pattern', control: text('dateFormat', 'D.MM.') },
      { name: 'Time pattern', control: text('timeFormat', 'HH:mm') },
    ];
  }

  // The page, into the tab (never emptying it: on Obsidian 1.13+ its own rows
  // for the settings search are there too).
  /** @param {HTMLElement} containerEl */
  drawPage(containerEl) {
    const plugin = this.plugin;
    containerEl.classList.add('iplan-settings');
    IcorKit.useObsidian({ Setting, Modal, setIcon, setTooltip, FuzzySuggestModal, Menu, Platform, Scope, ItemView });
    const page = IcorKit.settingsPage(containerEl, plugin.manifest.id);
    IcorKit.header(page, {
      title: 'Planner', lede: PLANNER_SETTINGS_LEDE, icon: PLANNER_RIBBON_ICON, version: plugin.manifest.version,
      links: [{ label: 'How it works', href: PLANNER_MANUAL_URL }, { label: 'What\'s new', href: PLANNER_CHANGES_URL }],
    });

    // Complete on source and Push edits to source are one setting each, shown
    // in every service's block. Each copy follows the others.
    /** @type {Record<TwinKey, KitToggle[]>} */
    this._twins = { completeOnSource: [], pushEdits: [] };

    this.drawConnections(page);
    this.drawBoard(page);
    this.drawDay(page);
    this.drawRoutines(page);
    this.drawHabits(page);
    this.drawSpeedies(page);
    this.drawProjects(page);
    this.drawAdvanced(page);
  }

  /* ---- the switches every service shares ---- */
  /** @param {HTMLElement} body @param {TwinKey} key @param {string} name */
  twinRow(body, key, name) {
    const copy = writeBackCopy(name, key);
    const row = IcorKit.setRow(body, { name: copy.name, sub: copy.sub, info: copy.info });
    row.addToggle((t) => {
      this._twins[key].push(t);
      t.setValue(this.plugin.settings[key] === true);
      t.toggleEl.classList.add('ik-toggle');
      t.toggleEl.setAttribute('aria-label', copy.name);
      t.onChange((v) => this.setTwin(key, v, t));
      row.nameEl.classList.add('is-toggle-label');
      row.nameEl.addEventListener('click', (ev) => { if (!(ev.target && /** @type {Element} */ (ev.target).closest && /** @type {Element} */ (ev.target).closest('.ik-set-info, .ik-tip'))) t.toggleEl.click(); });
    });
    return row;
  }
  /** @param {TwinKey} key @param {boolean} v @param {KitToggle} [from] */
  async setTwin(key, v, from) {
    if (this.plugin.settings[key] === v) return;
    this.plugin.settings[key] = v;
    await this.plugin.saveSettings();
    for (const t of (this._twins && this._twins[key]) || []) if (t !== from) t.setValue(v);
    // The permission is asked for the moment the feature that uses it is
    // turned on, never before.
    if (key === 'completeOnSource') {
      const r = this.plugin.withSecrets();
      if (v && outlookSignedIn(r) && !outlookHasWriteScope(r)) void this.plugin.outlookSignIn({ write: true, onDone: () => this.redraw() });
    }
  }

  /* ---- Connections ---- */
  /** @param {HTMLElement} page */
  drawConnections(page) {
    const plugin = this.plugin;
    const head = IcorKit.group(page, { name: 'Connections', lede: 'Bring in tasks and events from the apps you use. Every one is optional.' });
    head.body.remove();
    head.el.classList.add('iplan-set-heading');
    const meta = this.mk(head.head, 'span', 'iplan-set-sync', `Every ${Math.max(2, Number(plugin.settings.syncMinutes) || 10)} min${plugin.lastSyncAt ? ` · last ${agoText(plugin.lastSyncAt)}` : ''}`);
    meta.setAttribute('aria-live', 'polite');
    const sync = this.button(head.head, 'Sync now', 'ghost sm');
    sync.classList.add('iplan-set-sync-now');
    sync.addEventListener('click', () => { void (async () => { sync.disabled = true; await plugin.syncNow(true); this.redraw(); })(); });

    const conns = this.mk(page, 'div', 'iplan-set-conns');
    this.drawTokenService(conns, {
      service: 'todoist', name: 'Todoist', logo: 'check-circle-2', field: 'todoistToken', account: 'todoistAccount',
      label: 'Todoist API token', placeholder: 'Paste your token',
      steps: [{ text: 'Open Todoist\'s developer page', href: TODOIST_TOKEN_URL }, 'Copy your API token', 'Paste it here'],
      connect: (t) => todoistConnect(t, plugin.connectorDeps()),
      connected: (r) => { plugin.settings.todoistUserId = r && r.id ? String(r.id) : ''; },
    });
    this.drawTokenService(conns, {
      service: 'clickup', name: 'ClickUp', logo: 'list-checks', field: 'clickupToken', account: 'clickupAccount',
      label: 'ClickUp API token', placeholder: 'pk_…',
      steps: [{ text: 'Open ClickUp\'s apps page', href: CLICKUP_TOKEN_URL }, 'Generate or copy your API token (it starts with pk_)', 'Paste it here'],
      connect: (t) => clickupConnect(t, plugin.connectorDeps()),
      connected: (r) => { plugin.settings.clickupWorkspaces = r.workspaces || []; },
      rows: (body) => this.drawClickupRows(body),
    });
    this.drawTokenService(conns, {
      service: 'asana', name: 'Asana', logo: 'circle-dot', field: 'asanaToken', account: 'asanaAccount',
      label: 'Asana personal access token', placeholder: 'Paste your token',
      steps: [{ text: 'Open Asana\'s token page', href: ASANA_TOKEN_URL }, 'Press Create new token, name it Obsidian and copy it', 'Paste it here'],
      connect: (t) => asanaConnect(t, plugin.connectorDeps()),
      connected: async (r) => {
        plugin.settings.asanaWorkspaces = r.workspaces;
        const ws = asanaChooseWorkspace(plugin.settings, r.workspaces);
        plugin.settings.asanaWorkspaceGid = ws ? ws.gid : '';
        plugin.settings.asanaWorkspaceName = ws ? ws.name : '';
      },
      extra: () => (trimmed(plugin.settings.asanaAccount) && !trimmed(plugin.settings.asanaWorkspaceGid) ? 'choose a workspace' : ''),
      rows: (body) => this.drawAsanaRows(body),
    });
    this.drawEmail(conns);
    this.drawOutlook(conns);
    this.drawCalendars(page);
  }

  // One service with a pasted token: the steps while off, "Connected as …"
  // once Connect has checked the token, its own rows and the two switches.
  /** @param {HTMLElement} host @param {TokenService} c */
  drawTokenService(host, c) {
    const plugin = this.plugin;
    const token = () => readSecret(plugin.settings, plugin.secrets, c.field);
    const view = () => serviceView({ token: token(), account: plugin.settings[c.account], sync: plugin.syncStatus[c.service], extra: c.extra ? c.extra() : '' });
    /** @type {ConnectBlock | null} */
    let block = null;
    const replace = { label: 'Replace token', run: () => block.setState({ state: 'off', status: 'Paste a new token.' }) };
    // Connect a pasted token (`value`), or test the saved one (no value). A
    // new token that does not work is not saved.
    /** @param {string} [value] */
    const run = async (value) => {
      const fresh = value !== undefined;
      block.setState({ state: 'checking', status: 'Checking…' });
      const r = await c.connect(fresh ? value : token());
      if (!r.ok) {
        const said = [r.message, r.hint].filter(Boolean).join(' ');
        if (fresh) block.setState({ state: 'off', status: said });
        else block.setState({ state: 'error', status: said, action: r.reason === 'token' ? replace : { label: 'Try again', run: () => run() } });
        return;
      }
      if (fresh) await this.saveSecret(c.field, value);
      plugin.settings[c.account] = r.name;
      if (c.connected) await c.connected(r);
      await plugin.saveSettings();
      if (fresh) void plugin.syncNow(false);
      this.redraw();
    };
    const v = view();
    /** @param {ReturnType<typeof serviceView>} st @returns {KitAction | null} */
    const actionFor = (st) => {
      if (st.state === 'error') return st.fix === 'token' ? replace : { label: 'Try again', run: () => run() };
      if (st.state === 'on' || st.state === 'partial') return { label: 'Test', run: () => run() };
      return null;
    };
    block = IcorKit.connectBlock(host, {
      service: c.service, name: c.name, logo: c.logo, state: v.state, status: v.status, action: actionFor(v),
      token: { label: c.label, placeholder: c.placeholder, steps: c.steps, connect: (t) => run(t) },
      foot: { disconnect: { ask: `Disconnect ${c.name}? Tasks already here stay.`, run: async () => {
        await this.saveSecret(c.field, '');
        plugin.settings[c.account] = '';
        await plugin.saveSettings();
        this.redraw();
      } } },
    });
    block.el.classList.add('iplan-set-conn');
    const tokenRow = IcorKit.setRow(block.body, { name: 'Token', sub: 'Kept on this device, sent only to ' + c.name + '.' });
    IcorKit.secretField(tokenRow, { saved: true, label: c.label, submit: 'Save', onSave: (t) => run(t) });
    if (c.rows) c.rows(block.body);
    this.twinRow(block.body, 'completeOnSource', c.name);
    this.twinRow(block.body, 'pushEdits', c.name);
    return block;
  }

  /** @param {HTMLElement} body */
  drawClickupRows(body) {
    const plugin = this.plugin;
    const list = Array.isArray(plugin.settings.clickupWorkspaces) ? plugin.settings.clickupWorkspaces : [];
    const team = trimmed(plugin.settings.clickupTeamId);
    /** @type {Array<[string, string]>} */
    const opts = [['', 'Every workspace (recommended)'], ...list.map((w) => /** @type {[string, string]} */ ([w.id, w.name || w.id]))];
    if (team && !list.some((w) => w.id === team)) opts.push([team, `Workspace ${team}`]);
    IcorKit.select(IcorKit.setRow(body, { name: 'Workspace', sub: 'Where your ClickUp tasks come from.' }), {
      options: opts, value: team, label: 'ClickUp workspace',
      onChange: (val) => this.setSetting('clickupTeamId', val),
    });
    IcorKit.toggleRow(body, {
      name: 'Include subtasks', sub: 'Subtasks assigned to you become cards too.',
      info: 'Each subtask card names its parent, and the parent card counts them. Off, a board you already have does not fill up.',
      value: plugin.settings.clickupIncludeSubtasks === true,
      onChange: (val) => this.setSetting('clickupIncludeSubtasks', val),
    });
  }

  /** @param {HTMLElement} body */
  drawAsanaRows(body) {
    const plugin = this.plugin;
    const list = Array.isArray(plugin.settings.asanaWorkspaces) ? plugin.settings.asanaWorkspaces : [];
    const chosen = trimmed(plugin.settings.asanaWorkspaceGid);
    const row = IcorKit.setRow(body, {
      name: 'Workspace',
      sub: asanaWorkspaceSub(list),
      info: 'Asana keeps tasks in workspaces. The Planner brings in the open tasks assigned to you in the one chosen here.',
    });
    /** @type {Array<[string, string]>} */
    const opts = list.map((w) => /** @type {[string, string]} */ ([w.gid, w.name || w.gid]));
    if (!list.some((w) => w.gid === chosen)) opts.unshift(['', list.length ? 'Choose a workspace' : 'Test first']);
    const sel = IcorKit.select(row, {
      options: opts, value: list.some((w) => w.gid === chosen) ? chosen : '', label: 'Asana workspace',
      onChange: async (val) => {
        const ws = list.find((w) => w.gid === val) || null;
        plugin.settings.asanaWorkspaceGid = ws ? ws.gid : '';
        plugin.settings.asanaWorkspaceName = ws ? ws.name : '';
        await plugin.saveSettings();
        // The tasks come in now, not at the next timed sync.
        if (ws) void plugin.syncNow(false);
        this.redraw();
      },
    });
    sel.disabled = list.length < 2;
  }

  // Starred email: the provider, the address and the app password, Test; the
  // server details in the block's own fold, open for "Other".
  /** @param {HTMLElement} host */
  drawEmail(host) {
    const plugin = this.plugin;
    const s = plugin.settings;
    if (!Platform.isDesktopApp) {
      // IMAP needs a raw socket, which the mobile app does not have: no form
      // that could only fail at the first sync.
      const b = IcorKit.connectBlock(host, { service: 'email', name: 'Starred email', logo: 'mail', state: 'off', status: 'Connects on the desktop' });
      b.el.classList.add('iplan-set-conn');
      return;
    }
    const resolved = plugin.withSecrets();
    const configured = sourceConfigured(resolved, 'email');
    const st = plugin.syncStatus.email;
    const probe = this._emailProbe;
    /** @type {{ state: ConnectState, status: string }} */
    let view;
    if (!configured) view = { state: 'off', status: 'Not connected' };
    else if (probe && !probe.ok) view = { state: 'error', status: [probe.message, probe.hint].filter(Boolean).join(' ') };
    else if (!probe && st && st.ok === false && st.reason && st.reason !== 'no-token') view = { state: 'error', status: [st.message, st.hint].filter(Boolean).join(' ') };
    else {
      const when = probe ? 'checked just now' : st && st.ok ? `synced ${agoText(st.at)}` : 'Test to check it';
      view = { state: 'on', status: `Connected as ${trimmed(s.imapUser)} · ${when}` };
    }
    /** @type {ConnectBlock | null} */
    let block = null;
    const test = async () => {
      block.setState({ state: 'checking', status: 'Checking…' });
      this._emailProbe = await imapProbe(plugin.withSecrets());
      this.redraw();
    };
    const action = configured ? { label: view.state === 'off' ? 'Connect' : view.state === 'error' ? 'Try again' : 'Test', run: test } : null;
    block = IcorKit.connectBlock(host, {
      service: 'email', name: 'Starred email', logo: 'mail', state: view.state, status: view.status, action,
      foot: { disconnect: { ask: 'Disconnect your email? Tasks already here stay.', run: async () => {
        s.imapUser = '';
        this._emailProbe = null;
        await this.saveSecret('imapPassword', '');
        this.redraw();
      } } },
    });
    block.el.classList.add('iplan-set-conn');
    const card = block.body.parentElement;
    const setup = IcorKit.docOf(card).createElement('div');
    setup.className = 'iplan-conn-setup';
    card.insertBefore(setup, block.body);
    const provider = this._emailOther ? 'other' : emailProviderOf(s);
    IcorKit.segmented(IcorKit.setRow(setup, { name: 'Provider', sub: 'Star or flag an email and it becomes a task.' }), {
      options: EMAIL_PROVIDER_CHOICES, value: provider, label: 'Email provider',
      onChange: async (val) => {
        this._emailOther = val === 'other';
        const preset = IMAP_PRESETS.find((p) => p.id === val);
        if (preset) Object.assign(s, imapPresetFields(preset));
        this._emailProbe = null;
        await plugin.saveSettings();
        this.redraw();
      },
    });
    const addr = IcorKit.setRow(setup, { name: 'Email address' });
    addr.addText((t) => {
      t.setValue(s.imapUser || '');
      t.setPlaceholder('you@example.com');
      t.inputEl.setAttribute('aria-label', 'Email address');
      t.inputEl.addEventListener('change', () => { void (async () => { s.imapUser = trimmed(t.inputEl.value); this._emailProbe = null; await plugin.saveSettings(); this.redraw(); })(); });
    });
    const help = EMAIL_APP_PASSWORD[provider] || (imapProviderOf(s.imapHost).appPasswordUrl ? { text: 'Make one', href: imapProviderOf(s.imapHost).appPasswordUrl } : null);
    const pw = IcorKit.setRow(setup, {
      name: 'App password', sub: 'Never your normal password.',
      info: 'An app password is a second password your email gives to one app. Make one in your email account and paste it here; your normal password stays yours.',
    });
    if (help) { pw.descEl.appendChild(IcorKit.docOf(pw.descEl).createTextNode(' ')); IcorKit.link(pw.descEl, help); }
    IcorKit.secretField(pw, {
      saved: !!trimmed(resolved.imapPassword), label: 'App password', placeholder: 'Paste the app password', submit: 'Save',
      onSave: async (v) => { this._emailProbe = null; await this.saveSecret('imapPassword', v.replace(/\s+/g, '')); this.redraw(); },
    });
    this.drawEmailServer(setup, provider === 'other');
    this.twinRow(block.body, 'completeOnSource', 'Starred email');
  }

  // The server details, in the email block's own fold.
  /** @param {HTMLElement} host @param {boolean} open */
  drawEmailServer(host, open) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const fold = IcorKit.advanced(host, { pluginId: `${plugin.manifest.id}:email-server`, title: 'Server details', sub: 'Host, port and security', open: open || undefined });
    fold.el.classList.add('iplan-conn-fold');
    const hostRow = IcorKit.setRow(fold.body, { name: 'IMAP host', sub: 'Your mail server, for example imap.example.com.' });
    hostRow.addText((t) => {
      t.setValue(s.imapHost || '');
      t.inputEl.setAttribute('aria-label', 'IMAP host');
      t.inputEl.addEventListener('change', () => { void (async () => {
        s.imapHost = trimmed(t.inputEl.value);
        this._emailOther = emailProviderOf(s) === 'other';
        this._emailProbe = null;
        await plugin.saveSettings();
        this.redraw();
      })(); });
    });
    IcorKit.numberField(IcorKit.setRow(fold.body, { name: 'Port', sub: '993 for most providers; 1143 for Proton Bridge.' }), {
      value: Number(s.imapPort) || 993, min: 1, max: 65535, label: 'IMAP port',
      onChange: (n) => this.setSetting('imapPort', n),
    });
    IcorKit.select(IcorKit.setRow(fold.body, {
      name: 'Security', sub: 'How the connection is encrypted.',
      info: 'TLS is encrypted from the first byte. STARTTLS opens a plain connection and upgrades it before the login; if the host refuses the upgrade, nothing is sent.',
    }), {
      options: [['tls', 'TLS (recommended)'], ['starttls', 'STARTTLS']], value: s.imapSecurity === 'starttls' ? 'starttls' : 'tls', label: 'Security',
      onChange: (v) => this.setSetting('imapSecurity', v),
    });
    // The allowance only means something for a host on this machine, and the
    // transport enforces the same rule whatever the toggle says.
    const loop = isLoopbackHost(s.imapHost);
    /** @type {import('obsidian').Setting} */
    const self = IcorKit.setRow(fold.body, {
      name: 'Accept a self-signed certificate',
      sub: selfSignedSub(loop),
    });
    self.addToggle((selfSignedToggle) => {
      selfSignedToggle.setValue(!!s.imapAllowSelfSigned);
      selfSignedToggle.toggleEl.classList.add('ik-toggle');
      selfSignedToggle.toggleEl.setAttribute('aria-label', 'Accept a self-signed certificate');
      selfSignedToggle.onChange(async (v) => { s.imapAllowSelfSigned = v; await plugin.saveSettings(); });
      if (typeof selfSignedToggle.setDisabled === 'function') selfSignedToggle.setDisabled(!loop);
      if (!loop) { selfSignedToggle.toggleEl.classList.add('is-disabled'); selfSignedToggle.toggleEl.setAttribute('aria-disabled', 'true'); }
    });
    const bridge = IMAP_PRESETS.find((p) => p.id === 'proton-bridge');
    const pb = IcorKit.setRow(fold.body, { name: 'Proton Mail', sub: 'Through Proton Bridge, which must be running.', info: 'Use the mailbox password shown inside the Bridge app, not your Proton password.' });
    const use = this.button(pb.controlEl, 'Use Bridge settings', 'ghost sm');
    use.addEventListener('click', () => { void (async () => { Object.assign(s, imapPresetFields(bridge)); this._emailOther = true; this._emailProbe = null; await plugin.saveSettings(); this.redraw(); })(); });
  }

  // Outlook: signed in through the member's own Microsoft app, kept in the
  // block's fold ("Use my own Microsoft app"). The way for everyone else is
  // the calendar's published link, under Calendars.
  /** @param {HTMLElement} host */
  drawOutlook(host) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const r = plugin.withSecrets();
    const signed = outlookSignedIn(r);
    const hasApp = !!trimmed(s.outlookClientId);
    const signIn = (/** @type {boolean} */ write) => plugin.outlookSignIn({ write, onDone: () => this.redraw() });
    /** @type {{ state: ConnectState, status: string, action: KitAction | null }} */
    let view;
    if (signed && s.completeOnSource === true && !outlookHasWriteScope(r)) {
      view = { state: 'partial', status: `Connected as ${trimmed(r.outlookAccount) || 'your Microsoft account'} · flags need one more permission`, action: { label: 'Sign in again', run: () => signIn(true) } };
    } else if (signed) {
      const st = plugin.syncStatus.outlook;
      const when = st && st.ok ? ` · synced ${agoText(st.at)}` : '';
      view = st && st.ok === false && st.reason === 'misconfigured'
        ? { state: 'error', status: [st.message, st.hint].filter(Boolean).join(' '), action: { label: 'Sign in again', run: () => signIn(s.completeOnSource === true) } }
        : { state: 'on', status: `Connected as ${trimmed(r.outlookAccount) || 'your Microsoft account'}${when}`, action: { label: 'Sync now', run: async () => { await plugin.syncNow(true); this.redraw(); } } };
    } else {
      view = { state: 'off', status: hasApp ? 'Not signed in' : 'Not connected', action: hasApp ? { label: 'Sign in with Microsoft', run: () => signIn(s.completeOnSource === true) } : null };
    }
    const block = IcorKit.connectBlock(host, {
      service: 'outlook', name: 'Outlook', logo: 'flag', state: view.state, status: view.status, action: view.action,
      foot: {
        disconnect: { ask: 'Disconnect Outlook? Tasks already here stay.', run: async () => { await plugin.outlookSignOut(); this.redraw(); } },
        manage: { label: 'Manage access at Microsoft', href: OUTLOOK_REVOKE_URLS.work },
      },
    });
    block.el.classList.add('iplan-set-conn');
    if (!signed) {
      const card = block.body.parentElement;
      const setup = IcorKit.docOf(card).createElement('div');
      setup.className = 'iplan-conn-setup';
      card.insertBefore(setup, block.body);
      const cal = IcorKit.setRow(setup, { name: 'Your Outlook calendar', sub: 'Publish it in Outlook and add its link under Calendars.' });
      this.button(cal.controlEl, 'Add Outlook calendar', 'ghost sm').addEventListener('click', () => this.editCalendar(null, 'Outlook'));
      this.drawOutlookApp(setup, hasApp);
    }
    this.twinRow(block.body, 'completeOnSource', 'Outlook');
  }

  /** @param {HTMLElement} host @param {boolean} open */
  drawOutlookApp(host, open) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const fold = IcorKit.advanced(host, { pluginId: `${plugin.manifest.id}:outlook-app`, title: 'Use my own Microsoft app', sub: 'Flagged emails too, through an app you register at Microsoft', open: open || undefined });
    fold.el.classList.add('iplan-conn-fold');
    this.mk(fold.body, 'div', 'iplan-conn-note', OUTLOOK_NOTICE);
    const guide = IcorKit.setRow(fold.body, { name: 'The setup guide', sub: 'About ten minutes, once, in your Microsoft account.' });
    IcorKit.link(guide.controlEl, { text: 'Open the guide', href: OUTLOOK_GUIDE_URL });
    const id = IcorKit.setRow(fold.body, { name: 'Application (client) ID', sub: 'From your app\'s overview page at Microsoft.' });
    id.addText((t) => {
      t.setValue(s.outlookClientId || '');
      t.setPlaceholder('00000000-0000-0000-0000-000000000000');
      t.inputEl.autocomplete = 'off';
      t.inputEl.spellcheck = false;
      t.inputEl.setAttribute('aria-label', 'Application (client) ID');
      t.inputEl.addEventListener('change', () => { void (async () => { s.outlookClientId = trimmed(t.inputEl.value); await plugin.saveSettings(); this.redraw(); })(); });
    });
    IcorKit.select(IcorKit.setRow(fold.body, { name: 'Account type', sub: 'As you chose when you registered the app.' }), {
      options: [['common', 'Any Microsoft account'], ['organizations', 'Work or school only'], ['consumers', 'Personal only']],
      value: outlookTenant(s), label: 'Account type',
      onChange: (v) => this.setSetting('outlookTenant', v),
    });
  }

  // Calendars: a list, each edited in a dialog; "Add calendar" in its foot.
  /** @param {HTMLElement} page */
  drawCalendars(page) {
    const plugin = this.plugin;
    plugin.settings.calendars = calendarFeeds(plugin.settings);
    const feeds = plugin.settings.calendars;
    /** @type {Record<string, import('./sources/ics.js').CalendarFeedStatus>} */
    const perFeed = (plugin.calendarStatus && plugin.calendarStatus.perFeed) || {};
    const resolved = plugin.withSecrets();
    const g = IcorKit.group(page, { name: 'Calendars', lede: 'Events from your calendars, read only, on the board.', id: 'connect-calendars' });
    IcorKit.list(g.body, {
      items: feeds.map((feed) => ({
        name: feed.name || 'Calendar', icon: 'calendar',
        sub: calendarFeedStatusText(feed, perFeed[feed.id], plugin.secrets, resolved).replace('Paste the iCal address to connect this calendar.', 'No address yet: Edit adds it.'),
        status: feed.enabled === false ? 'Off' : CALENDAR_SWATCH_NAMES[clampSwatch(feed.color) - 1],
        menu: [
          { label: 'Edit', run: () => this.editCalendar(feed) },
          { label: feed.enabled === false ? 'Show' : 'Hide', run: () => { void (async () => { feed.enabled = feed.enabled === false; await plugin.saveSettings(); plugin.recomputeCalendarDefs(); this.redraw(); })(); } },
          { label: 'Remove', run: () => { void (async () => {
            const at = feeds.indexOf(feed);
            if (at >= 0) feeds.splice(at, 1);
            forgetFeedSecret(feed, plugin.secrets);
            await plugin.saveSettings();
            plugin.recomputeCalendarDefs();
            new Notice(`Planner: removed ${feed.name}.`);
            this.redraw();
          })(); } },
        ],
      })),
      add: { label: 'Add calendar', run: () => this.editCalendar(null) },
      empty: { title: 'No calendars yet', text: 'Add one, and its events show on the board.', action: { label: 'Add calendar', run: () => this.editCalendar(null) } },
    });
  }
  /** @param {CalendarFeed | null} feed @param {string} [provider] */
  editCalendar(feed, provider) {
    new CalendarFeedModal(this.app, this.plugin, { feed, provider, onDone: () => this.redraw() }).open();
  }

  /* ---- what the board and the day show ---- */
  /** @param {HTMLElement} page */
  drawBoard(page) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const g = IcorKit.group(page, { name: 'Board' });
    // 1.19.0 (ICOR-71): the one shared Context setting, the same value in every ICOR plugin's settings.
    if (typeof IcorKit.contextSettingRow === 'function') {
      // The kit's words for it run past one subline here: the same, shorter.
      IcorKit.contextSettingRow(g.body, this.app, (c, o) => IcorKit.toggleRow(c, { name: o.name, sub: CONTEXT_SETTING_SUB, value: o.value, onChange: o.onChange }));
    }
    IcorKit.toggleRow(g.body, { name: 'Show weekend', sub: 'Saturday and Sunday as columns.', value: !!s.showWeekend, onChange: (v) => this.setSetting('showWeekend', v) });
    IcorKit.numberField(IcorKit.setRow(g.body, {
      name: 'Hours per day', sub: 'Each day shows the hours of its tasks against this.',
      info: 'For example "4h 30m of 6h"; more than this turns the warning colour. Give a task its time as you type it ("Write the report friday 2h"), or with Time on its menu.',
    }), {
      value: dayCapacityHoursOf(s), unit: 'h', min: 0.5, max: 24, label: 'Hours of tasks per day',
      onChange: (n) => this.setSetting('dayCapacityHours', n),
    });
    IcorKit.toggleRow(g.body, {
      name: 'Next event strip', sub: 'What is next today, with a countdown, above the sidebar.',
      info: 'When the event has a meeting link (Zoom, Google Meet, Teams, Webex, Whereby, Jitsi), a click on the strip opens the meeting; otherwise it opens the board.',
      value: !!s.showNextBadge,
      onChange: (v) => this.setSetting('showNextBadge', v),
    });
    IcorKit.toggleRow(g.body, {
      name: 'Subtasks on cards', sub: 'A card shows "2 of 5 subtasks" and opens their list.',
      info: 'Checking a subtask in that list is the same as checking its own card. Off leaves the count out; a subtask card names its parent either way.',
      value: s.subtaskChecklist !== false, onChange: (v) => this.setSetting('subtaskChecklist', v),
    });
    IcorKit.toggleRow(g.body, {
      name: 'Task pages', sub: 'A task note opens as its page, with its details beside it.',
      info: 'Off, a task note opens as a plain note. A card always opens the page as a dialog.',
      value: s.taskPages !== false, onChange: (v) => this.setSetting('taskPages', v),
    });
    IcorKit.select(IcorKit.setRow(g.body, { name: 'Recurring tasks', sub: 'Where the card goes when its next date comes.', info: 'A recurring task keeps one card. When its date moves on, the check clears; the finished day stays struck through where it was planned.' }), {
      options: [['move', 'To the new date (recommended)'], ['drop', 'Back to the tray']], value: s.recurringAdvance === 'drop' ? 'drop' : 'move', label: 'Recurring tasks',
      onChange: (v) => this.setSetting('recurringAdvance', v),
    });
    IcorKit.select(IcorKit.setRow(g.body, {
      name: 'Date format', sub: 'How dates read on the board.',
      info: 'Same as Obsidian follows the date format in Obsidian\'s Templates settings; with none there, dates read 3.12. Only what is shown changes, never your notes. Your own pattern is under Advanced.',
    }), {
      options: formatOptions(s.dateFormat, DATE_FORMAT_PRESETS), value: trimmed(s.dateFormat), label: 'Date format',
      onChange: (v) => this.setSetting('dateFormat', v),
    });
    IcorKit.select(IcorKit.setRow(g.body, {
      name: 'Time format', sub: 'How times read on the board.',
      info: 'Same as Obsidian follows the time format in Obsidian\'s Templates settings; with none there, times read 18:15. The time fields here stay 24-hour. Your own pattern is under Advanced.',
    }), {
      options: formatOptions(s.timeFormat, TIME_FORMAT_PRESETS), value: trimmed(s.timeFormat), label: 'Time format',
      onChange: (v) => this.setSetting('timeFormat', v),
    });
  }

  // One time of day: the kit's time field, alone ("13:00").
  /** @param {KitSetting} setting @param {{ value: string, label: string, onChange: (v: string) => unknown }} o */
  oneTime(setting, o) {
    const wrap = this.mk(setting.controlEl, 'div', 'ik-set-time');
    const f = this.mk(wrap, 'div', 'ik-field ik-set-time__field');
    const i = this.mk(f, 'input');
    i.type = 'text';
    i.value = o.value;
    i.setAttribute('aria-label', o.label);
    i.addEventListener('change', () => {
      const v = IcorKit.parseTime(i.value);
      f.classList.toggle('is-bad', v === null);
      if (v === null) return;
      i.value = v;
      void o.onChange(v);
    });
    return i;
  }

  /** @param {HTMLElement} page */
  drawDay(page) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const g = IcorKit.group(page, { name: 'Day' });
    IcorKit.timeRange(IcorKit.setRow(g.body, { name: 'Workday', sub: 'Today\'s progress line runs between these times.' }), {
      from: s.dayStart, to: s.dayEnd, label: 'Workday',
      onChange: async (from, to) => { s.dayStart = from; s.dayEnd = to; await plugin.saveSettings(); },
    });
    this.oneTime(IcorKit.setRow(g.body, { name: 'Afternoon starts', sub: 'Events before this time go in the morning.' }), {
      value: s.splitTime, label: 'Afternoon starts',
      onChange: async (v) => { s.splitTime = v; await plugin.saveSettings(); },
    });
    // 1.17.0: the daily page's midday point, when no afternoon routine sets it.
    this.oneTime(IcorKit.setRow(g.body, { name: 'Midday point', sub: 'Not done this morning, without an afternoon routine.' }), {
      value: s.middayPoint || '12:30', label: 'Midday point',
      onChange: async (v) => { s.middayPoint = v; await plugin.saveSettings(); plugin.emitModelChanged(); },
    });
    IcorKit.toggleRow(g.body, { name: 'Lunch break', sub: 'A lunch band between morning and afternoon.', value: !!s.lunchEnabled, onChange: (v) => this.setSetting('lunchEnabled', v) });
    IcorKit.timeRange(IcorKit.setRow(g.body, { name: 'Lunch time', sub: 'With the lunch break on, the afternoon starts after it.' }), {
      from: s.lunchStart, to: s.lunchEnd, label: 'Lunch time',
      onChange: async (from, to) => { s.lunchStart = from; s.lunchEnd = to; await plugin.saveSettings(); },
    });
  }

  /** @param {HTMLElement} page */
  drawRoutines(page) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const g = IcorKit.group(page, { name: 'Routines' });
    IcorKit.toggleRow(g.body, {
      name: 'Show routines', sub: 'Blocks of steps at a time of day, on the board.',
      info: 'A routine sits in the morning or afternoon at its time, on the weekdays you pick, and its steps check off one by one. Off hides the cards; the notes stay.',
      value: s.routinesEnabled !== false, onChange: (v) => this.setSetting('routinesEnabled', v),
    });
    const rd = routineDefaultsOf(s);
    s.routineDefaults = rd;
    const sorted = (plugin.routines || []).slice().sort((a, b) => (ROUTINE_TYPES.indexOf(a.routineType) - ROUTINE_TYPES.indexOf(b.routineType))
      || String(a.start || '').localeCompare(String(b.start || '')) || a.name.localeCompare(b.name));
    // 1.21.0 (ICOR-77): no dialog. The routine is made at once and its row
    // shows here with the name in edit.
    const newRoutine = { label: 'New routine', run: async () => { if (await plugin.newInstantRoutine()) this.redraw(); } };
    const routineList = IcorKit.list(g.body, {
      items: sorted.map((r) => {
        const days = r.weekdays.length ? r.weekdays.map((c) => WEEKDAY_NAMES[c].slice(0, 3)).join(' ') : 'no weekdays';
        const steps = `${r.steps.length} step${r.steps.length === 1 ? '' : 's'}`;
        return {
          name: r.name, icon: 'repeat',
          sub: `${capitalize(r.routineType)} · ${r.start || rd[r.routineType].start} to ${r.end || rd[r.routineType].end} · ${days} · ${steps}`,
          status: r.active ? '' : 'Off',
          menu: [
            { label: 'Open', run: () => { const file = this.app.vault.getAbstractFileByPath(r.path); if (file instanceof TFile) void this.app.workspace.getLeaf('tab').openFile(file); } },
            { label: r.active ? 'Turn off' : 'Turn on', run: () => { void (async () => { await plugin.setRoutineActive(r.path, !r.active); this.redraw(); })(); } },
          ],
        };
      }),
      add: newRoutine,
      empty: { title: 'No routines yet', text: 'A routine is a note with its steps; the board checks them off.', action: newRoutine },
    });
    // 1.21.0: the routine just made, its name in edit (↵ or leaving renames;
    // empty keeps "Untitled routine").
    const editAt = plugin._editRoutine ? sorted.findIndex((r) => r.path === plugin._editRoutine) : -1;
    const editRow = editAt >= 0 && routineList ? routineList.querySelectorAll('.ik-set-list__row')[editAt] : null;
    const editName = editRow ? editRow.querySelector('.ik-set-list__name') : null;
    if (editName) {
      const path = plugin._editRoutine;
      inlineNameEdit(editName, {
        value: editName.textContent || '', label: 'Routine name',
        onCommit: async (typed) => { await plugin.renameRoutine(path, typed); this.redraw(); },
      });
      if (editRow.scrollIntoView) editRow.scrollIntoView({ block: 'nearest' });
    }
    const d = IcorKit.group(page, { name: 'New routines', lede: 'What a new routine starts with. Each keeps its own times and days in its note.' });
    for (const type of ROUTINE_TYPES) {
      IcorKit.timeRange(IcorKit.setRow(d.body, { name: `${capitalize(type)} routine` }), {
        from: rd[type].start, to: rd[type].end, label: `${capitalize(type)} routine`,
        onChange: async (from, to) => { plugin.settings.routineDefaults[type] = { start: from, end: to }; await plugin.saveSettings(); },
      });
    }
    IcorKit.dayPicker(IcorKit.setRow(d.body, { name: 'Weekdays', sub: 'The days a new routine is on.' }), {
      value: dayCodesToNumbers(routineWeekdaysDefaultOf(s)),
      onChange: async (nums) => { s.routineWeekdaysDefault = dayNumbersToCodes(nums); await plugin.saveSettings(); },
    });
  }

  /** @param {HTMLElement} page */
  drawHabits(page) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const g = IcorKit.group(page, { name: 'Habits' });
    IcorKit.toggleRow(g.body, {
      name: 'Show habits', sub: 'Your habits on the board, under each day they are due.',
      info: 'A check-in is written into the habit\'s log, never into the habit note. Off hides them and the Habits tab; the notes stay.',
      value: s.habitsEnabled !== false, onChange: (v) => this.setSetting('habitsEnabled', v),
    });
    const habits = plugin.habits || [];
    const yours = IcorKit.setRow(g.body, {
      name: 'Your habits', sub: habits.length ? habitsCountText(habits, plugin.habitsImportFolder()) : 'No habits yet.',
      info: 'Set their rhythm, pause or end them in the Habits tab beside the board.',
    });
    // 1.21.0 (ICOR-77): no dialog. The habit note opens at once, its name in the title.
    this.button(yours.controlEl, 'New habit', 'ghost sm').addEventListener('click', () => { void plugin.openNewHabit({ where: 'tab' }); });
    IcorKit.toggleRow(g.body, {
      name: 'Streaks', sub: 'Days in a row, beside each habit.',
      info: 'Counted from the habit\'s log each time the board draws, never written anywhere.',
      value: s.habitStreaks !== false, onChange: (v) => this.setSetting('habitStreaks', v),
    });
  }

  /** @param {HTMLElement} page */
  drawSpeedies(page) {
    const plugin = this.plugin;
    const g = IcorKit.group(page, {
      name: 'Speedies', lede: 'Short tasks, under 15 minutes, done together.',
      info: 'A Speedy block is a time for them. Your morning and afternoon routines are such blocks (a routine\'s menu switches that). Add your own blocks here, every day.',
    });
    const add = { label: 'New Speedy block', run: () => plugin.promptSpeedyBlock(() => this.redraw()) };
    IcorKit.list(g.body, {
      items: normalizeSpeedyBlocks(plugin.settings.speedyBlocks).map((blk) => ({
        name: blk.name || 'Speedies', icon: 'zap', sub: `${blk.start} · ${fmtDuration(blk.minutes)} · every day`,
        menu: [{ label: 'Remove', run: async () => { await plugin.removeSpeedyBlock(blk.id); this.redraw(); } }],
      })),
      add,
      empty: { title: 'No Speedy blocks of your own', text: 'Your routines can hold Speedies too.', action: add },
    });
  }

  /** @param {HTMLElement} page */
  drawProjects(page) {
    const plugin = this.plugin;
    const kinds = plugin.projectSourceKinds();
    const g = IcorKit.group(page, { name: 'Projects', lede: 'New tasks from a Todoist project, ClickUp list or Asana project can land in one of yours.' });
    const choose = { label: 'Choose a project', run: () => plugin.pickProjectSource(null, () => this.redraw()) };
    IcorKit.list(g.body, {
      items: normalizeProjectSources(plugin.settings.projectSources).map((m) => ({
        name: projectSourceLabel(m), icon: 'folder-kanban', sub: `New tasks land in ${basenameOf(m.project)}`,
        menu: [{ label: 'Stop this', run: async () => { await plugin.removeProjectSource(m.source, m.id); this.redraw(); } }],
      })),
      add: kinds.length ? choose : undefined,
      empty: kinds.length
        ? { title: 'No projects linked yet', action: choose }
        : { title: 'Connect Todoist, ClickUp or Asana first', action: { label: 'Go to Connections', run: () => IcorKit.openSettings(this.app, plugin.manifest.id, 'connect-todoist') } },
    });
    // 1.10.0: the projects of your apps, offered in the Projects sidebar.
    IcorKit.toggleRow(g.body, {
      name: APP_PROJECTS_COPY.name, sub: APP_PROJECTS_COPY.sub, info: APP_PROJECTS_COPY.info,
      value: plugin.settings.offerAppProjects !== false, onChange: (v) => this.setSetting('offerAppProjects', v),
    });
  }

  /* ---- Advanced: keys, folders, sync, patterns ---- */
  /** @param {HTMLElement} page */
  drawAdvanced(page) {
    const plugin = this.plugin;
    const s = plugin.settings;
    const adv = IcorKit.advanced(page, { pluginId: plugin.manifest.id, sub: 'Keys, folders, sync and patterns' });

    // Where keys are kept: the one suite setting every ICOR plugin follows.
    const keys = IcorKit.group(adv.body, { name: 'Where keys live' });
    IcorKit.keysRow(keys.body, {
      app: this.app, current: plannerKeyStore(s),
      onChange: async (ks) => { await plugin.adoptKeyStore(ks); this.redraw(); },
    });
    if (plugin.secrets.mode === 'env-file') this.drawEnvFile(keys.body);
    this.drawKeysElsewhere(keys.body);

    const folders = IcorKit.group(adv.body, { name: 'Folders' });
    this.drawPlannerFolder(folders.body);
    const habitsRow = IcorKit.setRow(folders.body, { name: 'My Life Habits folder', sub: 'Where New habit puts a habit.', info: 'The Planner reads every habit note, wherever it is; this is only where a new one goes.' });
    habitsRow.descEl.setAttribute('aria-live', 'polite');
    IcorKit.folderPicker(habitsRow, {
      app: this.app, value: s.habitsImportFolder, defaultValue: DEFAULT_SETTINGS.habitsImportFolder,
      onChange: async (p) => {
        const n = normalizeHabitsFolder(p);
        if (!n.ok) { habitsRow.setDesc(n.error); return; }
        s.habitsImportFolder = n.folder;
        await plugin.saveSettings();
      },
    });

    const sync = IcorKit.group(adv.body, { name: 'Sync' });
    IcorKit.numberField(IcorKit.setRow(sync.body, { name: 'Sync every', sub: 'How often the Planner asks your apps for changes.' }), {
      value: Math.max(2, Number(s.syncMinutes) || 10), unit: 'min', min: 2, max: 1440, label: 'Sync every',
      onChange: (n) => this.setSetting('syncMinutes', n),
    });

    // 1.10.0: which tasks come in, and priority labels.
    const mine = IcorKit.group(adv.body, { name: 'Your tasks' });
    IcorKit.toggleRow(mine.body, {
      name: DELEGATED_COPY.name, sub: DELEGATED_COPY.sub, info: DELEGATED_COPY.info,
      value: s.includeDelegated === true, onChange: (v) => this.setSetting('includeDelegated', v),
    });
    IcorKit.toggleRow(mine.body, {
      name: PRIORITY_LABELS_COPY.name, sub: PRIORITY_LABELS_COPY.sub, info: PRIORITY_LABELS_COPY.info,
      value: s.showPriorityLabels === true, onChange: (v) => this.setSetting('showPriorityLabels', v),
    });

    const pat = IcorKit.group(adv.body, { name: 'Patterns', lede: 'Your own date and time shapes, in moment tokens.' });
    /** @param {'dateFormat' | 'timeFormat'} key @param {string} name @param {string} info @param {string} placeholder */
    const patternRow = (key, name, info, placeholder) => {
      const row = IcorKit.setRow(pat.body, { name, info });
      row.addText((t) => {
        t.setValue(s[key] || '');
        t.setPlaceholder(placeholder);
        t.inputEl.setAttribute('aria-label', name);
        t.inputEl.addEventListener('change', () => { void (async () => { s[key] = String(t.inputEl.value || '').trim(); await plugin.saveSettings(); plugin.emitModelChanged(); })(); });
      });
    };
    patternRow('dateFormat', 'Date pattern', 'Moment tokens, for example DD-MM or MMM D. Blank: Same as Obsidian.', 'D.MM.');
    patternRow('timeFormat', 'Time pattern', 'Moment tokens, for example LT or h:mm A. Blank: Same as Obsidian.', 'HH:mm');
  }

  // What the env file row says: found, not found, or could not be read.
  envFileSaid() {
    const store = this.plugin.envStore;
    if (!store) return '';
    if (store.error) return `Could not read ${store.active}: ${store.error}`;
    if (store.onLegacy) return `Not found: ${store.path}. The keys file of ICOR for Life 2.x is read instead.`;
    return store.exists ? `Found: ${store.path}.` : `Not found: ${store.path}. It is made on the first save.`;
  }

  // The old keys file of ICOR for Life 2.x, while there is one to act on.
  legacyKeysCopy() {
    const store = this.plugin.envStore;
    if (!store || !store.fallback || !store.legacyExists) return null;
    return {
      sub: store.onLegacy ? `Copy it to ${store.path}, where ICOR for Life reads it now.` : `${store.path} is in use; the old copy is still there.`,
      info: store.onLegacy ? 'Your keys are still in the keys file of ICOR for Life 2.x. The old file stays until you remove it.' : 'Put the old copy in the trash once no other tool reads it.',
    };
  }

  // Keys still in another place than the chosen one, or null.
  keysElsewhere() {
    const plugin = this.plugin;
    const holders = plugin.secretHolders();
    const selected = plugin.secrets.backend;
    if (selected === 'data-json' || !holders[selected]) return null;
    const movable = [];
    for (const slot of secretSlots(plugin.settings)) {
      const from = secretPresence(slot.id, holders).find((b) => b !== selected);
      if (from) movable.push({ slot, from });
    }
    if (!movable.length) return null;
    const n = movable.length;
    return {
      movable, selected,
      sub: `${n} ${n === 1 ? 'key is' : 'keys are'} still in ${secretsBackendLabel(movable[0].from)}.`,
      info: `Moves ${n === 1 ? 'it' : 'them'} into ${secretsBackendLabel(selected)} and blanks ${n === 1 ? 'it' : 'them'} where ${n === 1 ? 'it was' : 'they were'}. The Planner reads only the chosen place.`,
    };
  }

  // The env file: its path and what the Planner found there; the old file of
  // ICOR for Life 2.x while there is one to act on.
  /** @param {HTMLElement} body */
  drawEnvFile(body) {
    const plugin = this.plugin;
    const store = plugin.envStore;
    const row = IcorKit.setRow(body, { name: 'Key file', info: 'One KEY=value line per key, inside the vault. Every other line is left as it is.' });
    row.descEl.setAttribute('aria-live', 'polite');
    row.setDesc(this.envFileSaid());
    row.descEl.classList.toggle('is-bad', !!store.error);
    row.addText((t) => {
      t.setValue(plugin.settings.envFilePath || '');
      t.setPlaceholder(DEFAULT_ENV_FILE_PATH);
      t.inputEl.autocomplete = 'off';
      t.inputEl.spellcheck = false;
      t.inputEl.setAttribute('aria-label', 'Env file path, relative to the vault');
      t.inputEl.addEventListener('change', () => { void (async () => {
        const n = normalizeEnvFilePath(t.inputEl.value);
        if (!n.ok) { row.setDesc(n.error); row.descEl.classList.add('is-bad'); return; }
        await plugin.setEnvFilePath(n.path);
        await IcorKit.writeKeyStore(this.app, { where: 'env-file', envFile: plugin.settings.envFilePath });
        await plugin.envStore.load();
        this.redraw();
      })(); });
    });
    // The old file (0.17.0): while it is the one in use, a row offers the
    // copy to the default place; once the new file is there and the old one
    // still is, a row offers to put the old one in the trash. Both act only
    // on the member's click, and both name paths, never a line of the file.
    const copy = this.legacyKeysCopy();
    if (!copy) return;
    const legacy = IcorKit.setRow(body, { name: 'Old keys file', sub: copy.sub, info: copy.info });
    if (store.onLegacy) {
      const b = this.button(legacy.controlEl, 'Copy to the new place', 'sm');
      b.addEventListener('click', () => { void (async () => {
        b.disabled = true;
        const r = await plugin.moveEnvFileFromLegacy();
        if (r === 'moved') void plugin.ensureGitignore();
        await plugin.envStore.load();
        this.redraw();
      })(); });
    } else {
      const b = this.button(legacy.controlEl, 'Move old file to trash', 'ghost sm');
      IcorKit.confirmInPlace(b, { ask: 'Move the old keys file to the trash?', confirm: 'Move to trash', run: async () => {
        await plugin.trashLegacyEnvFile();
        await plugin.envStore.load();
        this.redraw();
      } });
    }
  }

  // Keys still in another place than the chosen one: one row, one button.
  /** @param {HTMLElement} body */
  drawKeysElsewhere(body) {
    const plugin = this.plugin;
    const found = this.keysElsewhere();
    if (!found) return;
    const { movable, selected } = found;
    const row = IcorKit.setRow(body, { name: 'Keys in another place', sub: found.sub, info: found.info });
    const b = this.button(row.controlEl, 'Move here', 'sm');
    b.addEventListener('click', () => { void (async () => {
      b.disabled = true;
      let moved = 0;
      for (const from of [...new Set(movable.map((m) => m.from))]) {
        moved += await plugin.moveSecretsFrom(from, movable.filter((m) => m.from === from).map((m) => m.slot));
      }
      new Notice(`Planner: moved ${moved} ${moved === 1 ? 'key' : 'keys'} to ${secretsBackendLabel(selected)}.`);
      await plugin.envStore.load();
      this.redraw();
    })(); });
  }

  // The planner folder: pick another, then use it (asked in place). A
  // renamed folder is found by itself on the next start.
  /** @param {HTMLElement} body */
  drawPlannerFolder(body) {
    const plugin = this.plugin;
    const current = plugin.paths().root;
    let pending = current;
    const row = IcorKit.setRow(body, { name: 'Planner folder', sub: 'Rename it in the file list and the Planner follows.', info: 'Picking another folder here moves every planner note into it, keeping links, when that folder is new; two folders are never merged.' });
    row.descEl.setAttribute('aria-live', 'polite');
    const apply = this.button(row.controlEl, 'Use this folder', 'ghost sm');
    apply.hidden = true;
    const planFor = (/** @type {string} */ next) => {
      const cur = this.app.vault.getAbstractFileByPath(current);
      const nxt = this.app.vault.getAbstractFileByPath(next);
      return { plan: plannerFolderChangePlan({ current, next, currentExists: cur instanceof TFolder, nextExists: nxt instanceof TFolder }), cur };
    };
    IcorKit.confirmInPlace(apply, {
      ask: 'Use this folder for the Planner?', confirm: 'Use it',
      run: async () => {
        const { plan, cur } = planFor(pending);
        if (plan.action === 'refuse' || plan.action === 'noop') { row.setDesc(plan.reason); return; }
        try {
          if (plan.action === 'move') await this.app.fileManager.renameFile(cur, pending);
          plugin.settings.plannerFolder = pending;
          await plugin.saveSettings();
          await plugin.ensureFolders();
          new Notice(`Planner: now using "${pending}".`);
          this.redraw();
        } catch (e) {
          row.setDesc(`Could not use it: ${e && e.message ? e.message : e}`);
        }
      },
    });
    IcorKit.folderPicker(row, {
      app: this.app, value: current, defaultValue: DEFAULT_SETTINGS.plannerFolder,
      onChange: (p) => {
        const n = normalizePlannerFolder(p);
        if (!n.ok) { row.setDesc(n.error); apply.hidden = true; return; }
        pending = n.folder;
        const { plan } = planFor(pending);
        row.setDesc(plan.reason);
        apply.hidden = plan.action === 'refuse' || plan.action === 'noop';
      },
    });
    // The control column: the picker first, then its button.
    row.controlEl.appendChild(apply);
  }
}

/* ---- a calendar, added or edited in a dialog (1.8.0) ----------------------
 * The name, the address (kept like a key; the Outlook calendar of a signed-in
 * account has none), the colour and Show. For a new calendar, one line and
 * one link per provider says where its address is.
 */
class CalendarFeedModal extends Modal {
  /**
   * @param {import('obsidian').App} app
   * @param {import('./plugin.js').IcorPlannerPlugin} plugin
   * @param {CalendarFeedOptions} [opts]
   */
  constructor(app, plugin, opts) {
    super(app);
    this.plugin = plugin;
    /** @type {CalendarFeedOptions} */
    this.opts = opts || {};
  }
  onOpen() {
    const { contentEl } = this;
    const plugin = this.plugin;
    const secrets = plugin.secrets;
    const feeds = calendarFeeds(plugin.settings);
    const feed = this.opts.feed;
    const graph = !!(feed && feed.kind === 'graph');
    /** @type {CalendarDraft} */
    const draft = {
      name: feed ? feed.name : '',
      url: feed && !graph ? feedUrl(feed, secrets) : '',
      color: feed ? clampSwatch(feed.color) : leastUsedSwatch(feeds),
      enabled: feed ? feed.enabled !== false : true,
    };
    contentEl.addClass('iplan-quick-add');
    contentEl.addClass('iplan-cal-modal');
    markInkPlugin(contentEl, plugin.manifest.id);
    contentEl.createDiv({ cls: 'iplan-kicker ik-meta', text: feed ? 'Edit calendar' : 'Add calendar' });
    const status = contentEl.createDiv({ cls: 'iplan-cal-modal-said', attr: { role: 'status', 'aria-live': 'polite' } });
    new Setting(contentEl).setName('Name').addText((t) => {
      t.setPlaceholder('Work, Family, …').setValue(draft.name);
      t.inputEl.setAttribute('aria-label', 'Calendar name');
      t.onChange((v) => { draft.name = v; });
      this.nameEl = t.inputEl;
    });
    if (!graph) {
      const addr = new Setting(contentEl).setName('Address').setDesc('The calendar\'s secret link. Treat it like a password.');
      addr.addText((t) => {
        t.setPlaceholder('https://…').setValue(draft.url);
        t.inputEl.type = 'password';
        t.inputEl.autocomplete = 'off';
        t.inputEl.setAttribute('aria-label', 'Calendar address (kept secret)');
        t.onChange((v) => { draft.url = trimmed(v); });
      });
      if (!feed) {
        const help = contentEl.createEl('ul', { cls: 'iplan-cal-help' });
        const first = this.opts.provider ? CALENDAR_HELP.filter((h) => h.name === this.opts.provider) : [];
        for (const h of [...first, ...CALENDAR_HELP.filter((x) => !first.includes(x))]) {
          const li = help.createEl('li');
          li.appendText(`${h.name}: `);
          IcorKit.link(li, { text: h.text, href: h.href });
        }
      }
    } else {
      new Setting(contentEl).setName('Address').setDesc('Your Microsoft account, signed in under Outlook.');
    }
    const colour = new Setting(contentEl).setName('Colour');
    const seg = IcorKit.segmented(colour.controlEl, {
      options: CALENDAR_SWATCH_NAMES.map((n, i) => [String(i + 1), n]), value: String(draft.color), label: 'Colour',
      onChange: (v) => { draft.color = clampSwatch(Number(v)); },
    });
    seg.classList.add('iplan-cal-swatches');
    Array.from(seg.children).forEach((b, i) => b.classList.add(`iplan-swatch-${i + 1}`));
    new Setting(contentEl).setName('Show on the board').addToggle((t) => t.setValue(draft.enabled).onChange((v) => { draft.enabled = v; }));
    const actions = new Setting(contentEl);
    actions.addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()));
    actions.addButton((b) => b.setButtonText(feed ? 'Save' : 'Add calendar').setCta().onClick(() => this.save(draft, status)));
    inkFooter(actions, { modEnter: true });
    contentEl.win.setTimeout(() => { if (this.nameEl) this.nameEl.focus(); }, 0);
  }
  /** @param {CalendarDraft} draft @param {HTMLElement} status */
  async save(draft, status) {
    const plugin = this.plugin;
    const feed = this.opts.feed;
    const graph = !!(feed && feed.kind === 'graph');
    if (!graph && !/^(https?|webcal):\/\//i.test(trimmed(draft.url))) {
      status.setText('Paste the calendar\'s address: it starts with https:// or webcal://.');
      status.toggleClass('is-failed', true);
      return;
    }
    plugin.settings.calendars = calendarFeeds(plugin.settings);
    const feeds = plugin.settings.calendars;
    /** @type {CalendarFeed} */
    const target = feed ? (feeds.find((f) => f.id === feed.id) || feed) : { id: newCalendarId(feeds), name: '', url: '', color: draft.color, enabled: true, kind: 'ics' };
    if (!feed) feeds.push(target);
    target.name = trimmed(draft.name) || (graph ? 'Outlook' : calendarNameForUrl(draft.url)) || `Calendar ${feeds.length}`;
    target.color = clampSwatch(draft.color);
    target.enabled = draft.enabled;
    if (!graph) setFeedUrl(target, draft.url, plugin.secrets);
    await plugin.saveSettings();
    // The board's chips and the cache carry the name and the colour; retag now.
    for (const d of plugin.calendarDefsByFeed[target.id] || []) { d.feedName = target.name; d.feedColor = target.color; }
    plugin.recomputeCalendarDefs();
    plugin.emitModelChanged();
    this.close();
    if (!feed) void plugin.syncNow(false);
    if (this.opts.onDone) this.opts.onDone();
  }
  onClose() { this.contentEl.empty(); }
}

export {
  PLANNER_SETTINGS_LEDE, PRIORITY_LABELS_COPY, DELEGATED_COPY, APP_PROJECTS_COPY, DATE_FORMAT_PRESETS,
  TIME_FORMAT_PRESETS, formatOptions, EMAIL_PROVIDER_CHOICES, EMAIL_APP_PASSWORD, emailProviderOf, CALENDAR_HELP,
  dayCodesToNumbers, dayNumbersToCodes, writeBackCopy, IcorPlannerSettingTab, CalendarFeedModal,
};
