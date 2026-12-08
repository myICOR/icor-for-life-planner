/* ICOR Planner: Where the planner lives. */
import { normalizePath } from '../obsidian.js';
import { PLANNER_FOLDERS_OLD } from '../constants.js';
import { SOURCES } from '../sources/registry.js';
import { HABITS_IMPORT_FOLDERS_OLD, HABITS_FOLDERS_FALLBACK, DEFAULT_SETTINGS } from './structure.js';

/* ========================================================================== *
 * Where the planner lives
 *
 * The folder name used to be a module constant. Renaming the folder made
 * collectItems return nothing, the file-tree click hook stop firing, and the
 * next sync recreate an empty default folder beside the renamed one, all of
 * it silently. Now the folder is a setting, every path derives from it, and
 * boot adopts a renamed folder when it is the only candidate.
 * ========================================================================== */

// Obsidian's settings folder, read from vault.configDir at load: a member can
// rename it, so it is never written down here (the directory's review flags a
// hard-coded one). The gates set it through useConfigDir.
let configDirName = null;
function useConfigDir(dir) { configDirName = dir ? String(dir).replace(/\\/g, '/').replace(/\/+$/, '') : null; }

// Validates a typed folder. Pure. Trims, strips surrounding slashes,
// collapses repeated ones; refuses empty, anything under the settings folder, and any
// '.' or '..' segment. Returns { ok, folder, error }. `what` names the
// folder in the sentence (the planner folder, the habits folder).
function normalizeVaultFolder(raw, what) {
  const label = what || 'planner';
  let f = String(raw == null ? '' : raw).trim().replace(/\\/g, '/');
  f = f.replace(/^\/+|\/+$/g, '').replace(/\/{2,}/g, '/');
  f = normalizePath(f);
  if (!f) return { ok: false, folder: null, error: `The ${label} folder cannot be empty.` };
  if (configDirName) {
    const lower = f.toLowerCase(), cfg = configDirName.toLowerCase();
    if (lower === cfg || lower.startsWith(cfg + '/')) return { ok: false, folder: null, error: `The ${label} folder cannot live inside ${configDirName}.` };
  }
  if (f.split('/').some((seg) => seg === '.' || seg === '..')) return { ok: false, folder: null, error: `The ${label} folder cannot contain "." or ".." segments.` };
  return { ok: true, folder: f, error: null };
}
function normalizePlannerFolder(raw) { return normalizeVaultFolder(raw, 'planner'); }
function normalizeHabitsFolder(raw) { return normalizeVaultFolder(raw, 'My Life Habits'); }
// The My Life Habits folder, off the setting: read for the import and the
// link picker only, never for the board. An invalid or missing value is
// the default.
function habitsImportFolderOf(settings) {
  const n = normalizeHabitsFolder(settings && settings.habitsImportFolder);
  return n.ok ? n.folder : DEFAULT_SETTINGS.habitsImportFolder;
}
// Under <planner folder>/Habits/ (an old check-in log, or a planner habit
// from before 0.21.0), a boundary not a prefix.
function habitPathInside(settings, path) { return plannerPaths(settings).isHabit(path); }

// Every path the plugin reads or writes, derived from the one setting. Pure.
// An invalid or missing setting falls back to the default, so an older
// data.json without the key behaves exactly as before.
function plannerPaths(settings) {
  const n = normalizePlannerFolder(settings && settings.plannerFolder);
  const root = n.ok ? n.folder : DEFAULT_SETTINGS.plannerFolder;
  return {
    root,
    // One cache file for ALL calendar events (never per-event notes).
    cache: `${root}/Calendar Events.md`,
    sourceFolder: (sourceId) => {
      const src = SOURCES[sourceId];
      return src && src.folder ? `${root}/${src.folder}` : null;
    },
    // A folder boundary, not a prefix: '07 Planner2/x.md' is outside '07 Planner'.
    isInside: (path) => typeof path === 'string' && path.startsWith(`${root}/`),
    // Routine notes (2026-09-04): one per routine, under the folder.
    routines: `${root}/Routines`,
    isRoutine: (path) => typeof path === 'string' && path.startsWith(`${root}/Routines/`),
    // The old habit folder (0.10.0 to 1.8.x): read only to move what is left
    // in it; never made (1.9.0).
    habits: `${root}/Habits`,
    isHabit: (path) => typeof path === 'string' && path.startsWith(`${root}/Habits/`),
    // Week notes (0.14.0): one per ISO week, named by the week itself.
    weeks: `${root}/Weeks`,
    isWeek: (path) => typeof path === 'string' && path.startsWith(`${root}/Weeks/`),
    weekNote: (iso) => `${root}/Weeks/${iso}.md`,
  };
}

