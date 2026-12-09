/* ICOR Planner: Projects: the project tool and the Planner API. */
import { SOURCES } from '../sources/registry.js';
import { schemaTypeOf } from '../core/structure.js';
import { mondayOf, addDays } from '../util/dates.js';
import { requestUrlOf } from '../sources/outlook.js';
import { icsEventsForWeek } from '../sources/ics.js';
import { isDone } from '../model/items.js';
import { fmtDuration, parseTaskLine } from '../model/quick-add.js';
import { capitalize } from '../model/routines.js';
import { ISO_DAY_RE, basenameOf, wikilinkBasename, wikilinkTarget } from '../model/habits.js';
import { taskDayText } from '../views/task-detail.js';

/* ---- the shapes (2.0.4: JSDoc types, which the typed lint reads) ---- */
/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {import('../types/planner').FrontmatterValue} FrontmatterValue */
/** @typedef {import('../model/items.js').PlannerItem} PlannerItem */
/** @typedef {import('../icor-kit/index.ts').KitSchema} KitSchema */
/** @typedef {import('../core/structure.js').ProjectSource} ProjectSource */
/** @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('../sources/results.js').SourceDeps} SourceDeps */
/** @typedef {import('../sources/results.js').SourceItem} SourceItem */
/** @typedef {import('../sources/ics.js').CalendarDef} CalendarDef */
/** @typedef {import('../model/quick-add.js').QuickAddOptions} QuickAddOptions */
/** @typedef {(target: string, from: string) => string | null} LinkResolver Where a link written in `from` points: a path, or null. */
/** @typedef {{ path: string, basename?: string, fm?: Frontmatter | null }} MyLifeNote A note as the project tool reads it: its path, its name and its frontmatter. */
/** @typedef {{ path: string | null, name: string }} LinkRef A link as the note it names: its path when it resolves, and its name. */
/**
 * @typedef {object} Project A project note as the view and the API read it (projectFromNote).
 * @property {string} path
 * @property {string} name
 * @property {string} status
 * @property {LinkRef | null} goal the goal it serves
 * @property {LinkRef[]} keyElements
 */
/**
 * @typedef {object} Goal A goal note as the list's group head reads it (goalFromNote).
 * @property {string} path
 * @property {string} name
 * @property {LinkRef[]} keyElements
 * @property {string | null} targetDate YYYY-MM-DD
 * @property {string} status
 */
/** @typedef {Project & { open: number }} ProjectListRow A project in the list, with its open-task count. */
/**
 * @typedef {object} ProjectListGroup One group of the list: the goal (or none) and its projects.
 * @property {string} key the goal's path, `?name` for an unresolved goal, 'none' for no goal
 * @property {{ path: string | null, name: string, keyElements: LinkRef[] } | null} goal
 * @property {ProjectListRow[]} projects
 */
/** @typedef {'overdue' | 'today' | 'upcoming' | 'nodate' | 'done'} ProjectTaskGroupKey */
/** @typedef {{ key: ProjectTaskGroupKey, label: string, items: PlannerItem[] }} ProjectTaskGroup */
/** @typedef {{ text: string, overdue: boolean }} ProjectTaskWhen */
/**
 * @typedef {object} ProjectTaskSpec What the project's add field makes of a line: an api.addTask spec.
 * @property {string} title
 * @property {string | undefined} when
 * @property {number | undefined} durationMinutes
 * @property {string | null | undefined} linkedNote
 * @property {'projects'} source
 */
/** @typedef {{ id: string, name: string }} SourceProject A project (or list) of a task app, for the picker. */
/** @typedef {{ source: string, id: string, name: string }} SourceProjectChoice One row of the source-project picker. */
/** @typedef {ReturnType<typeof apiTaskOf>} ApiTask A task as the Planner API hands it out. */
/** @typedef {ReturnType<typeof apiProjectOf>} ApiProject A project as api.projects hands it out. */
/** @typedef {ReturnType<typeof apiEventsOf>[number]} ApiEvent An event as api.events hands it out. */

