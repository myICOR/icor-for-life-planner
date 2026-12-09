/* ICOR Planner: Connector: ClickUp. */
import { trimmed } from './registry.js';
import { localDayStr } from '../util/dates.js';
import { clampPriorityRank } from '../util/text.js';
import { degraded, okResult, truncatedWarning } from './results.js';
import { requestUrlOf, goneError } from './outlook.js';
import { clickupOwnershipOf, appProjectUrl } from '../projects/weekly-goals.js';

/**
 * @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('./results.js').SourceItem} SourceItem
 */
/**
 * @typedef {object} ClickUpTask One task of GET /team/{id}/task, the fields the Planner reads.
 * @property {string} id
 * @property {string} [name]
 * @property {string} [text_content]
 * @property {string} [description]
 * @property {string | number | null} [due_date] milliseconds since the epoch, as a string
 * @property {{ id?: string | number } | null} [priority]
 * @property {string} [url]
 * @property {Array<{ name?: string }>} [tags]
 * @property {{ status?: string, type?: string }} [status]
 * @property {{ id?: string, name?: string }} [list]
 * @property {string | null} [parent]
 * @property {string} [team_id]
 * @property {Array<{ id?: number | string, username?: string, email?: string }>} [assignees]
 * @property {{ id?: number | string } | null} [creator]
 */
/**
 * @typedef {object} ClickUpReply What the ClickUp GETs here answer: the user, the teams, or a page of tasks.
 * @property {{ id?: number | string, username?: string, email?: string }} [user]
 * @property {Array<{ id: string | number, name?: string }>} [teams]
 * @property {ClickUpTask[]} [tasks]
 * @property {boolean} [last_page]
 */
/** @typedef {Error & { auth?: boolean }} ClickUpAuthError */

/* ========================================================================== *
 * Connector: ClickUp (API v2, RAW token in Authorization - no Bearer prefix)
 * ========================================================================== */

/**
 * @param {string} token
 * @param {string} path
 * @param {SourceDeps} [deps]
 * @returns {Promise<ClickUpReply>}
 */
async function clickupApi(token, path, deps) {
  const res = await requestUrlOf(deps)({
    url: `https://api.clickup.com/api/v2${path}`,
    method: 'GET', throw: false,
    headers: { Authorization: token },
  });
  if (res.status === 401 || res.status === 403) {
    /** @type {ClickUpAuthError} */
    const err = new Error('auth'); err.auth = true; throw err;
  }
  if (res.status === 404) throw goneError('ClickUp');
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  return /** @type {ClickUpReply | null} */ (res.json) || {};
}

// The task query, one place: the open set assigned to me, ordered by due,
// paged; subtasks only when the setting asks (ClickUp omits them otherwise).
/**
 * @param {PlannerSettings | null | undefined} settings
 * @param {string | number} myId
 * @param {number} page
 */
function clickupQuery(settings, myId, page) {
  const qs = new URLSearchParams({
    include_closed: 'false',
    subtasks: settings && settings.clickupIncludeSubtasks === true ? 'true' : 'false',
    order_by: 'due_date',
    page: String(page),
  });
  qs.append('assignees[]', String(myId));
  return qs.toString();
}

// 1.10.0: the second question, for the tasks you created that nobody (or
// someone else) is assigned to. ClickUp's filtered team tasks take no
// creator filter (GetFilteredTeamTasks: assignees[], statuses[], dates, no
// creator), so the newest tasks are read, newest first, a few pages a
// workspace, and the ones whose `creator.id` is you are kept.
//   https://developer.clickup.com/reference/getfilteredteamtasks
const CLICKUP_CREATOR_PAGES_MAX = 3;
/**
 * @param {PlannerSettings | null | undefined} settings
 * @param {number} page
 */
function clickupCreatorQuery(settings, page) {
  return new URLSearchParams({
    include_closed: 'false',
    subtasks: settings && settings.clickupIncludeSubtasks === true ? 'true' : 'false',
    order_by: 'created',
    reverse: 'true',
    page: String(page),
  }).toString();
}

// A ClickUp task as a planner item. Pure.
/**
 * @param {ClickUpTask} t
 * @returns {SourceItem}
 */
function clickupItemOf(t) {
  const dueMs = t.due_date ? Number(t.due_date) : null;
  return {
    source: 'clickup',
    id: String(t.id),
    title: t.name || '(untitled)',
    description: ((t.text_content || t.description || '')).replace(/\s+$/, ''),
    due: dueMs && Number.isFinite(dueMs) ? localDayStr(new Date(dueMs)) : null,
    priority: t.priority && t.priority.id != null ? clampPriorityRank(Number(t.priority.id)) : 5,
    url: t.url || null,
    tags: Array.isArray(t.tags) ? t.tags.map((x) => x.name).filter(Boolean) : [],
    status: (t.status && t.status.status) || null,
    listId: t.list && t.list.id ? String(t.list.id) : null,
    // ClickUp's API exposes no recurrence flag (recurrence is an
    // automation, not a task field). Unknown, so the occurrence rule
    // still applies when the due moves forward past its baseline.
    recurring: null,
    dueString: null,
    parentId: t.parent ? String(t.parent) : null,
    // The ClickUp list it is in (1.3.0): ClickUp's "project" for
    // "tasks from this list land here".
    projectId: t.list && t.list.id ? String(t.list.id) : null,
    projectName: t.list && t.list.name ? String(t.list.name) : null,
    // 1.10.0: where the list opens, for the projects from your apps.
    projectUrl: t.list && t.list.id && t.team_id ? appProjectUrl('clickup', String(t.list.id), { teamId: t.team_id }) : null,
  };
}

