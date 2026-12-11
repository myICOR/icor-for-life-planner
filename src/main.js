/* ICOR Planner - the weekly planner of ICOR for Life, inside Obsidian.
 *
 * The source is plain JavaScript modules in src/ (1.24.1; one hand-written
 * main.js until 1.24.0), bundled into main.js by esbuild (esbuild.config.mjs,
 * `npm run build`). This file is the entry: it imports every module in the
 * order main.js had them and exports the plugin and its test surface.
 * The ICOR kit is in src/icor-kit/, copied by ICOR Objects' kit/sync.mjs.
 *
 * Architecture mirrors the
 * earlier cockpit planner with one structural
 * difference: plan state lives in MARKDOWN FRONTMATTER inside the vault
 * ("07 Planner/"), not in a SQLite sidecar. Every synced task is a note, so
 * the AI team can read and move items by editing frontmatter, and the board
 * re-renders live off metadataCache events.
 *
 * Connector posture (inherited from the cockpit contract, connectors/types.js):
 *   - each connector resolves its own secret from plugin settings and emits a
 *     flat, normalized, SECRET-FREE shape; the board never special-cases a source
 *   - connectors NEVER throw upward: every failure degrades to a calm
 *     { ok:false, reason } and the UI renders a quiet notice, never a crash
 *   - calendar is ALWAYS read-only; task sources are read-only in v1
 *     (completing a card is a local strike-through, never a source write)
 *   - calendar events never become per-event notes, but since 0.5.0 the
 *     parsed defs mirror into ONE cache file ("07 Planner/Calendar Events.md")
 *     so the board renders instantly on relaunch (pale + pulsing until the
 *     fresh fetch lands) and the AI team can read the schedule from the vault.
 *     The cache is SECRET-FREE by contract: event data only, never the ICS
 *     feed URL or its private key.
 *   - reconcile semantics: a task absent from a source's FULL open set on a
 *     healthy fetch is genuinely done -> status: done. On a failed fetch the
 *     files stay untouched (never prune on a blip), and since 0.13.0 a
 *     healthy fetch that read only PART of the open set (a page walk stopped
 *     at its cap, a mailbox with more stars than the read takes, a filter
 *     narrowed since the last sync) carries complete:false and reconciles
 *     nothing either: the upserts still run, so the board stays live, but
 *     absence from a window is never read as a completion.
 */
