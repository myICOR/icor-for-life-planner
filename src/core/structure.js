/* ICOR Planner: The vault's structure, through the ICOR kit. */
import * as IcorKit from '../icor-kit/index.ts';
import { DEFAULT_ENV_FILE_PATH } from '../constants.js';

/* ========================================================================== *
 * The vault's structure, through the ICOR kit (1.5.0). The kit (IcorKit,
 * between "ICOR kit: BEGIN" and "ICOR kit: END" at the top of this file,
 * copied from ICOR Objects by its kit/sync.mjs, never edited here) reads the
 * vault's schema (cached, read again when it changes, the built-in one when
 * the vault has none), a type's folder under the name the vault has it, the
 * colours and the earlier folder names. What follows only asks it; nothing
 * outside this section reads the schema file or names a vault folder.
 * ========================================================================== */

// The habit import folders of ICOR for Life 2.x (Planner's own migration
// data, not the kit's: the kit knows the 3.0 names and their earlier ones).
const HABITS_IMPORT_FOLDERS_OLD = ['04 Inner World/My Life/Habits', '02 Inner World/My Life/Habits'];
// Where My Life's habits live when the vault's schema does not say: the
// habit type's folder in the kit's built-in schema, then the names that
// folder had (the folder order of 2 Dec 2026), from the kit.
const HABITS_FOLDERS_FALLBACK = Object.freeze(IcorKit.folderVariants(IcorKit.folderIn(IcorKit.defaultSchema(), 'habit') || ''));

// The palette key goals and projects wear when the schema gives them no
// colour of their own (the ICOR for Teams purple, INKLINE's --ik-glow-teams).
const PROJECT_COLOUR_KEY = 'teams';

/** @typedef {import('../icor-kit/index.ts').KitSchema} KitSchema */
/** @typedef {import('../icor-kit/index.ts').KitType} KitType */

// The type entry of a schema (the kit's shape: types by name), or null.
/** @param {KitSchema | null | undefined} schema @param {string} type @returns {KitType | null} */
function schemaTypeOf(schema, type) {
  const types = schema && schema.types;
  return types && typeof types === 'object' && !Array.isArray(types) && types[type] && typeof types[type] === 'object' ? types[type] : null;
}

// The icon a type wears in the vault (its schema icon), else the default.
/** @param {KitSchema | null | undefined} schema @param {string} type @param {string} fallback @returns {string} */
function typeIconOf(schema, type, fallback) {
  const t = schemaTypeOf(schema, type);
  return t && typeof t.icon === 'string' && /^[a-z0-9-]+$/.test(t.icon) ? t.icon : fallback;
}

// The colour a type wears (the colour contract), from the kit: its own
// `color` (a palette key or a colour). A type the schema gives no colour it
// can show (none, or a key the palette lacks) wears the teams purple, as
// goals and projects always have here. Returns { colour, key }: `key` is the
// palette key when there is one, for the theme's readable text shade
// (--ik-place-<key>).
/** @param {KitSchema | null | undefined} schema @param {string} type @returns {{ colour: string, key: string | null }} */
function typeColourOf(schema, type) {
  /** @type {KitSchema} */
  const s = schema && typeof schema === 'object' && schema.types && typeof schema.types === 'object' && !Array.isArray(schema.types) ? schema : { types: {} };
  /** @type {KitType} */
  const t = schemaTypeOf(s, type) || {};
  const raw = typeof t.color === 'string' ? t.color.trim() : '';
  const pal = Object.assign({}, IcorKit.DEFAULT_PALETTE, IcorKit.paletteIn(s));
  const shows = /^#[0-9a-f]{3,8}$/i.test(raw) || !!pal[raw];
  const c = IcorKit.typeColorIn({ ...s, types: { ...s.types, [type]: { ...t, color: shows ? raw : PROJECT_COLOUR_KEY } } }, type);
  return { colour: c.hex, key: c.key };
}

// Where projects live, in words: the project type's folder, as the vault
// has it (the kit), else no folder is named.
/** @param {string | null | undefined} folder */
function projectsWhereText(folder) {
  return folder ? `A project is a note in ${folder}.` : 'A project is a note of the project type, in the Projects folder of My Life.';
}