// Who a delegated ClickUp task waits for: the first assignee's name. Pure.
/** @param {ClickUpTask | null | undefined} t */
function clickupWaitingFor(t) {
  const a = (t && Array.isArray(t.assignees) ? t.assignees : [])[0];
  return (a && (trimmed(a.username) || trimmed(a.email))) || 'someone else';
}

// The identity of that query, as one string. Everything that can shrink the
// open set WITHOUT anything having been completed belongs in here: the
// subtasks toggle, the pinned workspace, and the account the token resolves
// to. It rides back on the result and is stored beside each item's shadow, so
// a later sync asking a narrower question can tell "this task is finished"
// from "this task is no longer being asked about".
/**
 * @param {PlannerSettings} settings
 * @param {string | number | null | undefined} myId
 */
function clickupScopeKey(settings, myId) {
  const s = settings || {};
  const sub = s.clickupIncludeSubtasks === true ? '1' : '0';
  const team = (s.clickupTeamId || '').trim() || '*';
  return `sub=${sub}|team=${team}|me=${myId == null ? '' : String(myId)}`;
}

/**
 * @param {PlannerSettings} settings
 * @param {SourceDeps} [deps]
 */
async function clickupFetchOpen(settings, deps) {
  const token = (settings.clickupToken || '').trim();
  if (!token) return degraded('clickup', 'no-token', 'ClickUp is not connected (no token).');
  try {
    // Who am I - assignee filter derives from the token, never hard-coded.
    const me = await clickupApi(token, '/user', deps);
    const myId = me && me.user && me.user.id;
    if (!myId) return degraded('clickup', 'misconfigured', 'ClickUp: could not derive the user from the token.');

    // Which workspaces - configured id first, else every team on the token.
    /** @type {string[]} */
    let teamIds = [];
    const configured = (settings.clickupTeamId || '').trim();
    if (configured) {
      teamIds = [configured];
    } else {
      const teams = await clickupApi(token, '/team', deps);
      teamIds = ((teams && teams.teams) || []).map((t) => String(t.id));
    }
    if (!teamIds.length) return degraded('clickup', 'misconfigured', 'ClickUp: no workspace visible to this token.');

    /** @type {SourceItem[]} */
    const items = [];
    /** @type {SourceItem[]} */
    const creatorItems = [];
    /** @type {string[]} */
    const openOutside = [];
    /** @type {Set<string>} */
    const seen = new Set();
    const includeDelegated = !!settings.includeDelegated;
    let truncated = false;
    let creatorTruncated = false;
    for (const teamId of teamIds) {
      // Set only by an exit that ClickUp itself declared final. Running the
      // page counter out is not such an exit.
      let walked = false;
      for (let page = 0; page < 20; page++) {
        const data = await clickupApi(token, `/team/${encodeURIComponent(teamId)}/task?${clickupQuery(settings, myId, page)}`, deps);
        const tasks = (data && data.tasks) || [];
        for (const t of tasks) {
          const st = (t.status && t.status.type || '').toLowerCase();
          if (st === 'done' || st === 'closed') continue;
          if (seen.has(String(t.id))) continue;
          seen.add(String(t.id));
          items.push(clickupItemOf(t));
        }
        if (!tasks.length || (data && data.last_page === true)) { walked = true; break; }
      }
      if (!walked) truncated = true;
      // 1.10.0: the tasks you created, newest first, a window of pages.
      let creatorWalked = false;
      for (let page = 0; page < CLICKUP_CREATOR_PAGES_MAX; page++) {
        /** @type {ClickUpReply | null} */
        let data = null;
        try { data = await clickupApi(token, `/team/${encodeURIComponent(teamId)}/task?${clickupCreatorQuery(settings, page)}`, deps); }
        catch (e) { if (e && e.auth) throw e; break; }
        const tasks = (data && data.tasks) || [];
        for (const t of tasks) {
          const st = (t.status && t.status.type || '').toLowerCase();
          if (st === 'done' || st === 'closed') continue;
          const id = String(t.id);
          if (seen.has(id)) continue;
          const verdict = clickupOwnershipOf(t, myId, { includeDelegated });
          if (verdict === 'out') { if (t.creator && String(t.creator.id) === String(myId)) openOutside.push(id); continue; }
          seen.add(id);
          const it = clickupItemOf(t);
          if (verdict === 'delegated') it.waitingFor = clickupWaitingFor(t);
          it.viaCreator = true;
          creatorItems.push(it);
        }
        if (!tasks.length || (data && data.last_page === true)) { creatorWalked = true; break; }
      }
      if (!creatorWalked) creatorTruncated = true;
    }
    const scope = clickupScopeKey(settings, myId);
    // A task found only in the creator window is no proof of anything when
    // the window did not reach the end: it may simply have scrolled out. Its
    // shadow carries a scope of its own then, so its absence never closes it.
    for (const it of creatorItems) {
      if (creatorTruncated) it.scope = `${scope}|created-window`;
      items.push(it);
    }
    const out = truncated
      ? okResult('clickup', items, truncatedWarning(items.length), false)
      : okResult('clickup', items);
    out.scope = scope;
    out.openOutside = openOutside;
    return out;
  } catch (e) {
    if (e && e.auth) return degraded('clickup', 'misconfigured', 'ClickUp rejected the token.');
    return degraded('clickup', 'unreachable', 'ClickUp is unreachable.');
  }
}

export {
  clickupQuery, CLICKUP_CREATOR_PAGES_MAX, clickupCreatorQuery, clickupItemOf, clickupWaitingFor, clickupScopeKey,
  clickupFetchOpen,
};