'use strict';
import * as IcorKit from './icor-kit/index.ts';
import './obsidian.js';
import {
  PLANNER_API_VERSION, WEEK_VIEW_TYPE, DEFAULT_ENV_FILE_PATH, LEGACY_ENV_FILE_PATH, ROUTINE_TYPE, HABIT_TYPE,
  HABIT_LOG_TYPE, PROJECTS_VIEW_TYPE,
} from './constants.js';
import {
  CONNECTORS, SOURCES, SYNCED_SOURCES, MANUAL_SOURCE, FETCHED_SOURCES, CALENDAR_SOURCES, TASK_SOURCES,
  isSyncedSource, canPushToSource, canCompleteOnSource, sharedFieldsOf, sourceConfigured,
} from './sources/registry.js';
import {
  adoptEnvFilePath, legacyEnvFileFor, SECRET_KEY_PREFIX, SECRET_FIELDS, secretKey, fieldSecretKey, calendarSecretKey,
  secretStorageUsable, SecretVault, feedUrl, setFeedUrl, forgetFeedSecret, readSecret, writeSecret, migrateSecrets,
  settingsHoldSecrets, migrateSecretsSettled, withSecrets, migrateHabitSettings, pushEditsKept, adoptSettings,
  secretsNoteText, SECRETS_BACKENDS, BACKEND_LABELS, normalizeSecretsBackend, secretsBackendLabel,
  normalizeEnvFilePath, envKeyFor, parseEnvText, envLineFor, upsertEnvLine, envErrorText, EnvFileStore,
  dataJsonStore, secretPresence, moveSecret, SECRET_SLOT_LABELS, SECRET_SLOT_COMPANIONS, secretSlots,
  secretStatusText, DAY_NAMES,
} from './core/secrets.js';
import {
  HABITS_IMPORT_FOLDERS_OLD, HABITS_FOLDERS_FALLBACK, PROJECT_COLOUR_KEY, schemaTypeOf, typeIconOf, typeColourOf,
  projectsWhereText, HABIT_GOAL_FIELD_DEFAULT, habitGoalFieldOf, DEFAULT_SETTINGS,
} from './core/structure.js';
import {
  useConfigDir, normalizeVaultFolder, normalizePlannerFolder, normalizeHabitsFolder, habitsImportFolderOf,
  habitPathInside, plannerPaths, detectPlannerFolder, followHabitsImportFolder, plannerFolderChangePlan,
  gitignoreLineFor,
} from './core/planner-folder.js';
import {
  localDayStr, todayStr, msUntilNextDay, datedPageOn, datedPageOff, projectOpenFocusesAdd, KB_HOLD_MS, KB_HOLD_KEYS,
  keyboardAdriftFrom, plannerTabTitle, plannerTabPick, boardStateAfterRollover, mondayOf, addDays, weekDays,
  dayInWeek, dueBucketOf, fmtWeekLabel, fmtDayNumNear, setDisplayFormatSource, displayFormats, templatesFormats,
  resolveDisplayFormats, fmtWithMoment, fmtDayNum, fmtTimeHM, LANE_KIND_RANK, laneSequence, goalsFirst,
  tzOffsetMinutes, zonedToUtc,
} from './util/dates.js';
import {
  WINDOWS_TZ_TO_IANA, normalizeTzid, tzidUtcPrefixOffset, icsUtcOffsetToMinutes, isIanaZone, ianaForOffsets,
  resolveTzid, calendarTzWarning,
} from './util/timezones.js';
import {
  noteIdPart, titleFromBasename, safeBasename, manualTaskBasename, taskAliasesWithout, taskNamedByTitle,
  taskNamePlan, decodeRfc2047, icsUnescape, hmToMin, lunchBandHeight, htmlishToText, fmtDayTitle, todayLongText,
  fmtDayLabel, fmtOpenItems, fmtLeft, clampPriorityRank,
} from './util/text.js';
import {
  degraded, okResult, truncatedWarning, TWO_WAY_FIELDS, pushableTitle, threeWayMerge, keptNoteName, keptNoteText, plainDescription, relinkDescription, forSource,
} from './sources/results.js';
import {
  todoistPriorityRank, todoistFetchOpen, TODOIST_COLLABORATOR_PROJECTS_MAX, todoistMine,
} from './sources/todoist.js';
import {
  clickupQuery, CLICKUP_CREATOR_PAGES_MAX, clickupCreatorQuery, clickupItemOf, clickupWaitingFor, clickupScopeKey,
  clickupFetchOpen,
} from './sources/clickup.js';
import {
  todoistApiPriority, todoistProbeGone, todoistSetLabels, clickupSetTag, clickupProbeGone,
} from './sources/source-writes.js';
import {
  ASANA_API, ASANA_TOKEN_URL, ASANA_TASK_FIELDS, asanaProblem, asanaWorkspacesOf, asanaChooseWorkspace,
  asanaScopeKey, asanaTaskQuery, asanaItemOf, asanaFetchOpen, asanaConnect, asanaStatusText, TODOIST_TOKEN_URL,
  CLICKUP_TOKEN_URL, connectProblem, todoistConnect, clickupConnect, agoText, serviceView, asanaSetClosed,
  asanaPushFields, asanaProbeGone,
} from './sources/asana.js';
import {
  OUTLOOK_REDIRECT_URI, OUTLOOK_PROTOCOL_ACTION, OUTLOOK_LOGIN_HOST, GRAPH_BASE, OUTLOOK_TENANTS,
  OUTLOOK_SCOPES_READ, OUTLOOK_SCOPES_WRITE, OUTLOOK_TOKEN_SLACK_MS, OUTLOOK_NOTICE, OUTLOOK_GUIDE_URL,
  OUTLOOK_REVOKE_URLS, goneError, isGoneError, base64url, pkceChallenge, pkcePair, randomState, outlookTenant,
  outlookScopeString, authorizeUrl, parseAuthCallback, tokenJson, outlookError, aadCodesOf, cleanAadDescription,
  mapAadError, parseTokenResponse, retryAfterMs, oauthPost, tokenExchange, tokenRefresh, deviceCodeStart,
  deviceCodePoll, outlookSignedIn, outlookHasWriteScope, outlookTokens, outlookTokenSink, saveOutlookTokens,
  clearOutlookTokens, ensureAccessToken, graphHttpError, graphRequest, GRAPH_ORIGIN, graphNextLink,
  outlookMessagesQuery, outlookPriorityRank, outlookItemFromMessage, outlookFetchOpen, outlookSetClosed,
  outlookStatusText, graphCalendarWindow, graphCalendarQuery, graphInstant, graphAllDay, graphEventDef,
  outlookCalendarFetchFeed,
} from './sources/outlook.js';
import {
  imapSplitResponses, imapQuote, imapUidOrThrow, IMAP_PROVIDERS, imapProviderOf, classifyImapError, IMAP_PRESETS,
  imapPresetFields, imapActivePreset, isLoopbackHost, isIpLiteral, imapTransportOptions, imapTlsOptions,
  imapStarttlsError, imapConnect, imapReplyError, imapSession, imapItemsFromFetch, imapFetchStarredRaw,
  imapReasonToConnector, imapPreflight, EMAIL_MAX_ITEMS, emailFetchStarred, imapProbe, imapSetStarredRaw,
  imapUidValidityOf, uidValidityVerdict, imapProbeGoneRaw, emailProbeGone,
} from './sources/imap.js';
import {
  parseIcs, icsParseDate, expandOccurrences, icsEventsForWeek, CALENDAR_SWATCHES, CALENDAR_SWATCH_NAMES, clampSwatch,
  leastUsedSwatch, newCalendarId, calendarNameForUrl, normalizeCalendarFeed, calendarFeeds, calendarFeedConnector,
  calendarFeedReady, enabledCalendarFeeds, calendarFeedConfigured, GRAPH_FEED_ID, ensureGraphCalendarFeed,
  migrateCalendarSettings, calendarFeedFor, tagCalendarDefs, calendarFetchFeed, calendarFetchAll, dedupeCalendarDefs,
  calendarDefsFromByFeed, mergeCalendarFeeds, calendarAggregateStatus, calendarFeedStatusText, calendarFetchDefs,
} from './sources/ics.js';
import {
  CONFERENCE_URL_PATTERNS, detectConferenceUrl, serializeCalendarDefs, reviveCalendarDefs, groupDefsByFeed,
  adoptCacheDefs, buildCalendarCacheContent, parseCalendarCache, parseCalendarCacheContent,
} from './sources/calendar-cache.js';
import {
  NEXT_URGENT_MS, NEXT_SECONDS_MS, fmtNextCountdown, routineTimedEntries, nextBadgeModel, NEXT_STRIP_LOGO_HOST,
  NEXT_STRIP_EXPLORER_TAB, NEXT_STRIP_SPLIT_HOST, nextStripMountPoint, PLANNER_RIBBON_ICON, PLANNER_RIBBON_LABEL,
} from './model/next-strip.js';
import {
  PLAN_OWNED_ITEM_FIELDS, durationMinutesOf, normalizeLinkedNote, itemFromFrontmatter, doneDayOf,
  normalizeOccurrences, collectItems, isDone, setLocalDone,
} from './model/items.js';
import { manualExternalId, manualItemFrontmatter, manualItemText } from './model/manual-items.js';
import {
  qaWeekdayOnOrAfter, qaDurationOf, fmtDuration, fmtDurationWords, parseQuickAdd, parseWhen, plainLineText,
  parseTaskLine, quickAddSummary, quickAddHint, projectAddHint, showsPriority, shownPriorityRank, currentHalf,
  leftOverItems, visibleWeekDays, dayCapacityHoursOf, dayLoad, dayLoadChip, highlightEditable, boardWeeks,
  highlightOn, highlightTickMarker, cardEditCaps, reconcileStaleIds, scopeAgrees,
} from './model/quick-add.js';
import {
  occurrenceAdvanced, syncCompletionPlan, reopenDecision, syncWriteIsOwn, SYNC_WRITE_MAX_PATHS, OCCURRENCE_CAP,
  appendOccurrence, ghostItemsFor, DONE_SHADOW_MAX_AGE_MS, pruneShadows,
} from './model/completion.js';
import {
  GONE_PROBE_MAX_PER_SYNC, goneProbeBatch, absenceVerdict, doneSweepBatch, canProbeGone, remapByMessageId,
  remapNotice, goneNotice,
} from './model/deleted.js';
import {
  buildItemIndex, parentOf, parentTitleFor, childrenOfItem, subtaskCounter, subtaskCounterText, subtaskRowMeta,
} from './model/subtasks.js';
import { PlannerIndex, indexedType, plannerItems, RECONCILE_MS } from './model/vault-index.js';
import {
  checklistModel, checklistProgressText, parseLogTable, logRowFor, markerState, upsertLogRow, removeLogRow,
} from './model/checklists.js';
import {
  ROUTINE_TYPES, ROUTINE_LOG_SENTINEL, ROUTINE_LOG_SECTION, WEEKDAY_CODES, dayCode, normalizeWeekdays, routineTypeOf,
  normalizeHM, routineDefaultsOf, routineWeekdaysDefaultOf, routineSteps, withTaskBody, parseRoutineNote,
  routineRowState, routineHalf, routineOccurrence, routineOccurrences, routineCardState, routineKicker,
  routineTimeLabel, routineLogAfterStep, routineLogSkipped, routineLogReset, validateRoutineInput, routineTemplate,
} from './model/routines.js';
import {
  LEGACY_HABIT_TYPE, HABIT_LOG_SENTINEL, HABIT_LOG_SECTION, HABIT_CADENCES, HABIT_CADENCE_NAMES, HABIT_STATUSES,
  HABIT_MONTH_DAY_MAX, HABIT_SCHEDULE_FIELDS, apiDayOf, KEY_ELEMENT_TYPE, normalizeCadence, habitStatusOf, hasValue,
  monthDayOf, typeOf, isHabitFrontmatter, habitPlaceOk, isHabitLogFrontmatter, isLegacyHabitFrontmatter,
  habitBasenameOk, basenameOf, wikilinkBasename, wikilinkTarget, wikilinkOf, linkedFileOf, habitFromFrontmatter,
  daysFromCadence, habitDays, dayOfMonth, habitLandsOn, habitScheduleOf, streakOf, habitRowState, habitOccurrences,
  habitLogAfterCheck, mergeCheckinRows, combineCheckin, habitNoteWithOldCheckins, checkinsHold, habitRowModel,
  applyHabitCadence, validateHabitInput, habitFrontmatterOf, habitTemplate, habitInstantInput, routineInstantInput,
  instantRemembered, projectInstantArgs, projectInstantText, goalChoicesOf, HABIT_POINTER_PREFIX,
  withoutHabitPointer, habitLogBlockOf, habitMovePatch, habitMoveSummaryText, habitsCountText,
} from './model/habits.js';
import {
  WEEK_TYPE, WEEK_PRIORITIES_SENTINEL, WEEK_PRIORITIES_SECTION, WEEK_HIGHLIGHTS_SENTINEL, WEEK_HIGHLIGHTS_SECTION,
  WEEK_ISO_RE, WEEK_HIGHLIGHT_MARKERS, isoWeekOf, mondayOfIsoWeek, isoWeekDays, parseChecklistBlock,
  toggleChecklistItem, addChecklistItem, highlightCellText, highlightRowFor, weekHighlights, weekHighlightAfterSet,
  weekHighlightAfterMark, isPlannerWeekFrontmatter, weekFromNote, weekTemplate, weekPriorityProgress,
} from './model/weeks.js';
import { IcorPlannerPlugin } from './plugin.js';
import {
  inkFooter, showsSourceMark, TYPE_BADGES, taskBadgeKind, cardKindGlyph, TASK_STATUS_WORDS, taskStatusOf,
  STATUS_GLYPH_SVG, statusGlyphEl, typeBadgeEl, cardChips, renderCard, cardMenuKey, cardPartLine, routineRowModel,
  renderRoutineRow, WEEKLY_GOAL_KEY, showCardMenu, DURATION_CHOICES, showDurationMenu, showPriorityMenu, showDueMenu,
  showPlanMenu, PICK_A_DAY_LABEL,
} from './views/cards.js';
import { googleCalendarEventUrl } from './views/modals.js';
import {
  noonLine, noonLineText, cardToRefocus, TODAY_VIEW_KEYS, boardTodayKey, SPEEDY_BATCH_KEYS, todayHighlightSlot,
  PLANNER_PAGES, plannerSeg, plannerPagesSeg, renderPlannerMasthead, PLANNER_CHANGE_KINDS, PLANNER_CHANGE_EVENT,
  plannerChangeOf, TOOLTIP_CONTAINER_ROLES, isTooltipContainer, inkTooltips, withInkTooltips, PlannerBoardView,
} from './views/board.js';
import {
  trayTabLabel, PINNED_SECTION_HEAD, TRAY_COPY, trayEmptyState, trayConnectionState, trayRevealDecision,
  trayRevealSpendsTurn, agendaSections, AGENDA_SEGMENTS, AGENDA_SEGMENT_LABELS, PlannerTrayView,
} from './views/agenda.js';
import './views/link-note.js';
import { TASK_VIEW_TYPE, taskDayText, taskDetailRows, TaskDetail, PlannerTaskView } from './views/task-detail.js';
import {
  SPEEDY_LABEL, SPEEDY_MAX_MINUTES, DAY_ITEMS_MIN, DAY_ITEMS_MAX, hasSpeedyLabel, itemKindOf, kindOfParsed,
  kindAfterSync, tagsWithSpeedy, fmtDurationLong, daySummary, workSummary, summarySplitText, countNoteText,
  timeCardModel, routineHoldsSpeedies, normalizeSpeedyBlocks, speedyBlockFromText, speedyBlocksFor, speedyBlockMatch,
  speedyBatchHeading, speedyBlockDefaultName, speedyBucketHead, speedyBatchStart, speedyBuckets, speedyBlockNow,
  speedyBatchTarget, halfOfBlock, highlightMatches, todayTasks, todayStatusParts, todayGroups, leftOverOrder,
  todayRowMeta, pvEmptyFields, pvFieldLabel, overdueItems, overdueSplit, monthBefore, todayHighlightOf, tasksBaseText, apiNameOf,
  apiRoutineInput, showSpeedyBlockMenu, SpeedyBlockSuggestModal, SpeedyBatchModal,
} from './views/today.js';
import {
  PROJECT_TYPE, GOAL_TYPE, PROJECT_STATUSES_DEFAULT, PROJECT_STATUS_LABELS, PROJECT_FILTERS, PROJECT_FILTER_NAMES,
  PROJECT_ADD_PLACEHOLDER, PROJECT_TASK_GROUPS, PROJECT_SOURCE_KINDS, orList, projectStatusOf, projectStatusesOf,
  projectStatusLabel, projectFiltersOf, firstLinkOf, linksOf, myLifeNotePlaceOk, linkRefOf, projectFromNote,
  goalFromNote, projectInFilter, projectListModel, projectListOrder, projectTaskIndex, projectTaskBucket,
  taskWhenDay, projectTaskGroups, projectTaskMeta, projectTaskSpec, normalizeProjectSources, withProjectSource,
  withoutProjectSource, projectSourceTarget, projectSourcesFor, projectSourceLabel, sourceProjectsSeenAfter,
  todoistFetchProjects, sourceProjectChoicesOf, apiTaskOf, projectStatusWanted, apiProjectOf, inDraftProject,
  apiEventsOf,
} from './projects/projects.js';
import {
  WEEKLY_GOAL_LIMIT, weeklyGoalWeekOf, boardOrderCompare, weeklyGoalsIn, BOARD_PAD_PX, BOARD_NARROW_PX,
  BOARD_COL_MIN_PX, BOARD_GAP_PX, BOARD_FOLD_PX, boardLayoutFor, boardShownOn, BOARD_OPEN_MIN_PX, BOARD_QUIET_PX,
  boardColumnKinds, boardColumnTracks, boardDayIsQuiet, boardFocusDay, highlightGoalOn, alignedType, apiWeeklyGoalOf,
  weeklyGoalCountText, weeklyGoalOverText, weeklyGoalRoomFor, legacyWeekOf, taskOwnership, todoistOwnershipOf,
  clickupOwnershipOf, asanaOwnershipOf, appProjectUrl, appProjectsOf, appProjectsAfter, appProjectsList,
  projectFromAppText, projectAddChoices, fuzzyRanges, markedParts, appProjectsOffered, appProjectSubText,
  searchTaskMatches, resolveBodyEditorClass, mountBodyEditor, objectsEditorKit,
} from './projects/weekly-goals.js';
import {
  PROJECT_GROUPS_FOLDED, PROJECT_STATUS_GLYPH, OPERATIONS_PATH, projectWorkState, pvDayText, projectTaskDayText,
  projectRowOf, projectsStatusParts, goalGroupSub, projectsBoard, projectStepOf, goalPickerRows, projectAddSpec, lastMovedDay,
  plannerNavItemOf, PlannerProjectsView, ProjectsKeysModal, projectsViewPluginHalf, ProjectSuggestModal,
  SourceProjectSuggestModal, ProjectQuickAddModal,
} from './projects/projects-view.js';
import {
  monthOf, addMonths, monthGrid, firstCountedDay, routineScheduledOn, routineDayState, habitDayState, monthStatsOf,
  monthStatsText, routineStreak, routineRhythmText, habitRhythmText, RoutineDetail, HabitDetail, PAGE_TYPES,
  pageKindOf, tidyPlannerNoteText,
} from './views/routine-pages.js';
import {
  QuickAddModal, quickAddPlan, quickAddLandsText, dayPickLabel, quickAddChips, addedNoticeText,
  WeeklyGoalSuggestModal, planDayNamesHalf, planDaySummary,
} from './views/quick-add-modals.js';
import { PlannerWeekView, weekListStatusText, weekRowDayText } from './views/week-view.js';
import {
  PLANNER_SETTINGS_LEDE, PRIORITY_LABELS_COPY, DELEGATED_COPY, APP_PROJECTS_COPY, DATE_FORMAT_PRESETS,
  TIME_FORMAT_PRESETS, formatOptions, EMAIL_PROVIDER_CHOICES, EMAIL_APP_PASSWORD, emailProviderOf, CALENDAR_HELP,
  dayCodesToNumbers, dayNumbersToCodes, writeBackCopy, IcorPlannerSettingTab, CalendarFeedModal,
} from './settings.js';
import {
  CAL_PX_PER_HOUR, CAL_OPEN_AT_MIN, CAL_SQUEEZE_MIN, CAL_RANGES, calendarEventKey, calendarDayBounds,
  calendarTimedEvents, calendarGaps, calendarAnchoredOrders, anchoredLaneCell, calendarAnchorOf, calendarGapAfter,
  calendarGapAt, calendarDayModel, calendarDaySignature, calendarDayModelCached, calendarEventLanes, calendarDropGap,
  calendarDropPreview, calendarDropPlan, calendarEventLink, lensKey, calendarFromPlanner, plannerFromCalendar,
  lensSwitchState, calendarRangeDays, calendarRangeStep, calendarLensKey, calendarUndoKey, calendarVtName,
  calendarVtIdOf, calendarVtNameCards, calendarVtTune, runLensTransition, calendarStateOf, calendarLensStateOf,
  calendarLensSetState, calendarLensTakesRender, calendarRestoreSelection, switchLens, calendarPlanBefore,
  calendarPlanWrite, calendarUndo, calendarApplyPatch, calendarDrop, calendarTitleOf, calendarRangeOf,
  calendarActivePage, renderLensSwitch, calendarLensRender, calendarBuildModels, calendarRenderGrid,
  calendarDropTarget, showCalendarEventMenu, calendarLensWire, registerCalendarLensCommands,
} from './calendar/calendar-lens.js';
import {
  dayIndexOf, isWeekendDay, dayShortName, halfWord, pickerWhereText, weeklyGoalMissed, highlightPickerModel,
  highlightPickerPlan, weeklyGoalStatusText, weeklyGoalPips, qaGoalAndLink, resolveLinkQuery, parseAddLine,
  addLineChips, RAIL_LINE_PX, RAIL_HL_PX, RAIL_FLOOR_PX, RAIL_DIVIDER_PX, RAIL_GAP_PX, RAIL_PAD_PX, RAIL_OVER_PX,
  railFreeMinutes, calendarRailLayout, RAIL_CHAR_PX, RAIL_TEXT_LINE_PX, railTitleLines, RAIL_HL_MAX_LINES,
  railHighlightMinPx, calendarRailWidthFor, calendarRailWidthPx, railDropSlot, eventsDropAfter, boardMoveTarget,
  rovingTabIndexes, boardLetterKey, dayLoadModel, weekStatusModel, weekRangeText, cardDescription, FOCUS_PLUGIN_ID,
  FOCUS_RANGE_VERSION, versionAtLeast, focusMapApi, openFocusMap,
} from './interface/parts.js';
import { interfacePluginHalf } from './interface/draw.js';
import { editApiPluginHalf, EDIT_FIELDS, taskEditable, editAnchor, statusChoices } from './interface/edit-api.js';
import { newProjectRow } from './interface/draw.js';
import {
  SIDE_MIDDAY_DEFAULT, SIDE_DECISION_HINTS, SIDE_LOAD_TIMEOUT_MS, PLANNER_PARTS, leftoverInContext, leftoverShownIn, pageRevealOpens,
  agendaLeftoverLineShown, agendaDueInToday, selectionAction, agendaPlacement, agendaStep, agendaHintsFor,
  AGENDA_KEYS, cxStateOf, cxStateWord, agendaBackTarget, boardLandingEl, boardFocusAdrift, boardEscGoesBack,
  boardBackKept, BOARD_LAND_HOLD_MS, BOARD_LAND_TICK_MS, sideMiddayMin, sideAfterMidday, sideFoldDefaults,
  sideShortDay, sideNextMonday, sideMoveTarget, sideLoadText, sideStatusText, sideDayModel, sideSummaries,
  dailySidePluginHalf,
} from './context/daily-side.js';

