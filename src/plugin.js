/* ICOR Planner: The plugin. */
/** @typedef {import('./types/planner').Frontmatter} Frontmatter (also loads the shared types: the plugin's halves, JSON.parse) */
import * as IcorKit from './icor-kit/index.ts';
import { Plugin, Notice, TFile, TFolder, normalizePath, prepareFuzzySearch, closeOpenModals } from './obsidian.js';
import {
  BOARD_VIEW_TYPE, PLANNER_API_VERSION, TRAY_VIEW_TYPE, CONTEXT_VIEW, SIDE_TABS_KEY, CONTEXT_TAB_KEY, WEEK_VIEW_TYPE,
  DEFAULT_ENV_FILE_PATH, ROUTINE_TYPE, HABIT_TYPE, HABIT_LOG_TYPE, PROJECTS_VIEW_TYPE,
} from './constants.js';
import {
  trimmed, CONNECTORS, SOURCES, SYNCED_SOURCES, MANUAL_SOURCE, FETCHED_SOURCES, isSyncedSource, canPushToSource,
  canCompleteOnSource, sharedFieldsOf, sourceConfigured,
} from './sources/registry.js';
import {
  adoptEnvFilePath, secretStorageUsable, SecretVault, writeSecret, migrateSecretsSettled, withSecrets, adoptSettings,
  normalizeSecretsBackend, normalizeEnvFilePath, EnvFileStore, dataJsonStore, moveSecret, secretSlots,
} from './core/secrets.js';
import { projectsWhereText, habitGoalFieldOf } from './core/structure.js';
import {
  useConfigDir, habitsImportFolderOf, habitPathInside, plannerPaths, detectPlannerFolder, followHabitsImportFolder,
  gitignoreLineFor,
} from './core/planner-folder.js';
import {
  localDayStr, todayStr, msUntilNextDay, projectOpenFocusesAdd, plannerTabPick, mondayOf, addDays,
  setDisplayFormatSource, resolveDisplayFormats,
} from './util/dates.js';
import {
  titleFromBasename, safeBasename, manualTaskBasename, taskAliasesWithout, taskNamedByTitle, taskNamePlan,
  fmtDayLabelShown, clampPriorityRank,
} from './util/text.js';
import { threeWayMerge, keptNoteName, keptNoteText, forSource } from './sources/results.js';
import {
  OUTLOOK_REDIRECT_URI, OUTLOOK_PROTOCOL_ACTION, GRAPH_BASE, isGoneError, pkcePair, randomState, outlookTenant,
  outlookScopeString, authorizeUrl, parseAuthCallback, tokenExchange, deviceCodeStart, deviceCodePoll,
  saveOutlookTokens, clearOutlookTokens, graphRequest,
} from './sources/outlook.js';
import {
  icsEventsForWeek, enabledCalendarFeeds, ensureGraphCalendarFeed, calendarDefsFromByFeed, calendarFetchDefs,
} from './sources/ics.js';
import {
  groupDefsByFeed, adoptCacheDefs, buildCalendarCacheContent, parseCalendarCache,
} from './sources/calendar-cache.js';
import {
  routineTimedEntries, nextBadgeModel, nextStripMountPoint, PLANNER_RIBBON_ICON, PLANNER_RIBBON_LABEL,
} from './model/next-strip.js';
import {
  durationMinutesOf, normalizeLinkedNote, itemFromFile, collectItems, isDone, setLocalDone,
} from './model/items.js';
import { manualExternalId, manualItemFrontmatter, manualItemText } from './model/manual-items.js';
import {
  fmtDuration, parseQuickAdd, parseWhen, parseTaskLine, currentHalf, dayCapacityHoursOf, dayLoad, reconcileStaleIds,
  scopeAgrees, cardEditCaps,
} from './model/quick-add.js';
import {
  syncCompletionPlan, reopenDecision, syncWriteIsOwn, SYNC_WRITE_MAX_PATHS, appendOccurrence, pruneShadows,
} from './model/completion.js';
import {
  GONE_PROBE_MAX_PER_SYNC, goneProbeBatch, absenceVerdict, doneSweepBatch, canProbeGone, remapByMessageId,
  remapNotice, goneNotice,
} from './model/deleted.js';
import { buildItemIndex } from './model/subtasks.js';
import { PlannerIndex } from './model/vault-index.js';
import { parseLogTable, logRowFor, markerState } from './model/checklists.js';
import {
  ROUTINE_LOG_SENTINEL, normalizeWeekdays, routineTypeOf, normalizeHM, fmtMin, routineDefaultsOf, withTaskBody,
  stripFrontmatter, parseRoutineNote, routineOccurrences, routineLogAfterStep, routineLogSkipped, routineLogReset,
  validateRoutineInput, routineTemplate,
} from './model/routines.js';
import {
  HABIT_LOG_SENTINEL, HABIT_STATUSES, HABIT_MONTH_DAY_MAX, ISO_DAY_RE, apiDayOf, KEY_ELEMENT_TYPE, normalizeCadence,
  hasValue, monthDayOf, typeOf, isHabitFrontmatter, habitPlaceOk, isLegacyHabitFrontmatter, habitBasenameOk,
  basenameOf, linkedFileOf, habitFromFrontmatter, habitScheduleOf, streakOf, habitOccurrences, habitLogAfterCheck,
  habitNoteWithOldCheckins, checkinsHold, applyHabitCadence, validateHabitInput, habitFrontmatterOf, habitTemplate,
  TASK_RING_VAR, TASK_RING_TYPE, habitInstantInput, routineInstantInput, instantRemembered, goalChoicesOf,
  withoutHabitPointer, habitLogBlockOf, habitMovePatch, habitMoveSummaryText,
} from './model/habits.js';
import { WEEK_ISO_RE, isoWeekOf, isoWeekDays, weekFromNote, weekTemplate } from './model/weeks.js';
import { markInkPlugin } from './views/cards.js';
import { OutlookSignInModal } from './views/modals.js';
import { PLANNER_CHANGE_EVENT, plannerChangeOf, PlannerBoardView } from './views/board.js';
import { trayRevealDecision, trayRevealSpendsTurn, AGENDA_ICON, PlannerTrayView } from './views/agenda.js';
import { TASK_VIEW_TYPE, TaskDetailModal, PlannerTaskView } from './views/task-detail.js';
import {
  hasSpeedyLabel, kindOfParsed, kindAfterSync, tagsWithSpeedy, daySummary, normalizeSpeedyBlocks,
  speedyBlockFromText, speedyBlocksFor, speedyBlockMatch, speedyBuckets, speedyBatchTarget, halfOfBlock,
  tasksBaseText, apiNameOf, apiRoutineInput, SpeedyBlockSuggestModal, SpeedyBatchModal,
} from './views/today.js';
import {
  PROJECT_TYPE, GOAL_TYPE, PROJECT_SOURCE_KINDS, PROJECT_SOURCE_WORD, projectStatusesOf, projectStatusLabel,
  projectTaskSpec, normalizeProjectSources, withProjectSource,
  withoutProjectSource, projectSourceTarget, projectSourceLabel, sourceProjectsSeenAfter, todoistFetchProjects,
  sourceProjectChoicesOf, apiTaskOf, projectStatusWanted, apiProjectOf, inDraftProject, apiEventsOf,
} from './projects/projects.js';
import {
  WEEKLY_GOAL_LIMIT, weeklyGoalsIn, boardShownOn, highlightGoalOn, alignedType, apiWeeklyGoalOf, weeklyGoalRoomFor,
  legacyWeekOf, appProjectUrl, appProjectsAfter, appProjectsList, projectFromAppText, searchTaskMatches,
} from './projects/weekly-goals.js';
import {
  PROJECT_STATUS_PICK, PlannerProjectsView, projectsUndoNotice, ProjectSuggestModal, ChoiceSuggestModal,
  SourceProjectSuggestModal, ProjectQuickAddModal,
} from './projects/projects-view.js';
import { PAGE_TYPES, pageKindOf, tidyPlannerNoteText } from './views/routine-pages.js';
import { QuickAddModal, TextLineModal, DurationSuggestModal, PlanDayModal } from './views/quick-add-modals.js';
import { PlannerWeekView } from './views/week-view.js';
import { IcorPlannerSettingTab } from './settings.js';
import { registerCalendarLensCommands } from './calendar/calendar-lens.js';
import { focusMapApi, openFocusMap } from './interface/parts.js';
import { HighlightPickerModal } from './interface/draw.js';
import { agendaPlacement } from './context/daily-side.js';

/* ========================================================================== *
 * The plugin
 * ========================================================================== */

/* 2.0.4: the shapes the plugin holds, for the typed lint (JSDoc only; nothing here runs). */
/** @typedef {import('./core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('./model/items.js').PlannerItem} PlannerItem */
/** @typedef {import('./model/completion.js').BoardItem} BoardItem */
/** @typedef {import('./model/routines.js').Routine} Routine */
/** @typedef {import('./model/habits.js').Habit} Habit */
/** @typedef {import('./model/weeks.js').WeekModel} WeekModel */
/** @typedef {import('./sources/ics.js').CalendarDef} CalendarDef */
/** @typedef {import('./sources/ics.js').CalendarFeedStatus} CalendarFeedStatus */
/** @typedef {import('./sources/results.js').SourceItem} SourceItem */
/** @typedef {import('./sources/results.js').ConnectorResult} ConnectorResult */
/** @typedef {import('./model/vault-index.js').Project} Project */
/** @typedef {{ paths: string[], kinds: string[], day?: string }} PlannerChange What api.onChange listeners and icor-planner:changed hear. */
/** @typedef {(detail: PlannerChange) => void} ChangeListener */
/** @typedef {import('./core/secrets.js').SecretHolder} SecretHolder */
/** @typedef {import('obsidian').WorkspaceLeaf} WorkspaceLeaf */
/** @typedef {WorkspaceLeaf & { activeTime?: number }} LeafInternal A leaf with what Obsidian keeps on it unpublished: when it was last active. */
/**
 * @typedef {object} TabGroupInternal A sidebar's tab group as Obsidian keeps it (unpublished; each use is checked).
 * @property {WorkspaceLeaf[]} children
 * @property {number} [currentTab]
 * @property {(leaf: WorkspaceLeaf) => void} [removeChild]
 * @property {(index: number, leaf: WorkspaceLeaf) => void} [insertChild]
 * @property {(leaf: WorkspaceLeaf) => void} [selectTab]
 */
/** @typedef {import('obsidian').WorkspaceSplit & TabGroupInternal} TabGroup */
/** @typedef {import('./sources/outlook.js').OutlookError} OutlookError */
/**
 * @typedef {object} OutlookPending The one Outlook sign-in in flight: its PKCE verifier and state nonce, in memory only.
 * @property {string} state
 * @property {string} verifier
 * @property {string} clientId
 * @property {string} tenant
 * @property {string} scopes
 * @property {(() => void) | null} onDone
 */
/** @typedef {import('obsidian').TAbstractFile & { stat?: import('obsidian').FileStats }} FileWithStat A file or folder, with its stat when it is a file. */
/** @typedef {import('./sources/results.js').TwoWayField} TwoWayField */
/** @typedef {ReturnType<import('./model/vault-index.js').PlannerIndex['context']>} ApiContext The index's frozen context: every task with its linked note, the projects, the drafts. */
/**
 * @typedef {object} RoutineInput A routine to make: New routine's defaults, the API's spec (apiRoutineInput), checked by
 *   validateRoutineInput before anything is written.
 * @property {string} name
 * @property {string} [type] morning, afternoon or evening
 * @property {string} [start] HH:MM
 * @property {string} [end] HH:MM
 * @property {string[]} [weekdays]
 * @property {string[]} [steps]
 */
/** @typedef {import('obsidian').TFile} TFile */
/**
 * @typedef {import('obsidian').App & { internalPlugins?: { getPluginById?: (id: string) => { instance?: { options?: { folder?: string } } } | null } }} AppWithCorePlugins
 *   Obsidian's app with its core plugins, which obsidian.d.ts does not publish (each step is checked).
 */
/**
 * @typedef {object} ManualItemOptions Where and how a task made here lands (Add a task, the API, a lane's add row).
 * @property {string | null} [day]
 * @property {string | null} [half]
 * @property {number} [order]
 * @property {number} [priority]
 * @property {string} [due]
 * @property {number} [duration]
 * @property {string} [linkedNote]
 * @property {string} [kind]
 * @property {boolean} [weeklyGoal]
 */
/** @typedef {Record<string, import('./types/planner').FrontmatterValue>} ApiInput An object another plugin hands the API: plain values, each checked before it is read. */
/**
 * @typedef {object} ApiTaskPatch What api.setTask may change on a task (README, the Planner API); each field is
 *   checked before it is written, and a field left out is left alone.
 * @property {string | null} [kind] 'task' or 'speedy'
 * @property {string | null} [plannedDay] YYYY-MM-DD, or null to unplan
 * @property {string | null} [plannedHalf] 'am' or 'pm'
 * @property {string | null} [speedyBlock] a block's id, name or start, or null to take it out
 * @property {number | string | null} [durationMinutes]
 * @property {string | null} [due] YYYY-MM-DD or null
 * @property {string | null} [linkedNote]
 * @property {boolean} [done]
 * @property {string} [title]
 */
/** @typedef {string | { path?: string, id?: string } | null | undefined} ApiTaskKey A task as an API call names it: its path, its id, or an API task. */
/**
 * @typedef {object} SourceSyncStatus One task source's line after a sync (the tray and the settings read it).
 * @property {boolean} ok
 * @property {string | null} reason
 * @property {string | null} message
 * @property {string | null} hint
 * @property {string | null} docUrl
 * @property {string | null} warning
 * @property {boolean} complete
 * @property {number} count
 * @property {string} at
 */
/**
 * @typedef {object} CalendarStatus The calendar's line after a sync: all feeds together, and each feed's own.
 * @property {boolean} ok
 * @property {string | null} reason
 * @property {string | null} message
 * @property {string | null} warning
 * @property {Record<string, CalendarFeedStatus>} perFeed
 * @property {string} at
 */

/** Breaking changes, oldest first (ICOR kit 1.12.0, the update guard): each says what changes in plain words, names the
 *  files its migration touches (only those are backed up) and migrates only after the person's Continue. Empty: no
 *  release has broken anything yet. */
/** @type {IcorKit.BreakingChange[]} */
const BREAKING_CHANGES = [];