/* ========================================================================== *
 * Projects (1.3.0): a small project tool, Todoist-simple
 *
 * The vault's projects (`type: project`, in the project type's folder) on the
 * left, grouped by the goal each serves; the project you pick in the middle,
 * with its tasks; the task you pick on the right, its description an
 * Obsidian editor. A task belongs to a project when its `linked_note`
 * resolves to the project note: the same link the card menu's Link a note
 * writes, so nothing new is stored on a task to make this work.
 *
 * Colours come from the vault's schema: a type's `color` (a palette key or
 * a colour), else the INKLINE teams purple (--ik-glow-teams), which is what
 * goals and projects wear, as light on icons. No filled marker: Add task is
 * a calm button that shows its key. The one focus is the open project.
 *
 * Optional, kept in the Planner's settings (projectSources): "tasks from
 * this Todoist project / ClickUp list land here". A NEW task from a mapped
 * source project arrives with its linked_note set to the vault project. A
 * task that is already in the vault is never relinked by a sync.
 * ========================================================================== */

const PROJECT_TYPE = 'project';
const GOAL_TYPE = 'goal';
// A project's statuses (the suite contract, 2 Dec 2026): the schema's values
// plus draft, each shown by its label. A draft is an idea not started yet:
// left out of the week and of what needs you.
/** @type {ReadonlyArray<string>} */
const PROJECT_STATUSES_DEFAULT = Object.freeze(['draft', 'active', 'paused', 'done', 'dropped']);
/** @type {Readonly<Record<string, string>>} */
const PROJECT_STATUS_LABELS = Object.freeze({ draft: 'Draft', active: 'Started', paused: 'Paused', done: 'Finished', dropped: 'Dropped' });
/** @type {ReadonlyArray<string>} */
const PROJECT_FILTERS = Object.freeze(['active', 'draft', 'paused', 'done', 'all']);
/** @type {Readonly<Record<string, string>>} */
const PROJECT_FILTER_NAMES = Object.freeze({ active: 'Started', draft: 'Drafts', paused: 'Paused', done: 'Finished', all: 'All' });
const PROJECT_ICON_DEFAULT = 'folder-kanban';
// 1.6.0 (review #22): a short placeholder that a narrow field never cuts off;
// the line under the field says how to say when.
const PROJECT_ADD_PLACEHOLDER = 'Add a task\u2026';
// Where a task of a project sits, in this order; Done is folded.
/** @type {ReadonlyArray<{ key: ProjectTaskGroupKey, label: string }>} */
const PROJECT_TASK_GROUPS = Object.freeze([
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'upcoming', label: 'Upcoming' },
  { key: 'nodate', label: 'No date' },
  { key: 'done', label: 'Done' },
]);
// The task sources a project can be fed from: those with projects of their own.
/** @type {ReadonlyArray<string>} */
const PROJECT_SOURCE_KINDS = Object.freeze(['todoist', 'clickup', 'asana']);
/** @type {Readonly<Record<string, string>>} */
const PROJECT_SOURCE_WORD = Object.freeze({ todoist: 'project', clickup: 'list', asana: 'project' });
// "Todoist, ClickUp or Asana": a list of words, the last joined by "or".
/** @param {ReadonlyArray<string | null | undefined> | null | undefined} words @returns {string} */
function orList(words) {
  const w = (words || []).filter(Boolean).map(String);
  return w.length <= 1 ? (w[0] || '') : `${w.slice(0, -1).join(', ')} or ${w[w.length - 1]}`;
}
const SOURCE_PROJECTS_SEEN_MAX = 300;

// A project's status as the schema spells it; none is active.
/** @param {FrontmatterValue} raw @returns {string} */
function projectStatusOf(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  return s || 'active';
}