// What the sections add to the plugin and its views, in the order main.js had it up to 1.24.0, here once every
// module has run: a bundle runs each module's top-level code where the imports first reach it, so code that
// touches what another module declares runs here (scripts/check-load-order.mjs checks the rest).
Object.assign(IcorPlannerPlugin.prototype, projectsViewPluginHalf);

// 1.6.2: tooltips above, containers named without one (inkTooltips).
for (const [Cls, rootOf] of [
  [PlannerBoardView, (/** @type {PlannerBoardView} */ v) => v.contentEl], [PlannerTrayView, (/** @type {PlannerTrayView} */ v) => v.contentEl],
  [PlannerProjectsView, (/** @type {PlannerProjectsView} */ v) => v.contentEl], [PlannerWeekView, (/** @type {PlannerWeekView} */ v) => v.contentEl],
  [SpeedyBatchModal, (/** @type {SpeedyBatchModal} */ v) => v.contentEl], [TaskDetail, (/** @type {TaskDetail} */ v) => v.host],
  [RoutineDetail, (/** @type {RoutineDetail} */ v) => v.host], [HabitDetail, (/** @type {HabitDetail} */ v) => v.host],
]) withInkTooltips(Cls, rootOf);

Object.assign(IcorPlannerPlugin.prototype, interfacePluginHalf);
Object.assign(IcorPlannerPlugin.prototype, dailySidePluginHalf);
Object.assign(IcorPlannerPlugin.prototype, editApiPluginHalf);

