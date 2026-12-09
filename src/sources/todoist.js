/* ICOR Planner: Connector: Todoist. */
import { trimmed } from './registry.js';
import { clampPriorityRank } from '../util/text.js';
import { degraded, okResult, truncatedWarning } from './results.js';
import { requestUrlOf } from './outlook.js';
import { todoistOwnershipOf } from '../projects/weekly-goals.js';

/**
 * @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('./results.js').SourceItem} SourceItem
 * @typedef {import('./results.js').RequestFn} RequestFn
 * @typedef {import('./results.js').HttpResponse} HttpResponse
 */
/**
 * @typedef {object} TodoistTask One task of GET /api/v1/tasks, the fields the Planner reads.
 * @property {string | number} id
 * @property {string} [content]
 * @property {string} [description]
 * @property {{ date?: string, string?: string, is_recurring?: boolean, recurring?: boolean } | null} [due]
 * @property {number} [priority] 4 = P1 (highest) .. 1 = none
 * @property {string} [url]
 * @property {string[]} [labels]
 * @property {string | null} [parent_id]
 * @property {string | null} [project_id]
 * @property {string | null} [responsible_uid]
 * @property {string | null} [added_by_uid]
 */
/** @typedef {{ id?: string | number, name?: string, is_shared?: boolean }} TodoistProject One project of GET /api/v1/projects. */
/** @typedef {{ id?: string | number, full_name?: string, name?: string, email?: string }} TodoistCollaborator */
/**
 * @template T
 * @typedef {{ results?: T[], next_cursor?: string | null }} TodoistPage One page of a Todoist v1 list (some endpoints answer a bare array).
 */

/* ========================================================================== *
 * Connector: Todoist (unified API v1, Bearer token, cursor pagination)
 * ========================================================================== */

// Todoist API priority is INVERTED: 4 = P1 (highest) .. 1 = none.
/** @param {number | null | undefined} apiPriority */
function todoistPriorityRank(apiPriority) {
  if (!apiPriority || apiPriority === 1) return apiPriority === 1 ? 4 : 5;
  return clampPriorityRank(5 - apiPriority);
}

/**
 * @param {PlannerSettings} settings
 * @param {SourceDeps} [deps]
 */
async function todoistFetchOpen(settings, deps) {
  const token = (settings.todoistToken || '').trim();
  if (!token) return degraded('todoist', 'no-token', 'Todoist is not connected (no token).');
  const rq = requestUrlOf(deps);
  const base = 'https://api.todoist.com/api/v1';
  /** @type {SourceItem[]} */
  const items = [];
  /** @type {TodoistTask[]} */
  const raw = [];
  /** @type {string | null} */
  let cursor = null;
  try {
    for (let page = 0; page < 20; page++) {
      const url = `${base}/tasks?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const res = await rq({
        url, method: 'GET', throw: false,
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        return degraded('todoist', 'misconfigured', 'Todoist rejected the token.');
      }
      if (res.status < 200 || res.status >= 300) {
        return degraded('todoist', 'unreachable', `Todoist returned HTTP ${res.status}.`);
      }
      /** @type {TodoistPage<TodoistTask>} */
      const body = res.json || {};
      for (const t of body.results || []) {
        raw.push(t);
        items.push({
          source: 'todoist',
          id: String(t.id),
          title: t.content || '(untitled)',
          description: (t.description || '').replace(/\s+$/, ''),
          due: t.due && t.due.date ? String(t.due.date).slice(0, 10) : null,
          priority: todoistPriorityRank(t.priority),
          // v1 returns no url field (verified in the cockpit 2026-06-03);
          // the app deep link is constructed from the id.
          url: t.url || `https://app.todoist.com/app/task/${encodeURIComponent(String(t.id))}`,
          tags: Array.isArray(t.labels) ? t.labels : [],
          status: null,
          // The recurrence flag on the Due object is named `is_recurring` in
          // some api/v1 documents and `recurring` in others; both are read so
          // a doc-side rename cannot silently turn every task non-recurring.
          recurring: !!(t.due && (t.due.is_recurring || t.due.recurring)),
          dueString: t.due && t.due.string ? String(t.due.string) : null,
          // A subtask is an ordinary task with a parent id (2026-09-04).
          parentId: t.parent_id ? String(t.parent_id) : null,
          // The Todoist project it is in (1.3.0), for "tasks from this
          // project land here". The name is not on a task; the picker asks.
          projectId: t.project_id != null && t.project_id !== '' ? String(t.project_id) : null,
          projectName: null,
        });
      }
      cursor = body.next_cursor || null;
      if (!cursor) break;
    }
    // 1.10.0: only the tasks that are yours (taskOwnership). Up to 1.9.1
    // every open task came in, other people's in shared projects too.
    const mine = await todoistMine(token, base, rq, raw, items, settings);
    // The loop only ever leaves `cursor` set by running out of pages: every
    // other exit clears it first. A cursor still in hand is Todoist saying
    // there is more, and those tasks are open, not finished.
    const result = cursor
      ? okResult('todoist', mine.items, truncatedWarning(items.length), false)
      : okResult('todoist', mine.items);
    result.openOutside = mine.openOutside;
    result.todoistUserId = mine.meId;
    result.projectNames = mine.projectNames;
    return result;
  } catch {
    return degraded('todoist', 'unreachable', 'Todoist is unreachable.');
  }
}