// Boot-time detection. Pure. The configured folder existing wins. Otherwise
// exactly one top-level folder whose name ends in "planner" (any prefix,
// any case) is adopted; several ask; none keeps the setting (ensureFolders
// creates it), except an old default, which becomes the current default for
// now ('default': nothing saved, nothing said; the old folder is gone or
// was never made). So a saved old default stays while the vault has it
// and follows to 07 Planner once the vault has moved.
// Returns { action: 'keep' | 'adopt' | 'ask' | 'default', folder, candidates }.
function detectPlannerFolder(topLevelFolderNames, configured) {
  const names = Array.isArray(topLevelFolderNames) ? topLevelFolderNames : [];
  if (names.includes(configured)) return { action: 'keep', folder: configured, candidates: [] };
  const candidates = names.filter((n) => /(^|\s)planner$/i.test(String(n)));
  if (candidates.length === 1) return { action: 'adopt', folder: candidates[0], candidates };
  if (candidates.length > 1) return { action: 'ask', folder: configured, candidates };
  if (PLANNER_FOLDERS_OLD.includes(configured)) return { action: 'default', folder: DEFAULT_SETTINGS.plannerFolder, candidates: [] };
  return { action: 'keep', folder: configured, candidates: [] };
}

// The My Life Habits folder for a saved one, once the vault is known. Pure.
// A default (the current one or an old one) follows the habit type's folder
// in the vault's schema (`schemaFolder`) when the schema names one (1.3.0);
// else it stays while the vault still has its top folder, and otherwise
// becomes the first fallback folder the vault has, saved. Any other value
// is the member's and stays. `exists(path)` says whether the vault has
// that folder.
function followHabitsImportFolder(saved, exists, schemaFolder) {
  const top = (p) => p.split('/')[0];
  const known = HABITS_IMPORT_FOLDERS_OLD.includes(saved) || HABITS_FOLDERS_FALLBACK.includes(saved);
  if (!known) return { folder: saved, save: false };
  const want = normalizeHabitsFolder(schemaFolder);
  if (schemaFolder && want.ok) return want.folder === saved ? { folder: saved, save: false } : { folder: want.folder, save: !!exists(top(want.folder)) };
  if (exists(top(saved))) return { folder: saved, save: false };
  const found = HABITS_FOLDERS_FALLBACK.find((f) => exists(top(f)));
  return found ? { folder: found, save: true } : { folder: HABITS_FOLDERS_FALLBACK[0], save: false };
}

// The settings tab's decision for a folder change. Pure. 'move' renames the
// current folder (link-safe, through fileManager.renameFile); 'switch' just
// points the setting; both existing is refused rather than guessed.
function plannerFolderChangePlan({ current, next, currentExists, nextExists }) {
  if (next === current) return { action: 'noop', reason: 'This is the current folder.' };
  if (currentExists && nextExists) return { action: 'refuse', reason: `Both "${current}" and "${next}" exist. Merge them by hand first, then apply.` };
  if (currentExists && !nextExists) return { action: 'move', reason: `Moves "${current}" and every note in it to "${next}", keeping links intact.` };
  return { action: 'switch', reason: nextExists ? `Uses the existing "${next}".` : `Creates "${next}".` };
}

// The .gitignore line for this plugin's own folder, off the manifest
// (Obsidian sets manifest.dir to the plugin folder; the id is the fallback).
function gitignoreLineFor(manifest) {
  const m = manifest || {};
  const dir = String(m.dir || (m.id && configDirName ? `${configDirName}/plugins/${m.id}` : '')).replace(/\\/g, '/').replace(/\/+$/, '');
  return dir ? `${dir}/` : null;
}

export {
  useConfigDir, normalizeVaultFolder, normalizePlannerFolder, normalizeHabitsFolder, habitsImportFolderOf,
  habitPathInside, plannerPaths, detectPlannerFolder, followHabitsImportFolder, plannerFolderChangePlan,
  gitignoreLineFor,
};