// The statuses a project may have: the schema's values (draft first when
// the schema has it), else the five of the contract.
/** @param {KitSchema | null | undefined} schema @returns {string[]} */
function projectStatusesOf(schema) {
  const t = schemaTypeOf(schema, PROJECT_TYPE);
  const v = t && t.values && t.values.status;
  const list = Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : [];
  if (!list.length) return PROJECT_STATUSES_DEFAULT.slice();
  const known = PROJECT_STATUSES_DEFAULT.filter((x) => list.includes(x));
  return [...known, ...list.filter((x) => !PROJECT_STATUSES_DEFAULT.includes(x))];
}
// A status as the member reads it: Draft, Started, Paused, Finished, Dropped.
/** @param {FrontmatterValue} status @returns {string} */
function projectStatusLabel(status) {
  const s = projectStatusOf(status);
  return PROJECT_STATUS_LABELS[s] || capitalize(s);
}
// The filters the list offers: Started, the other statuses the vault has, All.
/** @param {KitSchema | null | undefined} schema @returns {string[]} */
function projectFiltersOf(schema) {
  const st = projectStatusesOf(schema);
  return PROJECT_FILTERS.filter((f) => f === 'all' || f === 'active' || st.includes(f));
}

// The first link a frontmatter field holds: a string, or a list's first.
/** @param {FrontmatterValue} raw @returns {string | null} */
function firstLinkOf(raw) {
  if (Array.isArray(raw)) {
    for (const x of raw) if (x != null && String(x).trim()) return String(x).trim();
    return null;
  }
  return raw != null && String(raw).trim() ? String(raw).trim() : null;
}
// Every link a field holds, as a list.
/** @param {FrontmatterValue} raw @returns {string[]} */
function linksOf(raw) {
  if (Array.isArray(raw)) return raw.map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
  return raw != null && String(raw).trim() ? [String(raw).trim()] : [];
}

// A note in the vault that can be a project or a goal: not the planner's,
// not the system's, not a template.
/** @param {unknown} path @param {string | null | undefined} plannerRoot @param {string | null | undefined} templatesFolder @returns {boolean} */
function myLifeNotePlaceOk(path, plannerRoot, templatesFolder) {
  /** @param {string} p @param {string | null | undefined} dir */
  const under = (p, dir) => !!dir && (p === dir || p.startsWith(`${dir}/`));
  return typeof path === 'string' && !under(path, plannerRoot) && !under(path, '_System') && !under(path, templatesFolder);
}

// A link as the note it names: { path, name }. `resolve(target, from)`
// answers a path or null; an unresolved link keeps its name.
// 1.17.1 (final pass): a note's name as people read it. A vault names a file "Company (Key Element)" or "Choose the new
// ERP (Project)" when two notes share a name; that bracket is for the file system, and the pane already shows the type
// as its icon, so the name drops it (Objects does the same in Linked mentions). A title property wins when there is one.
const TYPE_WORDS = ['Key Element', 'Goal', 'Project', 'Topic', 'Habit', 'Person', 'Company', 'Note', 'Source', 'Journal entry', 'Task'];
const TYPE_WORD_RE = new RegExp(`\\s*\\((?:${TYPE_WORDS.join('|')})\\)\\s*$`, 'i');
/** @param {string | null | undefined} name @returns {string} */
function bareName(name) {
  const n = String(name == null ? '' : name);
  return n.replace(TYPE_WORD_RE, '').trim() || n;
}
/** @param {MyLifeNote} note @returns {string} */
function shownName(note) {
  const fm = (note && note.fm) || {};
  for (const k of ['title', 'name']) if (typeof fm[k] === 'string' && fm[k].trim()) return fm[k].trim();
  return bareName(note.basename || basenameOf(note.path));
}

/** @param {FrontmatterValue} raw @param {string} from @param {LinkResolver | null | undefined} resolve @returns {LinkRef | null} */
function linkRefOf(raw, from, resolve) {
  const target = wikilinkTarget(raw);
  if (!target) return null;
  const path = typeof resolve === 'function' ? resolve(target, from) : null;
  return { path: path || null, name: bareName(path ? basenameOf(path) : (wikilinkBasename(raw) || target)) };
}