// Which of Todoist's open tasks are yours (1.10.0), by the one rule
// (taskOwnership, todoistOwnershipOf). Who you are: GET /api/v1/user (`id`),
// else the id Connect saved; whether a project is shared: GET
// /api/v1/projects (`is_shared`, and its name, which a task does not carry).
// The names of the people a delegated task waits for come from the shared
// project's collaborators, for at most a few projects a sync. When who you
// are cannot be read, every task comes in, as before 1.10.0: losing your own
// tasks to a failed lookup would be worse than seeing others'.
//   https://developer.todoist.com/api/v1/#tag/User
//   https://developer.todoist.com/api/v1/#tag/Projects
const TODOIST_COLLABORATOR_PROJECTS_MAX = 5;
/**
 * @param {string} token
 * @param {string} base
 * @param {RequestFn} rq
 * @param {TodoistTask[]} raw the open tasks as Todoist sent them, in the order of `items`
 * @param {SourceItem[]} items
 * @param {PlannerSettings} settings
 */
async function todoistMine(token, base, rq, raw, items, settings) {
  /** @param {string} path */
  const get = (path) => rq({ url: `${base}${path}`, method: 'GET', throw: false, headers: { Authorization: `Bearer ${token}` } });
  let meId = '';
  try {
    /** @type {HttpResponse & { json: { id?: string | number } | null }} */
    const u = await get('/user');
    if (u.status >= 200 && u.status < 300 && u.json && u.json.id != null) meId = String(u.json.id);
  } catch (e) { void e; }
  if (!meId) meId = trimmed(settings && settings.todoistUserId);
  /** @type {Map<string, boolean>} */
  const shared = new Map();
  /** @type {Record<string, string>} */
  const projectNames = {};
  try {
    /** @type {string | null} */
    let cursor = null;
    for (let page = 0; page < 10; page++) {
      const res = await get(`/projects?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      if (res.status < 200 || res.status >= 300) break;
      /** @type {TodoistPage<TodoistProject> | TodoistProject[]} */
      const body = res.json || {};
      /** @type {TodoistProject[]} */
      const list = Array.isArray(body) ? body : (body.results || []);
      for (const p of list) {
        if (!p || p.id == null) continue;
        shared.set(String(p.id), p.is_shared === true);
        projectNames[String(p.id)] = String(p.name || '');
      }
      cursor = Array.isArray(body) ? null : (body.next_cursor || null);
      if (!cursor) break;
    }
  } catch (e) { void e; }
  for (const it of items) if (it.projectId && projectNames[it.projectId]) it.projectName = projectNames[it.projectId];
  if (!meId) return { items, openOutside: [], meId: '', projectNames };
  const opts = { includeDelegated: !!(settings && settings.includeDelegated) };
  /** @param {string} id */
  const sharedOf = (id) => (shared.has(id) ? shared.get(id) : null);
  /** @type {SourceItem[]} */
  const keep = [];
  /** @type {string[]} */
  const openOutside = [];
  /** @type {Array<{ item: SourceItem, uid: string, project: string | null | undefined }>} */
  const waiting = [];
  raw.forEach((t, i) => {
    const verdict = todoistOwnershipOf(t, meId, sharedOf, opts);
    if (verdict === 'out') { openOutside.push(items[i].id); return; }
    if (verdict === 'delegated') { items[i].waitingFor = 'someone else'; waiting.push({ item: items[i], uid: String(t.responsible_uid), project: items[i].projectId }); }
    keep.push(items[i]);
  });
  // The names of the people delegated tasks wait for.
  const projects = [...new Set(waiting.map((w) => w.project).filter(Boolean))].slice(0, TODOIST_COLLABORATOR_PROJECTS_MAX);
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const pid of projects) {
    try {
      const res = await get(`/projects/${encodeURIComponent(pid)}/collaborators?limit=200`);
      if (res.status < 200 || res.status >= 300) continue;
      /** @type {TodoistPage<TodoistCollaborator> | TodoistCollaborator[]} */
      const body = res.json || {};
      for (const c of /** @type {TodoistCollaborator[]} */ (Array.isArray(body) ? body : (body.results || []))) {
        if (c && c.id != null) names.set(String(c.id), trimmed(c.full_name) || trimmed(c.name) || trimmed(c.email) || '');
      }
    } catch (e) { void e; }
  }
  for (const w of waiting) if (names.get(w.uid)) w.item.waitingFor = names.get(w.uid);
  return { items: keep, openOutside, meId, projectNames };
}

export { todoistPriorityRank, todoistFetchOpen, TODOIST_COLLABORATOR_PROJECTS_MAX, todoistMine };
