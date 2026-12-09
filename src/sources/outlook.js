/* ICOR Planner: Connector: Outlook through Microsoft Graph. */
import { requestUrl } from '../obsidian.js';
import { trimmed } from './registry.js';
import { writeSecret } from '../core/secrets.js';
import { todayStr, mondayOf, addDays, zonedToUtc } from '../util/dates.js';
import { resolveTzid, calendarTzWarning } from '../util/timezones.js';
import { degraded, okResult, truncatedWarning } from './results.js';
import { tagCalendarDefs } from './ics.js';

/* ---- Outlook's shapes (2.0.4: JSDoc types, which the typed lint reads) ---- */
/**
 * @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('./results.js').RequestFn} RequestFn
 * @typedef {import('./results.js').HttpResponse} HttpResponse
 * @typedef {import('./results.js').SourceItem} SourceItem
 * @typedef {import('./results.js').SourceItemRef} SourceItemRef
 * @typedef {import('./ics.js').CalendarDef} CalendarDef
 * @typedef {import('./ics.js').CalendarFeed} CalendarFeed
 * @typedef {import('./ics.js').IcsDate} IcsDate
 */
/**
 * @typedef {PlannerSettings & { _live?: PlannerSettings | null, _vault?: import('../core/secrets.js').SecretVault | null }} ResolvedSettings
 *   The copy of the settings a connector runs with (withSecrets): its secrets read in, and hidden links back to the
 *   settings it was made from and the vault, where a rotated token is written.
 */
/** @typedef {Error & { gone?: boolean }} GoneError A write's error that knows the task is gone at the source (404). */
/** @typedef {Error & { reason?: string, hint?: string, codes?: number[] }} OutlookError A sign-in or Graph failure, mapped. */
/** @typedef {{ reason: string, message: string, hint: string | null, codes: number[] }} AadProblem What an AADSTS answer means. */
/**
 * @typedef {object} AadReply A Microsoft identity platform answer: a token, a device code, or an error.
 * @property {string} [access_token]
 * @property {string} [refresh_token]
 * @property {number | string} [expires_in]
 * @property {string} [scope]
 * @property {string} [device_code]
 * @property {string} [user_code]
 * @property {string} [verification_uri]
 * @property {number | string} [interval]
 * @property {string} [message]
 * @property {string} [error]
 * @property {string} [error_description]
 * @property {unknown[]} [error_codes]
 */
/** @typedef {{ accessToken: string, refreshToken: string | null, expiresIn: number, scope: string }} OutlookTokenReply */
/**
 * @typedef {object} GraphMessage One message of /me/messages, the fields the $select asks for.
 * @property {string} [id]
 * @property {string} [subject]
 * @property {string} [bodyPreview]
 * @property {string} [importance]
 * @property {string} [webLink]
 * @property {{ flagStatus?: string }} [flag]
 * @property {string} [parentFolderId]
 */
/** @typedef {{ dateTime?: string, timeZone?: string }} GraphDateTime Graph's dateTimeTimeZone. */
/**
 * @typedef {object} GraphEvent One row of /me/calendarView, the fields the $select asks for.
 * @property {string} [id]
 * @property {string} [subject]
 * @property {string} [bodyPreview]
 * @property {GraphDateTime} [start]
 * @property {GraphDateTime} [end]
 * @property {boolean} [isAllDay]
 * @property {{ displayName?: string }} [location]
 * @property {string} [webLink]
 * @property {boolean} [isOnlineMeeting]
 * @property {{ joinUrl?: string } | null} [onlineMeeting]
 */
/**
 * @template T
 * @typedef {{ value?: T[], '@odata.nextLink'?: string }} GraphPage One page of a Graph collection.
 */
/** @typedef {{ url: string, method?: string, headers?: Record<string, string>, body?: unknown }} GraphCall */
/**
 * @typedef {object} TokenSink Where a token write lands (outlookTokenSink).
 * @property {PlannerSettings} live
 * @property {import('../core/secrets.js').SecretVault | null} vault
 * @property {PlannerSettings} view
 */

/* ========================================================================== *
 * Connector: Outlook through Microsoft Graph (2026-09-06), signed in with the
 * member's OWN Entra app registration. myICOR holds no developer account,
 * never sees a client id or a token; each member registers the app in their
 * own Microsoft account (docs/outlook-setup-guide.md) and pastes the
 * Application (client) ID here.
 *
 * The sign-in is the authorization code flow with PKCE (S256), a public
 * client, no secret. The redirect is the obsidian:// protocol handler,
 * registered in the Entra app as obsidian://icor-for-life-planner/auth under
 * "Mobile and desktop applications": the one redirect that works the same on
 * desktop and mobile, so the one path built. The device code flow is the
 * fallback for a device where that path is closed by policy; there is no
 * loopback listener (it would cover desktop only, which the scheme already
 * covers, at the price of a second auth path to keep).
 *
 * Every call to Microsoft goes through Obsidian's requestUrl, never the
 * renderer's fetch: fetch carries Origin: app://obsidian.md, and Entra then
 * treats the token call as a browser (SPA) request and refuses it
 * (AADSTS9002326). requestUrl is a native request with no Origin.
 *
 * Scopes are incremental. The first sign-in asks for
 *   offline_access openid profile Mail.Read Calendars.Read
 * and Mail.ReadWrite joins only when Complete on source is switched on: the
 * one write this connector ever makes (a flag status) is the one that earns
 * the write-capable permission, and a member who never turns the toggle on
 * never sees one on their consent screen.
 *
 * Tokens go through the secret vault and nowhere else. The refresh token
 * rotates on every use, so whatever comes back is stored over the old one;
 * an absent refresh_token in a response leaves the stored one untouched.
 * ========================================================================== */

