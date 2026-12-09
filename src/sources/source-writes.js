/* ICOR Planner: Source write clients. */
import { requestUrl } from '../obsidian.js';
import { clampPriorityRank } from '../util/text.js';
import { pushableTitle } from './results.js';
import { requestUrlOf, goneError } from './outlook.js';

/**
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('./results.js').FieldPushes} FieldPushes
 * @typedef {import('./results.js').HttpResponse} HttpResponse
 */
/** @typedef {{ status?: string, type?: string }} ClickUpStatus One status of a ClickUp list. */

/* ========================================================================== *
 * Source WRITE clients (v0.2.0, armed by settings only; never called
 * otherwise). Every writer throws on failure - callers catch and Notice.
 * ========================================================================== */

// rank 1..5 back to the Todoist API's inverted scale (1=P1 highest -> api 4).
/** @param {number | null | undefined} rank */
function todoistApiPriority(rank) {
  const r = clampPriorityRank(rank);
  return r >= 5 ? 1 : 5 - r;
}

/**
 * @param {string} token
 * @param {string} path
 * @param {Record<string, unknown>} [payload]
 */
async function todoistWrite(token, path, payload) {
  const res = await requestUrl({
    url: `https://api.todoist.com/api/v1${path}`,
    method: 'POST', throw: false,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (res.status === 404) throw goneError('Todoist');
  if (res.status < 200 || res.status >= 300) throw new Error(`Todoist HTTP ${res.status}`);
}

// Is this task still in Todoist? true = deleted, false = still there,
// null = could not tell (network, auth, anything but a clean answer).
// GET /tasks/{id} answers 404 for a task that was deleted OR permanently
// removed after completion; a completed task that still exists answers 200
// with is_completed true, which is "still there" and reconcile's own
// business.
/**
 * @param {string} token
 * @param {string} id
 * @param {SourceDeps} [deps]
 */
async function todoistProbeGone(token, id, deps) {
  try {
    const res = await requestUrlOf(deps)({
      url: `https://api.todoist.com/api/v1/tasks/${encodeURIComponent(id)}`,
      method: 'GET', throw: false,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return true;
    if (res.status >= 200 && res.status < 300) return false;
    return null;
  } catch { return null; }
}

/**
 * @param {string} token
 * @param {string} id
 * @param {boolean} closed
 */
async function todoistSetClosed(token, id, closed) {
  await todoistWrite(token, `/tasks/${encodeURIComponent(id)}/${closed ? 'close' : 'reopen'}`);
}

/**
 * @param {string} token
 * @param {string} id
 * @param {FieldPushes} pushes
 */
async function todoistPushFields(token, id, pushes) {
  /** @type {Record<string, unknown>} */
  const payload = {};
  if ('title' in pushes) {
    const name = pushableTitle(pushes.title);
    if (name) payload.content = name;
  }
  if ('description' in pushes) payload.description = pushes.description || '';
  if ('priority' in pushes) payload.priority = todoistApiPriority(pushes.priority);
  if ('due' in pushes) {
    if (pushes.due) payload.due_date = pushes.due;
    else payload.due_string = 'no date';
  }
  if (Object.keys(payload).length) await todoistWrite(token, `/tasks/${encodeURIComponent(id)}`, payload);
}

// 1.4.0: a task's labels in Todoist, the whole list (the API replaces it).
/**
 * @param {string} token
 * @param {string} id
 * @param {string[] | null | undefined} labels
 * @param {SourceDeps} [deps]
 */
async function todoistSetLabels(token, id, labels, deps) {
  const res = await requestUrlOf(deps)({
    url: `https://api.todoist.com/api/v1/tasks/${encodeURIComponent(id)}`,
    method: 'POST', throw: false,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ labels: Array.isArray(labels) ? labels : [] }),
  });
  if (res.status === 404) throw goneError('Todoist');
  if (res.status < 200 || res.status >= 300) throw new Error(`Todoist HTTP ${res.status}`);
}
// 1.4.0: one tag on a ClickUp task, on or off.
/**
 * @param {string} token
 * @param {string} id
 * @param {string} tag
 * @param {boolean} on
 * @param {SourceDeps} [deps]
 */
async function clickupSetTag(token, id, tag, on, deps) {
  const res = await requestUrlOf(deps)({
    url: `https://api.clickup.com/api/v2/task/${encodeURIComponent(id)}/tag/${encodeURIComponent(tag)}`,
    method: on ? 'POST' : 'DELETE', throw: false,
    headers: { Authorization: token },
  });
  if (res.status === 404) throw goneError('ClickUp');
  if (res.status < 200 || res.status >= 300) throw new Error(`ClickUp HTTP ${res.status}`);
}

/**
 * @param {string} token
 * @param {string} path
 * @param {Record<string, unknown>} payload
 */
async function clickupWrite(token, path, payload) {
  const res = await requestUrl({
    url: `https://api.clickup.com/api/v2${path}`,
    method: 'PUT', throw: false,
    headers: { Authorization: token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 404) throw goneError('ClickUp');
  if (res.status < 200 || res.status >= 300) throw new Error(`ClickUp HTTP ${res.status}`);
}

// ClickUp has no universal close: statuses are per-list. Resolve the list's
// own done/closed (or open) status name once and cache it for the session.
/** @type {Map<string, ClickUpStatus[]>} */
const _clickupStatusCache = new Map();
/**
 * @param {string} token
 * @param {string} listId
 * @param {boolean} wantClosed
 */
async function clickupStatusName(token, listId, wantClosed) {
  const cacheKey = `${listId}`;
  if (!_clickupStatusCache.has(cacheKey)) {
    /** @type {HttpResponse & { json: { statuses?: ClickUpStatus[] } | null }} */
    const res = await requestUrl({
      url: `https://api.clickup.com/api/v2/list/${encodeURIComponent(listId)}`,
      method: 'GET', throw: false, headers: { Authorization: token },
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`ClickUp HTTP ${res.status}`);
    _clickupStatusCache.set(cacheKey, (res.json && res.json.statuses) || []);
  }
  const statuses = _clickupStatusCache.get(cacheKey);
  /** @param {string} t */
  const byType = (t) => statuses.find((x) => (x.type || '').toLowerCase() === t);
  const hit = wantClosed ? (byType('closed') || byType('done')) : byType('open');
  if (!hit || !hit.status) throw new Error('ClickUp: no matching list status');
  return hit.status;
}

/**
 * @param {string} token
 * @param {string} id
 * @param {string | null | undefined} listId
 * @param {boolean} closed
 */
async function clickupSetClosed(token, id, listId, closed) {
  if (!listId) throw new Error('ClickUp: task has no list id yet (resync first)');
  const status = await clickupStatusName(token, listId, closed);
  await clickupWrite(token, `/task/${encodeURIComponent(id)}`, { status });
}

// Is this task still in ClickUp? 404 is the plain answer; a task in the
// ClickUp trash answers 200 with `deleted: true`, which is the same thing
// as far as the vault is concerned. A task that is there with a status that
// is neither done nor closed answers 'open': it left the query (unassigned,
// or its parent closed), it was not finished, and the note is left alone.
/**
 * @param {string} token
 * @param {string} id
 * @param {SourceDeps} [deps]
 */
async function clickupProbeGone(token, id, deps) {
  try {
    /** @type {HttpResponse & { json: { deleted?: boolean, status?: ClickUpStatus } | null }} */
    const res = await requestUrlOf(deps)({
      url: `https://api.clickup.com/api/v2/task/${encodeURIComponent(id)}`,
      method: 'GET', throw: false,
      headers: { Authorization: token },
    });
    if (res.status === 404) return true;
    if (res.status >= 200 && res.status < 300) {
      if (res.json && res.json.deleted === true) return true;
      const st = (res.json && res.json.status && res.json.status.type || '').toLowerCase();
      return st && st !== 'done' && st !== 'closed' ? 'open' : false;
    }
    return null;
  } catch { return null; }
}

/**
 * @param {string} token
 * @param {string} id
 * @param {FieldPushes} pushes
 */
async function clickupPushFields(token, id, pushes) {
  /** @type {Record<string, unknown>} */
  const payload = {};
  if ('title' in pushes) {
    const name = pushableTitle(pushes.title);
    if (name) payload.name = name;
  }
  if ('description' in pushes) payload.description = pushes.description || '';
  if ('priority' in pushes) {
    const r = clampPriorityRank(pushes.priority);
    payload.priority = r >= 5 ? null : r;
  }
  if ('due' in pushes) {
    if (pushes.due) {
      const [y, m, d] = pushes.due.split('-').map(Number);
      payload.due_date = new Date(y, m - 1, d, 12, 0, 0).getTime();
      payload.due_date_time = false;
    } else {
      payload.due_date = null;
    }
  }
  if (Object.keys(payload).length) await clickupWrite(token, `/task/${encodeURIComponent(id)}`, payload);
}

export {
  todoistApiPriority, todoistProbeGone, todoistSetClosed, todoistPushFields, todoistSetLabels, clickupSetTag,
  clickupSetClosed, clickupProbeGone, clickupPushFields,
};
