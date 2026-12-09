/* ICOR Planner: Connector: Asana, and Connect for Todoist and ClickUp. */
import { trimmed } from './registry.js';
import { localDayStr, fmtTimeHM } from '../util/dates.js';
import { degraded, okResult, truncatedWarning, pushableTitle } from './results.js';
import { requestUrlOf, goneError } from './outlook.js';
import { asanaOwnershipOf } from '../projects/weekly-goals.js';

/**
 * @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings
 * @typedef {import('../core/structure.js').AsanaWorkspace} AsanaWorkspace
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('./results.js').SourceItem} SourceItem
 * @typedef {import('./results.js').FieldPushes} FieldPushes
 * @typedef {import('./results.js').HttpResponse} HttpResponse
 */
/**
 * @typedef {object} AsanaTask One task of GET /tasks, the fields ASANA_TASK_FIELDS asks for.
 * @property {string} gid
 * @property {string} [name]
 * @property {string} [notes]
 * @property {string | null} [due_on]
 * @property {string | null} [due_at]
 * @property {boolean} [completed]
 * @property {string} [permalink_url]
 * @property {Array<{ name?: string } | null>} [tags]
 * @property {Array<{ gid?: string | null, name?: string } | null>} [projects]
 * @property {Array<{ section?: { name?: string } | null } | null>} [memberships]
 * @property {{ gid?: string | null } | null} [assignee]
 */
/** @typedef {{ gid?: string, name?: string, email?: string, workspaces?: Array<{ gid?: string | null, name?: string } | null> }} AsanaUser GET /users/me's data. */
/** @typedef {{ reason: string, message: string, hint: string }} AsanaProblem An Asana failure, in plain words. */
/** @typedef {Error & { status?: number, problem?: AsanaProblem }} AsanaError */
/** @typedef {{ ok: boolean, reason?: string, message?: string, hint?: string, name?: string, id?: string, gid?: string, workspaces?: Array<{ id?: string, gid?: string, name: string }> }} ConnectAnswer What a Connect in the settings answers. */
/** @typedef {{ ok?: boolean, reason?: string | null, message?: string | null, at?: string | null }} SyncStatus A source's last syncStatus. */

/* ========================================================================== *
 * Connector: Asana (1.7.0; REST API 1.0, a personal access token as Bearer,
 * offset pagination). Read: the open tasks assigned to me in one workspace.
 * Write, only behind the two switches: `completed` (Complete on source) and
 * name, notes, due_on (Push edits to source). Every call is requestUrl.
 * ========================================================================== */

const ASANA_API = 'https://app.asana.com/api/1.0';
// Where a member makes a personal access token ("Create new token").
const ASANA_TOKEN_URL = 'https://app.asana.com/0/my-apps';
// 1.10.0: assignee.gid too, so the one rule of which tasks are yours reads
// the same field in Asana as everywhere (asanaOwnershipOf).
const ASANA_TASK_FIELDS = 'name,notes,due_on,due_at,completed,permalink_url,tags.name,projects.name,modified_at,memberships.section.name,assignee.gid';
const ASANA_PAGE_LIMIT = 100;
// 20 pages of 100: the same ceiling as Todoist's walk. Past it the result is
// incomplete and nothing is marked done from absence.
const ASANA_MAX_PAGES = 20;
// The section names Asana gives by itself say nothing about a task.
const ASANA_QUIET_SECTIONS = ['untitled section', '(no section)', 'no section'];

/**
 * @param {HttpResponse | null | undefined} res
 * @param {string} name lower case
 */
function asanaHeader(res, name) {
  /** @type {Record<string, string>} */
  const h = (res && res.headers) || {};
  const k = Object.keys(h).find((x) => x.toLowerCase() === name);
  return k ? h[k] : null;
}

// An Asana answer that is not a success, in plain words: what happened, and
// what to do about it. `about` is 'list' for the task list and the account,
// 'task' for a write to one task. Pure.
/**
 * @param {number} status
 * @param {string | null} retryAfter
 * @param {'list' | 'task'} about
 * @returns {AsanaProblem}
 */