const OUTLOOK_REDIRECT_URI = 'obsidian://icor-for-life-planner/auth';
// The action string for registerObsidianProtocolHandler: the redirect URI
// with the scheme stripped. Obsidian hands the whole pre-query string to
// one handler, so the action is the full path, never the host alone.
const OUTLOOK_PROTOCOL_ACTION = 'icor-for-life-planner/auth';
const OUTLOOK_LOGIN_HOST = 'https://login.microsoftonline.com';
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const OUTLOOK_TENANTS = ['common', 'organizations', 'consumers'];
const OUTLOOK_SCOPES_READ = ['offline_access', 'openid', 'profile', 'Mail.Read', 'Calendars.Read'];
const OUTLOOK_SCOPES_WRITE = ['offline_access', 'openid', 'profile', 'Mail.Read', 'Mail.ReadWrite', 'Calendars.Read'];
// Refresh this long before the access token's stated expiry.
const OUTLOOK_TOKEN_SLACK_MS = 60000;
// The notice under the client id field. Shipped exactly as given.
const OUTLOOK_NOTICE = 'You are creating this in your own Microsoft account. Paperless Movement, S.L. never sees or stores your client id or token; you are bound by Microsoft\'s developer terms for it.';
const OUTLOOK_GUIDE_URL = 'https://github.com/myICOR/icor-for-life-planner/blob/main/docs/outlook-setup-guide.md';
// Where the member revokes the grant on Microsoft's side. Signing out here
// deletes the local tokens; it cannot revoke anything server-side.
/** @type {Record<string, string>} */
const OUTLOOK_REVOKE_URLS = {
  work: 'https://myaccount.microsoft.com/',
  personal: 'https://account.live.com/consent/Manage',
};

/* ---- the injectable runtime: requestUrl, sleep, now, crypto ---- */
// Every network path takes `deps` so a test can script the wire; the real
// thing is what runs when nothing is handed in.
/** @type {(deps?: SourceDeps | null) => RequestFn} */
const requestUrlOf = (deps) => (deps && deps.requestUrl) || requestUrl;

/* ---- "that task is not there any more" (0.15.0) --------------------------
 * A source task can leave the open set for two reasons that look identical
 * from outside: it was completed, or it was deleted. The plugin used to read
 * both as completion, so a deleted task stayed in the vault forever as a
 * card that could not be opened, and any write aimed at it answered 404 in a
 * toast that came back every sync ("reopen on ClickUp failed (HTTP 404).
 * Will retry on sync.").
 *
 * The flag rides ON the error, set by the writers that read the status code,
 * and NOTHING else counts. A message carrying "404" is not evidence: inside
 * clickupSetClosed the list lookup (GET /list/{listId}) can 404 on its own,
 * for a stale list_id or a list the token can no longer see, and reading
 * that as "the task is gone" would trash a note whose task is alive and
 * well (Flint, 2026-09-17, finding 1). Every writer that can tell sets the
 * flag: todoistWrite, clickupWrite, clickupApi and graphHttpError.
 */
/**
 * @param {string} label
 * @returns {GoneError}
 */
function goneError(label) {
  /** @type {GoneError} */
  const e = new Error(`${label} HTTP 404`);
  e.gone = true;
  return e;
}
/** @param {{ gone?: boolean } | null | undefined} e */
function isGoneError(e) {
  return !!e && e.gone === true;
}
/** @type {(deps?: SourceDeps | null) => (ms: number) => Promise<void>} */
const sleepOf = (deps) => (deps && deps.sleep) || ((ms) => new Promise((resolve) => window.setTimeout(resolve, ms)));
/** @type {(deps?: SourceDeps | null) => () => number} */
const nowOf = (deps) => (deps && deps.now) || (() => Date.now());
/** @type {(deps?: SourceDeps | null) => Crypto} */
const cryptoOf = (deps) => (deps && deps.crypto) || crypto;

/* ---- PKCE, the state nonce, the authorize URL ---- */
/** @param {Uint8Array} bytes */
function base64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// The S256 challenge of a verifier: base64url(SHA-256(verifier)), no padding.
// WebCrypto on desktop and mobile alike (Node's global crypto in the tests).
/**
 * @param {string} verifier
 * @param {SourceDeps} [deps]
 */
async function pkceChallenge(verifier, deps) {
  const digest = await cryptoOf(deps).subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}
/** @param {SourceDeps} [deps] */
async function pkcePair(deps) {
  const raw = new Uint8Array(32);
  cryptoOf(deps).getRandomValues(raw);
  const verifier = base64url(raw);
  return { verifier, challenge: await pkceChallenge(verifier, deps) };
}
/** @param {SourceDeps} [deps] */
function randomState(deps) {
  const raw = new Uint8Array(16);
  cryptoOf(deps).getRandomValues(raw);
  return base64url(raw);
}

/** @param {PlannerSettings | null | undefined} settings */
function outlookTenant(settings) {
  const t = trimmed(settings && settings.outlookTenant);
  return OUTLOOK_TENANTS.includes(t) ? t : 'common';
}
/** @param {boolean} write */
function outlookScopeString(write) { return (write ? OUTLOOK_SCOPES_WRITE : OUTLOOK_SCOPES_READ).join(' '); }