// A project note as the view reads it. `note` is { path, basename, fm }.
/** @param {MyLifeNote} note @param {LinkResolver | null | undefined} resolve @returns {Project} */
function projectFromNote(note, resolve) {
  const fm = (note && note.fm) || {};
  const goalRaw = firstLinkOf(fm.goal != null ? fm.goal : fm.goals);
  return {
    path: note.path,
    name: shownName(note),
    status: projectStatusOf(fm.status),
    goal: goalRaw ? linkRefOf(goalRaw, note.path, resolve) : null,
    keyElements: linksOf(fm.key_elements).map((l) => linkRefOf(l, note.path, resolve)).filter(Boolean),
  };
}

// A goal note as the list's group head reads it.
/** @param {MyLifeNote} note @param {LinkResolver | null | undefined} resolve @returns {Goal} */
function goalFromNote(note, resolve) {
  const fm = (note && note.fm) || {};
  const target = fm.target_date != null ? String(fm.target_date).slice(0, 10) : '';
  return {
    path: note.path,
    name: shownName(note),
    keyElements: linksOf(fm.key_elements).map((l) => linkRefOf(l, note.path, resolve)).filter(Boolean),
    // 1.16.0: the day it aims for and its status, for the Projects view's goal heads and picker.
    targetDate: ISO_DAY_RE.test(target) ? target : null,
    status: fm.status != null ? String(fm.status).trim().toLowerCase() : '',
  };
}

// Is a project shown under this filter? Dropped shows under All only.
/** @param {FrontmatterValue} status @param {string | null | undefined} filter @returns {boolean} */
function projectInFilter(status, filter) {
  const s = projectStatusOf(status);
  const f = PROJECT_FILTERS.includes(filter) ? filter : 'active';
  return f === 'all' || s === f;
}

// The list on the left, as data: groups by goal (goals by name, then the
// projects with no goal), projects by name, each with its open-task count.
// `counts` maps a project path to its open tasks; `goals` a goal path to
// goalFromNote's shape.
/**
 * @param {ReadonlyArray<Project> | null | undefined} projects
 * @param {Map<string, Goal> | null | undefined} goals
 * @param {Map<string, number> | null | undefined} counts
 * @param {string | null | undefined} filter
 * @returns {ProjectListGroup[]}
 */
function projectListModel(projects, goals, counts, filter) {
  /** @type {Map<string, ProjectListGroup>} */
  const byGroup = new Map();
  for (const p of projects || []) {
    if (!projectInFilter(p.status, filter)) continue;
    const gp = p.goal ? (p.goal.path || `?${p.goal.name}`) : '';
    if (!byGroup.has(gp)) {
      const known = p.goal && p.goal.path && goals && goals.get ? goals.get(p.goal.path) : null;
      byGroup.set(gp, {
        key: gp || 'none',
        goal: p.goal ? { path: p.goal.path, name: p.goal.name, keyElements: known ? known.keyElements : [] } : null,
        projects: [],
      });
    }
    byGroup.get(gp).projects.push({ ...p, open: (counts && counts.get && counts.get(p.path)) || 0 });
  }
  /** @param {{ name: string }} a @param {{ name: string }} b */
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  const groups = [...byGroup.values()];
  for (const g of groups) g.projects.sort(byName);
  groups.sort((a, b) => {
    if (!a.goal !== !b.goal) return a.goal ? -1 : 1;
    return a.goal ? byName(a.goal, b.goal) : 0;
  });
  return groups;
}

// The projects in the list's order, flat: what the arrow keys walk.
/** @param {ReadonlyArray<ProjectListGroup> | null | undefined} groups @returns {ProjectListRow[]} */
function projectListOrder(groups) {
  /** @type {ProjectListRow[]} */
  const out = [];
  for (const g of groups || []) for (const p of g.projects) out.push(p);
  return out;
}

// Which project each task belongs to: project path -> [items]. `resolve`
// answers the path a task's linked_note names (from the task's own path).
/**
 * @template {Pick<PlannerItem, 'path' | 'linkedNoteTarget'>} T
 * @param {ReadonlyArray<T> | null | undefined} items
 * @param {Set<string> | ReadonlyArray<string> | null | undefined} projectPaths
 * @param {LinkResolver | null | undefined} resolve
 * @returns {Map<string, T[]>}
 */