function asanaProblem(status, retryAfter, about) {
  const again = 'Nothing to do: the next sync tries again.';
  if (status === 401) {
    return { reason: 'misconfigured', message: 'Asana did not accept the token.', hint: 'Make a new token in Asana (Create new token), paste it under Asana in the Planner settings and press Connect.' };
  }
  if (status === 403) {
    return about === 'task'
      ? { reason: 'misconfigured', message: 'Asana does not let this account change that task.', hint: 'Change it in Asana, or ask the task\'s owner for access.' }
      : { reason: 'misconfigured', message: 'Asana does not let this token see that workspace.', hint: 'Press Connect under Asana in the Planner settings and choose a workspace you are a member of.' };
  }
  if ((status === 400 || status === 404) && about !== 'task') {
    return { reason: 'misconfigured', message: 'Asana does not know the chosen workspace.', hint: 'Press Connect under Asana in the Planner settings and choose your workspace again.' };
  }
  if (status === 429) {
    const sec = Number(retryAfter);
    const wait = Number.isFinite(sec) && sec > 0 ? ` for ${Math.ceil(sec)} seconds` : '';
    return { reason: 'unreachable', message: `Asana asked the Planner to wait${wait}: too many requests in a short time.`, hint: again };
  }
  if (status >= 500) return { reason: 'unreachable', message: `Asana is having trouble right now (HTTP ${status}).`, hint: again };
  return { reason: 'unreachable', message: `Asana answered with an error (HTTP ${status}).`, hint: 'The next sync tries again. If it keeps happening, press Connect under Asana in the Planner settings.' };
}

/**
 * @param {string} token
 * @param {string} path
 * @param {SourceDeps} [deps]
 * @returns {Promise<{ data?: unknown, next_page?: { offset?: string | null } | null }>}
 */