module.exports = IcorPlannerPlugin;

// Headless test surface (harmless in Obsidian; the test harness reaches the
// internals through it instead of duplicating them).
/** @typedef {{ exports: { __test: Record<string, unknown> } }} PlannerModule This bundle's CommonJS module: the plugin, and the test surface beside it. */
/** @type {PlannerModule} */ (module).exports.__test = {
  projectsBoard, projectRowOf, projectsStatusParts, projectStepOf, goalPickerRows, projectAddSpec, plannerNavItemOf, projectTaskDayText, pvDayText, goalGroupSub, lastMovedDay,
  OPERATIONS_PATH, PROJECT_GROUPS_FOLDED, PROJECT_STATUS_GLYPH, projectWorkState, ProjectsKeysModal,
  monthOf, addMonths, monthGrid, firstCountedDay, routineScheduledOn, routineDayState, habitDayState,
  monthStatsOf, monthStatsText, routineStreak, routineRhythmText, habitRhythmText, tidyPlannerNoteText, pageKindOf, PAGE_TYPES,
  taskDayText, taskDetailRows, withTaskBody, noonLine, noonLineText, TaskDetail, TASK_VIEW_TYPE, PlannerTaskView,
  // 1.14.0
  quickAddPlan, quickAddLandsText, quickAddChips, dayPickLabel, QuickAddModal,
  weeklyGoalOverText, weekListStatusText, weekRowDayText, PlannerWeekView,
  setLocalDone, taskStatusOf, statusGlyphEl, STATUS_GLYPH_SVG, TASK_STATUS_WORDS, plannerSeg, plannerPagesSeg,
  mondayOf, addDays, dayInWeek, dueBucketOf, weekDays, fmtWeekLabel, todayStr, localDayStr,
  // display formats (2026-09-07)
  setDisplayFormatSource, displayFormats, templatesFormats, resolveDisplayFormats, fmtWithMoment, fmtTimeHM,
  decodeRfc2047, icsUnescape,
  todoistPriorityRank, imapSplitResponses, imapQuote, imapUidOrThrow,
  imapProviderOf, classifyImapError, imapReplyError, imapReasonToConnector, imapConnect, IMAP_PROVIDERS,
  imapTransportOptions, imapTlsOptions, imapSession, imapItemsFromFetch, imapFetchStarredRaw, imapSetStarredRaw,
  imapPreflight, imapProbe, IMAP_PRESETS, imapPresetFields, imapActivePreset,
  isLoopbackHost, isIpLiteral, imapStarttlsError,
  parseIcs, icsParseDate, expandOccurrences, icsEventsForWeek,
  googleCalendarEventUrl,
  CALENDAR_SWATCHES, CALENDAR_SWATCH_NAMES, CALENDAR_SOURCES, clampSwatch, leastUsedSwatch, newCalendarId,
  calendarNameForUrl, normalizeCalendarFeed, calendarFeeds, enabledCalendarFeeds, calendarFeedConfigured,
  migrateCalendarSettings, calendarFeedFor, tagCalendarDefs, calendarFetchFeed, calendarFetchAll,
  dedupeCalendarDefs, calendarDefsFromByFeed, mergeCalendarFeeds, calendarAggregateStatus, calendarFeedStatusText,
  serializeCalendarDefs, reviveCalendarDefs,
  buildCalendarCacheContent, parseCalendarCacheContent, parseCalendarCache, groupDefsByFeed, adoptCacheDefs,
  detectConferenceUrl, nextBadgeModel, fmtNextCountdown, routineTimedEntries, nextStripMountPoint,
  NEXT_URGENT_MS, NEXT_SECONDS_MS, NEXT_STRIP_LOGO_HOST, NEXT_STRIP_EXPLORER_TAB, NEXT_STRIP_SPLIT_HOST,
  PLANNER_RIBBON_ICON, PLANNER_RIBBON_LABEL,
  CONFERENCE_URL_PATTERNS,
  plannerPaths, normalizePlannerFolder, detectPlannerFolder, followHabitsImportFolder, plannerFolderChangePlan, gitignoreLineFor, collectItems,
  zonedToUtc, tzOffsetMinutes, hmToMin, lunchBandHeight,
  WINDOWS_TZ_TO_IANA, normalizeTzid, isIanaZone, resolveTzid, tzidUtcPrefixOffset,
  icsUtcOffsetToMinutes, ianaForOffsets, calendarTzWarning, degraded, okResult, truncatedWarning,
  threeWayMerge, todoistApiPriority, TWO_WAY_FIELDS, pushableTitle, keptNoteName, keptNoteText, plainDescription, relinkDescription, forSource,
  goneError, isGoneError, goneProbeBatch, absenceVerdict, canProbeGone, goneNotice, doneSweepBatch,
  GONE_PROBE_MAX_PER_SYNC, todoistProbeGone, clickupProbeGone,
  // Asana (1.7.0)
  ASANA_API, ASANA_TOKEN_URL, ASANA_TASK_FIELDS, asanaProblem, asanaWorkspacesOf, asanaChooseWorkspace, asanaScopeKey,
  asanaTaskQuery, asanaItemOf, asanaFetchOpen, asanaConnect, asanaStatusText, asanaSetClosed, asanaPushFields, asanaProbeGone,
  sharedFieldsOf, orList,
  htmlishToText, fmtLeft, fmtDayTitle, fmtDayLabel,
  trayTabLabel,
  trayEmptyState, trayConnectionState, TRAY_COPY, fmtOpenItems, overdueItems, pvEmptyFields, pvFieldLabel,
  trayRevealDecision, trayRevealSpendsTurn,
  sourceConfigured, isSyncedSource, canPushToSource, canCompleteOnSource,
  SYNCED_SOURCES, TASK_SOURCES, MANUAL_SOURCE, FETCHED_SOURCES, CONNECTORS,
  showCardMenu, showPriorityMenu, showDueMenu, cardMenuKey, cardToRefocus, planDaySummary, planDayNamesHalf,
  // 1.1.0: durations, the day's hours, the board's highlight, the API
  parseWhen, parseTaskLine, plainLineText, qaDurationOf, fmtDuration, fmtDurationWords, durationMinutesOf, manualItemText, showDurationMenu,
  dayLoad, dayLoadChip, dayCapacityHoursOf, highlightEditable, boardWeeks, highlightOn, highlightTickMarker,
  PLANNER_API_VERSION, DURATION_CHOICES, manualTaskBasename, taskAliasesWithout, taskNamedByTitle, taskNamePlan,
  parseQuickAdd, quickAddSummary, currentHalf, leftOverItems, visibleWeekDays, cardEditCaps, qaWeekdayOnOrAfter,
  manualExternalId, manualItemFrontmatter, reconcileStaleIds, scopeAgrees, clickupScopeKey, EMAIL_MAX_ITEMS,
  itemFromFrontmatter, clampPriorityRank, safeBasename,
  syncCompletionPlan, occurrenceAdvanced, reopenDecision, appendOccurrence,
  syncWriteIsOwn, SYNC_WRITE_MAX_PATHS,
  imapUidValidityOf, uidValidityVerdict, imapProbeGoneRaw, emailProbeGone,
  remapByMessageId, remapNotice,
  ghostItemsFor, pruneShadows, normalizeOccurrences, OCCURRENCE_CAP, DONE_SHADOW_MAX_AGE_MS,
  agendaSections, laneSequence,
  todoistFetchOpen, clickupFetchOpen, emailFetchStarred, calendarFetchDefs,
  checklistModel, checklistProgressText, parseLogTable, logRowFor, upsertLogRow, removeLogRow, markerState,
  // weeks (0.14.0): the weekly priorities and the daily highlights
  WEEK_TYPE, WEEK_VIEW_TYPE, WEEK_ISO_RE, WEEK_HIGHLIGHT_MARKERS,
  WEEK_PRIORITIES_SENTINEL, WEEK_PRIORITIES_SECTION, WEEK_HIGHLIGHTS_SENTINEL, WEEK_HIGHLIGHTS_SECTION,
  isoWeekOf, mondayOfIsoWeek, isoWeekDays,
  parseChecklistBlock, toggleChecklistItem, addChecklistItem,
  highlightCellText, highlightRowFor, weekHighlights, weekHighlightAfterSet, weekHighlightAfterMark,
  isPlannerWeekFrontmatter, weekFromNote, weekTemplate, weekPriorityProgress,
  // the plan-owned half of a planner item (0.14.0)
  PLAN_OWNED_ITEM_FIELDS, normalizeLinkedNote, PINNED_SECTION_HEAD, titleFromBasename,
  ROUTINE_TYPE, ROUTINE_TYPES, ROUTINE_LOG_SENTINEL, ROUTINE_LOG_SECTION, WEEKDAY_CODES, LANE_KIND_RANK,
  dayCode, normalizeWeekdays, routineTypeOf, normalizeHM, routineDefaultsOf, routineWeekdaysDefaultOf,
  routineSteps, parseRoutineNote, routineRowState, routineHalf, routineOccurrence, routineOccurrences,
  routineCardState, routineKicker, routineTimeLabel, routineLogAfterStep, routineLogSkipped, routineLogReset,
  validateRoutineInput, routineTemplate,
  clickupQuery, buildItemIndex, parentOf, parentTitleFor, childrenOfItem, subtaskCounter, subtaskCounterText,
  subtaskRowMeta, cardChips, isDone, fmtDayNum,
  HABIT_TYPE, HABIT_LOG_SENTINEL, HABIT_LOG_SECTION, HABIT_CADENCES, HABIT_CADENCE_NAMES, HABIT_STATUSES,
  HABIT_MONTH_DAY_MAX, HABIT_SCHEDULE_FIELDS,
  useConfigDir, normalizeVaultFolder, normalizeHabitsFolder, habitsImportFolderOf, habitPathInside, migrateHabitSettings,
  normalizeCadence, habitStatusOf, monthDayOf, isHabitFrontmatter, isHabitLogFrontmatter, isLegacyHabitFrontmatter, habitBasenameOk,
  HABIT_LOG_TYPE, LEGACY_HABIT_TYPE, habitPlaceOk, KEY_ELEMENT_TYPE, hasValue, typeOf, habitMovePatch, habitMoveSummaryText, withoutHabitPointer,
  basenameOf, wikilinkBasename, wikilinkTarget, wikilinkOf, linkedFileOf, habitFromFrontmatter,
  daysFromCadence, habitDays, dayOfMonth, habitLandsOn, habitScheduleOf, streakOf, habitRowState, habitOccurrences,
  habitLogAfterCheck, mergeCheckinRows, combineCheckin, habitNoteWithOldCheckins, checkinsHold, habitRowModel, applyHabitCadence, validateHabitInput, habitFrontmatterOf, habitTemplate,
  habitGoalFieldOf, goalChoicesOf, HABIT_GOAL_FIELD_DEFAULT,
  habitInstantInput, routineInstantInput, instantRemembered, projectInstantArgs, projectInstantText,
  HABIT_POINTER_PREFIX, habitLogBlockOf, habitsCountText,
  SOURCES, DEFAULT_SETTINGS,
  SECRET_KEY_PREFIX, SECRET_FIELDS, secretKey, fieldSecretKey, calendarSecretKey, secretStorageUsable, SecretVault,
  feedUrl, setFeedUrl, forgetFeedSecret, readSecret, writeSecret, migrateSecrets, withSecrets, adoptSettings, secretsNoteText,
  settingsHoldSecrets, migrateSecretsSettled, IcorPlannerPlugin,
  // the env file backend (0.12.0)
  DEFAULT_ENV_FILE_PATH, LEGACY_ENV_FILE_PATH, adoptEnvFilePath, legacyEnvFileFor, SECRETS_BACKENDS, BACKEND_LABELS, normalizeSecretsBackend, secretsBackendLabel, normalizeEnvFilePath,
  envKeyFor, parseEnvText, envLineFor, upsertEnvLine, envErrorText, EnvFileStore, dataJsonStore, secretPresence, moveSecret,
  SECRET_SLOT_LABELS, SECRET_SLOT_COMPANIONS, secretSlots, secretStatusText,
  // Outlook (2026-09-06)
  OUTLOOK_REDIRECT_URI, OUTLOOK_PROTOCOL_ACTION, OUTLOOK_LOGIN_HOST, GRAPH_BASE, OUTLOOK_TENANTS, OUTLOOK_NOTICE,
  OUTLOOK_GUIDE_URL, OUTLOOK_REVOKE_URLS, OUTLOOK_SCOPES_READ, OUTLOOK_SCOPES_WRITE, OUTLOOK_TOKEN_SLACK_MS,
  base64url, pkceChallenge, pkcePair, randomState, authorizeUrl, parseAuthCallback, tokenJson, parseTokenResponse,
  aadCodesOf, cleanAadDescription, mapAadError, outlookError, retryAfterMs, oauthPost, tokenExchange, tokenRefresh,
  deviceCodeStart, deviceCodePoll, outlookTenant, outlookScopeString, outlookSignedIn, outlookHasWriteScope,
  outlookTokens, outlookTokenSink, saveOutlookTokens, clearOutlookTokens, ensureAccessToken, graphRequest, graphHttpError,
  GRAPH_ORIGIN, graphNextLink,
  outlookMessagesQuery, outlookPriorityRank, outlookItemFromMessage, outlookFetchOpen, outlookSetClosed, outlookStatusText,
  graphCalendarWindow, graphCalendarQuery, graphInstant, graphAllDay, graphEventDef, outlookCalendarFetchFeed,
  calendarFeedConnector, calendarFeedReady, ensureGraphCalendarFeed, GRAPH_FEED_ID, noteIdPart,
  // Projects (1.3.0)
  PROJECTS_VIEW_TYPE, PROJECT_TYPE, GOAL_TYPE, PROJECT_STATUSES_DEFAULT, PROJECT_FILTERS, PROJECT_FILTER_NAMES, PROJECT_TASK_GROUPS,
  PROJECT_SOURCE_KINDS, PROJECT_COLOUR_KEY, IcorKit,
  projectStatusOf, schemaTypeOf, projectStatusesOf, typeIconOf, typeColourOf, firstLinkOf, linksOf, myLifeNotePlaceOk,
  linkRefOf, projectFromNote, goalFromNote, projectInFilter, projectListModel, projectListOrder, projectTaskIndex,
  projectTaskBucket, taskWhenDay, projectTaskGroups, projectTaskMeta, projectTaskSpec,
  normalizeProjectSources, withProjectSource, withoutProjectSource, projectSourceTarget, projectSourcesFor, projectSourceLabel,
  sourceProjectsSeenAfter, todoistFetchProjects, sourceProjectChoicesOf, mountBodyEditor, resolveBodyEditorClass, objectsEditorKit,
  PlannerProjectsView, ProjectQuickAddModal, ProjectSuggestModal, SourceProjectSuggestModal,
  PROJECT_STATUS_LABELS, projectStatusLabel, projectFiltersOf, projectsWhereText,
  apiTaskOf, projectStatusWanted, apiProjectOf, inDraftProject, apiEventsOf,
  HABITS_FOLDERS_FALLBACK, HABITS_IMPORT_FOLDERS_OLD, inkFooter, apiDayOf,
  // Speedies (1.4.0)
  SPEEDY_LABEL, SPEEDY_MAX_MINUTES, DAY_ITEMS_MIN, DAY_ITEMS_MAX, hasSpeedyLabel, itemKindOf, kindOfParsed, kindAfterSync,
  tagsWithSpeedy, fmtDurationLong, daySummary, workSummary, summarySplitText, countNoteText, timeCardModel,
  routineHoldsSpeedies, normalizeSpeedyBlocks, speedyBlockFromText, speedyBlocksFor, speedyBuckets, speedyBlockNow,
  halfOfBlock, highlightMatches, todayTasks, tasksBaseText, todayLongText, todoistSetLabels, clickupSetTag,
  SpeedyBatchModal, SpeedyBlockSuggestModal, showSpeedyBlockMenu, PlannerBoardView,
  apiNameOf, apiRoutineInput,
  // run 3 design review (1.6.0)
  boardTodayKey, TODAY_VIEW_KEYS, SPEEDY_BATCH_KEYS, todayHighlightSlot, renderPlannerMasthead,
  PLANNER_PAGES, plannerChangeOf, PLANNER_CHANGE_KINDS, PLANNER_CHANGE_EVENT, speedyBatchTarget, PROJECT_ADD_PLACEHOLDER,
  speedyBlockMatch, speedyBatchHeading, speedyBatchStart, speedyBlockDefaultName, speedyBucketHead,
  msUntilNextDay, boardStateAfterRollover, datedPageOn, datedPageOff, projectOpenFocusesAdd, keyboardAdriftFrom, KB_HOLD_MS, KB_HOLD_KEYS, plannerTabPick, plannerTabTitle, WEEKLY_GOAL_KEY, PICK_A_DAY_LABEL, showPlanMenu, PlannerTrayView,
  inkTooltips, withInkTooltips, isTooltipContainer, TOOLTIP_CONTAINER_ROLES,
  // the settings tab on the ICOR kit (1.8.0)
  IcorPlannerSettingTab, CalendarFeedModal, todoistConnect, clickupConnect, connectProblem, agoText, serviceView, pushEditsKept,
  TODOIST_TOKEN_URL, CLICKUP_TOKEN_URL, PLANNER_SETTINGS_LEDE, DATE_FORMAT_PRESETS, TIME_FORMAT_PRESETS, formatOptions,
  EMAIL_PROVIDER_CHOICES, EMAIL_APP_PASSWORD, emailProviderOf, CALENDAR_HELP, dayCodesToNumbers, dayNumbersToCodes, writeBackCopy,
  // 1.10.0: Weekly Goals, no priority labels, which tasks are yours, projects from your apps
  WEEKLY_GOAL_LIMIT, weeklyGoalWeekOf, boardOrderCompare, weeklyGoalsIn, highlightGoalOn, alignedType, apiWeeklyGoalOf,
  weeklyGoalCountText, weeklyGoalRoomFor, legacyWeekOf, doneDayOf, WeeklyGoalSuggestModal,
  taskOwnership, todoistOwnershipOf, clickupOwnershipOf, asanaOwnershipOf, todoistMine, clickupItemOf, clickupCreatorQuery,
  clickupWaitingFor, CLICKUP_CREATOR_PAGES_MAX, TODOIST_COLLABORATOR_PROJECTS_MAX,
  appProjectUrl, appProjectsOf, appProjectsAfter, appProjectsList, projectFromAppText, appProjectsOffered, appProjectSubText,
  searchTaskMatches, projectAddChoices, showsSourceMark, quickAddHint, projectAddHint, showsPriority, shownPriorityRank,
  PRIORITY_LABELS_COPY, DELEGATED_COPY, APP_PROJECTS_COPY,
};