class IcorPlannerPlugin extends Plugin {
  async onload() {
    // 1.24.0: the update guard (ICOR kit 1.12.0), first: a breaking update tells what changes, backs up and waits for
    // an OK before it touches a note. While this.guard.waiting, keep the old behaviour.
    this.guard = IcorKit.updateGuard(this, { changes: BREAKING_CHANGES, views: [BOARD_VIEW_TYPE, WEEK_VIEW_TYPE, TRAY_VIEW_TYPE] });
    await this.guard.check();
    useConfigDir(this.app.vault.configDir);
    // The vault's structure through the ICOR kit, read again the moment
    // _System/schema.json changes, for as long as the Planner is loaded.
    this._kit = IcorKit.kitFor(this.app, this);
    // 1.25.0 (ICOR-83): the one index of tasks, projects and goals, kept current by Obsidian's events. Watched before
    // any other listener of this plugin, so whatever reacts to a change here reads the index after it heard of it.
    this.vaultIndex().watch(this);
    // The schema decides which notes are kinds of a project or a habit (a Weekly Goal's alignment): api.generation moves.
    this.register(this._kit.onChange(() => this.touchApi()));
    // 1.21.0 (ICOR-77): notes made at once, with no dialog first. The kit's
    // per-device list: a habit or project the Planner made plain and nobody
    // touched goes to the trash when its last tab closes, or at the next start.
    // 1.21.0 (5 Dec 2026: "tasks are not pink yet"): an open task's
    // circle wears the task type's colour from the schema (planner-item,
    // Output pink), as --icp-task-ring on each window's body; again when the
    // schema changes, and in every pop-out window.
    this.applyTaskRing();
    this.register(this._kit.onChange(() => this.applyTaskRing()));
    if (typeof this.app.workspace.onLayoutReady === 'function') this.app.workspace.onLayoutReady(() => this.applyTaskRing());
    this.registerEvent(this.app.workspace.on('window-open', (win) => this.applyTaskRing(win && win.doc)));
    this._fresh = IcorKit.freshNotes(this, {
      owner: this.manifest.id,
      onRenamed: (file, oldPath) => this.nameAfterRename(file, oldPath),
      onTrashed: (path) => this.emitModelChanged(path),
    });
    // The secret store, when this Obsidian has one (feature-detected; see
    // the secret vault section). Then the settings from disk through
    // adoptSettings: the calendar migration, the secret migration (each
    // secret data.json still holds moves into the store and its field is
    // blanked), the defaults. One write back when anything moved.
    // 0.12.0: the backend is the one data.json names. The env file is read
    // only while it is the selected one; the store is feature-detected once.
    this.secretStorage = secretStorageUsable(this.app && this.app.secretStorage) ? this.app.secretStorage : null;
    // data.json as it is on disk (Plugin.loadData answers `any`): every field is read through adoptSettings.
    const loaded = (await /** @type {() => Promise<import('./core/secrets.js').StoredSettings | null>} */ (this.loadData)()) || {};
    // 0.17.0: the old default path (in a 2.x folder, which vaults no longer
    // have) is adopted as the new one; the store reads the old file for as
    // long as the new one is missing.
    const backend = normalizeSecretsBackend(loaded.secretsBackend);
    const envPath = adoptEnvFilePath(loaded.envFilePath);
    this.envStore = this.envStoreFor(envPath);
    if (backend === 'env-file') await this.envStore.load();
    this.secrets = this.vaultFor(backend);
    const adopted = adoptSettings(loaded, this.secrets);
    /** @type {import('./core/structure.js').PlannerSettings} */
    this.settings = adopted.settings;
    this.settings.secretsBackend = backend;
    this.settings.envFilePath = envPath;
    const offerMove = backend === 'env-file' && this.envStore.onLegacy && this.settings.envMoveOffered !== true;
    if (offerMove) this.settings.envMoveOffered = true;
    if (adopted.changed || offerMove || loaded.secretsBackend !== backend || loaded.envFilePath !== envPath) await this.persistSettings();
    if (offerMove) this.offerEnvFileMove();
    // The display formats are resolved at every paint from the live
    // settings and the Templates plugin's options, never cached.
    setDisplayFormatSource(() => resolveDisplayFormats(this.settings, this.app));
    // Without a secret store the Outlook tokens live in these settings, and
    // a refresh token Microsoft rotated inside a sync must reach disk before
    // the app closes. The sink calls this after such a write; hidden from
    // JSON and from every copy.
    Object.defineProperty(this.settings, '_persist', { value: () => { void this.persistSettings(); }, enumerable: false, configurable: true });
    // _shadow: per-item last-synced baseline for the two-way fields. Lives in
    // data.json beside the settings; never shown in the settings UI.
    if (!this.settings._shadow || typeof this.settings._shadow !== 'object') this.settings._shadow = {};
    /** @type {Map<string, number>} path -> the push check's timer */
    this._pushTimers = new Map();
    // path -> the file mtime this plugin's own sync run left there. Read by
    // the push check so a sync write is never mistaken for a local edit; see
    // the self-write suppression block above syncWriteIsOwn.
    /** @type {Map<string, number>} */
    this._syncWrites = new Map();
    // `source:id` asked about during the current sync pass, so one absent
    // item costs one GET however many code paths look at it. Cleared at the
    // start of every sync (syncNow).
    /** @type {Set<string>} */
    this._goneProbed = new Set();
    /** @type {Routine[]} */
    this.routines = [];              // the parsed routine notes (refreshRoutines); render reads this
    /** @type {Map<string, { mtime: number, routine: Routine }>} */
    this._routineCache = new Map();  // path -> { mtime, routine }: zero body reads when nothing changed
    /** @type {Habit[]} */
    this.habits = [];                // the parsed habit notes (refreshHabits); render reads this
    /** @type {Map<string, { stamp: string | null, habit: Habit }>} */
    this._habitCache = new Map();    // path -> { mtime, habit }: same rule
    /** @type {CalendarDef[] | null} */
    this.calendarDefs = null;        // merged, deduplicated defs of every feed (mirrored to the cache note on healthy fetches)
    /** @type {Record<string, CalendarDef[]>} */
    this.calendarDefsByFeed = {};    // feed id -> that feed's defs; a failed feed keeps its last entry
    /** @type {Record<string, string>} */
    this.calendarFeedSyncedAt = {};  // feed id -> ISO time of its last LIVE fetch (per-feed updated_at in the cache)
    this.calendarStale = false;      // true while defs come from the vault cache, not a live fetch
    /** @type {CalendarStatus | null} */
    this.calendarStatus = null;      // last calendar ConnectorResult status
    /** @type {Record<string, SourceSyncStatus>} */
    this.syncStatus = {};            // source -> { ok, reason, message, count, at }
    this.syncing = false;
    /** @type {string | null} */
    this.lastSyncAt = null;
    // One auto-reveal of the tray per session (trayRevealDecision).
    this._trayAutoRevealed = false;

    this.registerView(BOARD_VIEW_TYPE, (leaf) => new PlannerBoardView(leaf, this));
    this.registerView(TRAY_VIEW_TYPE, (leaf) => new PlannerTrayView(leaf, this));
    this.registerView(WEEK_VIEW_TYPE, (leaf) => new PlannerWeekView(leaf, this));
    this.registerView(TASK_VIEW_TYPE, (leaf) => new PlannerTaskView(leaf, this));
    // 1.3.0: the projects, with their tasks (PlannerProjectsView).
    this.registerView(PROJECTS_VIEW_TYPE, (leaf) => new PlannerProjectsView(leaf, this));
    this.settings.projectSources = normalizeProjectSources(this.settings.projectSources);
    if (!this.settings.sourceProjectsSeen || typeof this.settings.sourceProjectsSeen !== 'object') this.settings.sourceProjectsSeen = {};
    // A task note opened anywhere opens as its task page (0.22.0), unless
    // it was asked for as a note ("Open as note") or the setting is off.
    /** @type {WeakSet<import('obsidian').WorkspaceLeaf>} */
    this._noteLeaves = new WeakSet();
    this.registerEvent(this.app.workspace.on('file-open', () => this.syncTaskPages()));
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.syncTaskPages()));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.syncTaskPages()));

    this.addCommand({ id: 'open-board', name: 'Open weekly planner', callback: () => this.openBoard() });
    // 1.23.6 (ICOR-79): the board from anywhere, with the keyboard on its card, and Esc back; like Context's
    // "go to (and back)" and "Agenda: go to". No default key.
    this.addCommand({ id: 'go-to-board', name: 'Go to the board (and back)', callback: () => { void this.goToBoard(); } });
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => this.boardBackOnLeafChange(leaf)));
    this.addCommand({ id: 'open-tray', name: 'Open the Agenda', callback: () => this.openTray(true) });
    this.addCommand({ id: 'open-week', name: 'Open this week', callback: () => this.openWeek(isoWeekOf(todayStr())) });
    // 1.14.0: one task, one name: old "(manual-…)" names and title aliases go.
    this.addCommand({ id: 'name-tasks-by-title', name: 'Name task notes by their titles', callback: () => { void this.nameTasksByTitle(); } });
    this.addCommand({ id: 'sync-now', name: 'Sync planner sources now', callback: () => this.syncNow(true) });
    this.addCommand({ id: 'add-manual-task', name: 'Add a task', callback: () => new QuickAddModal(this.app, this).open() });
    this.addCommand({ id: 'new-routine', name: 'New routine', callback: () => this.openNewRoutine() });
    this.addCommand({ id: 'new-habit', name: 'New habit', callback: () => this.openNewHabit() });
    // 1.3.0: the projects. Each is also a button: the board's Projects
    // switch, the project's own add field. None has a default hotkey.
    this.addCommand({ id: 'open-projects', name: 'Open projects', callback: () => this.openProjects() });
    this.addCommand({ id: 'open-project', name: 'Open project...', callback: () => this.pickProject((p) => this.openProjects(p.path), 'Open which project?') });
    this.addCommand({ id: 'add-project-task', name: 'Add a task to this project', callback: () => this.promptProjectTask() });
    // 1.16.0: the Projects view's keys as commands, and icor:nav-changed.
    this.registerProjectsCommands();
    // 1.4.0: Tasks and Speedies, the Today list, the shallow-work blocks.
    this.addCommand({ id: 'open-today-list', name: 'Open the Today list', callback: () => this.openBoardOn('today', todayStr()) });
    this.addCommand({ id: 'do-speedies', name: 'Do my Speedies', callback: () => this.openSpeedyBatch() });
    this.addCommand({ id: 'new-speedy-block', name: 'New Speedy block...', callback: () => this.promptSpeedyBlock() });
    // 1.1.0: the day planned from one view, by keyboard as by mouse. Every
    // button on the board has its command here; none has a default hotkey.
    this.addCommand({ id: 'open-today', name: 'Open today on the board', callback: () => this.openBoardOn('day', todayStr()) });
    registerCalendarLensCommands(this);
    // 1.10.0: the Highlight of the Day is the Weekly Goal planned on today.
    // Setting it picks one of the week's Weekly Goals and plans it today;
    // nothing is written to the week note any more. The id stays, so a
    // hotkey a member gave it keeps working.
    this.addCommand({ id: 'set-today-highlight', name: "Set today's Highlight", callback: () => this.promptHighlight(todayStr()) });
    this.addCommand({ id: 'tick-today-highlight', name: "Tick today's Highlight", callback: () => this.tickHighlight(todayStr()) });
    // 1.2.0: plan a task by keyboard. Each acts on the task note that is
    // open, or the card that has the keyboard focus on the board or in the
    // tray (commandTaskPath); none is offered without one.
    /** @type {(id: string, name: string, run: (path: string) => unknown, offered?: (path: string) => boolean) => import('obsidian').Command} */
    const taskCommand = (id, name, run, offered) => this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const path = this.commandTaskPath();
        if (!path || (offered && !offered(path))) return false;
        if (!checking) void run(path);
        return true;
      },
    });
    taskCommand('plan-task-today', 'Plan this task today', (path) => this.planOnAndSay(path, todayStr()));
    taskCommand('plan-task-tomorrow', 'Plan this task tomorrow', (path) => this.planOnAndSay(path, addDays(todayStr(), 1)));
    taskCommand('plan-task-on-day', 'Plan this task on a day...', (path) => new PlanDayModal(this.app, this, path).open());
    taskCommand('set-task-time', "Set this task's time (how long it takes)...", (path) => new DurationSuggestModal(this.app, this, path).open());
    taskCommand('unplan-task', 'Unplan this task', (path) => this.unplanAndSay(path), (path) => !!(this.itemAt(path) || {}).plannedDay);
    taskCommand('make-speedy', 'Make this task a Speedy', (path) => this.setItemKind(path, 'speedy'), (path) => (this.itemAt(path) || {}).kind !== 'speedy');
    taskCommand('make-task', 'Make this Speedy a Task', (path) => this.setItemKind(path, 'task'), (path) => (this.itemAt(path) || {}).kind === 'speedy');
    // 1.10.0: Weekly Goals, up to five a week, one per workday.
    taskCommand('mark-weekly-goal', 'Mark as Weekly Goal', (path) => this.setWeeklyGoal(path, true), (path) => !(this.itemAt(path) || {}).weeklyGoal);
    taskCommand('unmark-weekly-goal', 'No longer a Weekly Goal', (path) => this.setWeeklyGoal(path, false), (path) => !!(this.itemAt(path) || {}).weeklyGoal);
    // 1.12.0: G and L on a card, as commands (no default hotkeys).
    taskCommand('star-task', 'Make this task a Weekly Goal, or not', (path) => this.starTask(path));
    taskCommand('link-task', 'Link this task to a project or habit...', (path) => this.promptLink(path));
    /** @type {(id: string, name: string, run: (view: PlannerBoardView) => unknown, offered?: (view: PlannerBoardView) => boolean) => import('obsidian').Command} */
    const boardCommand = (id, name, run, offered) => this.addCommand({
      id, name,
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(PlannerBoardView);
        if (!view || (offered && !offered(view))) return false;
        if (!checking) void run(view);
        return true;
      },
    });
    boardCommand('show-week', 'Show the week', (v) => v.setMode('week'));
    boardCommand('show-day', 'Show the day', (v) => v.setMode('day'));
    boardCommand('show-previous', 'Show the previous week or day', (v) => v.step(-1));
    boardCommand('show-next', 'Show the next week or day', (v) => v.step(1));
    boardCommand('toggle-tray', 'Show or hide the Agenda', (v) => v.toggleTray());
    // 1.23.0 (flow qualification F14-02): "Where the week went" from anywhere, not only with the Planner in front: the
    // week the Planner in front shows, else the Planner tab used last, else this week; it opens ICOR Focus's map on it.
    this.addCommand({
      id: 'where-the-week-went', name: 'Where the week went (ICOR Focus)',
      checkCallback: (checking) => {
        if (!focusMapApi(this.app)) return false;
        if (!checking) {
          const from = this.weekShownLast() || mondayOf(todayStr());
          openFocusMap(this.app, { from, to: addDays(from, 6) });
        }
        return true;
      },
    });
    taskCommand('move-speedy', 'Move this Speedy to a block...', (path) => new SpeedyBlockSuggestModal(this.app, this, path, (this.itemAt(path) || {}).plannedDay || todayStr()).open(), (path) => (this.itemAt(path) || {}).kind === 'speedy');
    // The card a command acts on is the one focused last; a click anywhere
    // that is not a card, a menu or a dialog lets go of it.
    /** @type {{ path: string, el: HTMLElement | null, at: number } | null} */
    this._kbCard = null;
    this.registerDomEvent(document, 'pointerdown', (e) => {
      const t = /** @type {Element | null} */ (e.target);
      if (t && typeof t.closest === 'function' && t.closest('.iplan-card, .menu, .modal-container, .prompt')) return;
      this._kbCard = null;
    }, true);

    // The API other plugins call (1.1.0, version "1"). ICOR Objects makes a
    // task from a note's line with it; callers feature-detect addTask and
    // hide their task option when it is missing. Same note as Add a task.
    this.api = Object.freeze({
      version: PLANNER_API_VERSION,
      addTask: (/** @type {ApiInput | null | undefined} */ spec) => this.apiAddTask(spec),
      // 1.2.0: the line as Add a task reads it, for a caller's own dialog.
      parse: (/** @type {string} */ text) => parseTaskLine(text, { today: todayStr(), splitHour: this.splitHour() }),
      // 1.3.0 (the suite contract of 2 Dec 2026). today() and week() read the
      // week note, so they resolve; the rest answer at once.
      today: () => this.apiToday(),
      week: (/** @type {string | null | undefined} */ iso) => this.apiWeek(iso),
      projects: (/** @type {ApiInput | null | undefined} */ opts) => this.apiProjects(opts),
      projectTasks: (/** @type {string} */ path) => this.apiProjectTasks(path),
      events: (/** @type {unknown} */ days) => apiEventsOf(this.calendarDefs, todayStr(), days, this.splitHour()),
      setTask: (/** @type {string} */ path, /** @type {ApiTaskPatch | null | undefined} */ patch) => this.apiSetTask(path, patch),
      // 1.4.0 (the suite's independence audit): open a Planner view, make a
      // habit, read one habit's streak.
      open: (/** @type {string | ApiInput | null | undefined} */ view) => this.apiOpen(view),
      newHabit: (/** @type {ApiInput | null | undefined} */ input) => this.apiNewHabit(input),
      habit: (/** @type {string} */ path) => this.apiHabit(path),
      // 1.4.1: a routine from a caller (ICOR Canvases turns a process-map
      // step into one), the same note as New routine.
      addRoutine: (/** @type {ApiInput | null | undefined} */ spec) => this.apiAddRoutine(spec),
      // 1.6.0: a change event, so ICOR Canvases and ICOR Focus refresh when
      // a task, routine, habit or week note is created or changes:
      // onChange(cb) -> unsubscribe; cb({ paths, kinds }). The same detail
      // goes out as the workspace event "icor-planner:changed".
      onChange: (/** @type {unknown} */ cb) => this.apiOnChange(cb),
      // 1.6.1: the day's shallow-work blocks ({ id, name, start, minutes,
      // kind }), the ones setTask's speedyBlock takes.
      speedyBlocks: (/** @type {unknown} */ day) => this.speedyBlocksOn(typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : todayStr())
        .map((b) => ({ id: b.id, name: b.name, start: b.start, minutes: b.minutes, kind: b.kind })),
      // 1.10.0: the projects of the connected apps that hold a task of
      // mine (from the last sync), linking one to a project note or making
      // a Draft project from it; the Projects field's search; linking a task.
      appProjects: () => this.apiAppProjects(),
      linkAppProject: (/** @type {string} */ source, /** @type {string | number | null | undefined} */ id, /** @type {string} */ projectPath) => this.linkAppProject(source, id, projectPath),
      makeProjectFromApp: (/** @type {string} */ source, /** @type {string | number | null | undefined} */ id) => this.makeProjectFromApp(source, id),
      searchTasks: (/** @type {string} */ query, /** @type {ApiInput | null | undefined} */ opts) => this.searchTasks(query, opts),
      linkTask: (/** @type {string} */ path, /** @type {string} */ notePath) => this.linkTask(path, notePath),
      // 1.13.0 (version "1.1", for ICOR Objects 1.9.0): a task's kind, as the
      // card's toggle sets it (setTask's `kind` does the same); the day's
      // Speedy buckets ({ id, name, time, minutes, kind }); a task into one.
      setKind: (/** @type {ApiTaskKey} */ task, /** @type {string} */ kind) => this.apiSetKind(task, kind),
      speedyBuckets: (/** @type {unknown} */ date) => this.apiSpeedyBuckets(date),
      moveToBucket: (/** @type {ApiTaskKey} */ task, /** @type {string | null | undefined} */ bucket, /** @type {unknown} */ date) => this.apiMoveToBucket(task, bucket, date),
      // 1.17.0 (version "1.2"): one day as the daily page's side draws it:
      // the Highlight, Not done this morning, Morning and Afternoon (tasks,
      // events and routines in order, Speedies on their routine), Left over,
      // Due, the load and the Weekly Goals count.
      day: (/** @type {unknown} */ date) => this.apiDay(date),
      // 1.16.0: the Planner's place in ICOR Interface's App navigation (the
      // ICOR kit's nav contract): navItem() for the Planner row, navItem('projects')
      // for the Projects row: { meta, metaLabel, state, children, open(newTab) }.
      navItem: (/** @type {unknown} */ place) => this.apiNavItem(place),
      // 1.25.0 (version "1.3", ICOR-83): a number that moves whenever anything the API answers may have changed, so a
      // caller can keep what it asked for until it moves. Cheap: no read of the vault.
      generation: () => this.apiGeneration(),
      // 2.0.3 (version "1.4", for ICOR Focus's editable details): a task with what may be changed on it, and the
      // Planner's own picker for one field ('status', 'due', 'plan', 'link') beside an element (src/interface/edit-api.js).
      task: (/** @type {unknown} */ path) => this.apiTask(path),
      editTask: (/** @type {unknown} */ path, /** @type {unknown} */ field, /** @type {unknown} */ at) => this.apiEditTask(path, field, at),
    });
    // 1.17.0: the Planner's part of the daily page's side (ICOR-64).
    this.setupContext();

    this.addSettingTab(new IcorPlannerSettingTab(this.app, this));

    // The Microsoft sign-in comes back through obsidian://icor-for-life-planner/auth
    // (the redirect URI registered in the member's Entra app), on desktop
    // and mobile alike. Obsidian dispatches the whole pre-query string,
    // icor-for-life-planner/auth, as one action, so that is the one
    // registration; a bare manifest.id would never fire for this URI.
    this.registerObsidianProtocolHandler(OUTLOOK_PROTOCOL_ACTION, (params) => this.outlookAuthCallback(params));

    // Two ways into the board, and neither is the folder. Up to 0.9.1 a
    // capture-phase click listener on the planner folder's row opened the
    // board instead of unfolding the folder, so the one folder in the vault
    // that did not open like a folder was this one, and its notes could
    // only be reached by hand. That hook is gone: the planner folder
    // expands and collapses like every other folder. The board opens from
    // the ribbon on the left here and from the Open weekly planner command.
    // `calendar-days` rather than `layout-grid`: the board is a week, and
    // the days glyph says so, while the grid glyph reads as a canvas.
    // Registered once; Obsidian removes it on unload.
    this.addRibbonIcon(PLANNER_RIBBON_ICON, PLANNER_RIBBON_LABEL, () => this.openBoard());

    IcorKit.onKeyStoreChange(this.app, this, (ks) => this.adoptKeyStore(ks));
    this.app.workspace.onLayoutReady(() => {
      // 1.17.1: a tab of ours still asleep after a reload or an update says its name, not "icor-for-life-planner-…".
      /** @param {Record<string, unknown>} st @returns {IcorKit.SleepingName | null} */
      const taskName = (st) => {
        const file = st && typeof st.path === 'string' ? this.app.vault.getAbstractFileByPath(st.path) : null;
        const item = file instanceof TFile ? itemFromFile(this.app, file) : null;
        if (!(file instanceof TFile)) return st && typeof st.path === 'string' ? { title: titleFromBasename(st.path.replace(/^.*\//, '').replace(/\.md$/, '')), icon: PAGE_TYPES['planner-item'].icon } : null;
        return { title: item ? item.title : titleFromBasename(file.basename), icon: (/** @type {Record<string, { icon: string } | undefined>} */ (PAGE_TYPES)[/** @type {string} null reads as the key "null": no page type */ (item && item.kind)] || PAGE_TYPES['planner-item']).icon };
      };
      IcorKit.nameSleepingTabs(this.app, {
        [BOARD_VIEW_TYPE]: { title: 'Planner', icon: 'calendar-range' },
        [PROJECTS_VIEW_TYPE]: { title: 'Planner', icon: 'calendar-range' },
        [WEEK_VIEW_TYPE]: { title: 'Planner week', icon: 'list-checks' },
        [TRAY_VIEW_TYPE]: { title: 'Agenda', icon: AGENDA_ICON },
        [TASK_VIEW_TYPE]: taskName,
      });
      // A renamed folder is found before anything reads or writes a path,
      // and a 2.x default follows a vault that has moved to the 3.0 folders.
      void this.adoptPlannerFolder();
      void this.adoptHabitsImportFolder();
      void this.ensureGitignore();
      // 1.12.4: the tray's tab in the sidebar stays pinned there.
      // 1.19.0: the Agenda, pinned and first in the right sidebar's tab row.
      for (const l of this.app.workspace.getLeavesOfType(TRAY_VIEW_TYPE)) {
        if (l.getRoot && l.getRoot() === this.app.workspace.rightSplit) void this.pinTray(l);
      }
      // 1.23.0 (flow qualification F04-01): the Agenda and Context in the right sidebar out of the box, once per vault,
      // after the ICOR kit has placed (or not) its Context tab.
      this.registerInterval(window.setTimeout(() => { void this.ensureSideTabs(); }, 1200));
      // 1.8.0: where keys are kept is one suite setting; follow it.
      void IcorKit.readKeyStore(this.app, { where: normalizeSecretsBackend(this.settings.secretsBackend), envFile: this.settings.envFilePath })
        .then((ks) => this.adoptKeyStore(ks));
      // Instant calendar: rehydrate the last healthy fetch from the vault
      // cache (rendered pale + pulsing) before the live fetch replaces it.
      void this.loadCalendarCache();
      // The routine and habit notes are read for their body, so they are
      // parsed once here and re-read only when one changes (the hook below).
      // 1.9.0: an old check-in log under <planner>/Habits is merged into its
      // habit note once, here (moveHabitLogs).
      void Promise.all([this.refreshRoutines(), this.refreshHabits()]).then(() => this.emitModelChanged())
        // The Agenda and Context have their data: skeleton out, rows in.
        .then(() => { this._sideReady = true; this.refreshDailySide(); })
        .then(() => this.moveHabitLogs())
        .then(() => this.tidyPlannerNotes())
        .then(() => this.ensureTasksBase());
      this.setupNextBadge();
      // 1.6.4 (R3-26): roll over at midnight, and when the window wakes.
      this.watchDay();
      // First sync shortly after startup (never blocking plugin load), then on
      // the configured cadence.
      if (this.anySourceConfigured()) {
        window.setTimeout(() => { void this.syncNow(false); }, 4000);
      }
      this.scheduleSync();
    });

    // Live re-render when anything under the planner folder changes (sync
    // writes, user edits, or the AI team moving an item by editing
    // frontmatter). The boundary is read at event time (this.paths()).
    /** @param {import('obsidian').TAbstractFile | null | undefined} file */
    const inside = (file) => !!(file && this.paths().isInside(file.path));
    // The habit notes live under the folder since 0.10.0, so the one boundary
    // covers them. A habit note is never a planner item, so the push check
    // that fires for any note in the folder finds nothing to push for it.
    /** @param {import('obsidian').TAbstractFile | null | undefined} file */
    const watched = (file) => inside(file);
    // A change under Routines/ or Habits/ re-reads that cache BEFORE the
    // views re-render, because steps and logs live in the note body, which
    // the metadata cache does not carry.
    /** @param {string} path @returns {Promise<unknown>} */
    const settle = (path) => {
      if (this.paths().isRoutine(path)) return this.refreshRoutines();
      if (this.paths().isHabit(path)) return this.refreshHabits();
      return Promise.resolve();
    };
    /** @param {import('obsidian').TAbstractFile} file */
    const notify = (file) => { if (watched(file)) void settle(file.path).then(() => this.emitModelChanged(file.path)); };
    // A habit is a My Life note (0.21.0), outside the planner folder: a
    // change to one, or to a note that was one, re-reads the habits.
    /** @param {string} path */
    const wasHabit = (path) => (this.habits || []).some((h) => h.path === path);
    /** @param {import('obsidian').TAbstractFile | null | undefined} file @returns {boolean} */
    const habitNote = (file) => !!file && !inside(file) && file.extension === 'md'
      && (wasHabit(file.path) || isHabitFrontmatter((this.app.metadataCache.getFileCache(file) || {}).frontmatter));
    /** @param {import('obsidian').TAbstractFile} file @param {string} [oldPath] */
    const notifyHabit = (file, oldPath) => {
      if (habitNote(file) || (oldPath && wasHabit(oldPath))) {
        void this.refreshHabits().then(() => {
          if (file && file.path) this.emitModelChanged(file.path, 'habit');
          if (oldPath && oldPath !== (file && file.path)) this.emitModelChanged(oldPath, 'habit');
        });
      }
    };
    this.registerEvent(this.app.metadataCache.on('changed', (file) => {
      notify(file);
      notifyHabit(file);
      // A routine and a week note are never planner items, so there is
      // nothing to push for either. Neither is this plugin's own sync write:
      // the event cannot say who wrote the file, so the sync says so itself.
      if (inside(file) && !this.paths().isRoutine(file.path) && !this.paths().isWeek(file.path)
        && !this.isSyncWrite(file.path)) {
        this.schedulePushCheck(file.path);
      }
    }));
    this.registerEvent(this.app.vault.on('delete', (file) => { notify(file); if (file && wasHabit(file.path)) notifyHabit(file, file.path); }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
      // 1.21.0: a habit or routine renamed from its temporary name takes the
      // new title as its `name` (fresh ones through the kit's onRenamed).
      void this.nameAfterRename(file, oldPath);
      notifyHabit(file, oldPath);
      if (watched(file) || this.paths().isInside(oldPath)) {
        void Promise.all([settle(file.path), settle(oldPath)]).then(() => {
          this.emitModelChanged(file.path);
          this.emitModelChanged(oldPath, this.changeKindOf(oldPath) || this.changeKindOf(file.path));
        });
      }
    }));
  }

  // Every path, derived from the setting at call time.
  paths() { return plannerPaths(this.settings); }

  // The settings with the secrets filled in, for anything that needs a
  // credential: the connectors, the fetchers, the probe, the configured
  // checks. A fresh shallow copy each call; never saved.
  withSecrets() { return withSecrets(this.settings, this.secrets); }

  // The one write of the settings to disk. Belt and braces: a secret that
  // reached the in-memory object by any path (a hand edit, a data.json
  // synced in from a machine without a store, a keystroke in the tab) is
  // moved out first, so data.json never carries one the backend holds. In
  // env-file mode the move waits for the file: a field is blanked only
  // once its line is on disk, and a value whose write failed is saved back
  // into data.json rather than lost (Vex P-1, 2026-09-08).
  async persistSettings() {
    await migrateSecretsSettled(this.settings, this.secrets);
    await this.saveData(this.settings);
    await this.secrets.settle();
  }

  /* ---- the secrets backend (0.12.0) ---- */
  /** @param {string} path */
  envStoreFor(path) { return new EnvFileStore(this.app && this.app.vault ? this.app.vault.adapter : null, path); }
  // The vault for one backend and nothing else: no fallback.
  /** @param {unknown} backend */
  vaultFor(backend) {
    return normalizeSecretsBackend(backend) === 'env-file' ? new SecretVault(null, this.envStore) : new SecretVault(this.secretStorage);
  }
  // Every place a secret can be, by backend name, for the settings tab's
  // status rows and the moves. data.json is a source only (never selected).
  /** @returns {Record<string, SecretHolder | null | undefined>} */
  secretHolders() {
    return { 'secret-storage': this.secretStorage, 'env-file': this.envStore, 'data-json': dataJsonStore(this.settings) };
  }
  // Choosing a backend moves nothing: the tab offers a Move per key.
  /** @param {unknown} backend */
  async setSecretsBackend(backend) {
    const b = normalizeSecretsBackend(backend);
    this.settings.secretsBackend = b;
    if (b === 'env-file') await this.envStore.load();
    this.secrets = this.vaultFor(b);
    await this.saveSettings();
    if (b === 'env-file') await this.ensureGitignore();
  }
  /** @param {string} path */
  async setEnvFilePath(path) {
    const n = normalizeEnvFilePath(path);
    if (!n.ok) return false;
    this.settings.envFilePath = adoptEnvFilePath(n.path);
    await this.envStore.settle();
    this.envStore = this.envStoreFor(this.settings.envFilePath);
    if (this.secrets.mode === 'env-file') {
      await this.envStore.load();
      this.secrets = this.vaultFor('env-file');
    }
    await this.saveSettings();
    if (this.secrets.mode === 'env-file') await this.ensureGitignore();
    return true;
  }
  /* ---- the env file's move out of the 2.x folder (0.17.0) ----
   * Asked once at load (offerEnvFileMove), and always on offer in the
   * settings tab while the old file is the one in use. Every sentence names
   * paths only, never a line of the file. */
  offerEnvFileMove() {
    const text = `Planner: your keys are still read from the keys file of ICOR for Life 2.x. Their new place is ${DEFAULT_ENV_FILE_PATH}.`;
    if (typeof createFragment !== 'function') { new Notice(`${text} Planner's settings have a button to copy them there.`, 30000); return; }
    const frag = createFragment((f) => {
      f.createDiv({ text });
      const b = f.createEl('button', { text: 'Copy them there' });
      b.addEventListener('click', () => { void this.moveEnvFileFromLegacy(); });
    });
    new Notice(frag, 30000);
  }
  // Copy the old file to the default place and read it from there. The old
  // file stays; the Notice says where, and the settings tab can trash it.
  async moveEnvFileFromLegacy() {
    const store = this.envStore;
    const r = await store.adoptLegacy();
    if (r === 'moved') new Notice(`Planner: copied your keys file to ${store.path} and reads it from there now. The old file from ICOR for Life 2.x is still there; Planner's settings can put it in the trash once nothing else reads it.`, 15000);
    else if (r === 'already') new Notice(`Planner: ${store.path} is already there and is the file in use.`);
    else if (r === 'none') new Notice('Planner: there is no old keys file to copy.');
    else new Notice(`Planner: the keys file could not be copied to ${store.path}. See the Env file line in Planner's settings.`, 12000);
    return r;
  }
  async trashLegacyEnvFile() {
    const store = this.envStore;
    const gone = await store.trashLegacy();
    new Notice(gone ? 'Planner: moved the old keys file of ICOR for Life 2.x to the trash.' : 'Planner: the old keys file of ICOR for Life 2.x was not moved to the trash.');
    return gone;
  }
  // Move the keys of the given slots from one backend into the selected
  // one. Returns how many keys moved; the values never appear anywhere.
  /** @param {string} from @param {import('./core/secrets.js').SecretSlot[]} slots */
  async moveSecretsFrom(from, slots) {
    const holders = this.secretHolders();
    const to = this.secrets.backend;
    if (to === 'data-json' || !holders[to] || !holders[from] || from === to) return 0;
    let n = 0;
    for (const slot of slots || []) {
      for (const id of slot.ids || [slot.id]) {
        if (await moveSecret(id, holders[from], holders[to])) n += 1;
      }
    }
    if (n) this.settings.secretsInStore = true;
    await this.saveSettings();
    return n;
  }

  /* ---- where keys are kept: the one suite setting (1.8.0) ----
   * Every ICOR plugin follows one choice (the kit's suite file,
   * .icor-for-life/suite.json): Obsidian's keychain or the env file. When it
   * changes (here, in another plugin's settings, or found at start) the
   * Planner switches to it and moves its own keys there, so nothing it
   * needs is left behind. Serialised, and a second call for the same choice
   * does nothing. Resolves to how many keys moved. */
  /** @param {IcorKit.KeyStore | null} ks @returns {Promise<number>} */
  adoptKeyStore(ks) {
    const run = () => this._adoptKeyStore(ks).catch((e) => { console.error('Planner: could not follow where keys are kept', e); return 0; });
    /** @type {Promise<number> | undefined} */
    this._keyStoreChain = (this._keyStoreChain || Promise.resolve()).then(run, run);
    return this._keyStoreChain;
  }
  /** @param {IcorKit.KeyStore | null} ks @returns {Promise<number>} */
  async _adoptKeyStore(ks) {
    if (!ks || (ks.where !== 'secret-storage' && ks.where !== 'env-file')) return 0;
    const where = normalizeSecretsBackend(ks.where);
    const from = this.secrets.backend;
    let changed = false;
    if (where === 'env-file' && trimmed(ks.envFile) && adoptEnvFilePath(trimmed(ks.envFile)) !== this.settings.envFilePath) {
      // From one env file to another: the new file is read from now on
      // (the member chose a file that holds the keys; nothing is copied).
      await this.setEnvFilePath(ks.envFile);
      if (from === 'env-file') return 0;
      changed = true;
    }
    if (where !== normalizeSecretsBackend(this.settings.secretsBackend)) {
      await this.setSecretsBackend(where);
      changed = true;
    }
    if (!changed || from === this.secrets.backend) return 0;
    return this.moveSecretsFrom(from, secretSlots(this.settings));
  }

  // Boot: if the configured folder is missing but exactly one top-level
  // folder is called "... planner", use it. Several: say so once and leave
  // the setting alone. The vault is never guessed at.
  async adoptPlannerFolder() {
    try {
      const root = this.app.vault.getRoot();
      const names = (root && root.children ? root.children : []).filter((c) => c instanceof TFolder).map((c) => c.name);
      const d = detectPlannerFolder(names, this.paths().root);
      if (d.action === 'adopt') {
        this.settings.plannerFolder = d.folder;
        await this.persistSettings();
        new Notice(`Planner: using the folder "${d.folder}".`);
      } else if (d.action === 'ask') {
        new Notice(`Planner: several folders look like the planner (${d.candidates.join(', ')}). Pick one under Settings, ICOR Planner, Planner folder.`, 12000);
      } else if (d.action === 'default') {
        this.settings.plannerFolder = d.folder;
      }
    } catch { /* detection is a convenience; ensureFolders covers the rest */ }
  }

  // Boot: the My Life Habits folder follows a vault that has moved to the
  // ICOR for Life 3.0 folders (followHabitsImportFolder).
  async adoptHabitsImportFolder() {
    try {
      const has = (/** @type {string} */ p) => this.app.vault.getAbstractFileByPath(p) instanceof TFolder;
      await this.vaultSchema();
      const f = followHabitsImportFolder(this.settings.habitsImportFolder, has, this.schemaFolderOf('habit'));
      if (f.folder === this.settings.habitsImportFolder) return;
      this.settings.habitsImportFolder = f.folder;
      if (f.save) await this.persistSettings();
    } catch { /* a convenience; the setting is still there to change */ }
  }

  // Nothing this plugin scheduled may run after it is gone: a pending push
  // check would write to a SOURCE from an unloaded plugin, and a pending
  // shadow save would write settings the next load has already replaced.
  onunload() {
    closeOpenModals();
    this.applyTaskRing(null, true);
    setDisplayFormatSource(null);
    if (this._midnightTimer) { window.clearTimeout(this._midnightTimer); this._midnightTimer = null; }
    // 1.6.0: no change event after unload; the listeners are let go.
    if (this._emitTimer) { window.clearTimeout(this._emitTimer); this._emitTimer = null; }
    if (this._changeListeners) this._changeListeners.clear();
    this.removeNextBadge();
    if (this._cacheWriteTimer) { window.clearTimeout(this._cacheWriteTimer); this._cacheWriteTimer = null; }
    if (this._pushTimers) {
      for (const t of this._pushTimers.values()) window.clearTimeout(t);
      this._pushTimers.clear();
    }
    // The 1.5 s debounce must not cost a quit its shadow state: the timer
    // goes and the save it was waiting to make happens now. Best effort by
    // definition (unload is synchronous, the write is not), which is still
    // strictly more than dropping it.
    if (this._shadowSaveTimer) {
      window.clearTimeout(this._shadowSaveTimer);
      this._shadowSaveTimer = null;
      try { void this.persistSettings(); } catch { /* the vault is going away either way */ }
    }
  }

  // Any source with a connector, calendar included. Manual is excluded on
  // purpose: it needs no fetch, so it must never make the scheduler start one.
  anySourceConfigured() {
    const resolved = this.withSecrets();
    return FETCHED_SOURCES.some((k) => sourceConfigured(resolved, k));
  }

  async saveSettings() {
    await this.persistSettings();
    this.scheduleSync();
    this.emitModelChanged();
  }

  scheduleSync() {
    if (this._syncTimer) { window.clearInterval(this._syncTimer); this._syncTimer = null; }
    const minutes = Math.max(2, Number(this.settings.syncMinutes) || 10);
    /** @type {number | null} */
    this._syncTimer = window.setInterval(() => {
      if (this.anySourceConfigured()) void this.syncNow(false);
    }, minutes * 60000);
    this.registerInterval(this._syncTimer);
  }

  /* ---- the day turns (1.6.4, R3-26) ------------------------------------- */
  // Obsidian left open past midnight showed yesterday until something
  // repainted. Three watchers: a timer set for just after the next local
  // midnight, a check every minute (a sleeping laptop misses timers), and
  // the window waking (focus, a tab shown again). Each asks checkDayChange.
  watchDay() {
    /** @type {string | undefined} the local day the views were drawn on */
    this._dayNow = todayStr();
    const check = () => { this.checkDayChange(); };
    this.registerInterval(window.setInterval(check, 60000));
    this.registerDomEvent(window, 'focus', check);
    this.registerDomEvent(document, 'visibilitychange', () => { if (!document.hidden) check(); });
    this.armMidnight();
  }
  armMidnight() {
    if (this._midnightTimer) window.clearTimeout(this._midnightTimer);
    /** @type {number | null} */
    this._midnightTimer = window.setTimeout(() => {
      this._midnightTimer = null;
      this.checkDayChange();
      this.armMidnight();
    }, msUntilNextDay(new Date()));
  }

  // When the local day is not the one the views were drawn on: every view
  // moves to the new today (boardStateAfterRollover), Do my Speedies too,
  // the Next strip is read again, and the other plugins hear
  // { paths: [], kinds: ["day"], day }. `now` is for a test's clock.
  /** @param {string} [now] */
  checkDayChange(now) {
    const next = typeof now === 'string' && ISO_DAY_RE.test(now) ? now : todayStr();
    if (!this._dayNow) { this._dayNow = next; return false; }
    const prev = this._dayNow;
    if (next === prev) return false;
    this._dayNow = next;
    this.touchApi();
    const ws = this.app.workspace;
    ws.getLeavesOfType(BOARD_VIEW_TYPE).forEach((l) => { if (l.view instanceof PlannerBoardView) l.view.rollDay(prev, next); });
    ws.getLeavesOfType(TRAY_VIEW_TYPE).forEach((l) => { if (l.view instanceof PlannerTrayView) l.view.render(); });
    ws.getLeavesOfType(WEEK_VIEW_TYPE).forEach((l) => {
      if (!(l.view instanceof PlannerWeekView)) return;
      if (l.view.week === isoWeekOf(prev)) l.view.week = isoWeekOf(next);
      void l.view.refresh();
    });
    ws.getLeavesOfType(PROJECTS_VIEW_TYPE).forEach((l) => { if (l.view instanceof PlannerProjectsView) l.view.scheduleRender(); });
    if (this._batchModal && this._batchModal.day === prev) { this._batchModal.day = next; this._batchModal.render(); }
    for (const page of /** @type {import('./util/dates.js').DatedPageHost} */ (this)._datedPages || []) { try { page.rollDay(prev, next); } catch (e) { void e; } }
    this.updateNextBadge();
    const detail = { paths: [], kinds: ['day'], day: next };
    for (const cb of [...this.changeListeners()]) {
      try { cb(detail); } catch (e) { console.error('ICOR Planner: an onChange listener failed', e); }
    }
    try { this.app.workspace.trigger(PLANNER_CHANGE_EVENT, detail); } catch (e) { void e; }
    return true;
  }

  // Debounced fan-out to both views. `path` (1.6.0) is the note that
  // changed, `kind` its kind when the path alone cannot say (a habit note in
  // My Life); a call with a path also tells the other plugins (onChange).
  /** @param {string} [path] @param {string | null} [kind] */
  emitModelChanged(path, kind) {
    // 1.25.0: api.generation() moves at once, before the views and the listeners hear of it.
    this.touchApi();
    if (typeof path === 'string' && path) {
      if (!this._changedPaths) this._changedPaths = /** @type {Map<string, string | null>} */ (new Map());
      if (kind || !this._changedPaths.has(path)) this._changedPaths.set(path, kind || null);
    }
    if (this._emitTimer) window.clearTimeout(this._emitTimer);
    /** @type {number | null} */
    this._emitTimer = window.setTimeout(() => {
      const changed = this._changedPaths;
      this._changedPaths = null;
      this.app.workspace.getLeavesOfType(BOARD_VIEW_TYPE).forEach((l) => {
        if (l.view instanceof PlannerBoardView) l.view.render();
      });
      this.app.workspace.getLeavesOfType(TRAY_VIEW_TYPE).forEach((l) => {
        if (l.view instanceof PlannerTrayView) l.view.render();
      });
      // The week tab re-READS rather than re-renders: its model is the note's
      // body, which nothing else in this process is holding.
      this.app.workspace.getLeavesOfType(WEEK_VIEW_TYPE).forEach((l) => {
        if (l.view instanceof PlannerWeekView) void l.view.refresh();
      });
      this.app.workspace.getLeavesOfType(PROJECTS_VIEW_TYPE).forEach((l) => {
        if (l.view instanceof PlannerProjectsView) l.view.scheduleRender();
      });
      this.updateNextBadge();
      // 1.19.0: the Agenda drew above; Context's Planner parts draw again too.
      /** @type {Map<string, ReturnType<IcorPlannerPlugin['sideModelFor']>> | null} the side's day models, per draw and minute */
      this._sideModels = null;
      this.refreshContextParts();
      if (changed && changed.size) this.fireChange([...changed.keys()], (p) => changed.get(p) || this.changeKindOf(p));
    }, 250);
  }

  // The kind of Planner note a path is, for a change event: a task (a note
  // in the planner folder outside Routines, Habits and Weeks), a routine,
  // a habit (its note, where its check-ins are; an old log not merged yet),
  // a week note; null for anything else.
  /** @param {string} path @returns {string | null} */
  changeKindOf(path) {
    const pp = this.paths();
    if (pp.isRoutine(path)) return 'routine';
    if (pp.isHabit(path)) return 'habit';
    if (pp.isWeek(path)) return 'week';
    if (pp.isInside(path) && /\.md$/i.test(path)) return 'task';
    if ((this.habits || []).some((h) => h.path === path)) return 'habit';
    return null;
  }

  // 1.6.0: tell the other plugins (ICOR Canvases, ICOR Focus) that tasks,
  // routines, habits or week notes changed: every api.onChange listener,
  // then the workspace event icor-planner:changed, with the same detail.
  // Fired after the views have re-read, once the metadata cache has the
  // change, so a listener that calls api.projectTasks() sees it. One
  // listener that throws never stops the others.
  /** @param {string[]} paths @param {(path: string) => string | null} kindOf @returns {PlannerChange | null} */
  fireChange(paths, kindOf) {
    const detail = plannerChangeOf(paths, kindOf);
    if (!detail.paths.length || !detail.kinds.length) return null;
    for (const cb of [...this.changeListeners()]) {
      try { cb(detail); } catch (e) { console.error('ICOR Planner: an onChange listener failed', e); }
    }
    try { this.app.workspace.trigger(PLANNER_CHANGE_EVENT, detail); } catch (e) { void e; }
    return detail;
  }

  /** @returns {Set<ChangeListener>} */
  changeListeners() {
    if (!this._changeListeners) this._changeListeners = /** @type {Set<ChangeListener>} */ (new Set());
    return this._changeListeners;
  }

  // api.onChange(cb): cb(detail) after each change; returns the function
  // that stops it. A caller unsubscribes in its own onunload.
  /** @param {unknown} cb */
  apiOnChange(cb) {
    if (typeof cb !== 'function') throw new Error('ICOR Planner: onChange needs a function.');
    const set = this.changeListeners();
    set.add(cb);
    return () => { set.delete(cb); };
  }

  /* ---- gitignore guard: token store never reaches the scaffold repo ------ */
  async ensureGitignore() {
    try {
      const adapter = this.app.vault.adapter;
      const gi = '.gitignore';
      let text = '';
      try { text = await adapter.read(gi); } catch { text = ''; }
      const line = gitignoreLineFor(this.manifest);
      const wanted = line ? [line] : [];
      // The env file too, while it is the backend in use (0.17.0, the way
      // ICOR Connect has always guarded it): the file in use,
      // and the configured one it will be once moved.
      if (this.settings && this.settings.secretsBackend === 'env-file' && this.envStore) {
        for (const p of [this.envStore.path, this.envStore.active]) if (p && !wanted.includes(p)) wanted.push(p);
      }
      const missing = wanted.filter((line) => !text.split('\n').some((l) => l.trim() === line));
      if (missing.length) {
        const block = `\n# ICOR Planner is its own git repository (and its data.json, like the env file, can hold API keys)\n${missing.join('\n')}\n`;
        await adapter.write(gi, (text.endsWith('\n') || !text ? text : text + '\n') + block);
      }
    } catch { /* never block load on this */ }
  }

  /* ---- calendar event cache (v0.5.0) ------------------------------------- */

  // Rehydrate the last healthy fetch from the cache note. Only fills the
  // gap before the first live fetch; a malformed cache is silently ignored
  // (the next healthy fetch rebuilds it).
  async loadCalendarCache() {
    if (this.calendarDefs) return;
    try {
      const file = this.app.vault.getAbstractFileByPath(normalizePath(this.paths().cache));
      if (!(file instanceof TFile)) return;
      const text = await this.app.vault.cachedRead(file);
      const parsed = parseCalendarCache(text);
      if (!parsed) return;
      // The cache meets today's settings: names and colours from the feeds,
      // a feed that is gone or off drops out, a v1 array joins the first feed.
      const feeds = enabledCalendarFeeds(this.withSecrets());
      const defs = adoptCacheDefs(parsed.defs, feeds);
      if (defs.length && !this.calendarDefs) {
        for (const g of groupDefsByFeed(defs)) if (g.id) this.calendarDefsByFeed[g.id] = g.defs;
        for (const f of parsed.feeds) if (f.id && f.updatedAt && this.calendarDefsByFeed[f.id]) this.calendarFeedSyncedAt[f.id] = f.updatedAt;
        this.calendarDefs = calendarDefsFromByFeed(this.calendarDefsByFeed, feeds.map((f) => f.id)).defs;
        this.touchApi();
        this.calendarStale = true; // pale + pulsing until a healthy fetch lands
        this.emitModelChanged();
      }
    } catch { /* unreadable cache: the fetch path covers it */ }
  }

  // The board's defs from the per-feed map and the CURRENT settings: what
  // the settings tab calls when a feed is switched off or removed, so the
  // board follows at once instead of at the next sync. A feed no longer
  // enabled drops out; the rest keep their order and their dedupe.
  recomputeCalendarDefs() {
    const ids = enabledCalendarFeeds(this.withSecrets()).map((f) => f.id);
    for (const id of Object.keys(this.calendarDefsByFeed)) {
      if (!ids.includes(id)) delete this.calendarDefsByFeed[id];
    }
    if (!ids.length) { this.calendarDefs = null; }
    else if (this.calendarDefs) this.calendarDefs = calendarDefsFromByFeed(this.calendarDefsByFeed, ids).defs;
    this.touchApi();
    this.emitModelChanged();
  }

  // Debounced so a manual sync right after the scheduled one writes once.
  scheduleCalendarCacheWrite() {
    if (this._cacheWriteTimer) window.clearTimeout(this._cacheWriteTimer);
    /** @type {number | null} */
    this._cacheWriteTimer = window.setTimeout(() => {
      this._cacheWriteTimer = null;
      void this.writeCalendarCache();
    }, 2000);
  }

  async writeCalendarCache() {
    try {
      if (!this.calendarDefs || this.calendarStale) return; // only persist live fetches
      await this.ensureFolders();
      const content = buildCalendarCacheContent(this.calendarDefs, new Date(), this.paths().root, this.calendarFeedSyncedAt);
      const path = normalizePath(this.paths().cache);
      const existing = this.app.vault.getAbstractFileByPath(path);
      if (existing instanceof TFile) await this.app.vault.process(existing, () => content);
      else await this.app.vault.create(path, content);
    } catch { /* the cache is a convenience - never fail a sync on it */ }
  }

  /* ---- next-event strip (0.5.0 ribbon badge, 0.9.1 strip) --------------- */

  // Expanded events for the strip: this ISO week plus the next, so a
  // running event that began before midnight is still seen.
  badgeEvents() {
    if (!this.calendarDefs) return [];
    const w0 = mondayOf(todayStr());
    const split = this.splitHour();
    return icsEventsForWeek(this.calendarDefs, w0, split)
      .concat(icsEventsForWeek(this.calendarDefs, addDays(w0, 7), split));
  }

  // Build the strip once and mount it where nextStripMountPoint says. The
  // 0.5.0 badge hung off the ribbon's action stack, which the theme hides
  // and which was too narrow to read; the strip spans the sidebar column
  // above the logo instead. It re-mounts on layout-change and, through an
  // observer scoped to the left split, when the file explorer appears
  // after us (a plugin loading before the workspace, a leaf reopened).
  setupNextBadge() {
    if (!this.settings.showNextBadge) { this.removeNextBadge(); return; }
    if (!this._badgeEl) {
      const el = document.createElement('div');
      el.className = 'iplan-next-strip';
      el.hidden = true;
      markInkPlugin(el, this.manifest.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'iplan-next-strip-button';
      const count = document.createElement('span');
      count.className = 'iplan-next-strip-count';
      count.setAttribute('aria-hidden', 'true');
      const title = document.createElement('span');
      title.className = 'iplan-next-strip-title';
      title.setAttribute('aria-hidden', 'true');
      const join = document.createElement('span');
      join.className = 'iplan-next-strip-join ik-chip';
      join.setAttribute('aria-hidden', 'true');
      join.textContent = 'Join';
      join.hidden = true;
      btn.appendChild(count);
      btn.appendChild(title);
      btn.appendChild(join);
      // The reader hears the strip once per entry, never per tick: the
      // button's aria-label carries the full sentence and is silent when it
      // changes; this region speaks only when updateNextBadge sees a new key.
      const live = document.createElement('span');
      live.className = 'iplan-next-strip-live iplan-sr-only';
      live.setAttribute('role', 'status');
      live.setAttribute('aria-live', 'polite');
      el.appendChild(btn);
      el.appendChild(live);
      btn.addEventListener('click', () => {
        if (this._badgeConfUrl) window.open(this._badgeConfUrl, '_external');
        else void this.openBoard();
      });
      this._badgeEl = el;
      this._badgeParts = { btn, count, title, join, live };
      /** @type {string | null} the Next strip's last spoken entry */
      this._badgeKey = null;
      if (!this._badgeLayoutHooked) {
        this._badgeLayoutHooked = true;
        this.registerEvent(this.app.workspace.on('layout-change', () => this.mountNextStrip()));
      }
      this.observeNextStripHost();
    }
    this.mountNextStrip();
    this.updateNextBadge();
  }

  // Put the strip at the preferred place, or move it there from the
  // fallback once the file explorer shows up. A no-op when it already sits
  // where it belongs, so the observer's own mutations never loop.
  mountNextStrip() {
    const el = this._badgeEl;
    if (!el) return;
    const at = nextStripMountPoint(document);
    // Nowhere it belongs yet (the explorer is still asleep): out of the
    // window rather than anywhere else. The observer brings it back.
    if (!at) { if (el.isConnected) el.remove(); return; }
    // When the strip is already the first child, the point names the strip
    // itself as "before"; read past it, or the move would send it to the end.
    const before = at.before === el ? el.nextElementSibling : at.before;
    const sitsRight = el.isConnected && el.parentElement === at.parent && el.dataset.place === at.place
      && el.nextElementSibling === before;
    if (sitsRight) return;
    el.dataset.place = at.place;
    at.parent.insertBefore(el, before);
  }

  observeNextStripHost() {
    if (this._badgeObserver || typeof MutationObserver !== 'function') return;
    const host = document.querySelector('.workspace-split.mod-left-split')
      || document.querySelector('.workspace-drawer.mod-left');
    if (!host) return;
    this._badgeObserver = new MutationObserver(() => {
      if (this._badgeMountQueued) return;
      this._badgeMountQueued = true;
      window.requestAnimationFrame(() => {
        this._badgeMountQueued = false;
        this.mountNextStrip();
      });
    });
    this._badgeObserver.observe(host, { childList: true, subtree: true });
  }

  removeNextBadge() {
    if (this._badgeTimer != null) { window.clearTimeout(this._badgeTimer); this._badgeTimer = null; }
    if (this._badgeObserver) { this._badgeObserver.disconnect(); this._badgeObserver = null; }
    if (this._badgeEl) { this._badgeEl.remove(); this._badgeEl = null; this._badgeParts = null; }
    this._badgeKey = null;
    this._badgeConfUrl = null;
  }

  // Single re-arming timer: 30s cadence normally, 1s once the label reads
  // M:SS. Cleared on unload via removeNextBadge.
  /** @param {number} ms */
  _armBadgeTick(ms) {
    if (this._badgeTimer != null) window.clearTimeout(this._badgeTimer);
    /** @type {number | null} */
    this._badgeTimer = window.setTimeout(() => {
      this._badgeTimer = null;
      this.updateNextBadge();
    }, ms);
  }

  updateNextBadge() {
    if (!this.settings.showNextBadge) { this.removeNextBadge(); return; }
    if (!this._badgeEl) { this.setupNextBadge(); return; }
    if (!this._badgeEl.isConnected) this.mountNextStrip();
    const now = new Date();
    const model = nextBadgeModel(this.badgeEvents(), routineTimedEntries(this.routinesFor(localDayStr(now))), now);
    const el = this._badgeEl;
    const parts = this._badgeParts;
    if (!model) {
      el.hidden = true;
      this._badgeConfUrl = null;
      if (this._badgeKey !== null) { this._badgeKey = null; parts.live.textContent = ''; }
      this._armBadgeTick(30000);
      return;
    }
    this._badgeConfUrl = model.joinUrl;
    el.hidden = false;
    parts.count.textContent = model.label;
    parts.title.textContent = model.title;
    parts.join.hidden = !model.joinUrl;
    el.classList.toggle('is-urgent', model.urgent);
    el.classList.toggle('is-now', model.running);
    const sentence = `Next: ${model.title}, ${model.spoken}`;
    parts.btn.setAttribute('aria-label', `${sentence}, ${model.joinUrl ? 'join meeting' : 'open the board'}`);
    parts.btn.title = `${model.title} \u00b7 ${model.label}${model.joinUrl ? '\nClick to join the meeting' : ''}`;
    if (model.key !== this._badgeKey) { this._badgeKey = model.key; parts.live.textContent = sentence; }
    this._armBadgeTick(model.imminent ? 1000 : 30000);
  }

  /* ---- views ------------------------------------------------------------- */
  /* ---- task pages (0.22.0) --------------------------------------------- */

  // A card's click: the task (or the routine, or a habit's check-ins) as a
  // dialog over the board.
  /** @param {string} path */
  openTask(path) {
    new TaskDetailModal(this.app, this, path).open();
  }

  // The page a planner note opens as, by its type (0.23.0).
  /** @param {string} path @returns {keyof typeof PAGE_TYPES} */
  pageKindAt(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    const fm = file instanceof TFile ? (this.app.metadataCache.getFileCache(file) || {}).frontmatter : null;
    return pageKindOf(fm) || 'planner-item';
  }
  /** @param {string} path */
  pageDetailFor(path) { return PAGE_TYPES[this.pageKindAt(path)].detail(); }

  // Once per start: routine notes written before 0.23.0 get the blank line
  // their table needs and lose a heading that repeats the title
  // (tidyPlannerNoteText). Only a note that changes is written. (The old
  // habit logs are merged into their habit notes instead: moveHabitLogs.)
  async tidyPlannerNotes() {
    const files = this.app.vault.getMarkdownFiles ? this.app.vault.getMarkdownFiles() : [];
    for (const file of files) {
      if (!this.paths().isInside(file.path)) continue;
      const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
      let opts = null;
      if (fm && fm.type === ROUTINE_TYPE) opts = { sentinel: ROUTINE_LOG_SENTINEL, name: fm.name != null ? String(fm.name) : file.basename };
      if (!opts) continue;
      try {
        const text = await this.app.vault.cachedRead(file);
        if (tidyPlannerNoteText(text, opts) === text) continue;
        await this.app.vault.process(file, (data) => tidyPlannerNoteText(data, opts));
      } catch { /* a note that cannot be read stays as it is */ }
    }
  }

  // The dialog's "full size": the same page in a tab of its own.
  /** @param {string} path */
  async openTaskTab(path) {
    const leaf = this.app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: TASK_VIEW_TYPE, state: { path }, active: true });
    void this.app.workspace.revealLeaf(leaf);
  }

  // The plain note, frontmatter and all, for the times the page is not
  // what is wanted. Marked so the task-page switch below leaves it be.
  /** @param {string} path */
  async openTaskNote(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const leaf = this.app.workspace.getLeaf('tab');
    this._noteLeaves.add(leaf);
    await leaf.openFile(file, { active: true });
  }

  // A planner task opened as a markdown note becomes its task page in the
  // same tab. Only inside the planner folder, only a task note, never in a
  // tab that Open as note made. Run on every leaf and layout change, after
  // the change has settled; a tab already showing the page is left alone.
  syncTaskPages() {
    if (!this.settings.taskPages || this._taskPageTimer) return;
    /** @type {number | null} */
    this._taskPageTimer = window.setTimeout(() => {
      this._taskPageTimer = null;
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        if (this._noteLeaves.has(leaf)) continue;
        const file = leaf.view && /** @type {import('obsidian').MarkdownView} */ (leaf.view).file;
        if (!(file instanceof TFile) || !this.paths().isInside(file.path)) continue;
        const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
        if (!pageKindOf(fm)) continue;
        const active = leaf === this.app.workspace.getMostRecentLeaf();
        void leaf.setViewState({ type: TASK_VIEW_TYPE, state: { path: file.path }, active });
      }
    }, 0);
  }

  // The task's description: the note's body, below its frontmatter. A
  // person-made write, so the sync stamp goes first (setItemField's rule),
  // and a synced task's push check sees the change.
  /** @param {string} path @param {string} text */
  async setItemBody(path, text) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    this.clearSyncWrite(path);
    await this.app.vault.process(file, (data) => withTaskBody(data, text));
  }

  // 1.23.3 (validation week 2, m6): the Planner's one main-area tab. Week, Day, Today and Projects share it (the
  // switch at the top), so a visit reuses it: the active Planner tab, else the most recent one of `type`, else the
  // most recent of the other; null when there is none (the caller opens one new tab). Sidebar leaves never count.
  /** @param {string} type @returns {WorkspaceLeaf | null} */
  plannerTab(type) {
    const ws = this.app.workspace;
    /** @param {WorkspaceLeaf | null} l */
    const main = (l) => l && typeof l.getRoot === 'function' ? l.getRoot() === ws.rootSplit : true;
    const recent = (/** @type {string} */ t) => /** @type {LeafInternal[]} */ (ws.getLeavesOfType(t).filter(main)).sort((a, b) => (b.activeTime || 0) - (a.activeTime || 0))[0] || null;
    return plannerTabPick({
      active: ws.activeLeaf && main(ws.activeLeaf) ? ws.activeLeaf : null,
      activeType: ws.activeLeaf && ws.activeLeaf.view && typeof ws.activeLeaf.view.getViewType === 'function' ? ws.activeLeaf.view.getViewType() : null,
      same: recent(type),
      other: recent(type === PROJECTS_VIEW_TYPE ? BOARD_VIEW_TYPE : PROJECTS_VIEW_TYPE),
    });
  }

  // `opts.from`: the leaf the command was run from (else the active one), for the keyboard's hold (landOnBoardLeaf).
  /** @param {{ from?: WorkspaceLeaf | null }} [opts] */
  async openBoard(opts) {
    const fromLeaf = (opts && opts.from) || this.app.workspace.activeLeaf || null;
    const found = this.plannerTab(BOARD_VIEW_TYPE);
    const leaf = found || this.app.workspace.getLeaf('tab');
    const isBoard = !!(found && found.view && typeof found.view.getViewType === 'function' && found.view.getViewType() === BOARD_VIEW_TYPE);
    if (!isBoard) await leaf.setViewState({ type: BOARD_VIEW_TYPE, active: true });
    void this.app.workspace.revealLeaf(leaf);
    // 1.12.0: the tray is inside the Planner's view now; no sidebar tray
    // is revealed beside it (autoRevealTray stays for the command).
    // Focus belongs on the board the user just asked for, never on the tray we
    // opened beside it.
    try { this.app.workspace.setActiveLeaf(leaf, { focus: true }); } catch { /* older API */ }
    // 1.23.6 (ICOR-79): and on its card, not the view's root (a Tab walked the head's 15 stops first).
    await this.landOnBoardLeaf(leaf, fromLeaf);
  }

  // 1.23.6 (ICOR-79): the keyboard onto the board's card (boardLandingEl), held there a moment (holdBoardLanding);
  // `fromLeaf` taking it back while held counts as lost.
  /** @param {WorkspaceLeaf | null} leaf @param {WorkspaceLeaf | null} fromLeaf */
  async landOnBoardLeaf(leaf, fromLeaf) {
    if (!leaf) return;
    if (typeof leaf.loadIfDeferred === 'function') { try { await leaf.loadIfDeferred(); } catch { /* an older Obsidian has no deferred views */ } }
    const v = leaf.view;
    if (!(v instanceof PlannerBoardView)) return;
    v.landOnBoard();
    const from = fromLeaf && fromLeaf !== leaf && fromLeaf.view ? fromLeaf.view.containerEl : null;
    v.holdBoardLanding(from || null);
  }

  // Reveal the tray alongside the board, once per session, without fighting a
  // user who closed it. See trayRevealDecision for why the memory is
  // session-scoped rather than persisted.
  async autoRevealTray() {
    let collapsed = false;
    try { collapsed = !!(this.app.workspace.rightSplit && this.app.workspace.rightSplit.collapsed); } catch { collapsed = false; }
    const decision = trayRevealDecision({
      autoRevealedThisSession: !!this._trayAutoRevealed,
      trayLeafExists: this.app.workspace.getLeavesOfType(TRAY_VIEW_TYPE).length > 0,
      rightSplitCollapsed: collapsed,
    });
    if (decision === 'none' || decision === 'already-visible') {
      // The tray still has to EXIST even when we are not revealing it, which is
      // what openTray(false) has always done.
      if (decision === 'already-visible') return;
      await this.openTray(false);
      return;
    }
    if (trayRevealSpendsTurn(decision)) this._trayAutoRevealed = true;
    await this.openTray(true);
  }

  // 1.12.4: the tray's tab is pinned in the sidebar, so nothing else opens in
  // its place, and sits first in the sidebar's tab row (3 Dec: "pinned
  // tabs should always be left in the tab list"). 1.19.0 (ICOR-71): the
  // Agenda, first in the right sidebar's tab row (agendaPlacement): once a
  // session it is made again at index 0 with the same state, else moved
  // there. The tab that was showing stays showing. Returns the Agenda's leaf.
  /** @param {WorkspaceLeaf} leaf @returns {Promise<WorkspaceLeaf>} */
  async pinTray(leaf) {
    if (!leaf) return leaf;
    const ws = this.app.workspace;
    try {
      const p = /** @type {TabGroup} */ (leaf.parent);
      const index = p && Array.isArray(p.children) ? p.children.indexOf(leaf) : -1;
      const plan = agendaPlacement({
        pinned: !!leaf.pinned, index,
        canRecreate: !this._agendaPlaced && typeof ws.createLeafInParent === 'function' && typeof leaf.getViewState === 'function',
        canMove: !!p && typeof p.removeChild === 'function' && typeof p.insertChild === 'function',
      });
      const shown = p && typeof p.currentTab === 'number' ? p.children[p.currentTab] : null;
      if (plan.recreate) {
        this._agendaPlaced = true;
        const state = leaf.getViewState();
        const fresh = ws.createLeafInParent(p, 0);
        await fresh.setViewState({ ...state, type: TRAY_VIEW_TYPE, active: false });
        if (typeof fresh.setPinned === 'function') fresh.setPinned(true);
        leaf.detach();
        if (shown && shown !== leaf && typeof p.selectTab === 'function') p.selectTab(shown);
        if (ws.requestSaveLayout) ws.requestSaveLayout();
        return fresh;
      }
      if (plan.pin && typeof leaf.setPinned === 'function') leaf.setPinned(true);
      if (plan.move) {
        p.removeChild(leaf);
        p.insertChild(0, leaf);
        if (shown && typeof p.selectTab === 'function') p.selectTab(shown);
        if (ws.requestSaveLayout) ws.requestSaveLayout();
      }
    } catch (e) { void e; /* an older Obsidian: the tab stays where it is, pinned */ }
    return leaf;
  }

  // 1.23.0 (flow qualification F04-01; decision 5 Dec 2026: side content lives in the right sidebar, a pinned Agenda
  // tab first, then a Context tab that follows the active view). Once per vault (a key in this vault's local storage):
  // the Agenda is made when there is none, pinned first in the right sidebar's tab row, and Context right after it, made
  // when no Context tab exists and some plugin of the suite offers it. Never a second tab of either; a member who closes
  // them afterwards keeps them closed. The Agenda shows when it was just made.
  async ensureSideTabs() {
    const app = /** @type {import('obsidian').App & { viewRegistry?: { viewByType?: Record<string, unknown> } }} */ (this.app);
    const ws = app.workspace;
    try {
      const seen = (/** @type {string} */ k) => typeof app.loadLocalStorage === 'function' && app.loadLocalStorage(k) === '1';
      const mark = (/** @type {string} */ k) => { if (typeof app.saveLocalStorage === 'function') app.saveLocalStorage(k, '1'); };
      // Two steps, each once: the Agenda (SIDE_TABS_KEY), then Context beside it (CONTEXT_TAB_KEY), which waits for a
      // start where some plugin offers Context; a member who closes either keeps it closed.
      const agendaDone = seen(SIDE_TABS_KEY);
      if (agendaDone && seen(CONTEXT_TAB_KEY)) return;
      if (agendaDone && !ws.getLeavesOfType(TRAY_VIEW_TYPE).length) { mark(CONTEXT_TAB_KEY); return; }
      const had = ws.getLeavesOfType(TRAY_VIEW_TYPE)[0] || null;
      const agenda = had || (agendaDone ? null : await this.openTray(false));
      if (!agenda || !agenda.parent || (agenda.getRoot && agenda.getRoot() !== ws.rightSplit)) return;
      const p = /** @type {TabGroup} */ (agenda.parent);
      const registered = !!(app.viewRegistry && app.viewRegistry.viewByType && app.viewRegistry.viewByType[CONTEXT_VIEW]);
      const ctx = ws.getLeavesOfType(CONTEXT_VIEW)[0] || null;
      const shown = typeof p.currentTab === 'number' ? p.children[p.currentTab] : null;
      const at = p.children.indexOf(agenda) + 1;
      if (!ctx && registered && typeof ws.createLeafInParent === 'function') {
        const leaf = ws.createLeafInParent(p, at);
        await leaf.setViewState({ type: CONTEXT_VIEW, active: false });
      } else if (ctx && ctx.parent === p && p.children.indexOf(ctx) !== at && typeof p.removeChild === 'function' && typeof p.insertChild === 'function') {
        p.removeChild(ctx);
        p.insertChild(p.children.indexOf(agenda) + 1, ctx);
      }
      if (typeof p.selectTab === 'function') p.selectTab(had ? (shown && p.children.includes(shown) ? shown : agenda) : agenda);
      if (ws.requestSaveLayout) ws.requestSaveLayout();
      mark(SIDE_TABS_KEY);
      if (registered || ws.getLeavesOfType(CONTEXT_VIEW).length) mark(CONTEXT_TAB_KEY);
    } catch (e) { void e; /* an older Obsidian: the tabs stay as they are */ }
  }

  // The week a Planner tab shows: the one in front, else the one used last; null with none open (1.23.0).
  /** @returns {string | null} */
  weekShownLast() {
    const ws = this.app.workspace;
    const front = ws.getActiveViewOfType(PlannerBoardView);
    if (front && front.weekStart) return front.weekStart;
    const leaves = /** @type {LeafInternal[]} */ (ws.getLeavesOfType(BOARD_VIEW_TYPE).slice()).sort((a, b) => (b.activeTime || 0) - (a.activeTime || 0));
    const v = leaves.length ? /** @type {PlannerBoardView} */ (leaves[0].view) : null;
    return v && v.weekStart ? v.weekStart : null;
  }

  /** @param {boolean} reveal @returns {Promise<WorkspaceLeaf | null>} */
  async openTray(reveal) {
    const ws = this.app.workspace;
    let leaves = ws.getLeavesOfType(TRAY_VIEW_TYPE);
    if (!leaves.length) {
      const leaf = ws.getRightLeaf(false);
      if (!leaf) return null;
      await leaf.setViewState({ type: TRAY_VIEW_TYPE, active: false });
      leaves = [leaf];
    }
    let leaf = leaves[0];
    if (!leaf.getRoot || leaf.getRoot() === ws.rightSplit) leaf = await this.pinTray(leaf);
    if (reveal) void ws.revealLeaf(leaf);
    return leaf;
  }

  // Reveal the tray on its TASKS tab with the add-a-task field open and
  // focused. One capture surface, reachable from the command palette on
  // desktop and mobile alike, rather than a second modal to design and keep.
  /* ---- sync engine -------------------------------------------------------- */
  // One folder, made when a note is about to go into it (1.1.0). Before
  // 1.1.0 the first write made every folder the planner might ever use
  // (Todoist, ClickUp, Email, Outlook, Routines, Habits), so a member who
  // added one task by hand found six empty folders. Parents first, so a
  // planner folder that is not there yet comes with it.
  /** @param {string} path */
  async ensureFolder(path) {
    const target = path ? normalizePath(path) : null;
    if (!target) return;
    const parts = target.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const at = parts.slice(0, i).join('/');
      if (this.app.vault.getAbstractFileByPath(at)) continue;
      try { await this.app.vault.createFolder(at); } catch { /* another call got there first, or the vault refuses it: the write that follows says so */ }
    }
  }

  // The planner folder itself, and nothing inside it: each note's own write
  // makes the folder it goes into (ensureFolder).
  async ensureFolders() {
    await this.ensureFolder(this.paths().root);
  }

  /** @param {boolean} manual */
  async syncNow(manual) {
    if (this.syncing) { if (manual) new Notice('Planner sync already running.'); return; }
    this.syncing = true;
    this.emitModelChanged();
    try {
      // One confirming GET per absent task per sync, not per code path.
      this._goneProbed = new Set();
      await this.ensureFolders();
      if (this.secrets.mode === 'env-file') await this.envStore.load();
      const s = this.withSecrets();
      // Every task connector starts at once, in registry order; results are
      // awaited and applied in that same order.
      const runs = SYNCED_SOURCES.map((k) => /** @type {[string, Promise<ConnectorResult>]} */ ([k, CONNECTORS[k].fetchOpen(s)]));
      for (const [source, promise] of runs) {
        const result = await promise;
        this.syncStatus[source] = {
          ok: result.ok, reason: result.reason || null, message: result.message || null,
          hint: result.hint || null, docUrl: result.docUrl || null,
          warning: result.warning || null, complete: result.complete !== false,
          count: result.items.length, at: new Date().toISOString(),
        };
        if (result.ok) await this.upsertSource(source, result);
      }
      // A sync the user pressed for, with a source misconfigured: say what
      // went wrong and what to do about it, once, here, not only in the tray.
      if (manual) {
        for (const key of SYNCED_SOURCES) {
          const st = this.syncStatus[key];
          if (st && st.reason === 'misconfigured') new Notice(`${SOURCES[key].label}: ${st.message}${st.hint ? `\n${st.hint}` : ''}`, 12000);
        }
      }
      // Calendar: no per-event notes. Every enabled feed is fetched on its
      // own; a healthy feed replaces its own entry, a failed feed keeps its
      // previous one (never prune on a blip), and the board renders the
      // merged, deduplicated union. At least one live feed clears the stale
      // look and rewrites the ONE cache file. No feeds at all: nothing to
      // show, and nothing stale to keep.
      const cal = await calendarFetchDefs(s, this.calendarDefsByFeed, this.connectorDeps());
      this.calendarStatus = {
        ok: cal.ok, reason: cal.reason || null, message: cal.message || null,
        warning: cal.warning || null, perFeed: cal.perFeed || {}, at: new Date().toISOString(),
      };
      if (cal.reason === 'no-token') {
        this.calendarDefs = null;
        this.touchApi();
        this.calendarDefsByFeed = {};
      } else {
        this.calendarDefsByFeed = cal.byFeed || {};
        this.calendarDefs = cal.items;
        this.touchApi();
        for (const id of Object.keys(cal.perFeed || {})) {
          if (cal.perFeed[id].ok) this.calendarFeedSyncedAt[id] = cal.perFeed[id].at;
        }
        if (cal.ok) {
          this.calendarStale = false;
          this.scheduleCalendarCacheWrite();
        }
      }
      this.lastSyncAt = new Date().toISOString();
      await this.persistSettings(); // persist the refreshed shadows
      if (manual) {
        const okCount = SYNCED_SOURCES.filter((k) => this.syncStatus[k] && this.syncStatus[k].ok).length;
        new Notice(`Planner sync done (${okCount} task source${okCount === 1 ? '' : 's'} healthy).`);
      }
    } finally {
      this.syncing = false;
      this.emitModelChanged();
    }
  }

  // Upsert one source's OPEN set into the vault + reconcile completions.
  // The fetch succeeded, so absence from `items` is a true completion signal
  // (the cockpit's reconcileOpenIds contract), never a window artifact.
  // v0.2.0: per item, the two-way fields go through threeWayMerge against the
  // stored shadow - local edits push, source edits pull, source wins conflicts.
  // Failed pushes keep the old baseline so the next sync retries them.
  /** @param {string} source @param {ConnectorResult} result */
  async upsertSource(source, result) {
    const items = (result && result.items) || [];
    // What question this answer answered (ClickUp's filter today, nothing
    // anywhere else). Null means the query cannot narrow.
    const scope = (result && result.scope) || null;
    // The mailbox generation these ids belong to (IMAP only). Same contract
    // as `scope`: it rides on the result and is stored beside each shadow.
    const uidValidity = (result && result.uidValidity) || null;
    const folder = this.paths().sourceFolder(source);
    // 1.3.0: the Todoist projects and ClickUp lists this answer names, for
    // the "land here" picker. Saved with the shadows at the end of the sync.
    if (PROJECT_SOURCE_KINDS.includes(source)) this.settings.sourceProjectsSeen = sourceProjectsSeenAfter(this.settings.sourceProjectsSeen, source, items);
    // 1.10.0: the projects of this app that hold a task of yours, for
    // api.appProjects and the Projects sidebar's From your apps; and your
    // Todoist id, as the sync read it.
    if (PROJECT_SOURCE_KINDS.includes(source)) this.settings.appProjects = appProjectsAfter(this.settings.appProjects, source, items, result && result.projectNames);
    if (result && result.todoistUserId) this.settings.todoistUserId = String(result.todoistUserId);
    const s = this.withSecrets(); // shallow: s._shadow is the live map
    const allItems = collectItems(this.app, this.paths().root);
    /** @type {Map<string, PlannerItem>} */
    const existing = new Map(); // external id -> item
    for (const it of allItems) {
      if (it.source === source) existing.set(it.id, it);
    }
    const index = buildItemIndex(allItems);
    // A renumbered mailbox first: the notes follow their mail onto the new
    // ids BEFORE anything reads the open set, so the rest of this pass sees
    // an ordinary sync and neither creates a duplicate nor reconciles the
    // old id as absent.
    const remapped = remapByMessageId(source, items, existing, s._shadow);
    for (const r of remapped) {
      if (!r.prior || !r.prior.file) continue;
      const oldKey = `${source}:${r.from}`;
      const newKey = `${source}:${r.to}`;
      // `external_id` is the identity the plugin reads; the id in the
      // filename is display, and renaming a note would churn Sync, links and
      // the cache for no gain (Flint, 2026-09-17, Q3).
      await this.app.fileManager.processFrontMatter(r.prior.file, (/** @type {Frontmatter} */ fm) => { fm.external_id = String(r.to); });
      this.markSyncWrite(r.prior.file);
      s._shadow[newKey] = Object.assign({}, s._shadow[oldKey] || {});
      delete s._shadow[oldKey];
      // `allItems` holds these same objects, so reconcile below sees the new
      // id too and never reads the note as an absent one.
      r.prior.id = r.to;
      existing.delete(r.from);
      existing.set(r.to, r.prior);
    }
    /** @type {string[]} */
    const advancedParents = [];
    /** @type {Set<string>} */
    const openIds = new Set();
    // 1.10.0: open tasks that are not yours by the rule (taskOwnership) are
    // not brought in; one already here is left exactly as it is, so its id
    // counts as open and absence never closes it.
    for (const id of (result && Array.isArray(result.openOutside) ? result.openOutside : [])) openIds.add(String(id));
    // Notes this pass moved to the trash because the source no longer has
    // the task. One notice at the end, never one per task.
    let trashed = 0;
    for (const t of items) {
      openIds.add(t.id);
      const prior = existing.get(t.id);
      if (!prior) {
        await this.createItemFile(folder, source, t);
        const fresh = s._shadow[`${source}:${t.id}`];
        if (fresh) {
          if (uidValidity) fresh.uidvalidity = uidValidity;
          if (t.messageId) fresh.messageId = t.messageId;
          // 1.10.0: a scope of the task's own (ClickUp's creator window).
          if (t.scope) fresh.scope = t.scope;
          // Waiting for someone else (Also tasks I gave to others). The
          // planner-item type has no waiting_for field, so it lives here.
          if (t.waitingFor) fresh.delegated = String(t.waitingFor);
          // The app project it is in, for api.linkAppProject.
          if (t.projectId) fresh.project = String(t.projectId);
        }
        continue;
      }
      const key = `${source}:${t.id}`;
      const shadow = s._shadow[key] || null;
      const body = await this.readBody(prior.file);
      const sourceVals = { title: t.title, due: t.due || null, priority: t.priority, description: (t.description || '').trim() };
      const localVals = { title: prior.title, due: prior.due, priority: prior.priority, description: body };
      const pushEnabled = !!s.pushEdits && canPushToSource(source);
      const { pushes, finals, nextShadow, kept } = threeWayMerge(sourceVals, localVals, shadow, pushEnabled, sharedFieldsOf(source));
      if (kept && kept.description) {
        // Not kept, not overwritten: the item waits for the next sync.
        try { await this.keepMemberWords(prior.file, kept.description, source); }
        catch (e) { const err = /** @type {Error} */ (e); new Notice(`Planner: ${err.message}`); continue; }
      }
      // A write that answers "no such task" is the source telling us the
      // mirror is stale. Trash the note and move on: there is nothing to
      // retry and nothing to merge.
      let gone = false;
      if (Object.keys(pushes).length) {
        try {
          await CONNECTORS[source].pushFields(s, t, pushes);
          new Notice(`Planner: pushed ${Object.keys(pushes).join(', ')} to ${SOURCES[source].label}.`);
        } catch (e) {
          const err = /** @type {Error} */ (e);
          if (isGoneError(err)) gone = true;
          else {
            new Notice(`Planner: ${SOURCES[source].label} push failed (${err.message}). Will retry.`);
            for (const f of /** @type {TwoWayField[]} */ (Object.keys(pushes))) {
              finals[f] = localVals[f];
              nextShadow[f] = shadow ? shadow[f] : sourceVals[f];
            }
          }
        }
      }
      if (gone) { await this.removeGoneItem(source, prior); trashed += 1; continue; }
      // Completion state, decided in one pure place (syncCompletionPlan): an
      // occurrence advance resets the check and never pushes; otherwise a
      // pending close is retried at sync time too. A reopen is never decided
      // here - the item is in the source's open set, so the source already
      // says open, and the source is the winner.
      const plan = syncCompletionPlan({
        prior, sourceItem: t, shadow,
        completeOnSource: !!s.completeOnSource,
        recurringAdvance: s.recurringAdvance,
      });
      nextShadow.done = plan.nextShadowDone;
      if (plan.pushClose) {
        try {
          await this.applyDoneOnSource(prior, true);
          nextShadow.done = true;
        } catch (e) {
          const err = /** @type {Error} */ (e);
          if (isGoneError(err)) { await this.removeGoneItem(source, prior); trashed += 1; continue; }
          new Notice(`Planner: ${SOURCES[source].label} close failed (${err.message}). Will retry.`);
        }
      }
      if (nextShadow.done && shadow && shadow.doneAt) nextShadow.doneAt = shadow.doneAt;
      if (scope) nextShadow.scope = scope;
      // 1.10.0: a task with a scope of its own (ClickUp's creator window).
      if (t.scope) nextShadow.scope = t.scope;
      if (t.waitingFor) nextShadow.delegated = String(t.waitingFor);
      if (t.projectId) nextShadow.project = String(t.projectId);
      // Stamped on every pass the source returns the item, so the baseline
      // the probe compares against is never older than the last sync.
      if (uidValidity) nextShadow.uidvalidity = uidValidity;
      if (t.messageId) nextShadow.messageId = t.messageId;
      s._shadow[key] = nextShadow;
      await this.updateItemFile(prior, t, finals, body, plan);
      if (plan.resetChildrenDoneLocal) advancedParents.push(key);
    }
    // A recurring parent moved on: the new occurrence starts with its
    // subtasks unchecked here. Only children the source still lists are
    // touched (they are open there, so the shadow says so too); a child the
    // source closed stays done through reconcile.
    for (const key of advancedParents) {
      for (const child of index.childrenOf.get(key) || []) {
        if (!openIds.has(child.id) || !child.doneLocal || !child.file) continue;
        await this.app.fileManager.processFrontMatter(child.file, (/** @type {Frontmatter} */ fm) => { setLocalDone(fm, false); });
        this.markSyncWrite(child.file);
        const ck = `${source}:${child.id}`;
        if (s._shadow[ck]) s._shadow[ck].done = false;
      }
    }
    // Reconcile: open file whose id vanished from the healthy open set -> done.
    // The decision runs over EVERY item in the vault, not a pre-filtered set,
    // so the "a source only reconciles its own items" rule is enforced by
    // reconcileStaleIds itself and is testable there. Manual items are never
    // returned, whatever their external_id looks like.
    //
    // The shadow is KEPT, marked done: it is what lets an uncheck after this
    // sync still reach the source. Pruning happens by pruneShadows below.
    const nowMs = Date.now();
    // Three things have to hold before absence counts as evidence.
    //
    // The walk must have read the WHOLE open set: one that stopped at its page
    // cap read a window, and every task behind the cap is open, not finished.
    // The fetch must have returned something: a healthy fetch of zero items is
    // indistinguishable from a filter that matched nothing, and reconciling it
    // retires the entire source in a single pass. And per item, the query that
    // last saw it must be the query that just ran.
    //
    // The upserts above ran either way, so the board stays live while a source
    // is over its ceiling; only the writes that say "done" stand down.
    const complete = !(result && result.complete === false);
    const stale = complete && items.length > 0
      ? reconcileStaleIds(source, allItems, openIds, (it) => scopeAgrees(s._shadow[`${source}:${it.id}`], scope))
      : [];
    // Absence alone cannot tell "completed there" from "deleted there", and
    // the rule needs them told apart: the notes are a mirror, so a deleted
    // task takes its note with it. One bounded GET per absent id answers it;
    // anything short of a clear "no such task" keeps the old completion path.
    /** @type {Set<string>} */
    const openThere = new Set();
    const goneIds = await this.probeGoneIds(source, stale, undefined, openThere);
    for (const it of stale) {
      if (goneIds.has(it.id)) {
        await this.removeGoneItem(source, it);
        trashed += 1;
        continue;
      }
      // Still open at the source, only outside what the fetch asked for.
      if (openThere.has(it.id)) continue;
      const key = `${source}:${it.id}`;
      s._shadow[key] = Object.assign({}, s._shadow[key] || {
        due: it.due, priority: it.priority, description: '',
      }, { done: true, doneAt: nowMs });
      await this.app.fileManager.processFrontMatter(it.file, (/** @type {Frontmatter} */ fm) => {
        fm.status = 'done';
        // The source closed it, so the card is CHECKED here, not merely
        // struck by its status. Leaving `done_local` false left the note in
        // a state no person can produce - status done, check off - and the
        // push check read exactly that as an uncheck and sent a reopen back
        // to the source (PM-12518). The two flags now agree by construction,
        // so there is no difference left to misread. `updateItemFile` clears
        // both again the moment the source shows the task open.
        fm.done_local = true;
        // 1.14.0: the source closed it now; the status is the source's.
        delete fm.done_here;
        fm.done_at = new Date().toISOString();
        fm.synced_at = new Date().toISOString();
      });
      this.markSyncWrite(it.file);
    }
    // The done notes from before 0.15.0, asked about once per source with
    // whatever budget the absent open tasks left. Only a clear "no such
    // task" acts; closed or unknown leaves a done note exactly as it is.
    const sweep = doneSweepBatch(source, allItems, openIds, (this.settings.goneSweep || {})[source],
      GONE_PROBE_MAX_PER_SYNC - Math.min(stale.length, GONE_PROBE_MAX_PER_SYNC));
    const sweptGone = await this.probeGoneIds(source, sweep.batch);
    for (const it of sweep.batch) {
      if (!sweptGone.has(it.id)) continue;
      await this.removeGoneItem(source, it);
      trashed += 1;
    }
    if (sweep.next !== undefined && sweep.next !== (this.settings.goneSweep || {})[source]) {
      this.settings.goneSweep = Object.assign({}, this.settings.goneSweep, { [source]: sweep.next });
    }
    // A reopen that has not reached the source yet (the push path failed, or
    // the sync ran first): send it now. The flag is cleared only when the
    // task is back in the open set (updateItemFile), never on the promise.
    if (s.completeOnSource) {
      for (const it of allItems) {
        if (it.source !== source || openIds.has(it.id) || it.reopenPending !== true) continue;
        // The note is already in the trash: there is nothing left to retry,
        // and this is exactly the loop whose 404 toast came back every five
        // minutes on a deleted task.
        if (goneIds.has(it.id)) continue;
        // A pending reopen is skipped by reconcileStaleIds by design, so it
        // was never in the probe batch above. Ask about this one now: the
        // per-sync cache means it still costs at most one GET, and this is
        // the loop whose 404 came back every five minutes.
        const late = await this.probeGoneIds(source, [it]);
        if (late.has(it.id)) { await this.removeGoneItem(source, it); trashed += 1; continue; }
        const key = `${source}:${it.id}`;
        if (s._shadow[key] && s._shadow[key].done === false) continue; // already sent
        try {
          await this.applyDoneOnSource(it, false);
          s._shadow[key] = Object.assign({}, s._shadow[key] || { due: it.due, priority: it.priority, description: '' }, { done: false });
        } catch (e) {
          const err = /** @type {Error} */ (e);
          // A retry aimed at a task that is not there any more is not a
          // failure to report, it is the mirror catching up.
          if (isGoneError(err)) { await this.removeGoneItem(source, it); trashed += 1; continue; }
          new Notice(`Planner: ${SOURCES[source].label} reopen failed (${err.message}). Will retry.`);
        }
      }
    }
    const rnote = remapNotice(SOURCES[source].label, remapped.length);
    if (rnote) new Notice(rnote, 8000);
    const gnote = goneNotice(SOURCES[source].label, trashed);
    if (gnote) new Notice(gnote, 8000);
    for (const key of pruneShadows(s._shadow, source, new Set(existing.keys()), openIds, nowMs)) {
      delete s._shadow[key];
    }
  }

  /** @param {import('obsidian').TFile} file @returns {Promise<string>} */
  async readBody(file) {
    try {
      const content = await this.app.vault.cachedRead(file);
      return content.replace(/^---\n[\s\S]*?\n---\n?/, '').trim();
    } catch { return ''; }
  }

  // The source says this task is not there any more. Mirror that: the note
  // goes to the SYSTEM trash, the shadow goes, any pending push for it is
  // dropped, and nothing is ever sent to the source about it again.
  //
  // `vault.trash(file, true)` rather than `fileManager.trashFile`, which
  // obeys the member's "Deleted files" setting: one of its three values is
  // "permanently delete", and a member on that setting would lose the note
  // to a REMOTE signal while the settings text, the README and the CHANGELOG
  // all promise a trash they can recover from (Flint, 2026-09-17, finding 2;
  // the maintainer's ruling). A deletion the member asked for still obeys their
  // setting; this one was not asked for here. The same method serves both discoveries: a probe during reconcile,
  // and a write that came back 404.
  /** @param {string} source @param {PlannerItem} item */
  async removeGoneItem(source, item) {
    const key = `${source}:${item.id}`;
    delete this.settings._shadow[key];
    if (this._pushTimers.has(item.path)) {
      window.clearTimeout(this._pushTimers.get(item.path));
      this._pushTimers.delete(item.path);
    }
    this.clearSyncWrite(item.path);
    if (item.file) await this.app.vault.trash(item.file, true);
  }

  // One confirming GET per absent id, bounded and asked once per sync.
  // Returns the set of ids the source says are gone; ids the source says are
  // still open go into `stillOpen` when the caller passes one.
  /**
   * @param {string} source @param {PlannerItem[]} items @param {Record<string, unknown>} [deps]
   * @param {Set<string>} [stillOpen] @returns {Promise<Set<string>>}
   */
  async probeGoneIds(source, items, deps, stillOpen) {
    /** @type {Set<string>} */
    const gone = new Set();
    if (!canProbeGone(source)) return gone;
    // syncNow resets this at the top of every pass; an upsert driven from
    // anywhere else still gets a set rather than a crash.
    if (!this._goneProbed) this._goneProbed = new Set();
    const s = this.withSecrets();
    for (const it of goneProbeBatch(items, GONE_PROBE_MAX_PER_SYNC)) {
      if (this._goneProbed.has(`${source}:${it.id}`)) continue;
      this._goneProbed.add(`${source}:${it.id}`);
      let probe = null;
      // The shadow rides along: it carries what the connector needs to tell
      // "this id is gone" from "this id cannot be asked about any more"
      // (IMAP's UIDVALIDITY today). A connector that needs none ignores it.
      const probeDeps = Object.assign({}, deps || {}, { shadow: s._shadow ? (s._shadow[`${source}:${it.id}`] || null) : null });
      try { probe = await CONNECTORS[source].probeGone(s, it, probeDeps); } catch { probe = null; }
      const verdict = absenceVerdict(probe);
      if (verdict === 'gone') gone.add(it.id);
      else if (verdict === 'open' && stillOpen) stillOpen.add(it.id);
    }
    return gone;
  }

  // The one place a completion crosses to the source. Throws on failure.
  /** @param {PlannerItem} item @param {boolean} closed */
  async applyDoneOnSource(item, closed) {
    const c = CONNECTORS[item.source];
    if (!c || !c.setClosed) return; // manual: nowhere to write
    await c.setClosed(this.withSecrets(), item, closed);
    new Notice(c.doneNotice(closed));
  }

  /* ---- Outlook sign-in (2026-09-06) ---------------------------------------
   * Authorization code with PKCE, the redirect through the obsidian://
   * protocol handler, the device code as the fallback when that path is
   * closed. The verifier and the state nonce live in memory for the one
   * round-trip; the tokens go through the secret vault and nowhere else.
   */

  // What a connector may take beyond the resolved settings: here, the weeks
  // the board shows, so the Outlook calendar window covers them.
  connectorDeps() {
    /** @type {string[]} */
    const weeks = [];
    this.app.workspace.getLeavesOfType(BOARD_VIEW_TYPE).forEach((l) => {
      if (l.view instanceof PlannerBoardView && l.view.weekStart) weeks.push(l.view.weekStart);
    });
    return { visibleWeekStarts: weeks };
  }

  /** @param {{ write?: boolean, onDone?: () => void }} [opts] */
  async outlookSignIn(opts) {
    const o = opts || {};
    const clientId = trimmed(this.settings.outlookClientId);
    if (!clientId) { new Notice('Planner: paste your Application (client) ID under Outlook first.'); return; }
    // Mail.ReadWrite is asked for only once Complete on source is on: the
    // one feature that writes a flag is the one that earns the permission.
    const write = o.write === true || this.settings.completeOnSource === true;
    const tenant = outlookTenant(this.settings);
    const scopes = outlookScopeString(write);
    const { verifier, challenge } = await pkcePair();
    const state = randomState();
    const url = authorizeUrl({ clientId, tenant, scopes, redirectUri: OUTLOOK_REDIRECT_URI, state, challenge });
    /** @type {OutlookPending | null} */
    this._outlookPending = { state, verifier, clientId, tenant, scopes, onDone: typeof o.onDone === 'function' ? o.onDone : null };
    if (this._outlookModal) this._outlookModal.close();
    /** @type {OutlookSignInModal | null} */
    this._outlookModal = new OutlookSignInModal(this.app, this, { url });
    this._outlookModal.open();
    window.open(url, '_external');
  }

  // The protocol handler's target. `params` is what Obsidian parsed off the
  // obsidian:// URL: code and state on success, error and error_description
  // when Microsoft declined.
  /** @param {Record<string, string>} params */
  async outlookAuthCallback(params) {
    const pending = this._outlookPending;
    const modal = this._outlookModal;
    const parsed = parseAuthCallback(params, pending ? pending.state : null);
    if (!parsed.ok) {
      const text = `Outlook sign-in failed: ${parsed.message}`;
      if (modal) modal.setStatus(text, true); else new Notice(text, 10000);
      return;
    }
    this._outlookPending = null;
    if (modal) modal.setStatus('Signed in. Finishing up...', false);
    try {
      const tokens = await tokenExchange({
        clientId: pending.clientId, tenant: pending.tenant, code: parsed.code,
        redirectUri: OUTLOOK_REDIRECT_URI, verifier: pending.verifier, scopes: pending.scopes,
      });
      await this.outlookFinishSignIn(tokens, pending);
    } catch (e) {
      const err = /** @type {OutlookError} */ (e);
      const text = `Outlook sign-in failed: ${(err && err.message) || err}${err && err.hint ? ` ${err.hint}` : ''}`;
      if (modal) modal.setStatus(text, true);
      new Notice(text, 12000);
    }
  }

  // The fallback: a code typed on any device, polled here until Microsoft
  // confirms, gives up, or the modal is closed.
  async outlookDeviceSignIn() {
    const pending = this._outlookPending;
    const modal = this._outlookModal;
    if (!pending || !modal) return;
    try {
      const dc = await deviceCodeStart({ clientId: pending.clientId, tenant: pending.tenant, scopes: pending.scopes });
      modal.showDeviceCode(dc);
      const tokens = await deviceCodePoll(
        { clientId: pending.clientId, tenant: pending.tenant, deviceCode: dc.deviceCode, interval: dc.interval, expiresIn: dc.expiresIn },
        { cancelled: () => modal.closed || this._outlookPending !== pending },
      );
      this._outlookPending = null;
      await this.outlookFinishSignIn(tokens, pending);
    } catch (e) {
      const err = /** @type {OutlookError} */ (e);
      if (err && err.reason === 'cancelled') return;
      const text = `Outlook sign-in failed: ${(err && err.message) || err}${err && err.hint ? ` ${err.hint}` : ''}`;
      if (!modal.closed) modal.setStatus(text, true);
      new Notice(text, 12000);
    }
  }

  /** @param {import('./sources/outlook.js').OutlookTokenReply} tokens @param {OutlookPending | null} pending */
  async outlookFinishSignIn(tokens, pending) {
    const sink = { live: this.settings, vault: this.secrets };
    saveOutlookTokens(sink, tokens);
    this.settings.outlookScopes = trimmed(tokens.scope) || (pending && pending.scopes) || '';
    let account = '';
    try {
      const me = await graphRequest(this.withSecrets(), undefined, { url: `${GRAPH_BASE}/me?$select=userPrincipalName,mail,displayName` });
      account = trimmed(me.mail) || trimmed(me.userPrincipalName) || trimmed(me.displayName);
    } catch { /* the account line is a nicety; the tokens are what matter */ }
    writeSecret(this.settings, this.secrets, 'outlookAccount', account || 'Microsoft account');
    ensureGraphCalendarFeed(this.settings);
    delete this.syncStatus.outlook;
    await this.saveSettings();
    if (this._outlookModal) { this._outlookModal.close(); this._outlookModal = null; }
    new Notice(`Planner: signed in to Outlook${account ? ` as ${account}` : ''}.`);
    if (pending && pending.onDone) pending.onDone();
    void this.syncNow(false);
  }

  // Sign-out clears the four vault keys and the granted scopes. The notes
  // stay, like a removed token elsewhere; the Outlook calendar row stays
  // and says it wants a sign-in. Revoking on Microsoft's side is the
  // member's own click, linked from the settings tab.
  async outlookSignOut() {
    clearOutlookTokens({ live: this.settings, vault: this.secrets });
    this.settings.outlookScopes = '';
    this._outlookPending = null;
    delete this.syncStatus.outlook;
    await this.saveSettings();
    this.recomputeCalendarDefs();
    new Notice('Planner: signed out of Outlook. The token is gone from this vault; to revoke the app on Microsoft\'s side too, use the link in settings.', 8000);
  }

  // A sync run announcing its own hand. Called by every write a sync makes
  // to an item note, and by nothing else: a card action is the person acting
  // and must reach the source at once.
  // Takes the TFile wherever the caller has one (no lookup, and it works for
  // a file the index has not published yet), a path otherwise.
  /* The source changed a task's description while the member had written in
   * its note. The note follows the source (it is a mirror); the member's
   * words go to a note beside it first, and a notice says where. */
  /** @param {import('obsidian').TFile} file @param {string} words @param {string} source */
  async keepMemberWords(file, words, source) {
    try {
      const slash = file.path.lastIndexOf('/');
      const dir = slash >= 0 ? file.path.slice(0, slash) : '';
      const day = new Date().toISOString().slice(0, 10);
      const taken = (/** @type {string} */ name) => !!this.app.vault.getAbstractFileByPath(normalizePath(dir ? `${dir}/${name}` : name));
      const name = keptNoteName(file.basename, day, taken);
      const path = normalizePath(dir ? `${dir}/${name}` : name);
      await this.app.vault.create(path, keptNoteText(file.basename, new Date().toISOString(), words));
      new Notice(`Planner: "${file.basename}" changed in ${SOURCES[source] ? SOURCES[source].label : source} while you were writing in it. Your words are kept in "${name.replace(/\.md$/, '')}".`);
    } catch (e) {
      const err = /** @type {Error} */ (e);
      /* If the copy cannot be written, the note is not overwritten either. */
      throw new Error(`could not keep your words from "${file.basename}" (${err.message}); the note was left as it is`);
    }
  }

  /** @param {import('obsidian').TAbstractFile | string | null | undefined} fileOrPath */
  markSyncWrite(fileOrPath) {
    if (!fileOrPath || !this._syncWrites) return;
    const file = /** @type {FileWithStat | null} */ (typeof fileOrPath === 'string' ? this.app.vault.getAbstractFileByPath(fileOrPath) : fileOrPath);
    if (!file || !file.path) return;
    const mtime = file.stat ? Number(file.stat.mtime) : NaN;
    // No stat, no signal: leave no stamp rather than a false one.
    if (!Number.isFinite(mtime)) { this._syncWrites.delete(file.path); return; }
    this._syncWrites.delete(file.path);
    this._syncWrites.set(file.path, mtime);
    while (this._syncWrites.size > SYNC_WRITE_MAX_PATHS) {
      const oldest = this._syncWrites.keys().next();
      if (oldest.done) break;
      this._syncWrites.delete(oldest.value);
    }
  }

  // The person's own action on a note the sync just wrote: the stamp goes,
  // so the push check treats the next event as what it is.
  /** @param {string} path */
  clearSyncWrite(path) { if (this._syncWrites) this._syncWrites.delete(path); }

  /** @param {string} path */
  isSyncWrite(path) {
    if (!this._syncWrites || !this._syncWrites.has(path)) return false;
    const file = /** @type {FileWithStat | null} */ (this.app.vault.getAbstractFileByPath(path));
    const live = file && file.stat ? Number(file.stat.mtime) : NaN;
    const own = syncWriteIsOwn(this._syncWrites.get(path), live);
    // Once the file has moved on, the stamp can never match again: spend it
    // here rather than leave it to be re-read on every later event.
    if (!own) this._syncWrites.delete(path);
    return own;
  }

  // Debounced per-file: a local edit (user typing, a card action, or an agent
  // editing frontmatter) pushes out without waiting for the next sync.
  /** @param {string} path */
  schedulePushCheck(path) {
    if (this._pushTimers.has(path)) window.clearTimeout(this._pushTimers.get(path));
    this._pushTimers.set(path, window.setTimeout(() => {
      this._pushTimers.delete(path);
      void this.detectAndPush(path);
    }, 900));
  }

  /** @param {string} path */
  async detectAndPush(path) {
    // Defence in depth, and the seam the regression tests drive: the
    // `changed` handler already declines to schedule a check for a write the
    // sync just made, and any other caller is declined here too. A sync run
    // has just settled every field on this note against the source; there is
    // by definition nothing local in it to push back.
    if (this.isSyncWrite(path)) return;
    const s = this.withSecrets(); // shallow: s._shadow is the live map
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const item = itemFromFile(this.app, file);
    if (!item) return;
    // A manual item has no source to write to. Guarded explicitly rather than
    // relying on "it has no shadow entry, so it falls out below": that is true
    // today and would stop being true the moment anything else seeds a shadow.
    if (!isSyncedSource(item.source)) return;
    const key = `${item.source}:${item.id}`;
    const sh = s._shadow[key];
    // No baseline yet: the next sync seeds it. A pending reopen is the one
    // signal that must act without a shadow (older installs, or a note the
    // AI team reopened by hand).
    if (!sh && item.reopenPending !== true) return;
    let dirty = false;
    if (sh && s.pushEdits && canPushToSource(item.source)) {
      const body = await this.readBody(file);
      const localVals = { title: item.title, due: item.due, priority: item.priority, description: body };
      /** @type {import('./sources/results.js').TwoWayValues} */
      const pushes = {};
      for (const f of sharedFieldsOf(item.source)) {
        // Same rule as threeWayMerge: a field the shadow has no baseline for
        // cannot be read as a local edit. The next sync seeds it.
        if (!(f in sh)) continue;
        const base = sh[f] == null || sh[f] === '' ? (f === 'priority' ? 5 : null) : sh[f];
        // 2.0.8: compared and sent as the source sees it (a description plain: names, no link syntax)
        const loc = forSource(f, localVals[f] == null || localVals[f] === '' ? (f === 'priority' ? 5 : null) : localVals[f]);
        if (loc !== base) pushes[f] = loc;
      }
      if (Object.keys(pushes).length) {
        try {
          await CONNECTORS[item.source].pushFields(s, item, pushes);
          for (const f of /** @type {TwoWayField[]} */ (Object.keys(pushes))) sh[f] = pushes[f];
          dirty = true;
          new Notice(`Planner: pushed ${Object.keys(pushes).join(', ')} to ${SOURCES[item.source].label}.`);
        } catch (e) {
          const err = /** @type {Error} */ (e);
          if (isGoneError(err)) { await this.removeGoneItem(item.source, item); return; }
          new Notice(`Planner: ${SOURCES[item.source].label} push failed (${err.message}). Will retry on sync.`);
        }
      }
    }
    // A reopen the card asked for (uncheck on a source-closed task) acts even
    // when the shadow already says done. It is the ONE reopen that reaches a
    // source, and `reopen_pending` is written in exactly one place:
    // toggleDoneLocal, on the person's own uncheck.
    const wantReopen = item.reopenPending === true && !item.doneLocal;
    // A difference against the shadow may CLOSE at the source, never reopen.
    // The source is the winner (the ruling, 2026-09-17): the note reflects
    // the source, never the other way round, so a note reading open where the
    // shadow reads done is a note that has not caught up - or, until 0.14.3,
    // the plugin's own reconcile write - and neither is anyone asking for a
    // closed task to come back. The old `doneDiffers` test pushed both ways
    // and is what reset published ClickUp tasks to `not started`.
    // `item.status !== 'done'` is Flint's guard (2026-09-17, finding 1):
    // `status: done` has exactly one writer, the reconcile, so it MEANS the
    // source closed this task. A close against it is never needed, and a
    // shadow that lost its done flag - a quit before the debounced data.json
    // save, or a second device taking the note through Sync ahead of the
    // settings - would otherwise read the reconcile's own `done_local: true`
    // as intent and close it again. Harmless on Todoist, IMAP and Outlook;
    // on a ClickUp list with more than one closed-type status it rewrites
    // the status, which is still a source write born of a source completion.
    const wantClose = sh ? (item.doneLocal && item.status !== 'done' && !sh.done) : false;
    if (s.completeOnSource && canCompleteOnSource(item.source) && (wantReopen || wantClose)) {
      try {
        await this.applyDoneOnSource(item, item.doneLocal);
        if (sh) {
          sh.done = item.doneLocal;
        } else {
          s._shadow[key] = { due: item.due, priority: item.priority, description: await this.readBody(file), done: item.doneLocal };
        }
        dirty = true;
        if (wantReopen) {
          await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { delete fm.reopen_pending; });
        }
      } catch (e) {
        const err = /** @type {Error} */ (e);
        // The toast the member saw every five minutes on a deleted task.
        // There is nothing to retry against a task that is not there.
        if (isGoneError(err)) { await this.removeGoneItem(item.source, item); return; }
        new Notice(`Planner: ${item.doneLocal ? 'close' : 'reopen'} on ${SOURCES[item.source].label} failed (${err.message}). Will retry on sync.`);
      }
    }
    if (dirty) {
      if (this._shadowSaveTimer) window.clearTimeout(this._shadowSaveTimer);
      /** @type {number | null} */
      this._shadowSaveTimer = window.setTimeout(() => { void this.persistSettings(); }, 1500);
    }
  }

  // The name is built from two strings the source chose, and both pass
  // safeBasename: an id is API-assigned and plain in practice, and the note
  // is confined to the folder whatever it carries.
  /** @param {string} folder @param {string} source @param {SourceItem} t */
  async createItemFile(folder, source, t) {
    // The source's folder is made with its first note, never before (1.1.0).
    await this.ensureFolder(folder);
    // 1.3.0: a task from a Todoist project or ClickUp list mapped to one of
    // the vault's projects arrives linked to it. Only a NEW note: a sync
    // never changes the link of a task that is already here.
    const link = this.mappedProjectLink(source, t);
    // 1.14.0: named by its title alone, like a task made here; the sync finds
    // a note by its (source, external_id), never by its name.
    const path = normalizePath(`${folder}/${manualTaskBasename(t.title, (b) => this.taskNameTaken(folder, b))}.md`);
    const fmLines = [
      '---',
      'type: planner-item',
      `source: ${source}`,
      `external_id: "${String(t.id).replace(/"/g, '')}"`,
      `title: ${JSON.stringify(t.title)}`,
      'status: open',
      `due: ${t.due || null}`,
      `priority: ${t.priority}`,
      `url: ${t.url ? JSON.stringify(t.url) : null}`,
      `tags: ${JSON.stringify(t.tags || [])}`,
      `source_status: ${t.status ? JSON.stringify(t.status) : null}`,
      `list_id: ${t.listId ? JSON.stringify(String(t.listId)) : null}`,
      `parent_id: ${t.parentId ? JSON.stringify(String(t.parentId)) : null}`,
      `recurring: ${t.recurring == null ? null : !!t.recurring}`,
      `due_string: ${t.dueString ? JSON.stringify(String(t.dueString)) : null}`,
      'planned_day: null',
      'planned_half: null',
      'planned_order: 0',
      'weekly_goal: false',
      'done_local: false',
      `linked_note: ${link ? JSON.stringify(link) : null}`,
      `kind: ${hasSpeedyLabel(t.tags) ? 'speedy' : 'task'}`,
      `synced_at: ${new Date().toISOString()}`,
      '---',
      '',
    ];
    const body = (t.description || '').trim();
    try {
      const created = await this.app.vault.create(path, fmLines.join('\n') + (body ? body + '\n' : ''));
      this.settings._shadow[`${source}:${t.id}`] = {
        due: t.due || null, priority: t.priority, description: body, done: false,
      };
      this.markSyncWrite(created || path);
    } catch { /* a race with another writer - the next sync settles it */ }
  }

  // Applies the merge result: `finals` carries the settled two-way fields
  // (due / priority / description); source-owned metadata always pulls.
  //
  // Every write below names its field. PLAN_OWNED_ITEM_FIELDS are not among
  // them and never will be: `planned_day`, `planned_half`, `planned_order`,
  // `done_local`, `weekly_goal` and `linked_note` are the planner's half of
  // the note, and processFrontMatter leaves a field nobody assigns exactly as
  // it was. The `ops` block below is the one exception and it is the plan
  // acting on itself (a finished occurrence clearing its own placement),
  // never the source reaching in.
  // `plan` (optional) is the syncCompletionPlan result: the occurrence
  // advance and the reopen confirmation are applied to the note here, in the
  // same frontmatter write as the source pull.
  /**
   * @param {PlannerItem} prior @param {SourceItem} t @param {import('./sources/results.js').TwoWayValues} finals
   * @param {string} currentBody @param {import('./model/completion.js').SyncCompletionPlan} [plan]
   */
  async updateItemFile(prior, t, finals, currentBody, plan) {
    // `title` is a shared field since 0.15.0, so the settled value wins here
    // the way `due` and `priority` already did. An empty settled title falls
    // back to the source's: the note never blanks a task's name.
    const wantTitle = finals.title != null && String(finals.title).trim() !== '' ? finals.title : t.title;
    const wantDue = finals.due || null;
    const wantPriority = clampPriorityRank(finals.priority);
    const wantRecurring = t.recurring == null ? null : !!t.recurring;
    const wantDueString = t.dueString ? String(t.dueString) : null;
    const wantParent = t.parentId ? String(t.parentId) : null;
    const ops = /** @type {Partial<import('./model/completion.js').SyncCompletionPlan>} */ (plan || {});
    const hasOps = !!(ops.resetDoneLocal || ops.clearPlan || ops.movePlan || ops.occurrence || ops.clearReopenPending);
    const changed =
      prior.title !== wantTitle || prior.due !== wantDue ||
      prior.priority !== wantPriority || prior.url !== (t.url || null) ||
      prior.status === 'done' || // reopened at the source
      prior.recurring !== wantRecurring || prior.dueString !== wantDueString ||
      prior.parentId !== wantParent ||
      hasOps ||
      JSON.stringify(prior.tags) !== JSON.stringify(t.tags || []) ||
      prior.sourceStatus !== (t.status || null) ||
      prior.listId !== (t.listId ? String(t.listId) : null);
    if (changed) {
      const nowIso = new Date().toISOString();
      await this.app.fileManager.processFrontMatter(prior.file, (/** @type {Frontmatter} */ fm) => {
        // 1.14.0: a title changed at the source renames the note (below); the
        // Planner's old title alias goes, so the task shows once.
        const aliases = taskAliasesWithout(fm.aliases, [fm.title, wantTitle]);
        if (aliases) fm.aliases = aliases;
        fm.title = wantTitle;
        fm.due = wantDue;
        fm.priority = wantPriority;
        fm.url = t.url || null;
        fm.tags = t.tags || [];
        fm.source_status = t.status || null;
        if (t.listId) fm.list_id = String(t.listId);
        fm.recurring = wantRecurring;
        fm.due_string = wantDueString;
        fm.parent_id = wantParent;
        // 1.4.0: the source's "speedy" label added or taken off there moves
        // the kind here (the source wins); unchanged, the kind stays.
        const kindNow = kindAfterSync(prior.tags, t.tags);
        if (kindNow) fm.kind = kindNow;
        // Back in the open set: the source shows it open, whatever asked for
        // it, and the local check goes with the status (a reopen at the
        // source is a reopen here).
        // 1.14.0: a status a tick here wrote (done_here) is not the source's
        // and stays with the tick.
        if (fm.status === 'done' && fm.done_here !== true) { fm.status = 'open'; delete fm.done_at; fm.done_local = false; }
        if (ops.clearReopenPending) delete fm.reopen_pending;
        if (ops.resetDoneLocal) { fm.done_local = false; fm.status = 'open'; delete fm.done_at; delete fm.done_here; }
        if (ops.clearPlan) { fm.planned_day = null; fm.planned_half = null; fm.planned_order = 0; delete fm.planned_after; }
        if (ops.movePlan) {
          delete fm.planned_after;
          // Appended at the end of the lane: the tap-to-plan convention
          // (order = wall-clock ms, past every hand order).
          fm.planned_day = ops.movePlan.day;
          fm.planned_half = ops.movePlan.half;
          fm.planned_order = Date.now();
        }
        if (ops.occurrence) {
          fm.occurrences = appendOccurrence(fm.occurrences, {
            due: ops.occurrence.due,
            planned_day: ops.occurrence.plannedDay,
            planned_half: ops.occurrence.plannedHalf,
            done_at: nowIso,
          });
          fm.last_completed_due = ops.lastCompletedDue;
        }
        fm.synced_at = nowIso;
      });
      this.markSyncWrite(prior.file);
      // 1.14.0: a note named by its title follows a title changed at the source.
      if (prior.title !== wantTitle && taskNamedByTitle(prior.file.basename, prior.title)) {
        await this.renameTaskToTitle(prior.file, wantTitle);
        this.markSyncWrite(prior.file);
      }
    }
    // Body follows the settled description, never blindly the source.
    const desc = (/** @type {string | null | undefined} */ (finals.description) || '').trim();
    try {
      if ((currentBody || '').trim() !== desc) {
        await this.app.vault.process(prior.file, (data) => {
          const m = /^---\n[\s\S]*?\n---\n?/.exec(data);
          const head = m ? m[0] : '';
          return head + (desc ? desc + '\n' : '');
        });
        this.markSyncWrite(prior.file);
      }
    } catch { /* body refresh is cosmetic - never fail the sync on it */ }
  }

  /* ---- plan writes (the drag-and-drop write path) ------------------------- */
  /** @param {string} path @param {string | null} day @param {string | null} half @param {number} order @param {string | null} [after] */
  async assignItem(path, day, half, order, after) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      fm.planned_day = day;
      fm.planned_half = half;
      fm.planned_order = order;
      // 1.11.0: only a Calendar drop names the event it follows; every other
      // plan falls back to the order (calendarAnchorOf).
      if (typeof after === 'string' && after) fm.planned_after = after;
      else delete fm.planned_after;
    });
  }

  /** @param {string} path */
  async unassignItem(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      fm.planned_day = null;
      fm.planned_half = null;
      fm.planned_order = 0;
      delete fm.planned_after;
    });
  }

  // The check toggles the EFFECTIVE done state (isDone), not the flag alone:
  // a card the source closed reads as done, and unchecking it must reopen
  // it, which before this only flipped done_local to true on a struck card.
  // Returns false when nothing changed (a refused reopen, a missing note),
  // so a checklist row that flipped optimistically can flip back.
  /** @param {string} path @returns {Promise<boolean>} */
  async toggleDoneLocal(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return false;
    const item = itemFromFile(this.app, file);
    if (!item) return false;
    // The person acting beats any stamp a sync left on this note a moment
    // ago: a check made one tick after a sync write must still reach the
    // source at once, not wait for the next sync to notice it.
    this.clearSyncWrite(path);
    if (!isDone(item)) {
      await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { setLocalDone(fm, true); });
      return true;
    }
    const decision = reopenDecision({
      statusDone: item.status === 'done',
      completeOnSource: !!this.settings.completeOnSource,
      synced: isSyncedSource(item.source),
    });
    if (decision === 'refuse-local') {
      new Notice(`This task is closed in ${(SOURCES[item.source] || {}).label || item.source}. Turn on Complete on source to reopen it from here.`);
      return false;
    }
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      fm.done_local = false;
      if (fm.status === 'done') { fm.status = 'open'; delete fm.done_at; }
      delete fm.done_here;
      // Optimistic: the card un-strikes now; the push path sends the reopen
      // and clears the flag; reconcile stands down while it is set.
      if (decision === 'push') fm.reopen_pending = true;
    });
    return true;
  }

  /** @param {string} path @returns {Promise<boolean>} */
  async toggleWeeklyGoal(path) {
    const item = this.itemAt(path);
    if (!item) return false;
    return this.setWeeklyGoal(path, !item.weeklyGoal);
  }

  // Make a task a Weekly Goal, or no longer one (1.10.0). Up to five a week,
  // one per workday: a sixth for the same week is refused with a word, and
  // nothing is written. Answers whether the task is a Weekly Goal now.
  /** @param {string} path @param {boolean} on @param {{ quiet?: boolean }} [opts] @returns {Promise<boolean>} */
  async setWeeklyGoal(path, on, opts) {
    const o = opts || {};
    const file = this.app.vault.getAbstractFileByPath(path);
    const item = this.itemAt(path);
    if (!(file instanceof TFile) || !item) return false;
    const want = !!on;
    if (item.weeklyGoal === want) return want;
    // 1.12.0: five a week is the start, not a wall. A sixth is starred and
    // said calmly; nothing turns red.
    const sixth = want && !weeklyGoalRoomFor(this.allItems(), item, todayStr()).room;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.weekly_goal = want; });
    this.emitModelChanged(path);
    if (!o.quiet) {
      new Notice(want
        ? (sixth ? `Planner: "${item.title}" is a Weekly Goal, more than five this week. Five done beat ten started.` : `Planner: "${item.title}" is a Weekly Goal.`)
        : `Planner: "${item.title}" is no longer a Weekly Goal.`);
    }
    return want;
  }

  // Who a synced task you gave to someone else waits for (1.10.0), from its
  // shadow (the planner-item type has no waiting_for field), or null.
  /** @param {PlannerItem | null | undefined} item @returns {string | null} */
  waitingForOf(item) {
    if (!item || !isSyncedSource(item.source)) return null;
    const sh = /** @type {Record<string, unknown> | undefined} */ ((this.settings._shadow || {})[`${item.source}:${item.id}`]);
    return sh && typeof sh.delegated === 'string' && sh.delegated ? sh.delegated : null;
  }

  // The type a schema type is a kind of (`extends`), or null.
  /** @param {string} type @returns {string | null} */
  schemaExtendsOf(type) {
    try {
      const sc = this.schema();
      const spec = sc && sc.types ? sc.types[type] : null;
      return spec && typeof spec.extends === 'string' && spec.extends ? spec.extends : null;
    } catch { return null; }
  }

  // Aligned (1.10.0): the note at `path` is a project or a habit (or a type
  // that is a kind of one), read from its frontmatter and the vault schema.
  /** @param {string | null | undefined} path @returns {boolean} */
  isAlignedNote(path) {
    if (!path) return false;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return false;
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
    return alignedType(typeOf(fm), (t) => this.schemaExtendsOf(t));
  }

  // The Weekly Goals of an ISO week, as the API hands them out, in board
  // order. `ctx` is apiContext's, when the caller has one.
  /** @param {string | null} iso @param {ApiContext} [ctx] */
  weeklyGoalsOf(iso, ctx) {
    const c = ctx || this.apiContext();
    return weeklyGoalsIn(c.items, iso, todayStr()).map((it) => {
      const linked = c.linked.get(it.path) || null;
      return apiWeeklyGoalOf(it, linked, this.isAlignedNote(linked));
    });
  }

  // The note this task is FOR (0.14.0). Plan-owned: written only here and
  // from a hand edit, never by a sync run. An empty value clears the field
  // rather than writing an empty string, so "no link" reads the same as it
  // does on a note that never had one. The linked note itself is never
  // touched; the pointer lives on the planner side only.
  /** @param {string} path @param {string | null | undefined} raw @returns {Promise<string | null>} */
  async setItemLinkedNote(path, raw) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return null;
    const value = normalizeLinkedNote(raw);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      if (value) fm.linked_note = value;
      else delete fm.linked_note;
    });
    return value;
  }

  /* ---- weeks (0.14.0): the week note's two blocks ------------------------ */

  // Every week write starts here: the boundary first, the lookup second, the
  // same shape habitFile has. A path outside <root>/Weeks/ is refused before
  // any file is looked up.
  /** @param {string} iso @returns {import('obsidian').TFile | null} */
  weekFile(iso) {
    if (!WEEK_ISO_RE.test(String(iso == null ? '' : iso).trim())) throw new Error('not an ISO week');
    const path = normalizePath(this.paths().weekNote(iso));
    if (!this.paths().isWeek(path)) throw new Error('week note outside the planner Weeks folder');
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? file : null;
  }

  // This week's note, created from the template when it is missing. Creation
  // is the ONE write that touches anything outside the two sentinel blocks,
  // and it only ever writes a file that did not exist: a note already there
  // is returned as it is, never overwritten.
  /** @param {string} iso @returns {Promise<import('obsidian').TFile | null>} */
  async ensureWeekNote(iso) {
    const existing = this.weekFile(iso);
    if (existing) return existing;
    await this.ensureFolder(this.paths().weeks);
    const path = normalizePath(this.paths().weekNote(iso));
    try {
      await this.app.vault.create(path, weekTemplate(iso, new Date().toISOString()));
    } catch { /* a race with another writer - the lookup below settles it */ }
    return this.weekFile(iso);
  }

  // The week as it is on disk, or null when the note does not exist yet.
  // Read through the metadata cache for the frontmatter and the vault for
  // the body, the same pair habitFromFrontmatter is fed.
  /** @param {string} iso @returns {Promise<WeekModel | null>} */
  async readWeek(iso) {
    const file = this.weekFile(iso);
    if (!file) return null;
    const cache = this.app.metadataCache.getFileCache(file);
    const body = await this.app.vault.read(file);
    return weekFromNote(cache && cache.frontmatter, body, file.path);
  }

  // Every body write runs inside vault.process on the bytes on disk, so two
  // fast taps cannot clobber each other, and every one of them is a pure
  // function of those bytes.
  /** @param {string} iso @param {(data: string) => string} fn */
  async writeWeekBody(iso, fn) {
    const file = await this.ensureWeekNote(iso);
    if (!file) throw new Error('the week note could not be created');
    await this.app.vault.process(file, (data) => fn(data));
    // The week tab re-reads on this signal (emitModelChanged), which is also
    // what carries a hand edit in another pane back into the tab.
    this.emitModelChanged(file.path);
    return file;
  }

  // 1.10.0: the week note's priorities and highlights are read, never
  // written: Weekly Goals (tasks) took their place. The lines already there
  // stay as written; api.week().legacy and the week tab show them.

  // 1.1.0: the board on a mode and a day, opened when it is not.
  /** @param {string} mode @param {string | null} [day] */
  async openBoardOn(mode, day) {
    await this.openBoard();
    const leaf = this.plannerTab(BOARD_VIEW_TYPE);
    // 1.5.0: a board left open from the last session is a deferred view
    // until it is shown; load it, so the mode and the day reach the board.
    if (leaf && typeof leaf.loadIfDeferred === 'function') { try { await leaf.loadIfDeferred(); } catch { /* an older Obsidian has no deferred views */ } }
    if (leaf && leaf.view instanceof PlannerBoardView) {
      const v = leaf.view;
      const at = day || todayStr();
      v.mode = mode === 'day' || mode === 'today' ? mode : 'week';
      // 1.13.1 (ICOR-52): the day asked for is the day shown, whatever the
      // board showed last: a narrow pane's picked day follows it, and the
      // Calendar lens moves to it in the range it has.
      const shown = boardShownOn(v, at);
      v.narrowDay = shown.narrowDay;
      if (shown.cal) v.cal = shown.cal;
      v.setDay(at);
      // 1.23.6 (ICOR-79): the keyboard on this mode's card (the Today list's first row), not the one it had.
      v.landOnBoard();
    }
  }

  // The Highlight of the Day (1.10.0): the Weekly Goal planned on `day`,
  // the first by board order, as the API hands it out, or null.
  /** @param {string} day @param {ApiContext} [ctx] */
  highlightOf(day, ctx) {
    return highlightGoalOn(this.weeklyGoalsOf(isoWeekOf(day), ctx), day);
  }

  // Set a day's Highlight: pick one of the week's Weekly Goals and plan it
  // on that day. With none yet, say how to make one.
  // 1.12.0: the Highlight picker: this week's Weekly Goals first (moved to
  // the day, same half), then tasks to star, then tasks to link first.
  // Without a day (the tray) it only stars.
  /** @param {string | null} [day] */
  promptHighlight(day) {
    new HighlightPickerModal(this.app, this, { day: day || null }).open();
  }

  // Plan a Weekly Goal on `day`, which makes it that day's Highlight.
  /** @param {string} path @param {string} day */
  async setHighlightGoal(path, day) {
    const today = todayStr();
    // The Highlight is the first Weekly Goal of the day by board order: one
    // already on that day keeps its place, and this one goes before it.
    const others = this.allItems().filter((it) => it.weeklyGoal && it.plannedDay === day && it.path !== path);
    const half = others.length ? 'am' : (day === today ? currentHalf(this.splitHour()) : 'am');
    const firstAm = others.filter((it) => it.plannedHalf !== 'pm').map((it) => it.plannedOrder || 0);
    const order = firstAm.length ? Math.min(...firstAm) - 1 : Date.now();
    await this.assignItem(path, day, half, order);
    const item = this.itemAt(path);
    new Notice(`Planner: "${item ? item.title : 'the Weekly Goal'}" is ${day === today ? "today's" : `${fmtDayLabelShown(day)}'s`} Highlight.`);
  }

  // Tick the day's Highlight, or untick it (the board's box, as a command).
  /** @param {string} day */
  async tickHighlight(day) {
    const hl = this.highlightOf(day);
    if (!hl) { new Notice("Planner: there is no Highlight today yet. Plan one of this week's Weekly Goals on today first."); return; }
    await this.toggleDoneLocal(hl.path);
    new Notice(!hl.done ? `Planner: done, "${hl.title}".` : `Planner: "${hl.title}" is open again.`);
  }

  // The task the command palette acts on: the open task page, or the
  // planner task note in the active editor. Null when there is none.
  /** @returns {string | null} */
  activeTaskPath() {
    const ws = this.app.workspace;
    const view = typeof ws.getActiveViewOfType === 'function' ? ws.getActiveViewOfType(PlannerTaskView) : null;
    if (view && view.path) return view.path;
    const file = typeof ws.getActiveFile === 'function' ? ws.getActiveFile() : null;
    if (file instanceof TFile && this.paths().isInside(file.path) && itemFromFile(this.app, file)) return file.path;
    return null;
  }

  // The task note at `path` as the planner reads it, or null.
  /** @param {string | null | undefined} path @returns {PlannerItem | null} */
  itemAt(path) {
    const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
    return file instanceof TFile ? itemFromFile(this.app, file) : null;
  }

  // The task a "this task" command acts on (1.2.0): the card that has the
  // keyboard focus in the board or the tray, when that view is the active
  // one (the palette takes the focus but not the view), else the open task
  // page or task note. Null when neither is a planner task.
  /** @returns {string | null} */
  commandTaskPath() {
    const ws = this.app.workspace;
    const k = this._kbCard;
    if (k && k.el && k.el.isConnected && typeof ws.getActiveViewOfType === 'function') {
      const view = ws.getActiveViewOfType(PlannerBoardView) || ws.getActiveViewOfType(PlannerTrayView);
      if (view && view.contentEl && view.contentEl.contains(k.el) && this.itemAt(k.path)) return k.path;
    }
    const path = this.activeTaskPath();
    return path && this.itemAt(path) ? path : null;
  }

  // Remember the card that took the focus (by Tab or a click), for the
  // commands above and for the focus to come back after a repaint.
  /** @param {string} path @param {HTMLElement | null} el */
  noteFocusedCard(path, el) { this._kbCard = { path, el, at: Date.now() }; }

  // Plan from a command, and say where it went: from the keyboard there is
  // nothing else to see.
  /** @param {string} path @param {string} day @param {string | null} [half] */
  async planOnAndSay(path, day, half) {
    const today = todayStr();
    const h = half === 'am' || half === 'pm' ? half : (day === today ? currentHalf(this.splitHour()) : 'am');
    await this.assignItem(path, day, h, Date.now());
    new Notice(`Planned ${day === today ? 'today' : (day === addDays(today, 1) ? 'tomorrow' : fmtDayLabelShown(day))}, ${h === 'pm' ? 'afternoon' : 'morning'}.`);
  }

  /** @param {string} path */
  async unplanAndSay(path) {
    await this.unassignItem(path);
    new Notice('Back in the tray, not planned on a day.');
  }

  // The week tab, on the week containing `day` (today by default).
  /** @param {string | null} [iso] */
  async openWeek(iso) {
    const week = WEEK_ISO_RE.test(String(iso == null ? '' : iso).trim()) ? iso : isoWeekOf(todayStr());
    const existing = this.app.workspace.getLeavesOfType(WEEK_VIEW_TYPE);
    const leaf = existing.length ? existing[0] : this.app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: WEEK_VIEW_TYPE, active: true, state: { week } });
    void this.app.workspace.revealLeaf(leaf);
  }

  /* ---- routines (2026-09-04): the body write path ------------------------- */

  // The effective split as HH:MM: the lunch start while the lunch band is
  // on, the split time otherwise. splitHour is the same rule in whole hours.
  splitHM() {
    const s = this.settings;
    return normalizeHM(s.lunchEnabled ? s.lunchStart : s.splitTime) || '13:00';
  }

  // The routine notes, parsed. render() is synchronous and reads
  // this.routines; this fills it. The body read is cached by the file's
  // mtime, so a week render costs zero reads when nothing changed.
  /** @returns {Promise<Routine[]>} */
  async refreshRoutines() {
    /** @type {Routine[]} */
    const out = [];
    try {
      const folder = this.app.vault.getAbstractFileByPath(this.paths().routines);
      /** @type {import('obsidian').TFile[]} */
      const files = [];
      /** @param {import('obsidian').TFolder} f */
      const walk = (f) => {
        for (const c of f.children || []) {
          if (c instanceof TFolder) walk(c);
          else if (c instanceof TFile && c.extension === 'md') files.push(c);
        }
      };
      if (folder instanceof TFolder) walk(folder);
      /** @type {Set<string>} */
      const seen = new Set();
      for (const file of files) {
        const cache = this.app.metadataCache.getFileCache(file);
        const fm = /** @type {Frontmatter | undefined} */ (cache && cache.frontmatter);
        if (!fm || fm.type !== ROUTINE_TYPE) continue;
        seen.add(file.path);
        const mtime = file.stat ? file.stat.mtime : 0;
        const hit = this._routineCache.get(file.path);
        if (hit && hit.mtime === mtime) { out.push(hit.routine); continue; }
        const text = await this.app.vault.cachedRead(file);
        const routine = parseRoutineNote(fm, text, file.path);
        if (!routine) continue;
        routine.file = file;
        this._routineCache.set(file.path, { mtime, routine });
        out.push(routine);
      }
      for (const key of Array.from(this._routineCache.keys())) if (!seen.has(key)) this._routineCache.delete(key);
    } catch { /* an unreadable note is skipped; the next change re-reads it */ }
    this.routines = out;
    this.touchApi();
    return out;
  }

  // The day's routine instances for the board and the agenda.
  /** @param {string} day */
  routinesFor(day) {
    if (this.settings.routinesEnabled === false) return [];
    return routineOccurrences(this.routines || [], day, this.splitHM(), routineDefaultsOf(this.settings));
  }

  // Every log write goes through vault.process: the transform runs on the
  // bytes on disk, atomically, never on a body read a moment earlier. The
  // write asserts its own folder: a path outside Routines is refused here,
  // whatever the caller believed.
  /** @param {string} path @param {(data: string) => string} fn */
  async processRoutine(path, fn) {
    if (!this.paths().isRoutine(path)) throw new Error('routine note outside the planner folder');
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error('the routine note is gone');
    await this.app.vault.process(file, fn);
  }
  /** @param {string} path @param {string} day @param {number} index @param {boolean} next @param {number} total */
  toggleRoutineStep(path, day, index, next, total) {
    return this.processRoutine(path, (data) => routineLogAfterStep(data, day, index, next, total));
  }
  /** @param {string} path @param {string} day */
  skipRoutine(path, day) { return this.processRoutine(path, (data) => routineLogSkipped(data, day)); }
  /** @param {string} path @param {string} day */
  unskipRoutine(path, day) { return this.processRoutine(path, (data) => routineLogReset(data, day)); }
  /** @param {string} path @param {string} day */
  resetRoutineDay(path, day) { return this.processRoutine(path, (data) => routineLogReset(data, day)); }

  /** @param {string} path @param {boolean} active */
  async setRoutineActive(path, active) {
    if (!this.paths().isRoutine(path)) throw new Error('routine note outside the planner folder');
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.active = !!active; });
  }

  // New routine (1.21.0, ICOR-77): no dialog. The routine is made at once as
  // "Untitled routine" with the old dialog's defaults (morning, the morning
  // times, the default weekdays), and the routines list in the settings shows
  // its row with the name in edit. Its fields are in its note and in Context.
  async openNewRoutine() {
    const path = await this.newInstantRoutine();
    if (!path) return null;
    await IcorKit.openSettings(this.app, this.manifest.id);
    return path;
  }
  async newInstantRoutine() {
    try {
      const folder = this.paths().routines;
      const name = IcorKit.untitledName('routine', (n) => !!this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${n}.md`)));
      const path = await this.createRoutine(routineInstantInput(name, this.settings), { quiet: true });
      /** @type {string | null} the routine whose name the settings list has in edit */
      this._editRoutine = path;
      return path;
    } catch (e) {
      const err = /** @type {Error} */ (e);
      new Notice(`Planner: the routine could not be made (${(err && err.message) || err}).`);
      return null;
    }
  }
  // The name typed in the routines list: the note is renamed through
  // Obsidian (links follow) and `name` follows. Empty keeps the name it has.
  /** @param {string} path @param {string} typed */
  async renameRoutine(path, typed) {
    this._editRoutine = null;
    const file = this.app.vault.getAbstractFileByPath(path);
    const name = IcorKit.safeName(typed || '');
    if (!(file instanceof TFile) || !name || name === file.basename) return path;
    const dir = file.parent ? file.parent.path : '';
    const target = normalizePath(dir && dir !== '/' ? `${dir}/${name}.md` : `${name}.md`);
    if (this.app.vault.getAbstractFileByPath(target) || IcorKit.takenName(/** @type {Array<import('obsidian').TAbstractFile & { basename?: string }>} */ (file.parent && file.parent.children || []).map((c) => c.basename || c.name), name, file.basename)) {
      new Notice(`Planner: a routine called ${name} exists already.`);
      return path;
    }
    await this.app.fileManager.renameFile(file, target);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.name = name; });
    // As createRoutine: the settings list redraws at once, before the
    // metadata cache has indexed the renamed note, so the cache moves now.
    // mtime 0 makes the next refresh read the note again.
    const was = (this.routines || []).find((r) => r.path === path);
    if (was) {
      const routine = Object.assign({}, was, { path: target, name, file });
      this._routineCache.delete(path);
      this._routineCache.set(target, { mtime: 0, routine });
      this.routines = this.routines.map((r) => (r.path === path ? routine : r));
      this.touchApi();
    }
    this.emitModelChanged(target, 'routine');
    return target;
  }

  // Creates the note and returns its path. The parsed routine is put into
  // the cache right away from the text just written, so the settings list
  // and the board show it before the metadata cache has indexed the file;
  // the changed hook re-reads it when that happens (same mtime: no read).
  /** @param {RoutineInput} input @param {{ quiet?: boolean }} [opts] */
  async createRoutine(input, opts) {
    const v = validateRoutineInput(input);
    if (!v.ok) throw new Error(v.error);
    const folder = this.paths().routines;
    await this.ensureFolder(folder);
    const base = safeBasename(input.name);
    let path = normalizePath(`${folder}/${base}.md`);
    for (let n = 2; this.app.vault.getAbstractFileByPath(path) && n < 50; n++) {
      path = normalizePath(`${folder}/${base}-${n}.md`);
    }
    const nowIso = new Date().toISOString();
    const text = routineTemplate(input.name, input.type, input.weekdays,
      { start: input.start, end: input.end }, { steps: input.steps, nowIso });
    const file = await this.app.vault.create(path, text);
    const fm = {
      type: ROUTINE_TYPE, name: String(input.name).trim(), routine_type: routineTypeOf(input.type),
      start: normalizeHM(input.start), end: normalizeHM(input.end),
      weekdays: normalizeWeekdays(input.weekdays), active: true, created_at: nowIso,
    };
    const routine = parseRoutineNote(fm, text, path);
    if (routine && file instanceof TFile) {
      routine.file = file;
      this._routineCache.set(path, { mtime: file.stat ? file.stat.mtime : 0, routine });
      this.routines = (this.routines || []).filter((r) => r.path !== path).concat([routine]);
      this.touchApi();
    }
    this.emitModelChanged(path, 'routine');
    if (!(opts && opts.quiet)) new Notice(`Planner: created the routine "${fm.name}".`);
    return path;
  }

  /* ---- habits (0.21.0): the My Life habit is the habit ------------------ */
  // The habits module's plugin half. The views read this.habits and
  // habitsFor(); every write is one of the methods below.

  // Where the old check-in logs lived until 1.9.0: <planner folder>/Habits.
  // Read only to merge them into their habit notes; never made again.
  habitsFolder() { return this.paths().habits; }
  // Where New habit puts a habit: the My Life Habits folder (setting).
  habitsImportFolder() { return habitsImportFolderOf(this.settings); }
  // The open task circle's colour (1.21.0): the schema's colour for the
  // task type (planner-item), as the kit reads it (a theme variable with
  // the schema's light behind it), or null without one.
  taskRingColor() {
    try { const c = IcorKit.typeColor(this.app, TASK_RING_TYPE); return c && c.textVar ? c.textVar : null; } catch { return null; }
  }
  /** @param {Document | null} [doc] @param {boolean} [off] */
  applyTaskRing(doc, off) {
    /** @type {Set<Document>} */
    const docs = new Set();
    if (doc) docs.add(doc);
    else {
      if (typeof document !== 'undefined') docs.add(document);
      try { this.app.workspace.iterateAllLeaves((l) => { const d = l && l.view && l.view.containerEl && l.view.containerEl.ownerDocument; if (d) docs.add(d); }); } catch (e) { void e; }
    }
    const v = off ? null : this.taskRingColor();
    for (const d of docs) {
      const b = d && d.body;
      if (!b || !b.style) continue;
      if (v) b.style.setProperty(TASK_RING_VAR, v); else b.style.removeProperty(TASK_RING_VAR);
    }
    return v;
  }

  // New habit (1.21.0, ICOR-77): no dialog. The habit note is made at once
  // as "Untitled habit" in the My Life Habits folder, from the template, with
  // the old dialog's defaults (every day, from today, active), and opens
  // with the cursor in its title. Started from a goal, the goal is filled in
  // (then the caller holds it: never trashed). Cadence and goal are
  // properties under the title and in Context.
  /** @param {{ goalPath?: string | null, open?: boolean, where?: IcorKit.OpenFresh['where'] }} [opts] */
  async openNewHabit(opts) {
    const o = opts || {};
    try {
      const folder = this.habitsImportFolder();
      const at = (/** @type {string} */ n) => normalizePath(folder ? `${folder}/${n}.md` : `${n}.md`);
      const name = IcorKit.untitledName('habit', (n) => !!this.app.vault.getAbstractFileByPath(at(n)));
      const path = await this.createHabit(habitInstantInput(name, todayStr(), o.goalPath || null), { quiet: true, exactPath: at(name) });
      const file = this.app.vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) return path;
      if (instantRemembered({ goalPath: o.goalPath })) this._fresh.remember(file, await this.app.vault.read(file));
      if (o.open !== false) await this._fresh.open(file, { where: o.where || 'auto', noun: 'habit' });
      return path;
    } catch (e) {
      const err = /** @type {Error} */ (e);
      new Notice(`Planner: the habit could not be made (${(err && err.message) || err}).`);
      return null;
    }
  }

  // A habit or routine renamed away from its temporary name ("Untitled
  // habit") takes the new title as its `name`, as the template's
  // `name: {{title}}` would have. Only while `name` is still the old
  // temporary name: a name the person wrote is never overwritten.
  /** @param {import('obsidian').TAbstractFile} file @param {string} oldPath */
  async nameAfterRename(file, oldPath) {
    if (!(file instanceof TFile) || file.extension !== 'md') return;
    const oldBase = basenameOf(oldPath);
    if (!IcorKit.isTemporaryName(oldBase) || IcorKit.isTemporaryName(file.basename)) return;
    const key = `${oldPath}>${file.path}`;
    if (!this._namedAfter) this._namedAfter = /** @type {Set<string>} */ (new Set());
    if (this._namedAfter.has(key)) return;
    this._namedAfter.add(key);
    window.setTimeout(() => this._namedAfter.delete(key), 2000);
    try {
      await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
        const t = typeOf(fm);
        if ((t === HABIT_TYPE || t === ROUTINE_TYPE) && String(fm.name == null ? '' : fm.name).trim() === oldBase) fm.name = file.basename;
      });
    } catch (e) { void e; }
  }

  // The field a habit links its goals in, from the vault's schema (1.2.0).
  async habitGoalField() {
    // 1.4.0: through the one schema read (the ICOR kit section).
    return habitGoalFieldOf(await this.vaultSchema(true));
  }

  // The goal notes New habit offers (1.2.0).
  // 1.25.0 (ICOR-83): from the index's goal notes (a superset of what goalChoicesOf keeps), not every note.
  goalChoices() {
    const entries = this.vaultIndex().notes().map((n) => ({ path: n.path, basename: n.basename, type: n.type }));
    return goalChoicesOf(entries, this.paths().root, this.templatesFolder());
  }

  // A link to `file` written from the note at `fromPath`: the shortest
  // name that finds it, as Obsidian writes links.
  /** @param {import('obsidian').TFile} file @param {string} [fromPath] */
  linkTo(file, fromPath) {
    const mc = this.app.metadataCache;
    const text = mc && typeof mc.fileToLinktext === 'function'
      ? mc.fileToLinktext(file, fromPath || '', true)
      : file.path.replace(/\.md$/i, '');
    return `[[${text}]]`;
  }

  // Every `type: habit` note in the vault, its check-ins read from its own
  // "## Check-ins" table. A note under the planner folder is never a habit.
  // An old log not merged yet (before 1.9.0) is read beside its habit; the
  // old planner habit notes (before 0.21.0) are listed apart, for the move.
  // Cached by the note's mtime (and an old log's).
  /** @returns {Promise<Habit[]>} */
  async refreshHabits() {
    /** @type {Habit[]} */
    const out = [];
    /** @type {TFile[]} */
    const legacy = [];
    try {
      // 1.25.0 (ICOR-83): the planner's Habits folder and the index's habit notes, not every note of the vault (a
      // check-in walked all 20,000 three times). The same tests pick from them as before.
      const { inHabits, habitFiles } = this.habitSources();
      /** @param {TFile} f @returns {Frontmatter | undefined} */
      const fmOf = (f) => ((this.app.metadataCache.getFileCache(f) || {}).frontmatter);
      for (const f of inHabits) {
        if (habitPathInside(this.settings, f.path) && isLegacyHabitFrontmatter(fmOf(f)) && habitBasenameOk(f.basename)) legacy.push(f);
      }
      const olds = this.oldHabitLogs(inHabits, habitFiles);
      /** @type {Set<string>} */
      const seen = new Set();
      const templates = this.templatesFolder();
      for (const f of habitFiles) {
        if (!habitPlaceOk(f.path, this.paths().root, templates)) continue;
        const fm = fmOf(f);
        if (!isHabitFrontmatter(fm) || !habitBasenameOk(f.basename)) continue;
        seen.add(f.path);
        const logs = olds.get(f.path) || [];
        const stamp = [`${f.stat ? f.stat.mtime : 0}`].concat(logs.map((l) => `${l.path}:${l.stat ? l.stat.mtime : 0}`)).join('|');
        const hit = this._habitCache.get(f.path);
        if (hit && hit.stamp === stamp) { out.push(hit.habit); continue; }
        try {
          const text = await this.app.vault.cachedRead(f);
          /** @type {string[]} */
          const oldTexts = [];
          for (const l of logs) oldTexts.push(await this.app.vault.cachedRead(l));
          const habit = habitFromFrontmatter(fm, f.path, text, oldTexts);
          if (!habit) continue;
          habit.file = f;
          habit.oldLogPaths = logs.map((l) => l.path);
          this._habitCache.set(f.path, { stamp, habit });
          out.push(habit);
        } catch { /* an unreadable note is skipped; the next change re-reads it */ }
      }
      for (const key of Array.from(this._habitCache.keys())) if (!seen.has(key)) this._habitCache.delete(key);
    } catch { /* the next change re-reads */ }
    this.habits = out;
    this.touchApi();
    /** @type {TFile[]} the old planner habit notes (before 0.21.0), for the move */
    this.legacyHabits = legacy;
    return out;
  }

  // 1.25.0 (ICOR-83): where habits and their old logs are looked for: the notes under the planner's Habits folder and
  // the index's habit notes, while the index watches the vault; every note of the vault otherwise (a Planner that
  // never loaded, a test), as before. Each is a superset of what the callers then pick, so they pick the same.
  /** @returns {{ inHabits: TFile[], habitFiles: TFile[] }} */
  habitSources() {
    const idx = this.vaultIndex();
    if (!idx.live) {
      const files = this.app.vault.getMarkdownFiles ? this.app.vault.getMarkdownFiles() : [];
      return { inHabits: files, habitFiles: files };
    }
    /** @type {TFile[]} */
    const inHabits = [];
    /** @param {import('obsidian').TFolder} folder */
    const walk = (folder) => {
      for (const c of folder.children || []) {
        if (c instanceof TFolder) walk(c);
        else if (c instanceof TFile && /\.md$/i.test(c.path)) inHabits.push(c);
      }
    };
    const dir = this.app.vault.getAbstractFileByPath(this.paths().habits);
    if (dir instanceof TFolder) walk(dir);
    /** @type {TFile[]} */
    const habitFiles = [];
    for (const n of idx.notes()) {
      if (n.type !== HABIT_TYPE) continue;
      const f = this.app.vault.getAbstractFileByPath(n.path);
      if (f instanceof TFile) habitFiles.push(f);
    }
    return { inHabits, habitFiles };
  }

  // The old check-in logs (before 1.9.0), by the habit note they belong to:
  // habit path -> [file]. A log is a note under <planner folder>/Habits/
  // whose `habit` link names a habit, or, without one, a note named
  // "<habit> log" there. The old planner habit notes (before 0.21.0) are not
  // logs (the Move in the HABITS tab takes them). Only the metadata cache
  // is asked; nothing is read.
  /** @param {TFile[]} [files] @param {TFile[]} [habitFiles] @returns {Map<string, TFile[]>} */
  oldHabitLogs(files, habitFiles) {
    /** @type {Map<string, TFile[]>} */
    const out = new Map();
    const src = files ? null : this.habitSources();
    const all = files || src.inHabits;
    const habitsAll = habitFiles || (src ? src.habitFiles : all);
    /** @param {TFile} f @returns {Frontmatter | undefined} */
    const fmOf = (f) => ((this.app.metadataCache.getFileCache(f) || {}).frontmatter);
    const templates = this.templatesFolder();
    /** @param {TFile | null} f @returns {f is TFile} */
    const isHabitNote = (f) => !!f && habitPlaceOk(f.path, this.paths().root, templates) && isHabitFrontmatter(fmOf(f)) && habitBasenameOk(f.basename);
    /** @type {Map<string, TFile> | null} */
    let byName = null;
    for (const f of all) {
      if (!habitPathInside(this.settings, f.path)) continue;
      const fm = fmOf(f);
      const type = typeOf(fm);
      if (type && type !== HABIT_LOG_TYPE) continue;
      let habit = type === HABIT_LOG_TYPE ? linkedFileOf(this.app, fm.habit, f.path) : null;
      if (!isHabitNote(habit)) {
        const m = /^(.+) log(?: \d+)?$/.exec(f.basename);
        if (!m) continue;
        if (!byName) {
          byName = new Map();
          for (const h of habitsAll) if (isHabitNote(h) && !byName.has(h.basename)) byName.set(h.basename, h);
        }
        habit = byName.get(m[1]) || null;
        if (!habit) continue;
      }
      if (!out.has(habit.path)) out.set(habit.path, []);
      out.get(habit.path).push(f);
    }
    return out;
  }

  // The move (1.9.0): every old check-in log merged into its habit note
  // (habitNoteWithOldCheckins), then sent to the trash Obsidian's settings
  // name, and the planner's Habits folder removed once it is empty. Run on
  // load. A log whose merge cannot be written, or whose rows are not all in
  // the note afterwards, stays where it is (said once in the console) and is
  // still read beside its habit. One Notice when anything moved. Returns the
  // number of logs moved.
  async moveHabitLogs() {
    let moved = 0;
    for (const [habitPath, logs] of this.oldHabitLogs()) {
      let habitFile = null;
      try { habitFile = this.habitFile(habitPath); } catch { continue; }
      for (const log of logs) if (await this.moveHabitLog(habitFile, log)) moved++;
    }
    await this.afterHabitLogMove(moved);
    return moved;
  }
  // The same for one habit, when it is first touched (a check-in).
  /** @param {TFile} habitFile */
  async moveHabitLogsOf(habitFile) {
    const logs = this.oldHabitLogs().get(habitFile.path) || [];
    if (!logs.length) return 0;
    let moved = 0;
    for (const log of logs) if (await this.moveHabitLog(habitFile, log)) moved++;
    await this.afterHabitLogMove(moved);
    return moved;
  }
  // One log into one habit note. True when it moved.
  /** @param {TFile} habitFile @param {TFile} log @returns {Promise<boolean>} */
  async moveHabitLog(habitFile, log) {
    try {
      const target = this.habitFile(habitFile.path);
      if (!habitPathInside(this.settings, log.path)) throw new Error('not an old log of the planner');
      const oldText = await this.app.vault.read(log);
      await this.app.vault.process(target, (data) => habitNoteWithOldCheckins(data, oldText));
      if (!checkinsHold(await this.app.vault.read(target), oldText)) throw new Error('its rows are not all in the habit note after the write');
      await this.app.fileManager.trashFile(log);
      return true;
    } catch (e) {
      const err = /** @type {Error} */ (e);
      if (!this._habitMoveWarned) this._habitMoveWarned = /** @type {Set<string>} */ (new Set());
      if (!this._habitMoveWarned.has(log.path)) {
        this._habitMoveWarned.add(log.path);
        console.warn(`ICOR Planner: could not move the check-ins in "${log.path}" into "${habitFile.path}" (${(err && err.message) || err}). The old note stays where it is and is still read.`);
      }
      return false;
    }
  }
  // After a move: the emptied folder goes, the habits are read again, and
  // the member hears it once.
  /** @param {number} moved */
  async afterHabitLogMove(moved) {
    await this.removeEmptyHabitsFolder();
    if (!moved) return;
    await this.refreshHabits();
    this.emitModelChanged();
    if (!this._habitMoveSaid) {
      this._habitMoveSaid = true;
      new Notice('Habit check-ins now live in each habit note.');
    }
  }
  // <planner folder>/Habits, removed when nothing is left in it. Obsidian
  // 1.15 refuses vault.delete on a folder without force ("Path is a
  // directory: rm returned EISDIR"), so force is passed; the children check
  // above it is what keeps a folder with anything in it.
  async removeEmptyHabitsFolder() {
    const folder = this.app.vault.getAbstractFileByPath(this.habitsFolder());
    if (!(folder instanceof TFolder) || (folder.children || []).length) return false;
    try { await this.app.vault.delete(folder, true); return true; } catch { return false; }
  }

  // Obsidian's templates folder (the core Templates plugin), or null.
  /** @returns {string | null} */
  templatesFolder() {
    try {
      const t = /** @type {AppWithCorePlugins} */ (this.app).internalPlugins && /** @type {AppWithCorePlugins} */ (this.app).internalPlugins.getPluginById && /** @type {AppWithCorePlugins} */ (this.app).internalPlugins.getPluginById('templates');
      const folder = t && t.instance && t.instance.options && t.instance.options.folder;
      return folder ? String(folder) : null;
    } catch { return null; }
  }

  // The day's habit rows for the board block and the agenda.
  /** @param {string} day @param {string} [today] */
  habitsFor(day, today) {
    if (this.settings.habitsEnabled === false) return [];
    return habitOccurrences(this.habits || [], day, today || todayStr(), { streaks: this.settings.habitStreaks !== false });
  }

  // Every write to a habit note starts here. A path under the planner
  // folder is refused before any file is looked up (that is the planner's
  // own ground, never a habit); a note that is not `type: habit` is refused
  // after the lookup.
  /** @param {unknown} path @returns {TFile} */
  habitFile(path) {
    if (typeof path !== 'string' || !/\.md$/i.test(path) || this.paths().isInside(path)) throw new Error('not a My Life habit note');
    if (!habitPlaceOk(path, this.paths().root, this.templatesFolder())) throw new Error('not a My Life habit note');
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) throw new Error('the habit note is gone');
    const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
    if (!isHabitFrontmatter(fm)) throw new Error('not a My Life habit note');
    return file;
  }
  // The check-in: one row in the "## Check-ins" table at the end of the
  // habit note, the section added on the first check. An old log of this
  // habit is merged in first (moveHabitLogsOf). Nothing else of the note is
  // written.
  /** @param {string} path @param {string} day @param {boolean} next */
  async toggleHabit(path, day, next) {
    const file = this.habitFile(path);
    await this.moveHabitLogsOf(file);
    if (!next && !logRowFor(parseLogTable(await this.app.vault.read(file), HABIT_LOG_SENTINEL), day)) return;
    await this.app.vault.process(file, (data) => habitLogAfterCheck(data, day, next));
  }
  // The weekday toggles: cadence_days, on a weekly habit only.
  /** @param {string} path @param {unknown} days */
  async setHabitDays(path, days) {
    const file = this.habitFile(path);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      if (normalizeCadence(fm.cadence) !== 'weekly') throw new Error('only a weekly habit takes weekdays');
      fm.cadence_days = normalizeWeekdays(days);
    });
  }
  // The cadence dropdown: the cadence and the fields it reads, nothing else
  // (applyHabitCadence).
  /** @param {string} path @param {string} cadence */
  async setHabitCadence(path, cadence) {
    const file = this.habitFile(path);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { applyHabitCadence(fm, cadence); });
  }
  // The day-of-month field: month_day, on a monthly habit only, 1 to 28.
  /** @param {string} path @param {unknown} day */
  async setHabitMonthDay(path, day) {
    const file = this.habitFile(path);
    const n = monthDayOf(day);
    if (n === null) throw new Error(`the day of the month is 1 to ${HABIT_MONTH_DAY_MAX}`);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      if (normalizeCadence(fm.cadence) !== 'monthly') throw new Error('only a monthly habit takes a day of the month');
      fm.month_day = n;
    });
  }
  // Pause, resume, abandon, restart: status and nothing else.
  /** @param {string} path @param {string | null | undefined} status */
  async setHabitStatus(path, status) {
    const file = this.habitFile(path);
    const s = String(status == null ? '' : status).trim().toLowerCase();
    if (!HABIT_STATUSES.includes(s)) throw new Error(`unknown habit status "${status}"`);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.status = s; });
  }
  // Rename: the name field, and the file in its own folder when its safe
  // name changes, through fileManager.renameFile so every link to it follows
  // (a link in a task or a canvas included). Returns the path afterwards.
  /** @param {string} path @param {string | null | undefined} name @returns {Promise<string>} */
  async renameHabit(path, name) {
    const file = this.habitFile(path);
    const clean = String(name == null ? '' : name).trim();
    if (!clean) throw new Error('Give the habit a name.');
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.name = clean; });
    const base = safeBasename(clean);
    if (base === file.basename) return path;
    const folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const next = this.freeHabitPath(base, folder);
    await this.app.fileManager.renameFile(file, next);
    return next;
  }
  // The first free path for a habit basename in a folder (the My Life
  // Habits folder by default).
  /** @param {string} base @param {string | null} [folder] */
  freeHabitPath(base, folder) {
    const dir = folder == null ? this.habitsImportFolder() : folder;
    const at = (/** @type {string} */ name) => normalizePath(dir ? `${dir}/${name}.md` : `${name}.md`);
    let path = at(base);
    for (let n = 2; this.app.vault.getAbstractFileByPath(path) && n < 50; n++) path = at(`${base}-${n}`);
    return path;
  }
  // New habit: a My Life habit note in the My Life Habits folder, from the
  // scaffold's template. Put into the cache at once, so the tab shows it
  // before the metadata cache has indexed it. Returns the path.
  /**
   * @param {import('./model/habits.js').HabitInput & { name: string, goals?: string[] }} input
   * @param {{ lenient?: boolean, exactPath?: string, quiet?: boolean }} [opts] @returns {Promise<string>}
   */
  async createHabit(input, opts) {
    const o = opts || {};
    const v = validateHabitInput(input, { lenient: !!o.lenient });
    if (!v.ok) throw new Error(v.error);
    const folder = this.habitsImportFolder();
    if (!(this.app.vault.getAbstractFileByPath(folder))) {
      try { await this.app.vault.createFolder(folder); } catch { /* made meanwhile */ }
    }
    const path = o.exactPath && !this.app.vault.getAbstractFileByPath(o.exactPath) ? o.exactPath : this.freeHabitPath(safeBasename(input.name), folder);
    const today = todayStr();
    const lenient = !!o.lenient;
    // 1.2.0: the goal it carries, chosen in the dialog (a goal note's path),
    // as a link in the field the vault's schema names.
    const goalField = await this.habitGoalField();
    const goalFile = input.goalPath ? this.app.vault.getAbstractFileByPath(input.goalPath) : null;
    const goals = goalFile instanceof TFile ? [this.linkTo(goalFile, path)] : (Array.isArray(input.goals) ? input.goals : []);
    const spec = { ...input, goals };
    const text = habitTemplate(spec, { today, lenient, goalField });
    const file = await this.app.vault.create(path, text);
    const habit = habitFromFrontmatter(habitFrontmatterOf(spec, { today, lenient, goalField }), path, text);
    if (habit && file instanceof TFile) {
      habit.file = file;
      this._habitCache.set(path, { stamp: null, habit });
      this.habits = (this.habits || []).filter((h) => h.path !== path).concat([habit]);
      this.touchApi();
    }
    this.emitModelChanged(path, 'habit');
    if (!o.quiet) new Notice(`Planner: created the habit "${habit ? habit.name : input.name}" in ${folder}.`);
    return path;
  }

  // The move (0.21.0): each planner habit note from before 0.21.0 onto its
  // My Life habit, found by the note's linked_note, by a My Life note whose
  // planner_habit links to it, or by name; one is made from the template
  // when none fits. Per note, in this order: the fields onto the My Life
  // habit (habitMovePatch, and planner_habit removed), the pointer line out
  // of its body, the log table into its check-ins (1.9.0), the planner note
  // to the trash. Each step is safe to redo, and the planner note goes last,
  // so a move that stops halfway is finished by pressing Move again.
  // Returns { moved, created, failed }.
  async moveLegacyHabits() {
    /** @type {{ moved: number, created: number, failed: string[] }} */
    const result = { moved: 0, created: 0, failed: [] };
    await this.refreshHabits();
    /** @param {TFile} f @returns {Frontmatter} */
    const fmOf = (f) => ((this.app.metadataCache.getFileCache(f) || {}).frontmatter) || {};
    const myLife = (this.app.vault.getMarkdownFiles ? this.app.vault.getMarkdownFiles() : [])
      .filter((f) => habitPlaceOk(f.path, this.paths().root, this.templatesFolder()) && isHabitFrontmatter(fmOf(f)));
    for (const lf of (this.legacyHabits || []).slice()) {
      try {
        if (!habitPathInside(this.settings, lf.path)) continue;
        const lfm = fmOf(lf);
        const ltext = await this.app.vault.read(lf);
        const linked = linkedFileOf(this.app, lfm.linked_note, lf.path);
        const name = hasValue(lfm.name) ? String(lfm.name).trim() : lf.basename;
        let target = linked && isHabitFrontmatter(fmOf(linked)) ? linked : null;
        if (!target) target = myLife.find((f) => { const t = linkedFileOf(this.app, fmOf(f).planner_habit, f.path); return t && t.path === lf.path; }) || null;
        if (!target) target = myLife.find((f) => f.basename === lf.basename || String(fmOf(f).name || '').trim() === name) || null;
        if (!target) {
          const path = await this.createHabit({ name, cadence: normalizeCadence(lfm.cadence), cadenceDays: lfm.cadence_days, monthDay: lfm.month_day, startedOn: lfm.started_on }, { quiet: true, lenient: true });
          target = this.app.vault.getAbstractFileByPath(path);
          if (!(target instanceof TFile)) throw new Error('the new habit note did not appear');
          result.created++;
        }
        const keyElement = linked && typeOf(fmOf(linked)) === KEY_ELEMENT_TYPE ? linked.basename : null;
        const patch = habitMovePatch(lfm, fmOf(target), { keyElement });
        await this.app.fileManager.processFrontMatter(target, (/** @type {Frontmatter} */ fm) => {
          for (const [k, v] of Object.entries(patch)) fm[k] = v;
          delete fm.planner_habit;
        });
        await this.app.vault.process(target, (data) => withoutHabitPointer(data));
        const block = habitLogBlockOf(stripFrontmatter(ltext));
        if (block && parseLogTable(block, HABIT_LOG_SENTINEL).rows.length) {
          await this.app.vault.process(target, (data) => habitNoteWithOldCheckins(data, block));
          if (!checkinsHold(await this.app.vault.read(target), block)) throw new Error('the check-ins are not all in the habit note');
        }
        await this.app.fileManager.trashFile(lf);
        result.moved++;
      } catch (e) {
        const err = /** @type {Error} */ (e);
        result.failed.push(`${lf.basename}: ${(err && err.message) || err}`);
      }
    }
    await this.refreshHabits();
    this.emitModelChanged();
    new Notice(habitMoveSummaryText(result));
    return result;
  }

  /* ---- manual items: the write path with no API key in front of it ------- */

  // Create one manual task and return its path (or null on an empty title).
  // Deliberately the same shape as createItemFile's output so the board, the
  // tray, the drag logic and the card menu cannot tell the difference.
  /** @param {string | null | undefined} title @param {ManualItemOptions} [opts] @returns {Promise<string | null>} */
  async addManualItem(title, opts) {
    const clean = String(title == null ? '' : title).trim();
    if (!clean) return null;
    const folder = this.paths().sourceFolder(MANUAL_SOURCE);
    // The one folder this note goes into, and no other (1.1.0): a first task
    // no longer makes the folders of sources nobody connected.
    await this.ensureFolder(folder);
    const fm = manualItemFrontmatter(clean, manualExternalId(), new Date().toISOString());
    if (opts && opts.day) {
      fm.planned_day = opts.day;
      fm.planned_half = opts.half === 'pm' ? 'pm' : 'am';
      fm.planned_order = Number.isFinite(opts.order) ? opts.order : Date.now();
    }
    // Quick add (0.20.0): the priority and the due date the line named.
    if (opts && Number.isFinite(opts.priority)) fm.priority = clampPriorityRank(opts.priority);
    if (opts && typeof opts.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(opts.due)) fm.due = opts.due;
    // 1.1.0: how long it takes, and the note it is for (the API's linkedNote).
    if (opts && durationMinutesOf(opts.duration) != null) fm.duration_minutes = durationMinutesOf(opts.duration);
    if (opts && opts.linkedNote) fm.linked_note = normalizeLinkedNote(opts.linkedNote);
    // 1.4.0: a Speedy, said or under 15 minutes.
    if (opts && (opts.kind === 'speedy' || opts.kind === 'task')) fm.kind = opts.kind;
    // 1.12.0: a * in the add field makes it a Weekly Goal at once.
    if (opts && opts.weeklyGoal === true) fm.weekly_goal = true;
    // 1.13.0: named by its title alone ("Call the plumber.md"); the id lives
    // in the note (external_id), which is all the Planner looks a task up by.
    // A name in use gets a short " (2)" (manualTaskBasename).
    const path = normalizePath(`${folder}/${manualTaskBasename(clean, (b) => this.taskNameTaken(folder, b))}.md`);
    try {
      await this.app.vault.create(path, manualItemText(fm));
    } catch (e) {
      const err = /** @type {Error} */ (e);
      new Notice(`Planner: could not create the task (${(err && err.message) || 'unknown error'}).`);
      return null;
    }
    // No shadow entry: a manual item has no source baseline, and detectAndPush
    // must never find one for it.
    this.emitModelChanged(path, 'task');
    return path;
  }

  // One typed line to one task (0.20.0): the tray's field, a lane's add row
  // and the Add a task command all come here. `defaults` is where the line
  // was typed (a lane's day and half); what the line itself says wins.
  /**
   * @param {string} text
   * @param {{ day?: string | null, half?: string | null, linkedNote?: string | null, weeklyGoal?: boolean }} [defaults]
   * @returns {Promise<string | null>}
   */
  async addQuickTask(text, defaults) {
    const parsed = parseQuickAdd(text, { today: todayStr(), splitHour: this.splitHour() });
    if (!parsed.title) return null;
    const d = defaults || {};
    const day = parsed.day || d.day || null;
    const half = parsed.day ? parsed.half : (d.half || parsed.half);
    return this.addManualItem(parsed.title, {
      day, half, priority: parsed.priority == null ? undefined : parsed.priority,
      due: parsed.due || undefined, duration: parsed.duration || undefined,
      kind: kindOfParsed(parsed),
      linkedNote: d.linkedNote || undefined, weeklyGoal: d.weeklyGoal === true,
    });
  }

  // The API's addTask (1.1.0; the contract is api.addTask in onload). The
  // same note as Add a task: `title` is the task's words as given, `when`
  // goes through the field's reader (day, half, priority, duration, due),
  // `linkedNote` is a vault path or a link. Resolves to { path }; rejects
  // with an Error a caller can show when there is no title or no note.
  /** @param {ApiInput | null | undefined} spec */
  async apiAddTask(spec) {
    const s = spec && typeof spec === 'object' ? spec : {};
    const title = typeof s.title === 'string' ? s.title.replace(/\s+/g, ' ').trim() : '';
    if (!title) throw new Error('ICOR Planner: a task needs a title.');
    const when = typeof s.when === 'string' ? s.when : '';
    const w = /** @type {Partial<import('./model/quick-add.js').QuickAddParse>} */ (when.trim() ? parseWhen(when, { today: todayStr(), splitHour: this.splitHour() }) : {});
    const linked = typeof s.linkedNote === 'string' && s.linkedNote.trim() ? normalizeLinkedNote(s.linkedNote) : null;
    // 1.2.0: how long it takes, given apart (api.parse's durationMinutes);
    // it wins over a duration the `when` words name.
    const minutes = durationMinutesOf(s.durationMinutes);
    const path = await this.addManualItem(title, {
      day: w.day || null, half: w.half || null,
      priority: w.priority == null ? undefined : w.priority,
      due: w.due || undefined, duration: minutes != null ? minutes : (w.duration || undefined),
      linkedNote: linked || undefined,
      kind: s.kind === 'speedy' || s.kind === 'task' ? s.kind : kindOfParsed({ kind: w.kind, duration: minutes != null ? minutes : w.duration }),
    });
    if (!path) throw new Error('ICOR Planner: the task could not be created.');
    return { path };
  }

  // Set or clear how long a task takes (1.1.0). Plan-owned, so it is the
  // same write for a hand-made task and a synced one, and no sync undoes it.
  /** @param {string} path @param {import('./types/planner').FrontmatterValue} minutes */
  async setItemDuration(path, minutes) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const value = durationMinutesOf(minutes);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.duration_minutes = value; });
  }

  // Bring every left-over task to today, in the half we are in, keeping
  // their order among themselves.
  /** @param {PlannerItem[]} items */
  async planAllToday(items) {
    const today = todayStr();
    const half = currentHalf(this.splitHour());
    let order = Date.now();
    for (const it of items) await this.assignItem(it.path, today, half, order++);
  }

  // Plan one task on a day from a menu: today in the half we are in,
  // any other day in the morning, at the end of the lane.
  /** @param {string} path @param {string} day */
  async planOn(path, day) {
    const today = todayStr();
    await this.assignItem(path, day, day === today ? currentHalf(this.splitHour()) : 'am', Date.now());
  }

  // The card menu's edits (0.20.0). Each touches one field. A synced task's
  // edit goes back to its source through the push check, which a fresh
  // person-made write must reach at once, so the sync stamp goes first.
  /** @param {string} path @param {string} field @param {string | number | null} value */
  async setItemField(path, field, value) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    if (!['priority', 'due', 'title'].includes(field)) return;
    this.clearSyncWrite(path);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      // 1.14.0: the Planner's title alias goes; the file name is the title.
      if (field === 'title') {
        const aliases = taskAliasesWithout(fm.aliases, [fm.title, value]);
        if (aliases) fm.aliases = aliases;
      }
      fm[field] = value;
    });
  }

  // 1.13.0: is a task file name in use? Taken when a note of that name sits
  // anywhere in the vault (a [[link]] to it would be shared), or in the
  // folder in any letter case (macOS and Windows see one file).
  /** @param {string} folder @param {string} basename @returns {boolean} */
  taskNameTaken(folder, basename) {
    const lower = String(basename).toLowerCase();
    const dir = this.app.vault.getAbstractFileByPath(folder);
    const kids = dir instanceof TFolder ? (dir.children || []) : [];
    if (kids.some((c) => c instanceof TFile && String(c.basename || '').toLowerCase() === lower)) return true;
    if (this.app.vault.getAbstractFileByPath(normalizePath(`${folder}/${basename}.md`))) return true;
    const mc = this.app.metadataCache;
    return !!(mc && typeof mc.getFirstLinkpathDest === 'function' && mc.getFirstLinkpathDest(basename, ''));
  }

  // 1.14.0: give a task note its title as its name (" (2)" when taken).
  // Through the file manager, so links to it follow.
  /** @param {TFile} file @param {string | null | undefined} title @returns {Promise<boolean>} */
  async renameTaskToTitle(file, title) {
    if (!(file instanceof TFile)) return false;
    const clean = String(title == null ? '' : title).trim();
    if (!clean || taskNamedByTitle(file.basename, clean)) return false;
    const folder = file.parent ? file.parent.path : '';
    const next = normalizePath(`${folder}/${manualTaskBasename(clean, (b) => b !== file.basename && this.taskNameTaken(folder, b))}.md`);
    if (next === file.path || this.app.vault.getAbstractFileByPath(next)) return false;
    try { await this.app.fileManager.renameFile(file, next); return true; } catch { return false; }
  }

  // 1.14.0: the command "Name task notes by their titles". Notes named the
  // old way ("Call the bank (manual-mx7m…)") take their title as their name,
  // and the Planner's title alias goes from every task note, so the Quick
  // Switcher, Linked mentions and links show each task once, by what it
  // says, never by an id. Links follow through Obsidian's file manager, so it
  // runs only while "Automatically update internal links" is on. Nothing
  // runs on load: a person starts it. Answers what it did.
  async nameTasksByTitle() {
    const vault = /** @type {import('obsidian').Vault & { getConfig?: (key: string) => unknown }} */ (this.app.vault);
    if (typeof vault.getConfig === 'function' && vault.getConfig('alwaysUpdateLinks') !== true) {
      new Notice('Turn on Settings → Files and links → Automatically update internal links first, so links to your tasks follow their new names.', 10000);
      return { renamed: 0, cleaned: 0, refused: true };
    }
    const files = vault.getMarkdownFiles ? vault.getMarkdownFiles() : [];
    let renamed = 0;
    let cleaned = 0;
    for (const file of files) {
      if (!this.paths().isInside(file.path)) continue;
      const fm = (this.app.metadataCache.getFileCache(file) || {}).frontmatter;
      const folder = file.parent ? file.parent.path : '';
      const plan = taskNamePlan(file.basename, fm, (b) => this.taskNameTaken(folder, b));
      if (!plan) continue;
      try {
        if (plan.aliases) {
          await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ f) => {
            const next = taskAliasesWithout(f.aliases, [plan.title, titleFromBasename(file.basename)]);
            if (!next) return;
            if (next.length) f.aliases = next; else delete f.aliases;
          });
          this.markSyncWrite(file);
          cleaned++;
        }
        if (plan.rename && await this.renameTaskToTitle(file, plan.title)) renamed++;
      } catch { /* left as it is */ }
    }
    new Notice(renamed || cleaned
      ? `Named ${renamed} task note${renamed === 1 ? '' : 's'} by ${renamed === 1 ? 'its title' : 'their titles'}${cleaned ? `, ${cleaned} with no repeated title` : ''}. Links follow.`
      : 'Every task note already shows its title once.');
    return { renamed, cleaned, refused: false };
  }

  // Rename a task: its title, and its file follows (1.14.0: any task, made
  // here or synced, old name or new; the Planner finds a task by its id).
  /** @param {string} path @param {string | null | undefined} title */
  async renameItem(path, title) {
    const clean = String(title == null ? '' : title).trim();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!clean || !(file instanceof TFile)) return;
    const item = itemFromFile(this.app, file);
    if (!item) return;
    await this.setItemField(path, 'title', clean);
    await this.renameTaskToTitle(file, clean);
  }

  // Delete a hand-made task: to the trash the vault is set to use, so it can
  // come back. A synced task is never deleted here (cardEditCaps).
  /** @param {string} path */
  async deleteManualItem(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const item = itemFromFile(this.app, file);
    if (!item || item.source !== MANUAL_SOURCE) return;
    if (typeof this.app.fileManager.trashFile === 'function') await this.app.fileManager.trashFile(file);
    else await this.app.vault.trash(file, true);
    new Notice(`Moved "${item.title}" to the trash.`);
  }

  /* ---- projects (1.3.0) ---------------------------------------------------- */

  // The vault's structure, through the ICOR kit (1.5.0): bound to this
  // vault (onload binds it to the plugin, so it is read again when the
  // schema changes).
  kit() {
    if (!this._kit) this._kit = IcorKit.kitFor(this.app, null);
    return this._kit;
  }
  // The vault's schema as the kit has it (the built-in one when the vault
  // has none); vaultSchema waits for the read, schema() answers at once.
  /** @param {boolean} [force] */
  async vaultSchema(force) { return this.kit().load(!!force); }
  schema() { return this.kit().schema(); }
  // A type's folder as the vault's own schema names it, under the name the
  // vault has it; null when the vault has no schema (the defaults decide).
  /** @param {string} type @returns {string | null} */
  schemaFolderOf(type) {
    const k = this.kit();
    return k.source() === 'built in' ? null : k.folderOf(type);
  }

  // 1.25.0 (ICOR-83): the index the API and the views read (src/model/vault-index.js). Made on first ask; it caches
  // only once onload has it watch the vault's events, so a Planner that never loaded reads the vault fresh each time.
  vaultIndex() {
    if (!this.index) {
      this.index = new PlannerIndex({
        app: this.app,
        root: () => this.paths().root,
        templates: () => this.templatesFolder(),
        onChange: () => this.navChanged(),
      });
    }
    return this.index;
  }
  // api.generation(): a number that moves whenever anything the API answers may have changed (a task, a project, a
  // goal, a Key Element, a routine, a habit, a week note, the settings, the day). Equal numbers, equal answers.
  apiGeneration() {
    // The day turned while nothing ran (a laptop asleep past midnight): today's answers changed, so the number moves.
    const day = todayStr();
    if (this._genDay !== day) { if (this._genDay) this.touchApi(); this._genDay = day; }
    return this.vaultIndex().generation;
  }
  // Something api.today(), week(), day() or events() read changed outside the index (routines, habits, the calendar,
  // the settings, the day): the generation moves, the index's own context stays.
  touchApi() { this.vaultIndex().touch(); }

  // The project and goal notes of the vault: { path, basename, type, fm }.
  myLifeNotes() {
    return this.vaultIndex().notes().filter((n) => n.type === PROJECT_TYPE || n.type === GOAL_TYPE);
  }

  // The vault's projects, as the view and the pickers read them.
  projectNotes() {
    return this.vaultIndex().projectList().slice();
  }

  // The Projects tab: the one open, else a new tab. `path` opens a project.
  // 1.6.4 (R3-27), 1.23.3 (m3): a project opened by name (Open project...,
  // api.open, a project page's Open) is selected with the keyboard on its
  // row; { focusAdd: true } puts it in the Add a task field instead.
  /** @param {string | null} [path] @param {{ focusAdd?: boolean }} [opts] */
  async openProjects(path, opts) {
    const ws = this.app.workspace;
    const leaf = this.plannerTab(PROJECTS_VIEW_TYPE) || ws.getLeaf('tab');
    const focusAdd = projectOpenFocusesAdd(path, opts);
    const state = path ? { project: path, focusAdd } : {};
    await leaf.setViewState({ type: PROJECTS_VIEW_TYPE, active: true, state });
    void ws.revealLeaf(leaf);
    try { ws.setActiveLeaf(leaf, { focus: true }); } catch (e) { void e; /* older API: the tab is revealed either way */ }
    // Making the tab active can take the focus back to the tab: the field
    // gets it once that is done.
    if (focusAdd && leaf.view instanceof PlannerProjectsView) window.setTimeout(() => /** @type {PlannerProjectsView} */ (leaf.view).focusAddField(), 0);
    // 1.23.3 (m3): else the project's row in the list has the keyboard, in the main area: S, G, N and the palette's
    // Projects commands act on it at once, with no click first.
    else if (path && leaf.view instanceof PlannerProjectsView) {
      // 1.23.5: held there for KB_HOLD_MS (it was ten tries in 500 ms, and the first try that landed ended them), and a
      // plain N, S or G that arrives while something else still has the keyboard goes to the row anyway.
      leaf.view.holdKeyboardOnRow(path);
    }
  }
  // The board's switch and the projects' switch share a tab: Week | Day | Projects.
  /** @param {WorkspaceLeaf} leaf */
  async showProjectsIn(leaf) { await leaf.setViewState({ type: PROJECTS_VIEW_TYPE, active: true }); }
  /** @param {WorkspaceLeaf} leaf @param {string} [mode] */
  async showBoardIn(leaf, mode) { await leaf.setViewState({ type: BOARD_VIEW_TYPE, active: true, state: { mode: mode === 'day' || mode === 'today' ? mode : 'week', day: todayStr() } }); }

  /** @param {(project: Project) => unknown} onChoose @param {string} placeholder */
  pickProject(onChoose, placeholder) {
    const projects = this.projectNotes();
    if (!projects.length) { new Notice(`Planner: there are no projects yet. ${projectsWhereText(this.schemaFolderOf(PROJECT_TYPE))}`); return; }
    new ProjectSuggestModal(this.app, projects, onChoose, placeholder).open();
  }

  // The project a command acts on: the one open in Projects (when that tab
  // is the active one), else the project note that is open. Null for none.
  /** @returns {string | null} */
  commandProjectPath() {
    const ws = this.app.workspace;
    const view = typeof ws.getActiveViewOfType === 'function' ? ws.getActiveViewOfType(PlannerProjectsView) : null;
    if (view && view.shown) return view.shown;
    const file = typeof ws.getActiveFile === 'function' ? ws.getActiveFile() : null;
    if (file instanceof TFile && typeOf((this.app.metadataCache.getFileCache(file) || {}).frontmatter) === PROJECT_TYPE) return file.path;
    return null;
  }

  // 1.23.3 (m3): set status or goal of a project note in front, from the palette (no Projects view open): the same
  // choices as the view's pickers, in a palette-style picker; the change says so with Undo.
  /** @param {string} path */
  pickProjectStatus(path) {
    const project = this.projectNotes().find((p) => p.path === path);
    if (!project) return;
    const statuses = projectStatusesOf(this.schema());
    const order = [...PROJECT_STATUS_PICK.filter((x) => statuses.includes(x)), ...statuses.filter((x) => !PROJECT_STATUS_PICK.includes(x))];
    const items = order.map((x) => ({ value: x, label: projectStatusLabel(x), sub: x === project.status ? 'Now' : '' }));
    new ChoiceSuggestModal(this.app, items, `Set the status of ${project.name}…`, (it) => this.setProjectFieldWithUndo(path, project.name, 'status', it.value)).open();
  }
  /** @param {string} path */
  pickProjectGoal(path) {
    const project = this.projectNotes().find((p) => p.path === path);
    if (!project) return;
    const goals = this.myLifeNotes().filter((n) => n.type === GOAL_TYPE).sort((a, b) => a.basename.localeCompare(b.basename, undefined, { sensitivity: 'base' }));
    const items = [{ value: null, label: 'No goal', sub: project.goal ? '' : 'Now' }, ...goals.map((g) => ({ value: g.path, label: g.basename, sub: project.goal && project.goal.path === g.path ? 'Now' : '' }))];
    new ChoiceSuggestModal(this.app, items, `The goal ${project.name} serves…`, (it) => this.setProjectFieldWithUndo(path, project.name, 'goal', it.value)).open();
  }
  /** @param {string} path @param {string} name @param {'status' | 'goal'} field @param {string | null} value */
  async setProjectFieldWithUndo(path, name, field, value) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const before = /** @type {Frontmatter} */ ((this.app.metadataCache.getFileCache(file) || {}).frontmatter || {})[field];
    if (field === 'status') await this.setProjectStatus(path, value);
    else await this.setProjectGoal(path, value);
    const what = field === 'status' ? projectStatusLabel(value) : (value ? `serving ${basenameOf(value)}` : 'without a goal');
    projectsUndoNotice(`${name} is ${what}.`, async () => {
      await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm[field] = before === undefined ? null : before; });
    });
  }

  // Add a task to this project: the open one, else the one you pick.
  /** @param {string | null} [path] */
  promptProjectTask(path) {
    const at = path || this.commandProjectPath();
    const open = (/** @type {Project} */ p) => new ProjectQuickAddModal(this.app, this, p).open();
    const project = at ? this.projectNotes().find((p) => p.path === at) : null;
    if (project) { open(project); return; }
    this.pickProject(open, 'Add a task to which project?');
  }

  // The link a task stores to a project note: the shortest name that finds
  // it, as Obsidian writes links.
  /** @param {TFile} file */
  projectLinkOf(file) { return this.linkTo(file, ''); }

  // A task for a project, from one typed line (the project's add field and
  // Add a task to this project): api.addTask, linked to the project.
  /** @param {string} projectPath @param {string} text @returns {Promise<string | null>} */
  async addProjectTask(projectPath, text) {
    const file = this.app.vault.getAbstractFileByPath(projectPath);
    if (!(file instanceof TFile)) { new Notice('Planner: that project note is no longer there.'); return null; }
    const spec = projectTaskSpec(text, this.projectLinkOf(file), { today: todayStr(), splitHour: this.splitHour() });
    if (!spec) return null;
    try {
      const { path } = await this.apiAddTask(spec);
      const it = this.itemAt(path);
      const day = it && it.plannedDay;
      const today = todayStr();
      const when = day ? `, planned ${day === today ? 'today' : (day === addDays(today, 1) ? 'tomorrow' : fmtDayLabelShown(day))} ${it.plannedHalf === 'pm' ? 'afternoon' : 'morning'}` : '';
      new Notice(`Added to ${file.basename}${when}.`);
      return path;
    } catch (e) {
      const err = /** @type {Error} */ (e);
      new Notice(`Planner: the task could not be added (${(err && err.message) || err}).`);
      return null;
    }
  }

  /** @param {string} path @param {string | null} status */
  async setProjectStatus(path, status) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.status = String(status); });
  }

  // The task sources a project can be fed from, connected now.
  projectSourceKinds() {
    const r = this.withSecrets();
    return PROJECT_SOURCE_KINDS.filter((k) => sourceConfigured(r, k));
  }
  async sourceProjectChoices() {
    /** @type {ReturnType<typeof sourceProjectChoicesOf>} */
    const out = [];
    for (const k of this.projectSourceKinds()) {
      const fetched = k === 'todoist' ? await todoistFetchProjects(this.withSecrets(), this.connectorDeps()) : [];
      out.push(...sourceProjectChoicesOf(k, fetched, this.settings.sourceProjectsSeen));
    }
    return out;
  }
  // Tasks from a Todoist project or ClickUp list land in `projectPath`:
  // pick the source project. Without `projectPath`, the project is the
  // second pick (the settings tab).
  /** @param {string | null} [projectPath] @param {() => void} [done] */
  async pickProjectSource(projectPath, done) {
    const choices = await this.sourceProjectChoices();
    if (!choices.length) {
      new Notice(this.projectSourceKinds().length
        ? 'Planner: no Todoist projects, ClickUp lists or Asana projects to choose from yet. Sync once, then try again.'
        : 'Planner: connect Todoist, ClickUp or Asana in the Planner settings first.');
      return;
    }
    new SourceProjectSuggestModal(this.app, choices, (c) => {
      const land = async (/** @type {string} */ path) => { await this.setProjectSource(c, path); if (done) done(); };
      if (projectPath) void land(projectPath);
      else this.pickProject((p) => land(p.path), `New tasks from ${c.name} land in which project?`);
    }).open();
  }
  /** @param {{ source: string, id: string, name: string }} choice @param {string} projectPath */
  async setProjectSource(choice, projectPath) {
    this.settings.projectSources = withProjectSource(this.settings.projectSources, { source: choice.source, id: choice.id, name: choice.name, project: projectPath });
    await this.saveSettings();
    new Notice(`New tasks from ${projectSourceLabel(choice)} now land in ${basenameOf(projectPath)}.`);
  }
  /** @param {string} source @param {string} id */
  async removeProjectSource(source, id) {
    this.settings.projectSources = withoutProjectSource(this.settings.projectSources, source, id);
    await this.saveSettings();
  }
  // The link a new synced task gets from a mapping, or null.
  /** @param {string} source @param {{ projectId?: string | null } | null | undefined} t */
  mappedProjectLink(source, t) {
    const target = projectSourceTarget(this.settings && this.settings.projectSources, source, t && t.projectId);
    const file = target ? this.app.vault.getAbstractFileByPath(target) : null;
    return file instanceof TFile ? this.projectLinkOf(file) : null;
  }

  /* ---- Speedies (1.4.0) ---- */

  // A Task or a Speedy. A synced task's label goes to its source when Push
  // edits to source is on; the note keeps the kind either way.
  /** @param {string} path @param {unknown} kind */
  async setItemKind(path, kind) {
    const file = this.app.vault.getAbstractFileByPath(path);
    const item = file instanceof TFile ? itemFromFile(this.app, file) : null;
    if (!item) return;
    const k = kind === 'speedy' ? 'speedy' : 'task';
    this.clearSyncWrite(path);
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      fm.kind = k;
      if (k === 'task') fm.speedy_block = null;
    });
    const c = CONNECTORS[item.source];
    if (this.settings.pushEdits && isSyncedSource(item.source) && c && typeof c.setSpeedy === 'function' && hasSpeedyLabel(item.tags) !== (k === 'speedy')) {
      try {
        await c.setSpeedy(this.withSecrets(), item, k === 'speedy', this.connectorDeps());
        await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.tags = tagsWithSpeedy(item.tags, k === 'speedy'); });
        new Notice(`Planner: ${k === 'speedy' ? 'labelled' : 'unlabelled'} "speedy" in ${SOURCES[item.source].label}.`);
      } catch (e) {
        const err = /** @type {Error} */ (e);
        new Notice(`Planner: the speedy label could not be set in ${SOURCES[item.source].label} (${(err && err.message) || err}). It is a ${k === 'speedy' ? 'Speedy' : 'Task'} here.`);
      }
    }
  }

  /** @param {string} day */
  speedyBlocksOn(day) { return speedyBlocksFor(this.routinesFor(day), this.settings.speedyBlocks); }

  // Put a Speedy in a block of `day` (planned that day, in the block's half),
  // or take it out (`blockId` null).
  /** @param {string} path @param {string} day @param {string | null} blockId @param {{ quiet?: boolean }} [opts] */
  async setSpeedyBlock(path, day, blockId, opts) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile) || !itemFromFile(this.app, file)) return;
    const block = blockId ? this.speedyBlocksOn(day).find((b) => b.id === blockId) : null;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
      fm.speedy_block = block ? block.id : null;
      if (block) {
        fm.kind = 'speedy';
        fm.planned_day = day;
        fm.planned_half = halfOfBlock(block, this.splitHM());
        fm.planned_order = Date.now();
        delete fm.planned_after;
      }
    });
    if (block && !(opts && opts.quiet)) new Notice(`In ${block.name}, ${block.start}.`);
  }

  /** @param {() => void} [onDone] */
  promptSpeedyBlock(onDone) {
    new TextLineModal(this.app, this, {
      kicker: 'New Speedy block',
      label: 'When, and for how long. Every day, beside your morning and afternoon routines.',
      placeholder: 'e.g. Speedies 16:30 30m',
      value: '',
      button: 'Add block',
      onSubmit: async (/** @type {string} */ text) => {
        const b = speedyBlockFromText(text);
        if (!b) { new Notice('Planner: say when the block starts, for example 16:30.'); return; }
        this.settings.speedyBlocks = normalizeSpeedyBlocks([...(this.settings.speedyBlocks || []), b]);
        await this.saveSettings();
        new Notice(`Speedy block at ${b.start}, ${fmtDuration(b.minutes)}.`);
        if (onDone) onDone();
      },
    }).open();
  }
  /** @param {string} id */
  async removeSpeedyBlock(id) {
    this.settings.speedyBlocks = normalizeSpeedyBlocks(this.settings.speedyBlocks).filter((b) => b.id !== id);
    await this.saveSettings();
  }
  /** @param {string} path @param {boolean} on */
  async setRoutineSpeedies(path, on) {
    if (!this.paths().isRoutine(path)) return;
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => { fm.speedies = !!on; });
  }

  // Do my Speedies: the block we are in (or the next one with open
  // Speedies), as a quick checklist.
  /** @param {string | null} [blockId] @param {string} [day] */
  openSpeedyBatch(blockId, day) {
    const d = day || todayStr();
    const items = this.allItems();
    const { buckets, loose } = speedyBuckets(items, d, this.speedyBlocksOn(d));
    let id = blockId;
    if (id === undefined) {
      const now = new Date();
      const target = speedyBatchTarget(buckets, loose, now.getHours() * 60 + now.getMinutes());
      if (!target) { new Notice('Planner: no Speedies to do today.'); return; }
      id = target.id;
    }
    const modal = new SpeedyBatchModal(this.app, this, d, id);
    /** @type {SpeedyBatchModal | null} the Do my Speedies dialog, while it is open */
    this._batchModal = modal;
    modal.open();
  }

  // The plain-Obsidian list of the tasks (Tasks.base), made once when the
  // planner folder is there; never written over.
  async ensureTasksBase() {
    try {
      const root = this.paths().root;
      if (!(this.app.vault.getAbstractFileByPath(root) instanceof TFolder)) return;
      const path = normalizePath(`${root}/Tasks.base`);
      if (this.app.vault.getAbstractFileByPath(path)) return;
      await this.app.vault.create(path, tasksBaseText(root));
    } catch (e) { void e; /* a convenience: the Planner works without it */ }
  }

  /* ---- the API's 1.4.0 additions ---- */
  // 1.5.0: { view?, date? }: the board, the Today list or the week note on
  // the day `date` names (YYYY-MM-DD), the week that holds it; today when
  // there is no date, or one that is no day.
  /** @param {string | ApiInput | null | undefined} view */
  async apiOpen(view) {
    const v = /** @type {ApiInput} */ (view && typeof view === 'object' ? view : { view });
    // 1.5.1: { view: 'projects', path } opens Projects on that project too
    // (ICOR Focus's Open on a project), as { project } does.
    const project = v.project || (v.view === 'projects' && typeof v.path === 'string' && v.path ? v.path : null);
    if (project) return this.openProjects(project);
    const name = String(v.view || 'week');
    const day = apiDayOf(v.date) || todayStr();
    // 1.16.0: { view: 'projects', newTab: true } (the App navigation's ⌘↵).
    if (name === 'projects') return v.newTab ? this.openPlace('projects', true) : this.openProjects();
    if (name === 'tray') { await this.openTray(true); return undefined; }
    if (name === 'week-note') return this.openWeek(isoWeekOf(day));
    return this.openBoardOn(name === 'today' || name === 'day' ? name : 'week', day);
  }
  /** @param {ApiInput | null | undefined} input */
  async apiNewHabit(input) {
    const i = /** @type {ApiInput} */ (input && typeof input === 'object' ? input : {});
    // 1.4.1: `title` is read as the name too (ICOR Canvases sends title).
    const name = apiNameOf(i);
    // 1.21.0: with no name, the instant habit ("Untitled habit", opened with
    // its name in the title); a goal given is filled in. Never a dialog.
    if (!name) {
      const made = await this.openNewHabit({ goalPath: i.goal || i.goalPath || null, open: i.open !== false });
      if (!made) throw new Error('ICOR Planner: the habit could not be made.');
      return { path: made };
    }
    const path = await this.createHabit({ name, cadence: i.cadence || 'daily', cadenceDays: i.cadenceDays, monthDay: i.monthDay, goalPath: i.goal || i.goalPath || null });
    if (!path) throw new Error('ICOR Planner: the habit could not be made.');
    return { path };
  }
  // api.addRoutine (1.4.1): { name (or title), routineType?, start?, end?,
  // weekdays?, steps?, speedies?, linkedNote? } -> { path }. What is not
  // given is what New routine starts with: the type's times from the
  // settings, the default weekdays, one placeholder step.
  /** @param {ApiInput | null | undefined} spec */
  async apiAddRoutine(spec) {
    const r = apiRoutineInput(spec, this.settings);
    if (!r.ok) throw new Error(`ICOR Planner: ${r.error}`);
    const path = await this.createRoutine(r.input);
    if (!path) throw new Error('ICOR Planner: the routine could not be made.');
    if (typeof r.speedies === 'boolean' || r.linkedNote) {
      const file = this.app.vault.getAbstractFileByPath(path);
      if (file instanceof TFile) {
        await this.app.fileManager.processFrontMatter(file, (/** @type {Frontmatter} */ fm) => {
          if (typeof r.speedies === 'boolean') fm.speedies = r.speedies;
          if (r.linkedNote) fm.linked_note = r.linkedNote;
        });
      }
    }
    return { path };
  }

  /** @param {string} path */
  async apiHabit(path) {
    if (!(this.habits || []).some((h) => h.path === path)) await this.refreshHabits();
    const h = (this.habits || []).find((x) => x.path === path);
    if (!h) return null;
    const today = todayStr();
    const rows = (h.log && Array.isArray(h.log.rows) ? h.log.rows : []).filter((r) => r.date && markerState(r.marker) === 'done').map((r) => r.date).sort();
    return { path: h.path, name: h.name, streak: streakOf(h.log, habitScheduleOf(h), today), last: rows.length ? rows[rows.length - 1] : null };
  }

  /* ---- the Planner API (1.3.0) ---- */

  // Every planner task in the vault (the API and the Speedies read this).
  // 1.25.0: from the index (a copy, the caller's to sort).
  allItems() { return this.vaultIndex().itemList().slice(); }

  /** @param {string | null | undefined} target @param {string} [from] @returns {string | null} */
  resolveNotePath(target, from) {
    return target ? this.vaultIndex().resolve(target, from) : null;
  }
  // Every task, each with the path of the note it is for, the projects, the
  // paths of the projects that are drafts and the tasks per linked note.
  // 1.25.0 (ICOR-83): one object per change (the index's context), frozen.
  apiContext() {
    return this.vaultIndex().context();
  }
  async apiToday() {
    const today = todayStr();
    const ctx = this.apiContext();
    const iso = isoWeekOf(today);
    const week = await this.readWeek(iso);
    const old = legacyWeekOf(week);
    const oldHl = old.highlights.find((h) => h.date === today);
    const goals = this.weeklyGoalsOf(iso, ctx);
    const tasks = ctx.items.filter((it) => it.plannedDay === today && !inDraftProject(ctx.linked.get(it.path), ctx.drafts));
    return {
      date: today,
      // 1.10.0: the Highlight of the Day is the Weekly Goal planned today
      // (the first by board order), or null; the week's Weekly Goals with it.
      highlight: highlightGoalOn(goals, today),
      weeklyGoals: goals,
      weeklyGoalCount: goals.length,
      weeklyGoalLimit: WEEKLY_GOAL_LIMIT,
      // The week note's lines from before 1.10.0, as written; read only.
      legacy: { priorities: old.priorities, highlight: { text: oldHl ? oldHl.text : '', done: !!(oldHl && oldHl.done) } },
      plannedMinutes: dayLoad(tasks, today).minutes,
      // 1.4.0: deep work (Tasks), shallow work (Speedies), how many things.
      deepMinutes: daySummary(tasks, today, 0).deep,
      shallowMinutes: daySummary(tasks, today, 0).shallow,
      count: tasks.length,
      capacityMinutes: Math.round(dayCapacityHoursOf(this.settings) * 60),
      tasks: tasks.map((it) => apiTaskOf(it, ctx.linked.get(it.path))),
      routines: this.routinesFor(today).map((o) => ({
        path: o.routine.path, name: o.routine.name, start: fmtMin(o.startMin), end: fmtMin(o.endMin),
        stepsDone: o.done, steps: o.total, skipped: !!o.skipped,
      })),
      habits: this.habitsFor(today, today).map((o) => ({ path: o.habit.path, name: o.habit.name, done: !!o.checked })),
    };
  }
  /** @param {string | null | undefined} iso */
  async apiWeek(iso) {
    const week = WEEK_ISO_RE.test(String(iso == null ? '' : iso).trim()) ? String(iso).trim() : isoWeekOf(todayStr());
    const ctx = this.apiContext();
    const model = await this.readWeek(week);
    const days = isoWeekDays(week).map((date) => {
      const tasks = ctx.items.filter((it) => it.plannedDay === date && !inDraftProject(ctx.linked.get(it.path), ctx.drafts));
      return { date, plannedMinutes: dayLoad(tasks, date).minutes, tasks: tasks.map((it) => apiTaskOf(it, ctx.linked.get(it.path))) };
    });
    const goals = this.weeklyGoalsOf(week, ctx);
    return {
      week,
      // 1.10.0: the week's Weekly Goals (tasks, up to five, one per workday).
      weeklyGoals: goals,
      weeklyGoalCount: goals.length,
      weeklyGoalLimit: WEEKLY_GOAL_LIMIT,
      // The week note's priorities and highlights from before 1.10.0, as
      // written; read only.
      legacy: legacyWeekOf(model),
      days,
    };
  }
  /** @param {ApiInput | null | undefined} opts */
  apiProjects(opts) {
    const today = todayStr();
    const ctx = this.apiContext();
    const wanted = projectStatusWanted(opts);
    const mtime = (/** @type {string} */ p) => { const f = this.app.vault.getAbstractFileByPath(p); return f instanceof TFile && f.stat ? f.stat.mtime : 0; };
    // 1.25.0 (ICOR-83): the tasks per project from the context's index, O(projects + tasks).
    return ctx.projects.filter((p) => wanted(p.status)).map((p) => {
      const tasks = ctx.byLinked.get(p.path) || [];
      let last = mtime(p.path);
      for (const it of tasks) { const m = mtime(it.path); if (m > last) last = m; }
      const out = apiProjectOf(p, tasks, today, last ? new Date(last).toISOString() : null);
      out.nextTask = out.nextTask ? apiTaskOf(out.nextTask, p.path) : null;
      return out;
    });
  }
  /** @param {string} path */
  apiProjectTasks(path) {
    const ctx = this.apiContext();
    return (ctx.byLinked.get(path) || []).map((it) => apiTaskOf(it, path));
  }

  /* ---- 1.10.0: the projects of your apps, and the Projects field's search ---- */

  // The app project a synced task is in, as the last sync saw it (its
  // shadow), else ClickUp's list id from the note; null for your own.
  /** @param {PlannerItem | null | undefined} item @returns {string | null} */
  sourceProjectOf(item) {
    if (!item || !PROJECT_SOURCE_KINDS.includes(item.source)) return null;
    const sh = /** @type {{ project?: string } | undefined} */ ((this.settings._shadow || {})[`${item.source}:${item.id}`]);
    if (sh && sh.project) return String(sh.project);
    // Only ClickUp writes a list id into the note (its list is its project).
    return item.listId || null;
  }

  // Every app project with a task of yours, from the last syncs; no call to
  // any app. Each with the project note it is linked to, or null.
  apiAppProjects() {
    return appProjectsList(this.settings.appProjects, this.settings.projectSources, this.projectSourceKinds());
  }

  // Link an app project to a project note: new tasks from it land there
  // (projectSources), and its tasks already here that are linked to no note
  // get the link. A task with a link keeps it. Asks nothing. Answers the
  // number of tasks it linked.
  /** @param {string} source @param {string | number | null | undefined} id @param {string} projectPath @returns {Promise<number>} */
  async linkAppProject(source, id, projectPath) {
    if (!PROJECT_SOURCE_KINDS.includes(source) || id == null || id === '') throw new Error('ICOR Planner: linkAppProject needs a Todoist, ClickUp or Asana project.');
    const file = this.app.vault.getAbstractFileByPath(projectPath);
    if (!(file instanceof TFile)) throw new Error('ICOR Planner: there is no project note at that path.');
    const sid = String(id);
    const row = this.apiAppProjects().find((p) => p.source === source && p.id === sid);
    const seenName = ((this.settings.sourceProjectsSeen || {})[source] || {})[sid];
    const name = (row && row.name) || seenName || `${SOURCES[source].label} ${PROJECT_SOURCE_WORD[source]} ${sid}`;
    this.settings.projectSources = withProjectSource(this.settings.projectSources, { source, id: sid, name, project: file.path });
    await this.saveSettings();
    const link = this.projectLinkOf(file);
    let linked = 0;
    for (const it of this.allItems()) {
      if (it.source !== source || it.linkedNoteTarget || this.sourceProjectOf(it) !== sid) continue;
      await this.setItemLinkedNote(it.path, link);
      linked += 1;
    }
    this.emitModelChanged(file.path);
    return linked;
  }

  // A Draft project note from an app project, in the project folder, with
  // the app's link; then linked as linkAppProject does. Answers its path.
  /** @param {string} source @param {string | number | null | undefined} id @returns {Promise<string>} */
  async makeProjectFromApp(source, id) {
    if (!PROJECT_SOURCE_KINDS.includes(source) || id == null || id === '') throw new Error('ICOR Planner: makeProjectFromApp needs a Todoist, ClickUp or Asana project.');
    const sid = String(id);
    const row = this.apiAppProjects().find((p) => p.source === source && p.id === sid);
    const seenName = ((this.settings.sourceProjectsSeen || {})[source] || {})[sid];
    const name = (row && row.name) || seenName || `${SOURCES[source].label} ${PROJECT_SOURCE_WORD[source]} ${sid}`;
    const url = (row && row.url) || appProjectUrl(source, sid);
    const folder = this.schemaFolderOf(PROJECT_TYPE) || this.kit().folderOf(PROJECT_TYPE) || (IcorKit.defaultSchema().types[PROJECT_TYPE] || {}).folder || '';
    if (!folder) throw new Error('ICOR Planner: the vault names no folder for projects.');
    if (!this.app.vault.getAbstractFileByPath(folder)) {
      try { await this.app.vault.createFolder(folder); } catch { /* made meanwhile */ }
    }
    const path = this.freeHabitPath(safeBasename(name), folder);
    await this.app.vault.create(path, projectFromAppText(url, todayStr()));
    await this.linkAppProject(source, sid, path);
    new Notice(`Planner: made the Draft project "${basenameOf(path)}" from ${SOURCES[source].label}.`);
    return path;
  }

  // Open tasks from every source whose title matches, best first, without
  // the ones already linked to `notInProject`. Each as the API's task.
  /** @param {string} query @param {ApiInput | null | undefined} [opts] */
  searchTasks(query, opts) {
    const o = opts || {};
    const ctx = this.apiContext();
    const fuzzy = typeof prepareFuzzySearch === 'function' ? prepareFuzzySearch : null;
    return searchTaskMatches(ctx.items, query, o, fuzzy, (it) => ctx.linked.get(it.path) || null)
      .map((m) => apiTaskOf(m.item, ctx.linked.get(m.item.path)));
  }

  // Link a task to a note (the Projects field's pick). A synced task's link
  // is the plan's, never sent to its app.
  /** @param {string} path @param {string} notePath */
  async linkTask(path, notePath) {
    if (!this.itemAt(path)) throw new Error('ICOR Planner: there is no planner task at that path.');
    const file = this.app.vault.getAbstractFileByPath(notePath);
    if (!(file instanceof TFile)) throw new Error('ICOR Planner: there is no note at that path.');
    const value = await this.setItemLinkedNote(path, this.linkTo(file, path));
    this.emitModelChanged(path);
    return value;
  }
  // Change a task through the planner's own writes, so a synced task's edit
  // goes back to its source the way a card's does. Rejects for a path that
  // is not a planner task.
  /** @param {string} path @param {ApiTaskPatch | null | undefined} patch */
  async apiSetTask(path, patch) {
    const item = this.itemAt(path);
    if (!item) throw new Error('ICOR Planner: there is no planner task at that path.');
    const p = /** @type {ApiTaskPatch} */ (patch && typeof patch === 'object' ? patch : {});
    const at = path;
    // 1.13.0: a Task or a Speedy, the card toggle's write (setItemKind). Read
    // before anything else, so a bad kind changes nothing; a speedyBlock in
    // the same patch is set after it (a task put in a block is a Speedy).
    if ('kind' in p && p.kind !== 'task' && p.kind !== 'speedy') {
      throw new Error(`ICOR Planner: a task's kind is "task" or "speedy", not "${p.kind}".`);
    }
    // Always written, never compared with the cached kind: the metadata cache
    // can lag a write made a moment before (setKind, then setTask).
    if ('kind' in p) await this.setItemKind(at, p.kind);
    if ('plannedDay' in p) {
      if (p.plannedDay == null || p.plannedDay === '') await this.unassignItem(at);
      else if (/^\d{4}-\d{2}-\d{2}$/.test(String(p.plannedDay))) {
        const half = p.plannedHalf === 'pm' || p.plannedHalf === 'am' ? p.plannedHalf : (item.plannedHalf || 'am');
        await this.assignItem(at, String(p.plannedDay), half, Date.now());
      }
    } else if ((p.plannedHalf === 'am' || p.plannedHalf === 'pm') && item.plannedDay) {
      await this.assignItem(at, item.plannedDay, p.plannedHalf, Date.now());
    }
    // 1.6.1: a Speedy into a shallow-work block of its day (the block's id,
    // name or start, as api.speedyBlocks lists them), or out of it (null).
    // A task put in a block becomes a Speedy, as from its menu. The day is
    // the one this patch plans, else the task's own, else today.
    if ('speedyBlock' in p) {
      const now = this.itemAt(at) || item;
      const day = (typeof p.plannedDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.plannedDay)) ? p.plannedDay : (now.plannedDay || todayStr());
      if (p.speedyBlock == null || p.speedyBlock === '') await this.setSpeedyBlock(at, day, null, { quiet: true });
      else {
        const blocks = this.speedyBlocksOn(day);
        const block = speedyBlockMatch(blocks, p.speedyBlock);
        if (!block) {
          const named = blocks.map((b) => `${b.name}, ${b.start}`).join('; ') || 'none';
          throw new Error(`ICOR Planner: no Speedy block "${p.speedyBlock}" on ${day} (the day's blocks: ${named}).`);
        }
        await this.setSpeedyBlock(at, day, block.id, { quiet: true });
      }
    }
    if ('durationMinutes' in p) await this.setItemDuration(at, p.durationMinutes);
    // 2.0.3: a due date, or none; only where the card menu would take it (your own task, or an app that takes it).
    if ('due' in p) {
      const due = p.due == null || p.due === '' ? null : String(p.due);
      if (due !== null && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error(`ICOR Planner: a due date is "YYYY-MM-DD" or null, not "${p.due}".`);
      if (!cardEditCaps(this.itemAt(at) || item, this.settings).due) throw new Error('ICOR Planner: this task\'s due date comes from its app and cannot be changed here.');
      await this.setItemField(at, 'due', due);
    }
    if ('linkedNote' in p) await this.setItemLinkedNote(at, p.linkedNote || '');
    if (typeof p.done === 'boolean' && p.done !== isDone(this.itemAt(at) || item)) await this.toggleDoneLocal(at);
    // Last: a hand-made task's file follows its title (renameItem).
    if (typeof p.title === 'string' && p.title.trim() && p.title.trim() !== item.title) await this.renameItem(at, p.title);
  }

  // 1.13.0: the task an API call names: its path, or its id (external_id,
  // "manual-…" or the app's id) for a caller that kept only that.
  /** @param {ApiTaskKey} task @returns {string | null} */
  apiTaskPath(task) {
    const key = task && typeof task === 'object' ? (task.path || task.id) : task;
    const s = String(key == null ? '' : key).trim();
    if (!s) return null;
    if (this.itemAt(s)) return s;
    const hit = this.allItems().find((it) => String(it.id) === s);
    return hit ? hit.path : null;
  }

  // api.setKind(task, kind): "task" or "speedy"; resolves to the kind set.
  /** @param {ApiTaskKey} task @param {string} kind */
  async apiSetKind(task, kind) {
    const path = this.apiTaskPath(task);
    if (!path) throw new Error('ICOR Planner: there is no planner task with that path or id.');
    await this.apiSetTask(path, { kind });
    return kind;
  }

  // api.speedyBuckets(date): the day's Speedy buckets, the shallow-work blocks
  // a Speedy can go in: the routines marked "holds Speedies" and the blocks
  // of the settings, in time order. `time` is the start ("16:30"); without a
  // date (or with one that is no day), today.
  /** @param {unknown} date */
  apiSpeedyBuckets(date) {
    const day = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayStr();
    return this.speedyBlocksOn(day).map((b) => ({ id: b.id, name: b.name, time: b.start, minutes: b.minutes, kind: b.kind }));
  }

  // api.moveToBucket(task, bucket, date?): a task into a bucket of the day
  // (its id, name or time, as speedyBuckets lists them), planned that day,
  // and a Speedy from then on; `bucket` null takes it out (it stays on its
  // day). The day is `date`, else the task's own, else today. A bucket the
  // day does not have is refused with an error that names the day's.
  /** @param {ApiTaskKey} task @param {string | null | undefined} bucket @param {unknown} [date] */
  async apiMoveToBucket(task, bucket, date) {
    const path = this.apiTaskPath(task);
    if (!path) throw new Error('ICOR Planner: there is no planner task with that path or id.');
    /** @type {{ speedyBlock: string | null, plannedDay?: string }} */
    const patch = { speedyBlock: bucket == null || bucket === '' ? null : bucket };
    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) patch.plannedDay = date;
    else if (patch.speedyBlock !== null) {
      const it = this.itemAt(path);
      patch.plannedDay = (it && it.plannedDay) || todayStr();
    }
    await this.apiSetTask(path, patch);
    // The bucket as written (apiSetTask refused any other), not read back from
    // the metadata cache, which can lag the write by a moment.
    if (patch.speedyBlock === null) return { path, bucket: null };
    const block = speedyBlockMatch(this.speedyBlocksOn(patch.plannedDay), patch.speedyBlock);
    return { path, bucket: block ? block.id : null };
  }

  // Open the plugin's own settings tab. Obsidian exposes this on app.setting;
  // guarded because it is not part of the published API surface.
  openPluginSettings() {
    try {
      const setting = /** @type {import('obsidian').App & { setting?: { open?: () => void, openTabById?: (id: string) => void } }} */ (this.app).setting;
      if (!setting || typeof setting.open !== 'function') {
        new Notice('Open Settings, Community plugins, ICOR Planner to add a key.');
        return;
      }
      setting.open();
      if (typeof setting.openTabById === 'function') setting.openTabById(this.manifest.id);
    } catch {
      new Notice('Open Settings, Community plugins, ICOR Planner to add a key.');
    }
  }

  splitHour() {
    const src = this.settings.lunchEnabled
      ? (this.settings.lunchStart || '12:30')
      : (this.settings.splitTime || '13:00');
    const m = /^(\d{1,2}):(\d{2})$/.exec(src);
    return m ? Number(m[1]) : 13;
  }

  // Fractional rank for an insertion at `index` among `siblings` (sorted by
  // plannedOrder). The cockpit's server-computed-position rule, client-side.
  // Since 0.4.3 `siblings` is the lane's MIXED sequence from laneSequence():
  // read-only event entries (plannedOrder = start minutes since midnight)
  // interleaved with task entries (plannedOrder = planned_order). Dropping
  // between a 09:00 event (540) and an 11:00 event (660) yields 600, so the
  // task keeps its slot between them on the next render.
  /** @param {Array<{ plannedOrder: number }>} siblings @param {number} index @returns {number} */
  orderForInsert(siblings, index) {
    if (!siblings.length) return 10;
    if (index <= 0) return siblings[0].plannedOrder - 10;
    if (index >= siblings.length) return siblings[siblings.length - 1].plannedOrder + 10;
    return (siblings[index - 1].plannedOrder + siblings[index].plannedOrder) / 2;
  }
}

export { IcorPlannerPlugin };