async function asanaGet(token, path, deps) {
  const res = await requestUrlOf(deps)({
    url: `${ASANA_API}${path}`, method: 'GET', throw: false,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  if (res.status >= 200 && res.status < 300) return /** @type {{ data?: unknown } | null} */ (res.json) || {};
  /** @type {AsanaError} */
  const e = new Error(`Asana HTTP ${res.status}`);
  e.status = res.status;
  e.problem = asanaProblem(res.status, asanaHeader(res, 'retry-after'), 'list');
  throw e;
}

// Who the token is, and the workspaces it is in.
/**
 * @param {string} token
 * @param {SourceDeps} [deps]
 * @returns {Promise<AsanaUser>}
 */
async function asanaMe(token, deps) {
  /** @type {{ data?: AsanaUser }} */
  const body = await asanaGet(token, '/users/me?opt_fields=name,email,workspaces.name', deps);
  return (body && body.data) || {};
}

// The workspaces of a /users/me answer, as { gid, name }. Pure.
/**
 * @param {AsanaUser | null | undefined} me
 * @returns {AsanaWorkspace[]}
 */
function asanaWorkspacesOf(me) {
  const list = me && Array.isArray(me.workspaces) ? me.workspaces : [];
  return list.filter((w) => w && w.gid != null && w.gid !== '').map((w) => ({ gid: String(w.gid), name: String(w.name || '') }));
}

// The workspace the tasks come from: the chosen one while the account still
// has it, else the only one there is, else none (the member chooses). Pure.
/**
 * @param {PlannerSettings | null | undefined} settings
 * @param {AsanaWorkspace[] | null | undefined} workspaces
 */
function asanaChooseWorkspace(settings, workspaces) {
  const list = Array.isArray(workspaces) ? workspaces : [];
  const want = trimmed(settings && settings.asanaWorkspaceGid);
  const hit = want ? list.find((w) => w.gid === want) : null;
  if (hit) return hit;
  return list.length === 1 ? list[0] : null;
}

// The question one fetch asked: the workspace and the account. Switching
// either makes tasks leave the list without anything having been completed;
// reconcile reads this to tell the two apart (scopeAgrees).
/**
 * @param {string | null | undefined} workspaceGid
 * @param {string | null | undefined} meGid
 */
function asanaScopeKey(workspaceGid, meGid) {
  return `ws=${workspaceGid == null ? '' : String(workspaceGid)}|me=${meGid == null ? '' : String(meGid)}`;
}

// One page of the open tasks assigned to me. Pure.
/**
 * @param {string} workspaceGid
 * @param {string | null} offset
 */
function asanaTaskQuery(workspaceGid, offset) {
  const qs = new URLSearchParams({
    assignee: 'me',
    workspace: String(workspaceGid),
    completed_since: 'now',
    limit: String(ASANA_PAGE_LIMIT),
    opt_fields: ASANA_TASK_FIELDS,
  });
  if (offset) qs.set('offset', String(offset));
  return qs.toString();
}

// An Asana task as a planner item. Asana has no priority: the default (5,
// none). The section it sits in is its status at the source. Pure.
/**
 * @param {AsanaTask} t
 * @returns {SourceItem}
 */
function asanaItemOf(t) {
  const gid = String(t.gid);
  let due = t.due_on ? String(t.due_on).slice(0, 10) : null;
  if (!due && t.due_at) {
    const at = new Date(t.due_at);
    if (!Number.isNaN(at.getTime())) due = localDayStr(at);
  }
  const projects = Array.isArray(t.projects) ? t.projects.filter((p) => p && p.gid != null && p.gid !== '') : [];
  const section = (Array.isArray(t.memberships) ? t.memberships : [])
    .map((m) => (m && m.section && m.section.name ? String(m.section.name).trim() : ''))
    .find((n) => n && !ASANA_QUIET_SECTIONS.includes(n.toLowerCase()));
  return {
    source: 'asana',
    id: gid,
    title: t.name || '(untitled)',
    description: String(t.notes || '').replace(/\s+$/, ''),
    due,
    priority: 5,
    url: t.permalink_url || `https://app.asana.com/0/0/${encodeURIComponent(gid)}`,
    tags: Array.isArray(t.tags) ? t.tags.map((x) => x && x.name).filter(Boolean).map(String) : [],
    status: section || null,
    listId: null,
    recurring: null,
    dueString: null,
    parentId: null,
    // The first Asana project it is in, for "tasks from this project land here".
    projectId: projects[0] ? String(projects[0].gid) : null,
    projectName: projects[0] && projects[0].name ? String(projects[0].name) : null,
  };
}

/**
 * @param {PlannerSettings} settings
 * @param {SourceDeps} [deps]
 */
async function asanaFetchOpen(settings, deps) {
  const token = trimmed(settings.asanaToken);
  if (!token) return degraded('asana', 'no-token', 'Asana is not connected (no token).');
  try {
    const me = await asanaMe(token, deps);
    const ws = asanaChooseWorkspace(settings, asanaWorkspacesOf(me));
    if (!ws) {
      return degraded('asana', 'misconfigured', 'Asana: no workspace chosen yet.',
        'Open the Planner settings, go to Asana and choose the workspace whose tasks you want here.');
    }
    /** @type {SourceItem[]} */
    const items = [];
    /** @type {string[]} */
    const openOutside = [];
    /** @type {string | null} */
    let offset = null;
    for (let page = 0; page < ASANA_MAX_PAGES; page++) {
      /** @type {{ data?: Array<AsanaTask | null>, next_page?: { offset?: string | null } | null }} */
      const body = await asanaGet(token, `/tasks?${asanaTaskQuery(ws.gid, offset)}`, deps);
      for (const t of (body && body.data) || []) {
        if (!t || t.gid == null || t.completed === true) continue;
        // 1.10.0: the one rule. The query asks for assignee=me, so this
        // keeps everything it answers unless Asana names someone else.
        if (asanaOwnershipOf(t, me.gid) !== 'mine') { openOutside.push(String(t.gid)); continue; }
        items.push(asanaItemOf(t));
      }
      offset = body && body.next_page && body.next_page.offset ? String(body.next_page.offset) : null;
      if (!offset) break;
    }
    // An offset still in hand is Asana saying there is more: those tasks are
    // open, not finished.
    const out = offset
      ? okResult('asana', items, truncatedWarning(items.length), false)
      : okResult('asana', items);
    out.scope = asanaScopeKey(ws.gid, me.gid);
    out.openOutside = openOutside;
    return out;
  } catch (e) {
    const err = /** @type {AsanaError | null | undefined} */ (e);
    if (err && err.problem) return degraded('asana', err.problem.reason, err.problem.message, err.problem.hint);
    return degraded('asana', 'unreachable', 'Asana is unreachable.', 'Check the internet connection. The next sync tries again.');
  }
}

// The settings tab's Connect: who the token is and which workspaces it has,
// or why not, in plain words. Never throws.
/**
 * @param {string} token
 * @param {SourceDeps} [deps]
 * @returns {Promise<ConnectAnswer>}
 */
async function asanaConnect(token, deps) {
  const t = trimmed(token);
  if (!t) return { ok: false, message: 'Paste your Asana token first.', hint: '' };
  try {
    const me = await asanaMe(t, deps);
    const name = trimmed(me.name) || trimmed(me.email) || 'your Asana account';
    const workspaces = asanaWorkspacesOf(me);
    if (!workspaces.length) {
      return { ok: false, message: `This token belongs to ${name}, who is in no Asana workspace.`, hint: 'Join or make a workspace in Asana, then press Connect again.' };
    }
    return { ok: true, gid: me.gid == null ? '' : String(me.gid), name, workspaces };
  } catch (e) {
    const err = /** @type {AsanaError | null | undefined} */ (e);
    if (err && err.status === 401) return { ok: false, message: 'Asana did not accept this token.', hint: 'Copy the whole token again, or make a new one in Asana, paste it here and press Connect.' };
    if (err && err.problem) return { ok: false, message: err.problem.message, hint: err.problem.hint };
    return { ok: false, message: 'Could not reach Asana.', hint: 'Check the internet connection and press Connect again.' };
  }
}

// The Connect line in the settings: "Connected as Alex Rivera · Acme". Pure.
/** @param {PlannerSettings} settings */
function asanaStatusText(settings) {
  const s = settings || {};
  const account = trimmed(s.asanaAccount);
  if (!trimmed(s.asanaToken)) return 'Not connected yet. Paste the token above first.';
  if (!account) return 'Press Connect to check the token.';
  const ws = trimmed(s.asanaWorkspaceName);
  return trimmed(s.asanaWorkspaceGid) && ws
    ? `Connected as ${account} · ${ws}`
    : `Connected as ${account}. Choose a workspace below.`;
}

/* ---- Connect for Todoist and ClickUp (1.8.0) --------------------------------
 * The settings tab's Connect, the same way as Asana's: who the token is, or
 * why not, in plain words. One GET each, through requestUrl. Never throws,
 * never puts the token in a sentence.
 */
const TODOIST_TOKEN_URL = 'https://app.todoist.com/app/settings/integrations/developer';
const CLICKUP_TOKEN_URL = 'https://app.clickup.com/settings/apps';

// What a failed answer means, for a Connect. `name` is the app. Pure.
/**
 * @param {string} name
 * @param {number} status
 */
function connectProblem(name, status) {
  if (status === 401 || status === 403) {
    return { ok: false, reason: 'token', message: `${name} did not accept this token.`, hint: `Copy the whole token again, or make a new one in ${name}, and paste it here.` };
  }
  if (status === 429) return { ok: false, reason: 'busy', message: `${name} asked the Planner to wait a moment.`, hint: 'Try again in a minute.' };
  if (status >= 500) return { ok: false, reason: 'busy', message: `${name} is having trouble right now.`, hint: 'Try again in a few minutes.' };
  return { ok: false, reason: 'busy', message: `${name} answered with an error.`, hint: 'Try again. If it keeps happening, make a new token.' };
}
/** @param {string} name */
const connectOffline = (name) => ({ ok: false, reason: 'offline', message: `Could not reach ${name}.`, hint: 'Check the internet connection and try again.' });

// Todoist: who the token is (GET /api/v1/user), else, where that endpoint is
// not there, whether the token reads the projects at all.
/**
 * @param {string} token
 * @param {SourceDeps} [deps]
 * @returns {Promise<ConnectAnswer>}
 */
async function todoistConnect(token, deps) {
  const t = trimmed(token);
  if (!t) return { ok: false, reason: 'token', message: 'Paste your Todoist token first.', hint: '' };
  const rq = requestUrlOf(deps);
  /** @param {string} path */
  const get = (path) => rq({ url: `https://api.todoist.com/api/v1${path}`, method: 'GET', throw: false, headers: { Authorization: `Bearer ${t}` } });
  try {
    const res = await get('/user');
    if (res.status >= 200 && res.status < 300) {
      /** @type {{ id?: string | number, full_name?: string, email?: string }} */
      const u = res.json || {};
      // 1.10.0: the id says which tasks are yours (taskOwnership).
      return { ok: true, name: trimmed(u.full_name) || trimmed(u.email) || 'your Todoist account', id: u.id != null ? String(u.id) : '' };
    }
    if (res.status === 401 || res.status === 403) return connectProblem('Todoist', res.status);
    const again = await get('/projects?limit=1');
    if (again.status >= 200 && again.status < 300) return { ok: true, name: 'your Todoist account', id: '' };
    return connectProblem('Todoist', again.status);
  } catch {
    return connectOffline('Todoist');
  }
}

// ClickUp: who the token is (GET /api/v2/user), and the workspaces it sees
// (GET /api/v2/team), for the Workspace choice. The token goes as it is,
// without "Bearer".
/**
 * @param {string} token
 * @param {SourceDeps} [deps]
 * @returns {Promise<ConnectAnswer>}
 */
async function clickupConnect(token, deps) {
  const t = trimmed(token);
  if (!t) return { ok: false, reason: 'token', message: 'Paste your ClickUp token first.', hint: '' };
  const rq = requestUrlOf(deps);
  /** @param {string} path */
  const get = (path) => rq({ url: `https://api.clickup.com/api/v2${path}`, method: 'GET', throw: false, headers: { Authorization: t } });
  try {
    /** @type {HttpResponse & { json: { user?: { username?: string, email?: string } } | null }} */
    const res = await get('/user');
    if (res.status < 200 || res.status >= 300) return connectProblem('ClickUp', res.status);
    const u = (res.json && res.json.user) || {};
    const name = trimmed(u.username) || trimmed(u.email) || 'your ClickUp account';
    /** @type {Array<{ id: string, name: string }>} */
    let workspaces = [];
    try {
      /** @type {HttpResponse & { json: { teams?: Array<{ id?: string | number | null, name?: string } | null> } | null }} */
      const teams = await get('/team');
      if (teams.status >= 200 && teams.status < 300) {
        workspaces = ((teams.json && teams.json.teams) || [])
          .filter((w) => w && w.id != null && w.id !== '')
          .map((w) => ({ id: String(w.id), name: String(w.name || '') }));
      }
    } catch { /* the workspaces are a convenience: "Every workspace" still works */ }
    return { ok: true, name, workspaces };
  } catch {
    return connectOffline('ClickUp');
  }
}

// "just now", "4 min ago", "18:15": when something last happened. Pure.
/**
 * @param {string | null | undefined} iso
 * @param {number | null} [now]
 */
function agoText(iso, now) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const min = Math.floor(((now == null ? Date.now() : now) - t) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return fmtTimeHM(iso);
}

// One service's connection block, as a state and a status line, from what is
// saved and what the last sync said. `token` and `account` as saved, `sync`
// the last syncStatus of the source, `extra` what is still missing ("choose
// a workspace"). Pure; the tab draws it, the tests read it.
/**
 * @param {{ token?: string, account?: string, sync?: SyncStatus | null, extra?: string, now?: number | null }} o
 * @returns {{ state: 'off' | 'error' | 'partial' | 'on', status: string, fix?: 'token' | 'retry' }}
 */
function serviceView(o) {
  const x = o || {};
  if (!trimmed(x.token)) return { state: 'off', status: 'Not connected' };
  const st = x.sync || null;
  if (st && st.ok === false && st.reason === 'misconfigured') return { state: 'error', status: trimmed(st.message) || 'The last sync did not work.', fix: 'token' };
  if (st && st.ok === false && st.reason && st.reason !== 'no-token') return { state: 'error', status: trimmed(st.message) || 'The last sync did not work.', fix: 'retry' };
  const who = trimmed(x.account) ? `Connected as ${trimmed(x.account)}` : 'Connected';
  if (trimmed(x.extra)) return { state: 'partial', status: `${who} · ${trimmed(x.extra)}` };
  const when = st && st.ok ? agoText(st.at, x.now) : '';
  if (!trimmed(x.account) && !when) return { state: 'on', status: 'Token saved · Test to check it' };
  return { state: 'on', status: when ? `${who} · synced ${when}` : who };
}

/**
 * @param {string} token
 * @param {string} id
 * @param {Record<string, unknown>} data
 * @param {SourceDeps} [deps]
 */
async function asanaWrite(token, id, data, deps) {
  const res = await requestUrlOf(deps)({
    url: `${ASANA_API}/tasks/${encodeURIComponent(id)}`,
    method: 'PUT', throw: false,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ data }),
  });
  if (res.status === 404) throw goneError('Asana');
  if (res.status < 200 || res.status >= 300) {
    const p = asanaProblem(res.status, asanaHeader(res, 'retry-after'), 'task');
    /** @type {AsanaError} */
    const e = new Error(p.message.replace(/\.$/, ''));
    e.status = res.status;
    throw e;
  }
}