/** @param {{ clientId: string, tenant: string, scopes: string, redirectUri?: string, state: string, challenge: string }} req */
function authorizeUrl({ clientId, tenant, scopes, redirectUri, state, challenge }) {
  const q = [
    ['client_id', clientId],
    ['response_type', 'code'],
    ['redirect_uri', redirectUri || OUTLOOK_REDIRECT_URI],
    ['response_mode', 'query'],
    ['scope', scopes],
    ['state', state],
    ['code_challenge', challenge],
    ['code_challenge_method', 'S256'],
    // A member may have a work and a personal account: never silently reuse
    // whichever one the browser last signed into.
    ['prompt', 'select_account'],
  ].map(([k, v]) => `${k}=${encodeURIComponent(String(v == null ? '' : v))}`).join('&');
  return `${OUTLOOK_LOGIN_HOST}/${tenant || 'common'}/oauth2/v2.0/authorize?${q}`;
}

// What came back on the obsidian:// URL, checked against the state nonce
// this session issued. Never trusts a code whose state does not match.
/**
 * @param {Record<string, string> | null | undefined} params what the obsidian:// URL carried
 * @param {string | null | undefined} expectedState
 */
function parseAuthCallback(params, expectedState) {
  /** @type {Record<string, string>} */
  const p = params && typeof params === 'object' ? params : {};
  if (p.error) {
    const m = mapAadError({ error: String(p.error), error_description: p.error_description ? String(p.error_description) : '' });
    return { ok: false, reason: m.reason, message: m.message, hint: m.hint || null };
  }
  const code = trimmed(p.code);
  if (!code) return { ok: false, reason: 'misconfigured', message: 'Microsoft sent no code back.', hint: null };
  if (!expectedState) return { ok: false, reason: 'misconfigured', message: 'No sign-in was waiting for this reply. Start the sign-in again from the settings.', hint: null };
  if (trimmed(p.state) !== String(expectedState)) return { ok: false, reason: 'misconfigured', message: 'The reply did not match the sign-in that was started (state mismatch). Start the sign-in again.', hint: null };
  return { ok: true, code };
}

/* ---- token responses and the AADSTS error mapping ---- */
// The body as JSON, or null. requestUrl's `json` is a getter that throws on
// a non-JSON body, so both doors are tried and neither is allowed to throw.
/**
 * @param {HttpResponse | null | undefined} res
 * @returns {unknown} the JSON body, read with the shape the caller expects
 */
function tokenJson(res) {
  if (!res) return null;
  try { if (res.json && typeof res.json === 'object') return res.json; } catch { /* not JSON */ }
  try { return res.text ? JSON.parse(res.text) : null; } catch { return null; }
}

/**
 * @param {string} reason
 * @param {string} message
 * @param {string | null} [hint]
 * @param {number[]} [codes]
 * @returns {OutlookError}
 */
function outlookError(reason, message, hint, codes) {
  /** @type {OutlookError} */
  const e = new Error(message);
  e.reason = reason;
  if (hint) e.hint = hint;
  if (codes && codes.length) e.codes = codes;
  return e;
}

// The AADSTS numbers a response carries: the error_codes array and the
// ones spelled inside the description, deduplicated.
/** @param {AadReply | null | undefined} body */
function aadCodesOf(body) {
  /** @type {Set<number>} */
  const out = new Set();
  /** @type {AadReply} */
  const b = body || {};
  for (const c of Array.isArray(b.error_codes) ? b.error_codes : []) if (Number.isFinite(Number(c))) out.add(Number(c));
  const re = /AADSTS(\d+)/g;
  let m;
  while ((m = re.exec(String(b.error_description || '')))) out.add(Number(m[1]));
  return Array.from(out).sort((a, b2) => a - b2);
}
// Microsoft's description: the sentence, without the AADSTS prefix and the
// trace, correlation and timestamp tail.
/** @param {string | null | undefined} desc */
function cleanAadDescription(desc) {
  let s = String(desc == null ? '' : desc).trim();
  const cut = s.search(/\s+Trace ID:/);
  if (cut > 0) s = s.slice(0, cut);
  s = s.replace(/^AADSTS\d+:\s*/, '').trim();
  return s;
}

// The plain-language map. `message` is what the tray shows; `hint` the
// second line when there is something to do. Anything not listed shows
// Microsoft's own sentence rather than a blank; the table is Microsoft's
// and changes, so it is not chased beyond these rows.
/** @type {Array<{ codes: number[], reason: string, message: string, hint?: string }>} */
const AAD_ERROR_ROWS = [
  { codes: [7000218], reason: 'misconfigured', message: 'Your Entra app isn\'t set up as a public client yet.', hint: 'Open Authentication in the Azure/Entra portal and set \'Allow public client flows\' to Yes.' },
  { codes: [50011], reason: 'misconfigured', message: 'The sign-in redirect doesn\'t match what\'s registered.', hint: `Check that ${OUTLOOK_REDIRECT_URI} is added exactly under 'Mobile and desktop applications'.` },
  { codes: [65001, 90094], reason: 'misconfigured', message: 'Consent is needed for one of the permissions.', hint: 'If you\'re on a work account, ask your admin to grant consent, or try again and approve the prompt yourself.' },
  { codes: [700016], reason: 'misconfigured', message: 'Wrong Client ID, or the app is registered in a different tenant than the Tenant field says.', hint: 'Recheck the Overview page.' },
  { codes: [70008, 700082], reason: 'no-token', message: 'You haven\'t used this connection in a while, so Microsoft expired it. Sign in again.' },
  { codes: [700020], reason: 'no-token', message: 'Microsoft needs you to sign in interactively again.' },
];
const AAD_CONFIG_ERRORS = new Set(['invalid_client', 'unauthorized_client', 'invalid_request', 'invalid_scope', 'unsupported_grant_type', 'invalid_resource']);

/**
 * @param {AadReply | null | undefined} body
 * @returns {AadProblem}
 */