// 1.11.0: the Calendar lens, for its tests (a block of its own).
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, {
  CAL_PX_PER_HOUR, CAL_OPEN_AT_MIN, CAL_SQUEEZE_MIN, CAL_RANGES, calendarEventKey, calendarDayBounds, calendarTimedEvents,
  calendarGaps, calendarAnchoredOrders, anchoredLaneCell, calendarAnchorOf, calendarGapAfter, calendarGapAt, calendarDayModel,
  calendarDaySignature, calendarDayModelCached, calendarEventLanes, calendarDropGap, calendarDropPreview, calendarDropPlan,
  calendarEventLink, calendarActivePage, lensKey, calendarFromPlanner, plannerFromCalendar, lensSwitchState, calendarRangeDays, calendarRangeStep,
  calendarLensKey, calendarUndoKey, calendarVtName, calendarVtIdOf, calendarVtNameCards, calendarVtTune, runLensTransition,
  calendarStateOf, calendarLensStateOf, calendarLensSetState, calendarLensTakesRender, switchLens, calendarRestoreSelection,
  calendarPlanBefore, calendarPlanWrite, calendarUndo, calendarApplyPatch, calendarDrop, calendarLensRender, calendarBuildModels,
  calendarRenderGrid, calendarDropTarget, renderLensSwitch, showCalendarEventMenu, calendarLensWire, registerCalendarLensCommands,
});