function projectTaskIndex(items, projectPaths, resolve) {
  const wanted = projectPaths instanceof Set ? projectPaths : new Set(projectPaths || []);
  /** @type {Map<string, T[]>} */
  const out = new Map();
  for (const it of items || []) {
    if (!it || !it.linkedNoteTarget) continue;
    const path = typeof resolve === 'function' ? resolve(it.linkedNoteTarget, it.path) : null;
    if (!path || !wanted.has(path)) continue;
    if (!out.has(path)) out.set(path, []);
    out.get(path).push(it);
  }
  return out;
}

// Where a task of a project sits today: overdue, today, upcoming, no date.
// The day it is planned on and its due date both count: either in the past
// is overdue, either today is today.
/** @param {Pick<PlannerItem, 'plannedDay' | 'due'>} item @param {string} today @returns {Exclude<ProjectTaskGroupKey, 'done'>} */
function projectTaskBucket(item, today) {
  const p = item.plannedDay || null;
  const d = item.due || null;
  if ((p && p < today) || (d && d < today)) return 'overdue';
  if (p === today || d === today) return 'today';
  if (p || d) return 'upcoming';
  return 'nodate';
}

// The day a task is on, for sorting and for its row: planned, else due.
/** @param {Pick<PlannerItem, 'plannedDay' | 'due'>} item @returns {string | null} */
function taskWhenDay(item) { return item.plannedDay || item.due || null; }

// The project's tasks in their groups (PROJECT_TASK_GROUPS order, empty
// groups included): by day, then priority, then morning before afternoon,
// then the plan's order, then the title.
/**
 * @template {PlannerItem} T
 * @param {ReadonlyArray<T> | null | undefined} items
 * @param {string} today
 * @returns {Array<{ key: ProjectTaskGroupKey, label: string, items: T[] }>}
 */
function projectTaskGroups(items, today) {
  /** @type {Record<ProjectTaskGroupKey, T[]>} */
  const buckets = { overdue: [], today: [], upcoming: [], nodate: [], done: [] };
  for (const it of items || []) {
    if (isDone(it)) buckets.done.push(it);
    else buckets[projectTaskBucket(it, today)].push(it);
  }
  /** @param {T} a @param {T} b */
  const order = (a, b) => {
    const da = taskWhenDay(a) || '9999-99-99';
    const db = taskWhenDay(b) || '9999-99-99';
    if (da !== db) return da < db ? -1 : 1;
    if (a.priority !== b.priority) return a.priority - b.priority;
    const ha = a.plannedHalf === 'pm' ? 1 : 0;
    const hb = b.plannedHalf === 'pm' ? 1 : 0;
    if (ha !== hb) return ha - hb;
    if ((a.plannedOrder || 0) !== (b.plannedOrder || 0)) return (a.plannedOrder || 0) - (b.plannedOrder || 0);
    return String(a.title).localeCompare(String(b.title));
  };
  return PROJECT_TASK_GROUPS.map((g) => ({ key: g.key, label: g.label, items: buckets[g.key].sort(order) }));
}

// A task row's small print, as data: when it is planned, when it is due,
// how long it takes, its priority and where it comes from. Each null when
// there is nothing to say.
/** @param {PlannerItem} item @param {string} today */
function projectTaskMeta(item, today) {
  const done = isDone(item);
  const when = item.plannedDay
    ? { text: `${taskDayText(item.plannedDay, today)}${item.plannedHalf === 'pm' ? ', afternoon' : (item.plannedHalf === 'am' ? ', morning' : '')}`, overdue: !done && item.plannedDay < today }
    : null;
  const due = item.due ? { text: `Due ${taskDayText(item.due, today).replace(/^(Today|Tomorrow|Yesterday)$/, (m) => m.toLowerCase())}`, overdue: !done && item.due < today } : null;
  const source = SOURCES[item.source] || { label: item.source };
  return {
    when,
    due,
    duration: item.durationMinutes ? fmtDuration(item.durationMinutes) : null,
    priority: item.priority <= 4 ? `P${item.priority}` : null,
    source: source.label,
  };
}