const HABIT_GOAL_FIELD_DEFAULT = Object.freeze({ field: 'goals', many: true });
/** @param {KitSchema | null | undefined} schema @returns {{ field: string, many: boolean }} */
function habitGoalFieldOf(schema) {
  try {
    const habit = schemaTypeOf(schema, 'habit');
    const links = habit && habit.links;
    if (links && typeof links === 'object') {
      for (const [field, def] of Object.entries(links)) {
        if (def && def.to === 'goal' && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(field)) return { field, many: def.many !== false };
      }
    }
  } catch { /* a schema we cannot read is no schema */ }
  return HABIT_GOAL_FIELD_DEFAULT;
}

/* ---- end of the vault's structure --------------------------------------- */

/** @typedef {{ id: string, name: string, url: string, color: number, enabled: boolean, kind: string }} CalendarFeed One calendar of settings.calendars (normalizeCalendarFeed's shape): color is a swatch index, kind 'ics' or 'outlook'. */
/** @typedef {{ id: string, name: string }} ClickupWorkspace A ClickUp workspace (team) the last Connect saw. */
/** @typedef {{ gid: string, name: string }} AsanaWorkspace An Asana workspace the last Connect saw. */
/** @typedef {import('../icor-kit/daily.ts').FoldRecord} SideFold A group of the Context side folded or opened by hand, and the day it was. */
/** @typedef {{ source: string, id: string, name: string, project: string }} ProjectSource A project of a task app linked to a project note (its path). */
/** @typedef {{ id: string, name: string, start: string, minutes: number }} SpeedyBlock A shallow-work block of the person's own: its start (HH:MM) and length. */
/** @typedef {{ id: string, name: string, url: string | null, myTaskCount: number }} AppProject A project of a task app as the last sync saw it. */
/** @typedef {{ title?: string, due?: string | null, priority?: number, description?: string, done?: boolean,
 *  doneAt?: number, scope?: string, delegated?: string, project?: string, uidvalidity?: string | null,
 *  messageId?: string }} ItemShadow The last-synced values of an item's two-way fields, and what the sync stamps
 *  beside them: when the source closed it (ms), its scope, who it waits for, its project, the mailbox generation and
 *  the message id of a starred email. */
/**
 * @typedef {typeof DEFAULT_SETTINGS & {
 *   _shadow?: Record<string, ItemShadow>,
 *   _persist?: () => void,
 *   goneSweep?: Record<string, string | true>,
 *   projectsGroupBy?: string,
 * }} PlannerSettings The plugin's settings: these defaults, with what data.json holds; plus the bookkeeping data.json
 *   keeps beside them (the sync's shadow, the done sweep's progress) and the Projects grouping, which have no default.
 */