function mapAadError(body) {
  /** @type {AadReply} */
  const b = body || {};
  const codes = aadCodesOf(b);
  const error = trimmed(b.error);
  for (const row of AAD_ERROR_ROWS) {
    if (row.codes.some((c) => codes.includes(c))) return { reason: row.reason, message: row.message, hint: row.hint || null, codes };
  }
  if (error === 'interaction_required') return { reason: 'no-token', message: 'Microsoft needs you to sign in interactively again.', hint: null, codes };
  if (error === 'invalid_grant') return { reason: 'no-token', message: 'Some of the authentication material (code, refresh token, or PKCE challenge) is no longer valid. Sign in again.', hint: null, codes };
  if (error === 'access_denied') return { reason: 'no-token', message: 'The sign-in was declined, so nothing is connected.', hint: null, codes };
  const desc = cleanAadDescription(b.error_description);
  const reason = AAD_CONFIG_ERRORS.has(error) ? 'misconfigured' : 'unreachable';
  const message = desc || (error ? `Microsoft sign-in failed (${error}).` : 'Microsoft sign-in failed.');
  return { reason, message, hint: null, codes };
}

// A token endpoint reply -> { accessToken, refreshToken | null, expiresIn,
// scope }, or a thrown error carrying the mapped reason and the AADSTS codes.
/**
 * @param {HttpResponse | null | undefined} res
 * @returns {OutlookTokenReply}
 */
function parseTokenResponse(res) {
  const status = Number(res && res.status) || 0;
  /** @type {AadReply | null} */
  const json = tokenJson(res);
  if (status >= 200 && status < 300 && json && json.access_token) {
    return {
      accessToken: String(json.access_token),
      refreshToken: json.refresh_token ? String(json.refresh_token) : null,
      expiresIn: Number(json.expires_in) || 0,
      scope: json.scope ? String(json.scope) : '',
    };
  }
  if (json && (json.error || json.error_description)) {
    const m = mapAadError(json);
    throw outlookError(m.reason, m.message, m.hint, m.codes);
  }
  const body = String((res && res.text) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  throw outlookError('unreachable', `Microsoft returned HTTP ${status}${body ? `: ${body}` : '.'}`);
}

// Retry-After in milliseconds; 2 seconds when the header is missing (one
// retry, so the backoff is one step).
/** @param {HttpResponse | null | undefined} res */
function retryAfterMs(res) {
  /** @type {Record<string, string>} */
  const h = (res && res.headers) || {};
  const raw = h['retry-after'] != null ? h['retry-after'] : h['Retry-After'];
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) : 2000;
}

// One form-encoded POST to login.microsoftonline.com, retried exactly once
// after a 429 or 503, waiting the Retry-After it named.
/**
 * @param {string} url
 * @param {Record<string, string>} form
 * @param {SourceDeps} [deps]
 */