/**
 * @param {string} token
 * @param {string} id
 * @param {boolean} closed
 * @param {SourceDeps} [deps]
 */
async function asanaSetClosed(token, id, closed, deps) {
  await asanaWrite(token, id, { completed: !!closed }, deps);
}

// The three fields Asana takes: name, notes, due_on. No priority there.
/**
 * @param {string} token
 * @param {string} id
 * @param {FieldPushes} pushes
 * @param {SourceDeps} [deps]
 */
async function asanaPushFields(token, id, pushes, deps) {
  /** @type {Record<string, unknown>} */
  const data = {};
  if ('title' in pushes) {
    const name = pushableTitle(pushes.title);
    if (name) data.name = name;
  }
  if ('description' in pushes) data.notes = pushes.description || '';
  if ('due' in pushes) data.due_on = pushes.due || null;
  if (Object.keys(data).length) await asanaWrite(token, id, data, deps);
}

// Is this task still in Asana? 404 = deleted (true). Completed = false, the
// completion path. Still open = 'open': it left the list (assigned to
// someone else, or in another workspace), it was not finished, and the note
// is left as it is, the way ClickUp's is. null = could not tell.
/**
 * @param {string} token
 * @param {string} id
 * @param {SourceDeps} [deps]
 */
async function asanaProbeGone(token, id, deps) {
  try {
    /** @type {HttpResponse & { json: { data?: { completed?: boolean } | null } | null }} */
    const res = await requestUrlOf(deps)({
      url: `${ASANA_API}/tasks/${encodeURIComponent(id)}?opt_fields=completed,assignee`,
      method: 'GET', throw: false,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (res.status === 404) return true;
    if (res.status >= 200 && res.status < 300) {
      const d = res.json && res.json.data;
      if (!d) return null;
      return d.completed === true ? false : 'open';
    }
    return null;
  } catch { return null; }
}

export {
  ASANA_API, ASANA_TOKEN_URL, ASANA_TASK_FIELDS, asanaProblem, asanaWorkspacesOf, asanaChooseWorkspace,
  asanaScopeKey, asanaTaskQuery, asanaItemOf, asanaFetchOpen, asanaConnect, asanaStatusText, TODOIST_TOKEN_URL,
  CLICKUP_TOKEN_URL, connectProblem, todoistConnect, clickupConnect, agoText, serviceView, asanaSetClosed,
  asanaPushFields, asanaProbeGone,
};