const DEFAULT_SETTINGS = {
  // Where the planner lives in the vault: its folder. Every path the
  // plugin reads or writes derives from this one value (plannerPaths); a
  // renamed folder is found on boot (detectPlannerFolder) instead of being
  // recreated empty beside the renamed one.
  plannerFolder: '07 Planner',
  todoistToken: '',
  // 1.8.0: who the Todoist and ClickUp tokens are, as the last Connect
  // answered, for "Connected as ..."; and the ClickUp workspaces it saw, for
  // the Workspace choice (clickupTeamId, empty: every workspace).
  todoistAccount: '',
  clickupToken: '',
  clickupTeamId: '',
  clickupAccount: '',
  clickupWorkspaces: /** @type {ClickupWorkspace[]} */ ([]),
  // Asana (1.7.0): the token is secret-typed (SECRET_FIELDS). The workspace
  // the tasks come from, by gid, with its name for the settings line; the
  // workspaces the last Connect saw, for the choice; and the account name
  // the last Connect answered, for "Connected as ...".
  asanaToken: '',
  asanaWorkspaceGid: '',
  asanaWorkspaceName: '',
  asanaWorkspaces: /** @type {AsanaWorkspace[]} */ ([]),
  asanaAccount: '',
  imapHost: 'imap.gmail.com',
  imapUser: '',
  imapPassword: '',
  // Transport (Proton Bridge and other local or unusual hosts). The defaults
  // are exactly what every earlier release did: 993, implicit TLS, the
  // certificate verified. The self-signed allowance is honoured for a
  // loopback host only, and that rule is enforced in the transport code,
  // not just in the settings tab.
  imapPort: 993,
  imapSecurity: 'tls',
  imapAllowSelfSigned: false,
  // Outlook through the member's own Microsoft app registration
  // (2026-09-06). The client id is a public-client GUID, not a secret; the
  // tenant is the login segment (common, organizations, consumers); the
  // four token fields are secret-typed and live in the store on Obsidian
  // 1.11.4 or newer (SECRET_FIELDS); outlookScopes records what the last
  // sign-in granted, so the plugin knows whether a flag may be written
  // without asking Microsoft first.
  outlookClientId: '',
  outlookTenant: 'common',
  outlookRefreshToken: '',
  outlookAccessToken: '',
  outlookExpiresAt: '',
  outlookAccount: '',
  outlookScopes: '',
  // The calendars (v0.8.0): one entry per feed,
  //   { id, name, url, color: 1..4, enabled, kind: 'ics' }.
  // The single icsUrl of earlier releases becomes the first entry on load
  // (migrateCalendarSettings) and is read nowhere else after that. The
  // colour is an index into the four lenses styles.css declares; the user
  // picks a swatch, never a hex, so no colour value lives in data.json.
  calendars: /** @type {CalendarFeed[]} */ ([]),
  // Set the first time a secret is written to Obsidian's secret storage
  // (0.9.0). Never a secret itself; it lets an older Obsidian opening this
  // vault say why its fields are empty (secretsNoteText).
  secretsInStore: false,
  // Where the secrets live (0.12.0): 'secret-storage' (Obsidian's keychain,
  // the default wherever Obsidian offers it) or 'env-file' (KEY=value lines
  // in the file at envFilePath, inside the vault). The selected backend is
  // the only one read at runtime; choosing the other moves nothing by
  // itself, the settings tab has a Move button per key. On an Obsidian
  // without the store, 'secret-storage' still means data.json, as in every
  // release since 0.9.0, until the env file is chosen.
  secretsBackend: 'secret-storage',
  envFilePath: DEFAULT_ENV_FILE_PATH,
  // Set once the member has been offered, at load, the move of the old env
  // file (LEGACY_ENV_FILE_PATH) to the default place (0.17.0): asked once,
  // never at every start. The settings tab keeps the button either way.
  envMoveOffered: false,
  syncMinutes: 10,
  showWeekend: false,
  // The hours of task work a day holds (1.1.0): each day on the board shows
  // the hours planned on it against this, and turns the warning hue when
  // over. 6 by default, the top of the 4 to 6 hour check of weekly planning.
  dayCapacityHours: 6,
  // How dates and times are shown (2026-09-07): moment tokens, blank by
  // default. Blank follows Obsidian's Templates setting; when that is blank
  // too the board draws the compact shapes of every earlier release. See
  // displayFormats. Never applied to an input or to anything stored.
  dateFormat: '',
  timeFormat: '',
  splitTime: '13:00',
  // 1.17.0: the daily page's side. The midday point is the afternoon
  // routine's start; on a day without one, this time. From it on, an open
  // morning task asks "Not done this morning". The side's group folds live
  // here too (dailySideFolds: id -> { open, day }).
  middayPoint: '12:30',
  dailySideFolds: /** @type {Record<string, SideFold>} */ ({}),
  lunchEnabled: false,
  lunchStart: '12:30',
  lunchEnd: '13:30',
  dayStart: '08:00',
  dayEnd: '18:00',
  // two-way sync (v0.2.0). completeOnSource is the user's explicit arm switch:
  // checking a card also closes the task at the source / unstars the mail.
  completeOnSource: false,
  // pushEdits: due / priority / description edits in the note flow back to
  // Todoist and ClickUp. Baseline-guarded: only fields the USER changed since
  // the last sync are pushed, so a fresh install never mass-writes.
  // 1.8.0 (R3-44): off until the member turns it on, as the README says. A
  // member who installed before keeps what they had (adoptSettings).
  pushEdits: false,
  // Task pages (0.22.0): a task note opened anywhere opens as its task page,
  // the check and title with the properties beside them. Off: it opens as a
  // plain note, as before.
  taskPages: true,
  // The board's habits row (0.24.0): folded to a count and dots, or open.
  boardHabitsOpen: false,
  // The next-event strip above the sidebar logo (0.5.0 put it in the
  // ribbon; 0.9.1 moved it out, see setupNextBadge). Desktop and mobile.
  showNextBadge: true,
  // Where a recurring task's card lands when its due date moves on to the
  // next occurrence: 'move' puts it on the new due day (keeping its half),
  // 'drop' sends it back to the tray. See syncCompletionPlan.
  recurringAdvance: 'move',
  // Routines (2026-09-04): blocks of steps at a time of day, one note each
  // under <planner folder>/Routines/. The defaults are what a NEW routine
  // starts with; each routine keeps its own times and weekdays in its note.
  routinesEnabled: true,
  routineDefaults: {
    morning: { start: '06:30', end: '07:30' },
    afternoon: { start: '13:00', end: '13:30' },
    evening: { start: '21:00', end: '21:45' },
  },
  routineWeekdaysDefault: ['mon', 'tue', 'wed', 'thu', 'fri'],
  // Subtasks (2026-09-04). ClickUp returns subtasks only when asked, and an
  // existing board must not flood on upgrade, so the ask is off by default.
  // subtaskChecklist draws the "n of m subtasks" row on a parent card.
  clickupIncludeSubtasks: false,
  subtaskChecklist: true,
  // Habits (2026-09-04; the My Life note since 0.21.0, its check-ins in it
  // since 1.9.0): read for the all-day block under each day and written for
  // the check-in row and the schedule. The My Life Habits folder is where
  // New habit puts one; up to 0.9.2
  // the setting was called habitsFolder and named the folder the planner
  // read, and it is carried over on load (migrateHabitSettings).
  habitsEnabled: true,
  habitsImportFolder: HABITS_FOLDERS_FALLBACK[0],
  habitStreaks: true,
  // Projects (1.3.0): "tasks from this Todoist project / ClickUp list land
  // here", one { source, id, name, project } per source project, `project`
  // the vault path of the project note (normalizeProjectSources). A new task
  // from a mapped source project arrives linked to that project.
  projectSources: /** @type {ProjectSource[]} */ ([]),
  // The Todoist projects and ClickUp lists a sync has seen, for the picker:
  // { todoist: { id: name }, clickup: { id: name } } (sourceProjectsSeenAfter).
  sourceProjectsSeen: /** @type {Record<string, Record<string, string>>} */ ({}),
  // Speedy blocks of your own (1.4.0), every day, beside the routines that
  // hold Speedies: { id, name, start: 'HH:MM', minutes } (normalizeSpeedyBlocks).
  speedyBlocks: /** @type {SpeedyBlock[]} */ ([]),
  // 1.10.0. ICOR plans by time (Weekly Goals and a day for each), so p1 to
  // p4 shows only when this is on; stored priorities and the sync are the
  // same either way.
  showPriorityLabels: false,
  // Which tasks are yours (taskOwnership): with this on, a task you created
  // and gave to someone else comes in too, waiting for them.
  includeDelegated: false,
  // The projects of your apps that hold a task of yours, offered in the
  // Projects sidebar under "From your apps".
  offerAppProjects: true,
  // Your Todoist user id, as Connect (or the first sync) answered: whose
  // tasks are yours.
  todoistUserId: '',
  // What the last syncs saw: { todoist: [{ id, name, url, myTaskCount }],
  // clickup: [...], asana: [...] } (appProjectsOf). api.appProjects reads it.
  appProjects: /** @type {Record<string, AppProject[]>} */ ({}),
};

export {
  HABITS_IMPORT_FOLDERS_OLD, HABITS_FOLDERS_FALLBACK, PROJECT_COLOUR_KEY, schemaTypeOf, typeIconOf, typeColourOf,
  projectsWhereText, HABIT_GOAL_FIELD_DEFAULT, habitGoalFieldOf, DEFAULT_SETTINGS,
};