async function oauthPost(url, form, deps) {
  const rq = requestUrlOf(deps);
  const body = new URLSearchParams(form).toString();
  const send = () => rq({
    url, method: 'POST', throw: false,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  let res = await send();
  if (res && (res.status === 429 || res.status === 503)) {
    await sleepOf(deps)(retryAfterMs(res));
    res = await send();
  }
  return res;
}
/** @param {string} tenant */
const tokenEndpoint = (tenant) => `${OUTLOOK_LOGIN_HOST}/${tenant || 'common'}/oauth2/v2.0/token`;

/**
 * @param {{ clientId: string, tenant: string, code: string, redirectUri?: string, verifier: string, scopes: string }} req
 * @param {SourceDeps} [deps]
 */
async function tokenExchange({ clientId, tenant, code, redirectUri, verifier, scopes }, deps) {
  const res = await oauthPost(tokenEndpoint(tenant), {
    client_id: clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri || OUTLOOK_REDIRECT_URI,
    code_verifier: verifier,
    scope: scopes,
  }, deps);
  return parseTokenResponse(res);
}
/**
 * @param {{ clientId: string, tenant: string, refreshToken: string, scopes: string }} req
 * @param {SourceDeps} [deps]
 */
async function tokenRefresh({ clientId, tenant, refreshToken, scopes }, deps) {
  const res = await oauthPost(tokenEndpoint(tenant), {
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    scope: scopes,
  }, deps);
  return parseTokenResponse(res);
}

/* ---- the device code fallback ---- */
/**
 * @param {{ clientId: string, tenant: string, scopes: string }} req
 * @param {SourceDeps} [deps]
 */
async function deviceCodeStart({ clientId, tenant, scopes }, deps) {
  const res = await oauthPost(`${OUTLOOK_LOGIN_HOST}/${tenant || 'common'}/oauth2/v2.0/devicecode`, { client_id: clientId, scope: scopes }, deps);
  /** @type {AadReply | null} */
  const json = tokenJson(res);
  const status = Number(res && res.status) || 0;
  if (status >= 200 && status < 300 && json && json.device_code && json.user_code) {
    return {
      deviceCode: String(json.device_code),
      userCode: String(json.user_code),
      verificationUri: String(json.verification_uri || 'https://microsoft.com/devicelogin'),
      expiresIn: Number(json.expires_in) || 900,
      interval: Number(json.interval) || 5,
      message: json.message ? String(json.message) : '',
    };
  }
  if (json && (json.error || json.error_description)) {
    const m = mapAadError(json);
    throw outlookError(m.reason, m.message, m.hint, m.codes);
  }
  throw outlookError('unreachable', `Microsoft returned HTTP ${status}.`);
}
// Poll until Microsoft confirms, declines, or the code expires; slow_down
// widens the interval as the protocol asks. `deps.cancelled()` stops it.
/**
 * @param {{ clientId: string, tenant: string, deviceCode: string, interval: number, expiresIn: number }} req
 * @param {SourceDeps} [deps]
 */
async function deviceCodePoll({ clientId, tenant, deviceCode, interval, expiresIn }, deps) {
  const sleep = sleepOf(deps);
  const now = nowOf(deps);
  const deadline = now() + (Number(expiresIn) || 900) * 1000;
  let wait = Math.max(1, Number(interval) || 5) * 1000;
  const expired = () => outlookError('no-token', 'The code expired before it was used. Start the sign-in again.');
  while (now() < deadline) {
    if (deps && typeof deps.cancelled === 'function' && deps.cancelled()) throw outlookError('cancelled', 'Sign-in cancelled.');
    await sleep(wait);
    if (now() >= deadline) break; // the code expired while waiting: no pointless call
    const res = await oauthPost(tokenEndpoint(tenant), {
      client_id: clientId,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: deviceCode,
    }, deps);
    /** @type {AadReply | null} */
    const json = tokenJson(res);
    if (json && json.access_token) return parseTokenResponse(res);
    const err = json ? trimmed(json.error) : '';
    if (err === 'authorization_pending') continue;
    if (err === 'slow_down') { wait += 5000; continue; }
    if (err === 'expired_token') throw expired();
    if (err === 'authorization_declined') throw outlookError('no-token', 'The sign-in was declined, so nothing is connected.');
    parseTokenResponse(res); // throws the mapped error for anything else
  }
  throw expired();
}

/* ---- the stored sign-in ---- */
/** @param {PlannerSettings} settings */
function outlookSignedIn(settings) {
  const s = settings || {};
  return !!(trimmed(s.outlookClientId) && trimmed(s.outlookRefreshToken));
}
/** @param {PlannerSettings | null | undefined} settings */
function outlookHasWriteScope(settings) {
  return /(^|\s)Mail\.ReadWrite(\s|$)/.test(String((settings && settings.outlookScopes) || ''));
}
/** @param {PlannerSettings} settings */
function outlookTokens(settings) {
  const s = settings || {};
  return {
    refreshToken: trimmed(s.outlookRefreshToken),
    accessToken: trimmed(s.outlookAccessToken),
    expiresAt: Number(s.outlookExpiresAt) || 0,
    account: trimmed(s.outlookAccount),
  };
}
// Where a token write lands when it happens inside a connector: the copy the
// connector holds knows the settings it was resolved from and the vault
// (withSecrets). `view` is that copy, kept current so the rest of the same
// run reads the rotated token, never the one Microsoft just retired.
/**
 * @param {ResolvedSettings} s
 * @returns {TokenSink}
 */
function outlookTokenSink(s) {
  const view = s || {};
  return { live: view._live || view, vault: view._vault || null, view };
}
// Persist what a token response carried. The refresh token rotates: a new
// one overwrites the stored one; an absent one leaves it untouched.
/**
 * @param {TokenSink} sink
 * @param {{ accessToken?: string | null, refreshToken?: string | null, expiresIn?: number, account?: string | null }} tokens
 * @param {number | null} [now]
 */
function saveOutlookTokens(sink, tokens, now) {
  const k = sink || {};
  const live = k.live || {};
  const t = tokens || {};
  const at = (now == null ? Date.now() : now) + Math.max(0, Number(t.expiresIn) || 0) * 1000;
  let held = true;
  /**
   * @param {import('../core/secrets.js').SecretField} field
   * @param {string} value
   */
  const put = (field, value) => {
    held = writeSecret(live, k.vault, field, value) && held;
    if (k.view && k.view !== live) k.view[field] = value;
  };
  put('outlookAccessToken', t.accessToken ? String(t.accessToken) : '');
  put('outlookExpiresAt', t.accessToken ? String(at) : '');
  if (t.refreshToken) put('outlookRefreshToken', String(t.refreshToken));
  if (t.account != null) put('outlookAccount', String(t.account));
  // A token the backend did not take on the spot lives in the settings
  // (no store, or the env file, which moves it at the save): reach disk
  // now, not at the next save that happens to come along.
  if (!held && typeof live._persist === 'function') live._persist();
}
// Sign-out: the four keys cleared, in the store or in the settings.
/** @param {TokenSink} sink */
function clearOutlookTokens(sink) {
  const k = sink || {};
  const live = k.live || {};
  for (const f of ['outlookRefreshToken', 'outlookAccessToken', 'outlookExpiresAt', 'outlookAccount']) {
    writeSecret(live, k.vault, f, '');
    if (k.view && k.view !== live) k.view[f] = '';
  }
  if (!(k.vault && k.vault.available()) && typeof live._persist === 'function') live._persist();
}

// A usable access token: the cached one while it has a minute left, else a
// refresh (proactive), and a refresh on demand (`force`, after a 401).
/**
 * @param {ResolvedSettings} s
 * @param {SourceDeps | undefined} deps
 * @param {boolean} force
 * @returns {Promise<string>}
 */
async function ensureAccessToken(s, deps, force) {
  const t = outlookTokens(s);
  if (!t.refreshToken) throw outlookError('no-token', 'Outlook is not signed in.');
  const now = nowOf(deps)();
  if (!force && t.accessToken && t.expiresAt - now > OUTLOOK_TOKEN_SLACK_MS) return t.accessToken;
  const fresh = await tokenRefresh({
    clientId: trimmed(s.outlookClientId), tenant: outlookTenant(s),
    refreshToken: t.refreshToken, scopes: outlookScopeString(outlookHasWriteScope(s)),
  }, deps);
  saveOutlookTokens(outlookTokenSink(s), fresh, now);
  return fresh.accessToken;
}

/* ---- Graph requests ---- */
/**
 * @param {HttpResponse | null | undefined} res
 * @returns {OutlookError & GoneError}
 */
function graphHttpError(res) {
  const status = Number(res && res.status) || 0;
  /** @type {{ error?: { code?: string } } | null} */
  const json = tokenJson(res);
  const code = json && json.error && json.error.code ? String(json.error.code) : '';
  if (status === 401) return outlookError('no-token', 'Microsoft rejected the token. Sign in again.');
  if (status === 403) return outlookError('misconfigured', `Microsoft refused the request${code ? ` (${code})` : ''}: a permission is missing.`, 'Sign in again and approve every permission on the consent screen.');
  // "No such message": the one Graph status that means the mirror is stale
  // rather than that something went wrong. Flagged here because the Outlook
  // probe and the flag write are the only callers that care, and because
  // isGoneError trusts the flag and nothing else.
  if (status === 404) {
    return Object.assign(outlookError('unreachable', 'Microsoft Graph returned HTTP 404.'), { gone: true });
  }
  return outlookError('unreachable', `Microsoft Graph returned HTTP ${status}${code ? ` (${code})` : ''}.`);
}
// One Graph call with the retry contract: a 401 refreshes the token once
// and retries once (never twice); a 429 or 503 waits Retry-After and
// retries once; anything else that is not 2xx is the mapped error, without
// a retry. Returns the JSON body ({} for an empty reply).
/**
 * @param {ResolvedSettings} s
 * @param {SourceDeps | undefined} deps
 * @param {GraphCall} req
 * @returns {Promise<Record<string, unknown>>} the JSON body ({} for an empty reply), read with the shape the caller expects
 */
async function graphRequest(s, deps, req) {
  const rq = requestUrlOf(deps);
  const r = req || {};
  /** @param {string} token */
  const call = (token) => rq({
    url: r.url, method: r.method || 'GET', throw: false,
    headers: Object.assign(
      { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      r.body ? { 'Content-Type': 'application/json' } : {},
      r.headers || {},
    ),
    body: r.body ? JSON.stringify(r.body) : undefined,
  });
  let token = await ensureAccessToken(s, deps, false);
  let res = await call(token);
  if (res && res.status === 401) {
    token = await ensureAccessToken(s, deps, true);
    res = await call(token);
  } else if (res && (res.status === 429 || res.status === 503)) {
    await sleepOf(deps)(retryAfterMs(res));
    res = await call(token);
  }
  const status = Number(res && res.status) || 0;
  if (status >= 200 && status < 300) return /** @type {Record<string, unknown> | null} */ (tokenJson(res)) || {};
  throw graphHttpError(res);
}

/* ---- flagged mail -> planner items ---- */
// Graph's own pagination link, followed only when it is on Graph's origin.
// The link is server-generated metadata, never mailbox content, but the
// request it feeds carries the bearer token, so a response that named any
// other host (a proxy that terminates TLS, a compromised service) must
// not be able to send the token there. Anything else ends the page walk
// as if there were no next page. Pure; a string in, the string or null.
const GRAPH_ORIGIN = 'https://graph.microsoft.com/';
/** @param {string | null | undefined} link */
function graphNextLink(link) {
  const raw = link == null ? '' : String(link);
  return raw.startsWith(GRAPH_ORIGIN) ? raw : null;
}
// The first page. Later pages come from @odata.nextLink, pinned to Graph's
// origin by graphNextLink and otherwise untouched: Graph forbids ordering
// by a property that is not first in the filter, so the list is not
// ordered here (the tray sorts what it shows).
function outlookMessagesQuery() {
  return `$filter=${encodeURIComponent("flag/flagStatus eq 'flagged'")}&$select=id,subject,bodyPreview,from,receivedDateTime,importance,webLink,flag,parentFolderId,conversationId&$top=50`;
}
// Outlook's three levels onto the planner's five, the same rungs ClickUp's
// normal and low land on: high 1, normal 3, low 4.
/** @param {string | null | undefined} importance */
function outlookPriorityRank(importance) {
  const v = String(importance == null ? '' : importance).toLowerCase();
  if (v === 'high') return 1;
  if (v === 'low') return 4;
  return 3;
}
// One Graph message -> the normalized item every task connector returns.
// Mail carries no due date in this design; the folder id is the list id.
/**
 * @param {GraphMessage | null | undefined} m
 * @returns {SourceItem}
 */
function outlookItemFromMessage(m) {
  const msg = m || {};
  return {
    source: 'outlook',
    id: String(msg.id || ''),
    title: trimmed(msg.subject) || '(no subject)',
    description: String(msg.bodyPreview || '').replace(/\s+$/, ''),
    due: null,
    priority: outlookPriorityRank(msg.importance),
    url: trimmed(msg.webLink) || null,
    tags: [],
    status: msg.flag && msg.flag.flagStatus ? String(msg.flag.flagStatus) : null,
    listId: msg.parentFolderId ? String(msg.parentFolderId) : null,
    recurring: false,
    dueString: null,
    parentId: null,
  };
}
/**
 * @param {ResolvedSettings} settings
 * @param {SourceDeps} [deps]
 */
async function outlookFetchOpen(settings, deps) {
  const s = settings || {};
  if (!trimmed(s.outlookClientId)) return degraded('outlook', 'no-token', 'Outlook is not connected (no client id).');
  if (!outlookSignedIn(s)) return degraded('outlook', 'no-token', 'Outlook is not signed in.');
  try {
    /** @type {SourceItem[]} */
    const items = [];
    /** @type {string | null} */
    let url = `${GRAPH_BASE}/me/messages?${outlookMessagesQuery()}`;
    let refused = false;
    for (let page = 0; page < 10 && url; page++) {
      /** @type {GraphPage<GraphMessage>} */
      const data = await graphRequest(s, deps, { url });
      for (const m of Array.isArray(data.value) ? data.value : []) {
        const it = outlookItemFromMessage(m);
        if (it.id) items.push(it);
      }
      const next = data['@odata.nextLink'];
      url = graphNextLink(next);
      // Graph offered a link the origin guard would not follow. Ending the
      // walk is still right (the bearer token stays on Graph's origin), but
      // what is left behind is a window onto the mailbox, not the mailbox.
      if (next && !url) { refused = true; break; }
    }
    if (refused) {
      return okResult('outlook', items, 'sync incomplete, the next page was offered from another host and refused, so nothing was marked done.', false);
    }
    // Still holding a link after the last allowed page: the cap was reached
    // and there is more flagged mail than was read.
    if (url) return okResult('outlook', items, truncatedWarning(items.length), false);
    return okResult('outlook', items);
  } catch (e) {
    const err = /** @type {OutlookError | null | undefined} */ (e);
    return degraded('outlook', (err && err.reason) || 'unreachable', (err && err.message) || 'Outlook is unreachable.', err && err.hint);
  }
}
// The one write: the flag status. complete on close, flagged on reopen.
// Refused here, before any call, when the sign-in never granted the write
// permission; the toggle's own hint says how to grant it.
/**
 * @param {ResolvedSettings} settings
 * @param {SourceItemRef} item
 * @param {boolean} closed
 * @param {SourceDeps} [deps]
 */
async function outlookSetClosed(settings, item, closed, deps) {
  const s = settings || {};
  if (!outlookSignedIn(s)) throw new Error('Outlook is not signed in');
  if (!outlookHasWriteScope(s)) throw new Error('Outlook has not granted the Mail.ReadWrite permission yet: sign in again under Outlook in the settings');
  await graphRequest(s, deps, {
    url: `${GRAPH_BASE}/me/messages/${encodeURIComponent(String(item.id))}`,
    method: 'PATCH',
    body: { flag: { flagStatus: closed ? 'complete' : 'flagged' } },
  });
}

// Is this message still in the mailbox? "Deleted" for a mail connector means
// the message is no longer there at all (moved to Deleted Items counts: the
// id changes on a move, so Graph answers 404 for the old one). A message
// that is still there but no longer flagged is not deleted, it is completed,
// and reconcile handles that as it always has.
/**
 * @param {ResolvedSettings} settings
 * @param {SourceItemRef} item
 * @param {SourceDeps} [deps]
 */
async function outlookProbeGone(settings, item, deps) {
  const s = settings || {};
  if (!outlookSignedIn(s)) return null;
  try {
    await graphRequest(s, deps, {
      url: `${GRAPH_BASE}/me/messages/${encodeURIComponent(String(item.id))}?$select=id`,
      method: 'GET',
    });
    return false;
  } catch (e) {
    return isGoneError(e) ? true : null;
  }
}

// The settings tab's one line on the sign-in.
/** @param {PlannerSettings} settings */
function outlookStatusText(settings) {
  const s = settings || {};
  if (!trimmed(s.outlookClientId)) return 'Paste your Application (client) ID above, then sign in.';
  if (!outlookSignedIn(s)) return 'Not signed in. Sign in opens Microsoft in your browser and brings you back here.';
  const base = `Signed in as ${trimmed(s.outlookAccount) || 'your Microsoft account'}.`;
  if (s.completeOnSource === true && !outlookHasWriteScope(s)) return `${base} Flag changes need one more permission (Mail.ReadWrite): sign in again to grant it.`;
  return base;
}

/* ---- the Outlook calendar through calendarView ---- */
// The window: from a week before the earliest week the board shows (or
// this week) to two weeks past the latest one. Day strings, end exclusive.
/**
 * @param {string} today
 * @param {string[] | null | undefined} visibleWeekStarts
 */
function graphCalendarWindow(today, visibleWeekStarts) {
  const starts = [mondayOf(today)]
    .concat((visibleWeekStarts || []).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d))).map((d) => mondayOf(String(d))))
    .sort();
  return { startDay: addDays(starts[0], -7), endDay: addDays(starts[starts.length - 1], 7 + 14) };
}
/** @param {string} day */
const localDayStart = (day) => { const [y, m, d] = String(day).split('-').map(Number); return new Date(y, m - 1, d); };
// The query string for one window. The bounds carry a trailing Z: Graph
// reads them by the offset they state, whatever the Prefer header says.
/** @param {{ startDay: string, endDay: string }} win */
function graphCalendarQuery(win) {
  const start = localDayStart(win.startDay).toISOString();
  const end = localDayStart(win.endDay).toISOString();
  return `startDateTime=${encodeURIComponent(start)}&endDateTime=${encodeURIComponent(end)}&$select=id,subject,bodyPreview,start,end,isAllDay,location,onlineMeeting,isOnlineMeeting,webLink,importance&$top=200`;
}
// A Graph dateTimeTimeZone -> the ICS-shaped timed date. The trap: with
// Prefer: outlook.timezone="UTC" the string comes back WITHOUT a trailing Z
// even though it is UTC, so it is read as UTC explicitly, never handed to
// new Date() to guess local time. Any other zone Microsoft names goes
// through the same resolver the ICS path uses; one it cannot resolve is
// read as UTC and flagged, never guessed with confidence.
/**
 * @param {GraphDateTime | null | undefined} x
 * @returns {IcsDate | null}
 */