// What the project's add field makes of a line: the api.addTask spec, or
// null for an empty line. The same reader as Add a task (api.parse).
/** @param {string | null | undefined} text @param {string | null | undefined} linkedNote @param {QuickAddOptions} [opts] @returns {ProjectTaskSpec | null} */
function projectTaskSpec(text, linkedNote, opts) {
  const parsed = parseTaskLine(text, opts);
  if (!parsed.title) return null;
  return {
    title: parsed.title,
    when: parsed.when || undefined,
    durationMinutes: parsed.durationMinutes == null ? undefined : parsed.durationMinutes,
    linkedNote,
    source: 'projects',
  };
}

// The source-project mappings as stored (settings.projectSources): a list
// of { source, id, name, project }, one per source project (the last word
// wins), every field a plain string, `project` a vault path to a note.
/** @param {unknown} raw @returns {ProjectSource[]} */
function normalizeProjectSources(raw) {
  /** @type {ProjectSource[]} */
  const out = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  for (const m of /** @type {Array<Partial<Record<keyof ProjectSource, string | number | null>> | null>} */ (Array.isArray(raw) ? raw : [])) {
    if (!m || typeof m !== 'object') continue;
    const source = String(m.source || '').trim();
    const id = String(m.id == null ? '' : m.id).trim();
    const project = String(m.project || '').trim().replace(/\\/g, '/');
    if (!PROJECT_SOURCE_KINDS.includes(source) || !id || !/\.md$/i.test(project) || project.startsWith('/') || project.split('/').includes('..')) continue;
    const entry = { source, id, name: String(m.name == null ? '' : m.name).trim(), project };
    const key = `${source}:${id}`;
    if (seen.has(key)) out[seen.get(key)] = entry;
    else { seen.set(key, out.length); out.push(entry); }
  }
  return out;
}
/** @param {unknown} list @param {ProjectSource} entry @returns {ProjectSource[]} */
function withProjectSource(list, entry) {
  return normalizeProjectSources([...(normalizeProjectSources(list)), entry]);
}
/** @param {unknown} list @param {string} source @param {string | number} id @returns {ProjectSource[]} */
function withoutProjectSource(list, source, id) {
  return normalizeProjectSources(list).filter((m) => !(m.source === source && m.id === String(id)));
}
// The vault project a new task from `source` and its source project lands
// in, or null.
/** @param {unknown} list @param {string} source @param {string | number | null | undefined} projectId @returns {string | null} */
function projectSourceTarget(list, source, projectId) {
  if (projectId == null || projectId === '') return null;
  const m = normalizeProjectSources(list).find((x) => x.source === source && x.id === String(projectId));
  return m ? m.project : null;
}
// The mappings that feed one vault project.
/** @param {unknown} list @param {string} projectPath @returns {ProjectSource[]} */
function projectSourcesFor(list, projectPath) {
  return normalizeProjectSources(list).filter((m) => m.project === projectPath);
}
// How a mapping is named: "Todoist project Garden", "ClickUp list Shed build".
/** @param {ProjectSource} m @returns {string} */
function projectSourceLabel(m) {
  const label = (SOURCES[m.source] || { label: m.source }).label;
  return `${label} ${PROJECT_SOURCE_WORD[m.source] || 'project'} ${m.name || m.id}`;
}

// The source projects a sync has seen (settings.sourceProjectsSeen), for
// the picker: { todoist: { id: name }, clickup: { id: name } }. A name the
// sync does not know (Todoist's tasks carry none) keeps the one held.
/**
 * @param {Record<string, Record<string, string>> | null | undefined} prev
 * @param {string} source
 * @param {ReadonlyArray<Pick<SourceItem, 'projectId' | 'projectName'> | null> | null | undefined} items
 * @param {number} [cap]
 * @returns {Record<string, Record<string, string>>}
 */
