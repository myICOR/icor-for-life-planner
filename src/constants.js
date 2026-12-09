/* ICOR Planner: Constants. */

/* ========================================================================== *
 * Constants
 * ========================================================================== */

const BOARD_VIEW_TYPE = 'icor-for-life-planner-board';
// The version of `plugin.api` (1.1.0). A change that breaks a caller is a
// new version; an addition is not.
// 1.13.0: "1.1", the first minor step: setTask's kind, setKind,
// speedyBuckets and moveToBucket (for ICOR Objects 1.9.0). Callers still
// feature-detect the call they need; nothing of "1" changed.
// 1.17.0: "1.2": day(date), the day as the daily page's side draws it.
// 2.0.3: "1.4": task(path) and editTask(path, field, at), setTask's due (for ICOR Focus).
const PLANNER_API_VERSION = '1.4';
const TRAY_VIEW_TYPE = 'icor-for-life-planner-tray';
// 1.23.0: the ICOR kit's Context tab, and the key that says the right sidebar's tabs were set up in this vault.
const CONTEXT_VIEW = 'icor-context';
const SIDE_TABS_KEY = 'icor-planner-side-tabs';
const CONTEXT_TAB_KEY = 'icor-planner-context-tab';
// The week note's own tab (0.14.0): the weekly priorities and the daily
// highlights of one ISO week.
const WEEK_VIEW_TYPE = 'icor-for-life-planner-week';
// The version lives in manifest.json only (this.manifest.version at runtime).
// A second copy here drifted one release behind and nothing read it. The
// plugin's own folder likewise comes off the manifest (gitignoreLineFor).

// The env file the secrets can live in instead of Obsidian's keychain
// (0.12.0): vault-relative. Since 0.17.0 the default is the vault's own
// system folder, the one file ICOR Connect and ICOR Agents read too.
// Obsidian does not index a folder whose name starts with a dot, so this
// file is reached through the vault adapter only, never the Vault API.
const DEFAULT_ENV_FILE_PATH = '.icor-for-life/.env';
// Where the default lived before 0.17.0, in a 2.x vault's AI folder (a
// fallback for that vault only; no member text names it).
// Read only while the default file is missing and this one is still there
// (EnvFileStore's fallback), and offered as a one-time move; never deleted
// without the member's own click.
const LEGACY_ENV_FILE_PATH = '06 AI Team/AI Team Knowledge/.env';

// The defaults of older vaults: 2.x and early 3.0, before the Workbench
// layout put the
// planner in 07 Planner and My Life in 03 My Life. data.json carries every
// default once anything is saved, so a member can hold these without having
// chosen them. Each is kept while the vault still has its old folder and
// follows the vault once it has moved (detectPlannerFolder,
// followHabitsImportFolder). Matched by full name, never by number: several
// old folders share a number with a current one. Fallbacks only: no text a
// member reads names them.
const PLANNER_FOLDERS_OLD = ['02 Planner', '06 Planner'];

// The note types of a routine and a habit (0.21.0), here since 1.24.1: the routine and habit pages name them at load.
const ROUTINE_TYPE = 'planner-routine';

const HABIT_TYPE = 'habit';
const HABIT_LOG_TYPE = 'habit-log';

// The Projects view's type (1.3.0), here with the other view types since 1.24.1: the daily side names it at load.
const PROJECTS_VIEW_TYPE = 'icor-for-life-planner-projects';
// The task page's view (0.22.0; here since 1.26.0, so Context's parts can name it at load).
const TASK_VIEW_TYPE = 'icor-for-life-planner-task';

export {
  BOARD_VIEW_TYPE, PLANNER_API_VERSION, TRAY_VIEW_TYPE, CONTEXT_VIEW, SIDE_TABS_KEY, CONTEXT_TAB_KEY,
  WEEK_VIEW_TYPE, TASK_VIEW_TYPE, DEFAULT_ENV_FILE_PATH, LEGACY_ENV_FILE_PATH, PLANNER_FOLDERS_OLD, ROUTINE_TYPE, HABIT_TYPE,
  HABIT_LOG_TYPE, PROJECTS_VIEW_TYPE,
};