// 1.12.0: the interface overhaul, for its tests.
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, {
  dayIndexOf, isWeekendDay, dayShortName, halfWord, pickerWhereText, weeklyGoalMissed, highlightPickerModel, highlightPickerPlan,
  weeklyGoalStatusText, weeklyGoalPips, qaGoalAndLink, resolveLinkQuery, parseAddLine, addLineChips,
  RAIL_LINE_PX, RAIL_HL_PX, RAIL_FLOOR_PX, RAIL_DIVIDER_PX, RAIL_GAP_PX, RAIL_PAD_PX, RAIL_OVER_PX,
  railFreeMinutes, calendarRailLayout, railDropSlot, eventsDropAfter, boardMoveTarget, rovingTabIndexes, boardLetterKey,
  dayLoadModel, weekStatusModel, weekRangeText, cardDescription, FOCUS_PLUGIN_ID, FOCUS_RANGE_VERSION, versionAtLeast,
  focusMapApi, openFocusMap, DEFAULT_SETTINGS, adoptSettings, itemFromFrontmatter,
});

// 1.12.1: the gaps against the mockup and the gold Highlight, for its tests.
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, {
  goalsFirst, routineRowModel, renderRoutineRow, taskBadgeKind, TYPE_BADGES, cardPartLine, todayHighlightOf, calendarTitleOf, calendarRangeOf,
  addedNoticeText, fuzzyRanges, markedParts, railTitleLines, railHighlightMinPx, RAIL_HL_MAX_LINES, calendarRailWidthFor, calendarRailWidthPx,
  DAY_NAMES, RAIL_CHAR_PX, RAIL_TEXT_LINE_PX, BOARD_PAD_PX, BOARD_NARROW_PX, BOARD_COL_MIN_PX, BOARD_GAP_PX, BOARD_FOLD_PX, boardLayoutFor, boardDayIsQuiet, boardFocusDay,
});