function graphInstant(x) {
  const raw = String((x && x.dateTime) || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/.exec(raw);
  if (!m) return null;
  const [, y, mo, d, hh, mm, ss, zone] = m;
  const parts = [+y, +mo, +d, +hh, +mm, +ss];
  const utc = () => new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]));
  if (zone === 'Z') return { allDay: false, day: null, instant: utc(), tzUnresolved: null };
  if (zone) return { allDay: false, day: null, instant: new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}${zone}`), tzUnresolved: null };
  const tz = trimmed(x && x.timeZone) || 'UTC';
  if (/^utc$/i.test(tz)) return { allDay: false, day: null, instant: utc(), tzUnresolved: null };
  const r = resolveTzid(tz, null);
  if (r.tz) {
    try { return { allDay: false, day: null, instant: zonedToUtc(parts[0], parts[1], parts[2], parts[3], parts[4], parts[5], r.tz), tzUnresolved: null }; } catch { /* flagged below */ }
  }
  if (r.fixedOffsetMin != null) return { allDay: false, day: null, instant: new Date(utc().getTime() - r.fixedOffsetMin * 60000), tzUnresolved: null };
  return { allDay: false, day: null, instant: utc(), tzUnresolved: tz };
}
/**
 * @param {GraphDateTime | null | undefined} x
 * @returns {IcsDate | null}
 */
function graphAllDay(x) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String((x && x.dateTime) || ''));
  if (!m) return null;
  return { allDay: true, day: `${m[1]}-${m[2]}-${m[3]}`, instant: new Date(+m[1], +m[2] - 1, +m[3]), tzUnresolved: null };
}
// One calendarView row -> one def in the ICS def shape, marked expanded: no
// rrule, no exdates, no override; the server already unrolled the series.
// The meeting link is stated as such (conferenceUrl) only when Graph says
// the event is an online meeting; otherwise the key is absent.
/**
 * @param {GraphEvent | null | undefined} ev
 * @returns {CalendarDef | null}
 */
function graphEventDef(ev) {
  if (!ev || !ev.id || !ev.start) return null;
  const allDay = ev.isAllDay === true;
  const start = allDay ? graphAllDay(ev.start) : graphInstant(ev.start);
  if (!start) return null;
  const end = ev.end ? (allDay ? graphAllDay(ev.end) : graphInstant(ev.end)) : null;
  /** @type {CalendarDef} */
  const def = {
    uid: String(ev.id),
    title: trimmed(ev.subject) || '(no title)',
    description: String(ev.bodyPreview || ''),
    location: trimmed(ev.location && ev.location.displayName) || null,
    url: trimmed(ev.webLink) || null,
    start, end,
    rrule: null, exdates: new Set(), recurrenceDay: null,
    tzUnresolved: start.tzUnresolved || (end && end.tzUnresolved) || null,
    expanded: true,
  };
  const join = ev.isOnlineMeeting === true && ev.onlineMeeting ? trimmed(ev.onlineMeeting.joinUrl) : '';
  if (join) def.conferenceUrl = join;
  return def;
}
/**
 * @param {CalendarFeed} feed
 * @param {ResolvedSettings} settings
 * @param {SourceDeps} [deps]
 */
async function outlookCalendarFetchFeed(feed, settings, deps) {
  const s = settings || {};
  if (!outlookSignedIn(s)) return degraded('outlook-calendar', 'no-token', 'Outlook calendar is not connected (not signed in).');
  try {
    const win = graphCalendarWindow(todayStr(), deps && deps.visibleWeekStarts);
    /** @type {CalendarDef[]} */
    const defs = [];
    /** @type {string | null} */
    let url = `${GRAPH_BASE}/me/calendarView?${graphCalendarQuery(win)}`;
    for (let page = 0; page < 10 && url; page++) {
      /** @type {GraphPage<GraphEvent>} */
      const data = await graphRequest(s, deps, { url, headers: { Prefer: 'outlook.timezone="UTC"' } });
      for (const ev of Array.isArray(data.value) ? data.value : []) {
        const d = graphEventDef(ev);
        if (d) defs.push(d);
      }
      url = graphNextLink(data['@odata.nextLink']);
    }
    return okResult('outlook-calendar', tagCalendarDefs(defs, feed), calendarTzWarning(defs));
  } catch (e) {
    const err = /** @type {OutlookError | null | undefined} */ (e);
    return degraded('outlook-calendar', (err && err.reason) || 'unreachable', (err && err.message) || 'Outlook calendar is unreachable.', err && err.hint);
  }
}

export {
  OUTLOOK_REDIRECT_URI, OUTLOOK_PROTOCOL_ACTION, OUTLOOK_LOGIN_HOST, GRAPH_BASE, OUTLOOK_TENANTS,
  OUTLOOK_SCOPES_READ, OUTLOOK_SCOPES_WRITE, OUTLOOK_TOKEN_SLACK_MS, OUTLOOK_NOTICE, OUTLOOK_GUIDE_URL,
  OUTLOOK_REVOKE_URLS, requestUrlOf, goneError, isGoneError, base64url, pkceChallenge, pkcePair, randomState,
  outlookTenant, outlookScopeString, authorizeUrl, parseAuthCallback, tokenJson, outlookError, aadCodesOf,
  cleanAadDescription, mapAadError, parseTokenResponse, retryAfterMs, oauthPost, tokenExchange, tokenRefresh,
  deviceCodeStart, deviceCodePoll, outlookSignedIn, outlookHasWriteScope, outlookTokens, outlookTokenSink,
  saveOutlookTokens, clearOutlookTokens, ensureAccessToken, graphHttpError, graphRequest, GRAPH_ORIGIN,
  graphNextLink, outlookMessagesQuery, outlookPriorityRank, outlookItemFromMessage, outlookFetchOpen,
  outlookSetClosed, outlookProbeGone, outlookStatusText, graphCalendarWindow, graphCalendarQuery, graphInstant,
  graphAllDay, graphEventDef, outlookCalendarFetchFeed,
};