function sourceProjectsSeenAfter(prev, source, items, cap) {
  const max = Number.isFinite(cap) ? cap : SOURCE_PROJECTS_SEEN_MAX;
  const base = prev && typeof prev === 'object' ? prev : {};
  const next = { ...base };
  if (!PROJECT_SOURCE_KINDS.includes(source)) return next;
  const mine = { ...(base[source] && typeof base[source] === 'object' ? base[source] : {}) };
  for (const t of items || []) {
    if (!t || t.projectId == null || t.projectId === '') continue;
    const id = String(t.projectId);
    const name = t.projectName ? String(t.projectName) : (mine[id] || '');
    delete mine[id];
    mine[id] = name;
  }
  const keys = Object.keys(mine);
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) delete mine[k];
  next[source] = mine;
  return next;
}

// Todoist's projects, by name (1.3.0), for the picker. One page of up to
// 200, read only; never throws, an empty list on any failure.
/** @param {Pick<PlannerSettings, 'todoistToken'> | null | undefined} settings @param {SourceDeps} [deps] @returns {Promise<SourceProject[]>} */
async function todoistFetchProjects(settings, deps) {
  const token = (settings && settings.todoistToken || '').trim();
  if (!token) return [];
  try {
    const res = await requestUrlOf(deps)({
      url: 'https://api.todoist.com/api/v1/projects?limit=200', method: 'GET', throw: false,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status < 200 || res.status >= 300) return [];
    const body = /** @type {import('../sources/todoist.js').TodoistProject[] | import('../sources/todoist.js').TodoistPage<import('../sources/todoist.js').TodoistProject>} */ (res.json || {});
    const list = Array.isArray(body) ? body : (body.results || []);
    return list.filter((p) => p && p.id != null).map((p) => ({ id: String(p.id), name: String(p.name || '') }));
  } catch (e) {
    void e; // the picker falls back to the projects a sync has seen
    return [];
  }
}

// The choices of the source-project picker: what the source says (Todoist's
// project list) and what syncs have seen, one row per project, by name.
/**
 * @param {string} source
 * @param {ReadonlyArray<{ id?: string | number | null, name?: string | null } | null> | null | undefined} fetched
 * @param {Record<string, Record<string, string>> | null | undefined} seen
 * @returns {SourceProjectChoice[]}
 */
function sourceProjectChoicesOf(source, fetched, seen) {
  /** @type {Map<string, string>} */
  const byId = new Map();
  for (const p of fetched || []) if (p && p.id != null) byId.set(String(p.id), String(p.name || ''));
  const mine = seen && seen[source] && typeof seen[source] === 'object' ? seen[source] : {};
  for (const [id, name] of Object.entries(mine)) if (!byId.get(id)) byId.set(id, name || byId.get(id) || '');
  const word = PROJECT_SOURCE_WORD[source] || 'project';
  const label = (SOURCES[source] || { label: source }).label;
  return [...byId.entries()]
    .map(([id, name]) => ({ source, id, name: name || `${label} ${word} ${id}` }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/* ---- the Planner API for the suite (1.3.0) --------------------------------
 * api.today(), api.week(), api.projects(), api.projectTasks(), api.events(),
 * api.setTask(): what ICOR Focus, the AI and the other plugins read and do.
 * Pure shapes here; the plugin methods gather the vault around them.
 * ------------------------------------------------------------------------- */

// A task as the API hands it out. `linkedNote` is the vault path of the
// note it is for when the link resolves, else the link's target, else null.
/** @param {PlannerItem} item @param {string | null | undefined} linkedPath */
function apiTaskOf(item, linkedPath) {
  return {
    path: item.path,
    title: item.title,
    done: isDone(item),
    plannedDay: item.plannedDay || null,
    plannedHalf: item.plannedHalf || null,
    durationMinutes: item.durationMinutes || null,
    due: item.due || null,
    priority: item.priority <= 4 ? item.priority : null,
    source: item.source,
    linkedNote: linkedPath || item.linkedNoteTarget || null,
    kind: item.kind === 'speedy' ? 'speedy' : 'task',
    // 1.6.1: the shallow-work block a Speedy sits in (its id), else null.
    speedyBlock: item.speedyBlock || null,
  };
}

// api.projects's filter: a status, a list of them, or 'all' / nothing for all.
/** @param {unknown} opt @returns {(status: FrontmatterValue) => boolean} */
function projectStatusWanted(opt) {
  const raw = /** @type {FrontmatterValue} */ (opt && typeof opt === 'object' && !Array.isArray(opt) ? /** @type {{ status?: unknown }} */ (opt).status : opt);
  if (raw == null || raw === '' || raw === 'all') return () => true;
  const list = (Array.isArray(raw) ? raw : [raw]).map((x) => projectStatusOf(x));
  return (status) => list.includes(projectStatusOf(status));
}

// One project for api.projects: its counts, the next thing to do (the first
// open task in the view's order) and when anything about it last changed.
/** @param {Project} project @param {ReadonlyArray<PlannerItem> | null | undefined} tasks @param {string} today @param {string | null | undefined} lastActivity */
function apiProjectOf(project, tasks, today, lastActivity) {
  const open = (tasks || []).filter((it) => !isDone(it));
  const groups = projectTaskGroups(open, today);
  const next = groups.find((g) => g.key !== 'done' && g.items.length);
  return {
    path: project.path,
    title: project.name,
    status: project.status,
    goal: project.goal ? (project.goal.path || project.goal.name) : null,
    keyElements: project.keyElements.map((k) => k.path || k.name),
    openTasks: open.length,
    overdueTasks: open.filter((it) => projectTaskBucket(it, today) === 'overdue').length,
    nextTask: next ? next.items[0] : null,
    lastActivity: lastActivity || null,
  };
}

// A task is in the week and in today unless the project it is for is a
// draft (the contract: drafts are left out of the week and of "needs you").
/** @param {string | null | undefined} taskLinkedPath @param {Set<string> | null | undefined} draftPaths @returns {boolean} */
function inDraftProject(taskLinkedPath, draftPaths) {
  return !!(taskLinkedPath && draftPaths && draftPaths.has(taskLinkedPath));
}

// The calendar's events from today on, `days` days of them, for api.events.
// `defs` are the merged calendar definitions the board draws from.
/** @param {CalendarDef[] | null | undefined} defs @param {string} today @param {unknown} days @param {number} splitHour */
function apiEventsOf(defs, today, days, splitHour) {
  const n = Math.max(1, Math.min(62, Math.round(Number(days) || 1)));
  const last = addDays(today, n - 1);
  /** @type {Array<{ title: string, start: string | null, end: string | null, allDay: boolean, calendar: string | null }>} */
  const out = [];
  for (let monday = mondayOf(today); monday <= last; monday = addDays(monday, 7)) {
    for (const ev of icsEventsForWeek(defs || [], monday, splitHour)) {
      if (ev.continues || ev.day < today || ev.day > last) continue;
      out.push({
        title: ev.title || '',
        start: ev.allDay ? ev.day : ev.start,
        end: ev.allDay ? null : ev.end,
        allDay: !!ev.allDay,
        calendar: ev.feedName || null,
      });
    }
  }
  return out;
}

export {
  PROJECT_TYPE, GOAL_TYPE, PROJECT_STATUSES_DEFAULT, PROJECT_STATUS_LABELS, PROJECT_FILTERS, PROJECT_FILTER_NAMES,
  PROJECT_ICON_DEFAULT, PROJECT_ADD_PLACEHOLDER, PROJECT_TASK_GROUPS, PROJECT_SOURCE_KINDS, PROJECT_SOURCE_WORD,
  orList, projectStatusOf, projectStatusesOf, projectStatusLabel, projectFiltersOf, firstLinkOf, linksOf,
  myLifeNotePlaceOk, linkRefOf, projectFromNote, goalFromNote, projectInFilter, projectListModel, projectListOrder,
  projectTaskIndex, projectTaskBucket, taskWhenDay, projectTaskGroups, projectTaskMeta, projectTaskSpec,
  normalizeProjectSources, withProjectSource, withoutProjectSource, projectSourceTarget, projectSourcesFor,
  projectSourceLabel, sourceProjectsSeenAfter, todoistFetchProjects, sourceProjectChoicesOf, apiTaskOf,
  projectStatusWanted, apiProjectOf, inDraftProject, apiEventsOf,
};