// 1.18.0: Today, the tray and the week board brought to the INKLINERL mockups (ICOR-59), for their tests.
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, {
  todayGroups, leftOverOrder, todayRowMeta, todayStatusParts, boardColumnKinds, boardColumnTracks, BOARD_OPEN_MIN_PX, BOARD_QUIET_PX,
  cardKindGlyph, typeBadgeEl, renderCard,
});

// 1.13.1: "Open today" opens today (ICOR-52).
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, { boardShownOn });
// 1.25.0 (ICOR-83): the index the API and the views read.
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, { PlannerIndex, indexedType, plannerItems, RECONCILE_MS, overdueSplit, monthBefore, fmtDayNumNear });

// 1.23.6: "Go to the board (and back)" and the keyboard on the board's card (ICOR-79), for their tests.
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, { boardLandingEl, boardFocusAdrift, boardEscGoesBack, boardBackKept, BOARD_LAND_HOLD_MS, BOARD_LAND_TICK_MS });

// 1.17.0: the daily page's side (ICOR-64), for its tests.
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, {
  SIDE_MIDDAY_DEFAULT, SIDE_LOAD_TIMEOUT_MS, SIDE_DECISION_HINTS, agendaBackTarget,
  PLANNER_PARTS, leftoverInContext, leftoverShownIn, pageRevealOpens, agendaLeftoverLineShown, agendaDueInToday, selectionAction, agendaPlacement, agendaStep, agendaHintsFor, AGENDA_KEYS, AGENDA_SEGMENTS, AGENDA_SEGMENT_LABELS, cxStateOf, cxStateWord, sideMiddayMin, sideAfterMidday, sideFoldDefaults, sideShortDay, sideNextMonday,
  sideMoveTarget, sideLoadText, sideStatusText, sideDayModel, sideSummaries, PLANNER_API_VERSION,
});
// 2.0.3: the edit API for ICOR Focus (src/interface/edit-api.js) and the picker's New project row.
Object.assign(/** @type {PlannerModule} */ (module).exports.__test, { EDIT_FIELDS, taskEditable, editAnchor, statusChoices, newProjectRow });
