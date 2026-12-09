/* ICOR Planner: Connector: starred email over IMAP. */
import { Platform } from '../obsidian.js';
import { trimmed, CONNECTORS } from './registry.js';
import { localDayStr } from '../util/dates.js';
import { decodeRfc2047 } from '../util/text.js';
import { degraded, okResult } from './results.js';

/**
 * @typedef {import('../core/structure.js').PlannerSettings} PlannerSettings
 * @typedef {import('./results.js').SourceDeps} SourceDeps
 * @typedef {import('./results.js').SourceItem} SourceItem
 * @typedef {import('./results.js').SourceItemRef} SourceItemRef
 * @typedef {import('node:tls').TLSSocket} TLSSocket
 * @typedef {import('node:tls').ConnectionOptions} TlsConnectionOptions
 * @typedef {import('node:net').Socket} NetSocket
 */
/**
 * @typedef {object} ImapTransport The mailbox's transport, read once off the settings (imapTransportOptions).
 * @property {string} host
 * @property {number} port
 * @property {'tls' | 'starttls'} security
 * @property {boolean} allowSelfSigned honoured for a loopback host only
 */
/** @typedef {{ reason: string, message: string, hint: string | null, docUrl: string | null }} ImapProblem A failure, classified. */
/** @typedef {{ id: string, label: string, appPasswordUrl: string | null, hint: string | null }} ImapProvider */
/** @typedef {Error & { code?: string, stage?: string, serverText?: string }} ImapError What a session rejects with. */
/** @typedef {{ uidValidity?: string, uids?: string[], fetched?: string[] }} ImapContext What a session's steps learn. */
/**
 * @typedef {object} ImapStep One command of a session: `cmd` returning null ends the session early.
 * @property {string} stage
 * @property {(ctx: ImapContext) => string | null} cmd
 * @property {(entry: string, ctx: ImapContext) => void} [untagged]
 */

/* ========================================================================== *
 * Connector: starred email over IMAP (a mail client on top of a Gmail/Outlook
 * account stars the account's own mail, so IMAP \Flagged reads it).
 * Minimal hand-rolled IMAP client: strictly read-only - EXAMINE (not SELECT),
 * UID SEARCH FLAGGED, UID FETCH of header fields only. No STORE, ever.
 * ========================================================================== */

// Parse an IMAP server stream into complete "entries" respecting {n} literals.
// Returns { lines: [...], rest: bufferedRemainder }. Each entry is the raw text
// of one response line WITH any literal payloads inlined after their marker.
/** @param {string} buf */
function imapSplitResponses(buf) {
  /** @type {string[]} */
  const entries = [];
  let i = 0;
  while (true) {
    // find CRLF
    const nl = buf.indexOf('\r\n', i);
    if (nl === -1) break;
    let line = buf.slice(i, nl);
    let consumed = nl + 2;
    // literal continuation: line ends with {n}
    let m = /\{(\d+)\}$/.exec(line);
    let full = line;
    let cursor = consumed;
    let incomplete = false;
    while (m) {
      const n = Number(m[1]);
      if (buf.length < cursor + n) { incomplete = true; break; }
      const literal = buf.slice(cursor, cursor + n);
      cursor += n;
      const nl2 = buf.indexOf('\r\n', cursor);
      if (nl2 === -1) { incomplete = true; break; }
      const tail = buf.slice(cursor, nl2);
      cursor = nl2 + 2;
      full += '\n' + literal + tail;
      m = /\{(\d+)\}$/.exec(tail);
    }
    if (incomplete) break;
    entries.push(full);
    i = cursor;
  }
  return { entries, rest: buf.slice(i) };
}

/** @param {string} s */
function imapQuote(s) {
  // CR and LF cannot appear in a quoted string (RFC 3501 section 9);
  // dropping them keeps the login on one line whatever data.json says.
  return '"' + String(s).replace(/[\r\n]/g, '').replace(/([\\"])/g, '\\$1') + '"';
}

// An IMAP UID is a non-zero 32-bit number (RFC 3501 2.3.1.1). The star write
// puts it on a command line, so anything else is refused here, before a
// socket opens: a note's external_id is vault content, written by any
// editor, agent or sync, and the wire format is line based. The read side
// only ever produces digits (imapFetchStarredRaw). The message echoes at
// most 40 characters of the value, never a credential.
/** @param {string | number | null | undefined} uid */
function imapUidOrThrow(uid) {
  const v = String(uid == null ? '' : uid);
  if (!/^[1-9]\d{0,9}$/.test(v) || Number(v) > 4294967295) {
    throw new Error(`invalid IMAP uid ${JSON.stringify(v).slice(0, 40)}`);
  }
  return v;
}

/* ---- IMAP failure classification (2026-09-04) ------------------------------
 *
 * "IMAP login failed" was the whole story for four different failures: bad
 * credentials, credentials fine but the provider wants an APP password,
 * a certificate problem, and a network problem. Gmail literally answers
 * "NO [ALERT] Application-specific password required: <url>", and that text
 * was thrown away. Now the server's tagged reply and the stage ride the
 * Error, a pure classifier names the failure, and the provider table adds
 * the one sentence that unblocks the common case.
 */

// Host -> provider. `hint` is what to do; `appPasswordUrl` is where. Only
// URLs verified against the provider's own pages are linked; the rest name
// the path inside the app in words.
/** @type {Array<{ id: string, label: string, test: RegExp | ((host: string) => boolean), appPasswordUrl: string | null, hint: string }>} */
const IMAP_PROVIDERS = [
  {
    // Proton Bridge listens on the machine itself; a loopback host IS the
    // provider. The password is the one Bridge generates and shows, never
    // the Proton account password.
    id: 'proton-bridge', label: 'Proton Bridge', test: (h) => isLoopbackHost(h),
    appPasswordUrl: null,
    hint: 'Use the mailbox password shown inside the Bridge app, not your Proton password. Bridge must be running.',
  },
  {
    id: 'gmail', label: 'Gmail', test: /gmail|googlemail/i,
    appPasswordUrl: 'https://myaccount.google.com/apppasswords',
    hint: 'Gmail needs an app password, not your account password. Turn on 2-step verification, then create one at myaccount.google.com/apppasswords.',
  },
  {
    id: 'icloud', label: 'iCloud', test: /imap\.mail\.me\.com|icloud|mac\.com|me\.com/i,
    appPasswordUrl: 'https://account.apple.com/account/manage',
    hint: 'iCloud needs an app-specific password, not your Apple Account password. Create one at account.apple.com under Sign-In and Security, App-Specific Passwords.',
  },
  {
    id: 'outlook', label: 'Outlook / Microsoft 365', test: /outlook|office365|office\.com|hotmail|live\.com/i,
    appPasswordUrl: null,
    hint: 'Microsoft retired password sign-in for IMAP, so Outlook and Microsoft 365 mailboxes cannot connect here yet; they need OAuth, which is on the way. Todoist, ClickUp and the calendar still sync.',
  },
  {
    id: 'fastmail', label: 'Fastmail', test: /fastmail/i,
    appPasswordUrl: null,
    hint: 'Fastmail needs an app password: Settings, Privacy & Security, Integrations, then New app password.',
  },
  {
    id: 'gmx', label: 'GMX', test: /gmx\./i,
    appPasswordUrl: null,
    hint: 'GMX: turn on IMAP in the webmail settings first (E-Mail, Einstellungen, POP3/IMAP Abruf).',
  },
  {
    id: 'webde', label: 'web.de', test: /web\.de/i,
    appPasswordUrl: null,
    hint: 'web.de: turn on IMAP in the webmail settings first (E-Mail, Einstellungen, POP3/IMAP).',
  },
  {
    id: 'yahoo', label: 'Yahoo', test: /yahoo|ymail/i,
    appPasswordUrl: null,
    hint: 'Yahoo needs an app password: Account Info, Account Security, Generate app password.',
  },
];
/** @type {ImapProvider} */
const IMAP_GENERIC_PROVIDER = { id: 'generic', label: 'IMAP', appPasswordUrl: null, hint: null };

/**
 * @param {string | null | undefined} host
 * @returns {ImapProvider}
 */
function imapProviderOf(host) {
  const h = String(host == null ? '' : host).trim();
  if (!h) return IMAP_GENERIC_PROVIDER;
  for (const p of IMAP_PROVIDERS) {
    const hit = typeof p.test === 'function' ? p.test(h) : p.test.test(h);
    if (hit) return { id: p.id, label: p.label, appPasswordUrl: p.appPasswordUrl, hint: p.hint };
  }
  return IMAP_GENERIC_PROVIDER;
}

const TLS_ERROR_CODES = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
]);

// err -> { reason, message, hint, docUrl }. Reasons: auth, auth-app-password,
// auth-oauth-required, tls, dns, refused, timeout, protocol, unsupported.
// Pure: reads err.message / err.code / err.stage / err.serverText and the
// host, touches nothing else.
/**
 * @param {ImapError | { message?: string, code?: string, stage?: string, serverText?: string } | null | undefined} err
 * @param {string} host
 * @param {{ port?: number } | null} [opts]
 * @returns {ImapProblem}
 */
function classifyImapError(err, host, opts) {
  /** @type {{ message?: string, code?: string, stage?: string, serverText?: string }} */
  const e = err || {};
  const port = (opts && opts.port) || 993;
  const msg = String(e.message || '');
  const code = String(e.code || '');
  const serverText = String(e.serverText || '');
  const provider = imapProviderOf(host);
  /**
   * @param {string} reason
   * @param {string} message
   * @param {string | null} [hint]
   * @param {string | null} [docUrl]
   * @returns {ImapProblem}
   */
  const out = (reason, message, hint, docUrl) => ({ reason, message, hint: hint || null, docUrl: docUrl || null });
  if (/tls unavailable/i.test(msg)) {
    return out('unsupported', 'Starred email needs the desktop app (IMAP). Todoist, ClickUp, Asana and Calendar still sync here.');
  }
  if (provider.id === 'outlook') {
    return out('auth-oauth-required', 'Outlook / Microsoft 365 cannot sign in with a password over IMAP.', provider.hint);
  }
  if (e.stage === 'starttls') {
    return out('protocol', 'The IMAP host does not offer STARTTLS on this port.',
      'Switch the security setting to TLS, or use the port the host offers STARTTLS on. The login was not sent.');
  }
  if (e.stage === 'login' || /^auth$/i.test(msg)) {
    if (/app(lication)?[- ]specific password|app password/i.test(serverText)) {
      const urlInReply = (/https?:\/\/\S+/.exec(serverText) || [null])[0];
      return out('auth-app-password',
        `IMAP login failed: ${provider.label} wants an app password, not your account password.`,
        provider.hint || 'Create an app password in your mail provider\'s security settings and paste it here instead of your normal password.',
        provider.appPasswordUrl || urlInReply);
    }
    if (/AUTHENTICATE|OAuth/i.test(serverText)) {
      return out('auth-oauth-required', 'IMAP login failed: this mailbox wants OAuth sign-in, which this version cannot do.', provider.hint);
    }
    return out('auth', 'IMAP login failed. Check the address and the app password.', provider.hint, provider.appPasswordUrl);
  }
  if (TLS_ERROR_CODES.has(code) || /certificate|self.signed/i.test(msg)) {
    return out('tls', 'The IMAP host presented a certificate this app does not trust.',
      isLoopbackHost(host)
        ? 'A local bridge uses its own certificate. Turn on "Accept a self-signed certificate" (it only ever applies to a host on this machine).'
        : 'A self-signed or expired certificate, or a host name that does not match it. Check the host name; a company or local mail server may need its certificate installed on this machine.');
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return out('dns', 'IMAP host not found.', 'Check the host name for typos.');
  }
  if (code === 'ECONNREFUSED' || /server refused/i.test(msg)) {
    return out('refused', 'IMAP host refused the connection.',
      provider.id === 'proton-bridge' ? provider.hint : `Check that the host accepts IMAP on port ${port}.`);
  }
  if (code === 'ETIMEDOUT' || /timeout/i.test(msg)) {
    return out('timeout', 'IMAP host did not answer in time.', 'Check the network, then the host name.');
  }
  return out('protocol', `IMAP host answered unexpectedly${serverText ? ` (${serverText.slice(0, 80)})` : ''}.`);
}

// Provider presets: one click fills the host and the connection shape for
// the providers people actually use. `imapPresetFields` maps a preset onto
// the settings keys; `imapActivePreset` says which chip is pressed.
/** @type {Array<{ id: string, label: string, host: string, port: number, security: 'tls' | 'starttls', allowSelfSigned: boolean }>} */
const IMAP_PRESETS = [
  { id: 'gmail', label: 'Gmail', host: 'imap.gmail.com', port: 993, security: 'tls', allowSelfSigned: false },
  { id: 'icloud', label: 'iCloud', host: 'imap.mail.me.com', port: 993, security: 'tls', allowSelfSigned: false },
  { id: 'fastmail', label: 'Fastmail', host: 'imap.fastmail.com', port: 993, security: 'tls', allowSelfSigned: false },
  { id: 'proton-bridge', label: 'Proton Bridge', host: '127.0.0.1', port: 1143, security: 'starttls', allowSelfSigned: true },
];
/** @param {typeof IMAP_PRESETS[number]} preset */
function imapPresetFields(preset) {
  return { imapHost: preset.host, imapPort: preset.port, imapSecurity: preset.security, imapAllowSelfSigned: preset.allowSelfSigned };
}
/** @param {PlannerSettings} settings */
function imapActivePreset(settings) {
  const opts = imapTransportOptions(settings);
  const hit = IMAP_PRESETS.find((p) => p.host === opts.host && p.port === opts.port && p.security === opts.security);
  return hit ? hit.id : null;
}

// A host on this machine: the only place a self-signed certificate may be
// accepted. 127.0.0.0/8, ::1 and localhost; nothing that merely starts
// with those (127.0.0.1.example.com is a remote host).
/** @param {string | null | undefined} host */
function isLoopbackHost(host) {
  const h = trimmed(host).toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return !!m && m.slice(1).every((o) => Number(o) <= 255);
}
// An IP literal gets no SNI server name: node rejects a servername that is
// not a host name, and there is no name to verify against anyway.
/** @param {string | null | undefined} host */
function isIpLiteral(host) {
  const h = trimmed(host).replace(/^\[|\]$/g, '');
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');
}

// Transport parameters for the mailbox, read once off the settings. Pure.
// The port is clamped to a valid one (else 993), the security to one of the
// two modes (else implicit TLS), and the self-signed allowance is dropped
// here already unless the host is loopback, so a hand-edited data.json
// cannot widen it to a remote host.
/**
 * @param {PlannerSettings} settings
 * @returns {ImapTransport}
 */
function imapTransportOptions(settings) {
  const s = settings || {};
  const host = trimmed(s.imapHost);
  const portN = Number(s.imapPort);
  const port = Number.isInteger(portN) && portN > 0 && portN < 65536 ? portN : 993;
  const security = s.imapSecurity === 'starttls' ? 'starttls' : 'tls';
  const allowSelfSigned = !!s.imapAllowSelfSigned && isLoopbackHost(host);
  return { host, port, security, allowSelfSigned };
}

// The object handed to tls.connect: a direct connection (host + port) or an
// upgrade of an already-open plain socket (STARTTLS). Pure, so the suite
// can read what the transport would be asked to do. Certificate
// verification is on unless the allowance holds AND the host is loopback;
// the second check is deliberate belt over braces.
/**
 * @param {ImapTransport} opts
 * @param {NetSocket | null} [socket]
 * @returns {TlsConnectionOptions}
 */
function imapTlsOptions(opts, socket) {
  /** @type {TlsConnectionOptions} */
  const o = { rejectUnauthorized: !(opts.allowSelfSigned && isLoopbackHost(opts.host)) };
  if (socket) o.socket = socket; else { o.host = opts.host; o.port = opts.port; }
  if (!isIpLiteral(opts.host)) o.servername = opts.host;
  return o;
}

// The server would not upgrade: the login is never sent in the clear.
/**
 * @param {string | null | undefined} statusLine
 * @returns {ImapError}
 */
function imapStarttlsError(statusLine) {
  return Object.assign(new Error('server does not offer STARTTLS'), { stage: 'starttls', serverText: String(statusLine || '') });
}

// The one place a mailbox socket is opened, for every session. Resolves
// { socket, greeted }: `greeted` says whether the server's greeting line was
// already consumed here (STARTTLS: yes, the plain greeting was read to get
// the upgrade; implicit TLS: no, the session waits for it). `deps.tls` and
// `deps.net` let a test script the transport, or prove no socket was opened
// at all. Rejects 'tls unavailable' where the runtime has no tls module
// (the mobile app).
//
// The two Node modules are asked for only on desktop (imapNodeModules), and
// the check is the first statement of both functions: that is the guard
// shape the community directory's scanner recognises for a plugin that keeps
// isDesktopOnly false. The mobile app rejects here, before either module is
// loaded, and the caller reports the source as unsupported. They are loaded
// when a mailbox is read (a dynamic import), never while the Planner loads;
// injected ones (deps) are used as they are.
//
// STARTTLS: plain connect, read `* OK`, send `A0 STARTTLS`, and ONLY on
// `A0 OK` wrap the socket in TLS. Any other answer (BAD, NO, a PREAUTH
// greeting) rejects before a LOGIN exists; there is no plaintext fallback.
/**
 * @param {ImapTransport} opts
 * @param {SourceDeps | undefined} deps
 * @returns {Promise<[typeof import('node:tls'), typeof import('node:net') | null]>}
 */
function imapNodeModules(opts, deps) {
  if (!Platform.isDesktop) return Promise.reject(new Error('tls unavailable'));
  const tls = deps && deps.tls ? deps.tls : import('tls');
  const net = opts.security !== 'starttls' ? null : deps && deps.net ? deps.net : import('net');
  return Promise.all([tls, net]).catch(() => { throw new Error('tls unavailable'); });
}
/**
 * @param {ImapTransport} opts
 * @param {SourceDeps} [deps]
 * @returns {Promise<{ socket: TLSSocket, greeted: boolean }>}
 */
function imapConnect(opts, deps) {
  if (!Platform.isDesktop) return Promise.reject(new Error('tls unavailable'));
  // Modules at hand (a test's script) connect at once, in this call; Node's own are loaded first.
  if (deps && deps.tls && (opts.security !== 'starttls' || deps.net)) return imapOpen(opts, deps.tls, deps.net);
  return imapNodeModules(opts, deps).then(([tlsMod, netMod]) => imapOpen(opts, tlsMod, netMod));
}
/**
 * @param {ImapTransport} opts
 * @param {typeof import('node:tls')} tlsMod
 * @param {typeof import('node:net') | null | undefined} netMod
 * @returns {Promise<{ socket: TLSSocket, greeted: boolean }>}
 */
function imapOpen(opts, tlsMod, netMod) {
  return new Promise((resolve, reject) => {
    // The one raw TLS call site: a direct connection (no plain socket) or
    // the upgrade of one.
    /** @param {NetSocket | null} plainSocket */
    const secure = (plainSocket) => tlsMod.connect(imapTlsOptions(opts, plainSocket));
    if (opts.security !== 'starttls') {
      /** @type {TLSSocket} */
      let socket;
      try { socket = secure(null); } catch (e) { return reject(e); }
      return resolve({ socket, greeted: false });
    }
    /** @type {NetSocket} */
    let plain;
    try { plain = netMod.connect({ host: opts.host, port: opts.port }); } catch (e) { return reject(e); }
    let buffer = '';
    let phase = 'greeting';
    let settled = false;
    /** @param {Error} err */
    const abort = (err) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try { plain.destroy(); } catch { /* already gone: the teardown is best effort */ }
      reject(err);
    };
    const timer = window.setTimeout(() => abort(new Error('timeout')), 15000);
    /** @param {Error} err */
    const onError = (err) => abort(err);
    /** @param {Buffer} chunk */
    const onData = (chunk) => {
      buffer += chunk.toString('binary');
      const { entries, rest } = imapSplitResponses(buffer);
      buffer = rest;
      for (const entry of entries) {
        if (settled) return;
        if (phase === 'greeting') {
          if (entry.startsWith('* BYE')) return abort(new Error('server refused connection'));
          if (entry.startsWith('* PREAUTH')) return abort(imapStarttlsError(entry));
          if (entry.startsWith('* OK')) { phase = 'starttls'; plain.write('A0 STARTTLS\r\n'); }
          continue;
        }
        if (phase === 'starttls' && entry.startsWith('A0 ')) {
          if (!entry.startsWith('A0 OK')) return abort(imapStarttlsError(entry));
          settled = true;
          window.clearTimeout(timer);
          plain.removeListener('data', onData);
          plain.removeListener('error', onError);
          /** @type {TLSSocket} */
          let socket;
          try { socket = secure(plain); } catch (e) { try { plain.destroy(); } catch { /* already gone: the TLS failure is what we report */ } return reject(e); }
          return resolve({ socket, greeted: true });
        }
      }
    };
    plain.on('data', onData);
    plain.on('error', onError);
  });
}

// A tagged non-OK reply as an Error that keeps what the server said and
// where in the session it said it; the classifier reads both.
/**
 * @param {string} stage
 * @param {string | null | undefined} statusLine
 * @returns {ImapError}
 */
function imapReplyError(stage, statusLine) {
  return Object.assign(new Error(stage === 'login' ? 'auth' : `imap ${stage} failed`), {
    stage, serverText: String(statusLine || ''),
  });
}

// One IMAP session, the only state machine the mailbox ever meets. Connects,
// waits for the greeting, LOGINs, runs `steps` in order, LOGOUTs, resolves
// the shared `ctx`. A step is { stage, cmd(ctx) -> string | null,
// untagged?(entry, ctx) }: `cmd` returning null ends the session early
// (nothing left to ask, for instance no starred mail to fetch). A tagged
// non-OK reply rejects with imapReplyError(stage, line); a `* BYE` greeting
// rejects 'server refused connection'; 20 s of silence rejects 'timeout'.
// The read, the star write and the probe are step lists over this one
// machine, so their greeting / login / error handling cannot drift apart.
/**
 * @param {ImapTransport} opts
 * @param {string} user
 * @param {string} pass
 * @param {ImapStep[]} steps
 * @param {SourceDeps} [deps]
 * @returns {Promise<ImapContext>}
 */
function imapSession(opts, user, pass, steps, deps) {
  return new Promise((resolve, reject) => {
    /** @type {ImapContext} */
    const ctx = {};
    /** @type {TLSSocket | null} */
    let socket = null;
    let buffer = '';
    let stage = 'connect';
    let tagN = 0;
    /** @type {string | null} */
    let pendingTag = null;
    let stepIndex = -1;
    let settled = false;
    /** @param {Error} err */
    const fail = (err) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (socket) { try { socket.destroy(); } catch { /* already gone: the failure we report is the one above */ } }
      reject(err);
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try { socket.end(); } catch { /* already closed: the session succeeded either way */ }
      resolve(ctx);
    };
    const timer = window.setTimeout(() => fail(new Error('timeout')), 20000);
    /** @param {string} cmd */
    const send = (cmd) => {
      tagN += 1;
      pendingTag = `A${tagN}`;
      socket.write(`${pendingTag} ${cmd}\r\n`);
    };
    const login = () => { stage = 'login'; send(`LOGIN ${imapQuote(user)} ${imapQuote(pass)}`); };
    const logout = () => { stage = 'logout'; send('LOGOUT'); };
    const next = () => {
      stepIndex += 1;
      if (stepIndex >= steps.length) return logout();
      const step = steps[stepIndex];
      /** @type {string | null} */
      let cmd;
      try { cmd = step.cmd(ctx); } catch (e) { return fail(e); }
      if (cmd == null) return logout();
      stage = step.stage;
      send(cmd);
    };
    /** @param {string} entry */
    const onEntry = (entry) => {
      if (stage === 'greeting') {
        if (entry.startsWith('* OK') || entry.startsWith('* PREAUTH')) return login();
        if (entry.startsWith('* BYE')) return fail(new Error('server refused connection'));
        return;
      }
      if (pendingTag && entry.startsWith(`${pendingTag} `)) {
        if (!entry.startsWith(`${pendingTag} OK`)) return fail(imapReplyError(stage, entry));
        if (stage === 'logout') return finish();
        return next();
      }
      const step = stepIndex >= 0 ? steps[stepIndex] : null;
      if (step && step.untagged && entry.startsWith('* ')) {
        try { step.untagged(entry, ctx); } catch (e) { fail(e); }
      }
    };
    imapConnect(opts, deps).then(({ socket: sock, greeted }) => {
      if (settled) { try { sock.destroy(); } catch { /* already gone: we timed out before the connect landed */ } return; }
      socket = sock;
      socket.on('data', (/** @type {Buffer} */ chunk) => {
        buffer += chunk.toString('binary');
        const { entries, rest } = imapSplitResponses(buffer);
        buffer = rest;
        for (const entry of entries) { if (settled) break; onEntry(entry); }
      });
      socket.on('error', (/** @type {Error} */ err) => fail(err));
      if (greeted) login(); else stage = 'greeting';
    }, fail);
  });
}

// Raw FETCH entries (header block inlined after the first newline) to the
// normalized item shape, newest first. Pure.
/**
 * @param {string[]} fetched
 * @param {string} host
 * @returns {SourceItem[]}
 */
function imapItemsFromFetch(fetched, host) {
  /** @type {SourceItem[]} */
  const items = [];
  for (const entry of fetched) {
    const um = /UID (\d+)/.exec(entry);
    const uid = um ? um[1] : null;
    if (!uid) continue;
    const headerText = entry.includes('\n') ? entry.slice(entry.indexOf('\n') + 1) : '';
    const unfolded = headerText.replace(/\r?\n[ \t]+/g, ' ');
    /** @param {string} name */
    const header = (name) => {
      const hm = new RegExp(`^${name}:\\s*(.*)$`, 'im').exec(unfolded);
      return hm ? hm[1].trim() : null;
    };
    const subject = decodeRfc2047(header('Subject') || '') || '(no subject)';
    const from = decodeRfc2047(header('From') || '');
    const date = header('Date');
    const messageId = (header('Message-ID') || '').replace(/^<|>$/g, '');
    const dateLine = date ? (() => { const d = new Date(date); return isNaN(d) ? null : localDayStr(d); })() : null;
    let url = null;
    if (/gmail|googlemail/i.test(host) && messageId) {
      url = `https://mail.google.com/mail/u/0/#search/rfc822msgid:${encodeURIComponent(messageId)}`;
    }
    items.push({
      source: 'email',
      id: String(uid),
      title: subject,
      description: [from && `From: ${from}`, dateLine && `Received: ${dateLine}`].filter(Boolean).join('\n'),
      due: null,
      priority: 4,
      url,
      tags: [],
      status: null,
      recurring: false,
      dueString: null,
      // The one identifier a mailbox rebuild cannot change (RFC 5322 3.6.4:
      // globally unique, set by the sending host, never rewritten). The UID
      // is the identity; this is what re-finds the mail when the UID is
      // renumbered out from under the vault.
      messageId: messageId || null,
    });
  }
  items.reverse(); // newest first
  return items;
}

// The read script: EXAMINE (read-only), UID SEARCH FLAGGED, one UID FETCH
// of header fields only. Returns normalized task items.
// `report` (optional) is filled with what the session learned about the set
// as a whole, beside the items it returns: `flagged` is how many UIDs the
// SEARCH found, which is not the same as how many the FETCH read.
/**
 * @param {ImapTransport} opts
 * @param {string} user
 * @param {string} pass
 * @param {number} maxItems
 * @param {SourceDeps} [deps]
 * @param {{ flagged?: number, uidValidity?: string | null }} [report]
 */
function imapFetchStarredRaw(opts, user, pass, maxItems, deps, report) {
  /** @type {ImapStep[]} */
  const steps = [
    {
      stage: 'examine', cmd: () => 'EXAMINE INBOX',
      // Every UID below belongs to this generation of the mailbox and to no
      // other. Recorded here, checked again by the probe.
      untagged: (entry, ctx) => { const v = imapUidValidityOf(entry); if (v) ctx.uidValidity = v; },
    },
    {
      stage: 'search', cmd: () => 'UID SEARCH FLAGGED',
      untagged: (entry, ctx) => {
        if (entry.startsWith('* SEARCH')) ctx.uids = entry.slice(8).trim().split(/\s+/).filter((x) => /^\d+$/.test(x));
      },
    },
    {
      stage: 'fetch',
      cmd: (ctx) => {
        const uids = ctx.uids || [];
        if (!uids.length) return null;
        return `UID FETCH ${uids.slice(-maxItems).join(',')} (BODY.PEEK[HEADER.FIELDS (SUBJECT FROM DATE MESSAGE-ID)])`;
      },
      untagged: (entry, ctx) => {
        if (/^\* \d+ FETCH/.test(entry)) (ctx.fetched = ctx.fetched || []).push(Buffer.from(entry, 'binary').toString('utf8'));
      },
    },
  ];
  return imapSession(opts, user, pass, steps, deps).then((ctx) => {
    if (report) {
      report.flagged = (ctx.uids || []).length;
      report.uidValidity = ctx.uidValidity || null;
    }
    return imapItemsFromFetch(ctx.fetched || [], opts.host);
  });
}

// Classifier reason -> connector reason (the contract the UI renders).
/** @param {string} reason */
function imapReasonToConnector(reason) {
  if (reason === 'no-token') return 'no-token';
  if (reason === 'unsupported') return 'unsupported';
  if (/^auth/.test(reason)) return 'misconfigured';
  return 'unreachable';
}

// What can be said before any socket opens. Pure. Returns null when a
// session is worth trying, else { reason, message, hint, docUrl } in the
// classifier's shape: missing fields, or a host that can never accept a
// password (the failure is known, and a 20 s timeout teaches nothing).
/**
 * @param {ImapTransport} opts
 * @param {string} user
 * @param {string} pass
 * @returns {ImapProblem | null}
 */
function imapPreflight(opts, user, pass) {
  if (!opts.host || !user || !pass) {
    return { reason: 'no-token', message: 'Starred email is not connected (host, address or app password missing).', hint: null, docUrl: null };
  }
  if (imapProviderOf(opts.host).id === 'outlook') {
    return classifyImapError({ message: 'auth', stage: 'login' }, opts.host, opts);
  }
  return null;
}

// The FETCH takes the newest `EMAIL_MAX_ITEMS` of the flagged set. A mailbox
// with more starred mail than that loses its OLDEST stars from the open set,
// which is precisely the mail most likely to look finished.
const EMAIL_MAX_ITEMS = 50;

/**
 * @param {PlannerSettings} settings
 * @param {SourceDeps} [deps]
 */
async function emailFetchStarred(settings, deps) {
  const opts = imapTransportOptions(settings);
  const user = trimmed(settings.imapUser);
  const pass = trimmed(settings.imapPassword);
  const early = imapPreflight(opts, user, pass);
  if (early) return degraded('email', imapReasonToConnector(early.reason), early.message, early.hint, early.docUrl);
  try {
    /** @type {{ flagged?: number, uidValidity?: string | null }} */
    const report = {};
    const items = await imapFetchStarredRaw(opts, user, pass, EMAIL_MAX_ITEMS, deps, report);
    const flagged = Number(report.flagged) || 0;
    const out = flagged > EMAIL_MAX_ITEMS
      ? okResult('email', items, `sync incomplete, ${flagged} starred mails but only the newest ${EMAIL_MAX_ITEMS} were read, so nothing was marked done.`, false)
      : okResult('email', items);
    // The generation these UIDs belong to, carried to the shadow the way
    // ClickUp carries its scope: it is the question this answer answered.
    if (report.uidValidity) out.uidValidity = report.uidValidity;
    return out;
  } catch (e) {
    const c = classifyImapError(e, opts.host, opts);
    return degraded('email', imapReasonToConnector(c.reason), c.message, c.hint, c.docUrl);
  }
}

// The probe behind the settings tab's Test connection: LOGIN, then LOGOUT.
// It proves the host, the port, the certificate and the credentials, and it
// never reads a mailbox (no EXAMINE, no SEARCH, no SELECT). Same preflight
// and same classifier as the sync, so the two can never disagree.
/**
 * @param {PlannerSettings} settings
 * @param {SourceDeps} [deps]
 */
async function imapProbe(settings, deps) {
  const opts = imapTransportOptions(settings);
  const user = trimmed(settings.imapUser);
  const pass = trimmed(settings.imapPassword);
  /**
   * @param {boolean} ok
   * @param {{ reason?: string | null, message: string, hint?: string | null, docUrl?: string | null }} c
   */
  const out = (ok, c) => ({ ok, reason: c.reason || null, message: c.message, hint: c.hint || null, docUrl: c.docUrl || null });
  const early = imapPreflight(opts, user, pass);
  if (early) return out(false, early);
  try {
    await imapSession(opts, user, pass, [], deps);
    return out(true, { message: `Connected as ${user}.` });
  } catch (e) {
    return out(false, classifyImapError(e, opts.host, opts));
  }
}

// The star-write script. Set or clear \Flagged on one message: the ONLY
// write the mailbox ever sees, armed by completeOnSource. SELECT (not
// EXAMINE) + exactly one UID STORE.
/**
 * @param {ImapTransport} opts
 * @param {string} user
 * @param {string} pass
 * @param {string} uid
 * @param {boolean} starred
 * @param {SourceDeps} [deps]
 * @returns {Promise<void>}
 */
function imapSetStarredRaw(opts, user, pass, uid, starred, deps) {
  // The uid is checked before anything else happens: a refused one never
  // opens a socket, and the rejection reaches the caller's notice.
  /** @type {string} */
  let safeUid;
  try { safeUid = imapUidOrThrow(uid); } catch (e) { return Promise.reject(e); }
  /** @type {ImapStep[]} */
  const steps = [
    { stage: 'select', cmd: () => 'SELECT INBOX' },
    { stage: 'store', cmd: () => `UID STORE ${safeUid} ${starred ? '+' : '-'}FLAGS (\\Flagged)` },
  ];
  return imapSession(opts, user, pass, steps, deps).then(() => undefined);
}

/* ---- UIDVALIDITY: is this UID still worth asking about? (0.15.1) --------
 * RFC 3501 2.3.1.1: a mailbox carries a generation number, and "if unique
 * identifiers from an earlier session fail to persist, the UIDVALIDITY value
 * MUST be greater". A Dovecot rebuild, an Exchange or iCloud migration, a
 * mailbox restored from backup: after one of those every UID the vault holds
 * points at nothing, and the probe's own signal for "no such message" (an
 * empty FETCH, 6.4.8) fires for every starred-email note at once.
 *
 * Absence of the message and absence of the whole numbering are not the same
 * fact, and only the first one may trash a note. So the fetch records the
 * generation, the probe reads it again, and a mismatch resolves to null,
 * which absenceVerdict maps to the harmless completion path. Gmail keeps
 * UIDVALIDITY stable in practice; nothing in the protocol promises it.
 */
/** @param {string | null | undefined} entry */
function imapUidValidityOf(entry) {
  const m = /^\* OK \[UIDVALIDITY (\d+)\]/i.exec(String(entry == null ? '' : entry));
  return m ? m[1] : null;
}
// Pure. 'same' -> the UID means what it meant, the probe's answer stands.
// 'rebuilt' -> every stored UID is meaningless, the probe knows nothing.
// 'unknown' -> no baseline on one side (a note stamped before 0.15.1, or a
// server that sent no code): behave exactly as the release before this one.
/**
 * @param {string | null | undefined} stored
 * @param {string | null | undefined} live
 */
function uidValidityVerdict(stored, live) {
  if (stored == null || stored === '' || live == null || live === '') return 'unknown';
  return String(stored) === String(live) ? 'same' : 'rebuilt';
}

// Is this UID still in the mailbox? EXAMINE, not SELECT: the probe is
// strictly read-only and adds no write surface to the one UID STORE the
// star toggle already owns. An absent UID makes the server answer the FETCH
// with no untagged FETCH line at all, which is the signal.
//
// "Deleted" for IMAP means the message is no longer in INBOX: expunged, or
// moved to another folder, which is the same thing for a planner whose whole
// question is INBOX. A message still in INBOX but unstarred is completed,
// not deleted, and reconcile owns that case as before.
// `wantUidValidity` is the generation the note's UID was fetched under. A
// mailbox answering with a different one has renumbered, and the answer to
// "is UID 42 there" is then meaningless rather than negative: null, never
// true (Flint, 2026-09-17, finding 3).
/**
 * @param {ImapTransport} opts
 * @param {string} user
 * @param {string} pass
 * @param {string} uid
 * @param {SourceDeps | undefined} deps
 * @param {string | null | undefined} wantUidValidity
 * @returns {Promise<boolean | null>}
 */
function imapProbeGoneRaw(opts, user, pass, uid, deps, wantUidValidity) {
  /** @type {string} */
  let safeUid;
  try { safeUid = imapUidOrThrow(uid); } catch (e) { return Promise.reject(e); }
  let seen = false;
  /** @type {string | null} */
  let live = null;
  /** @type {ImapStep[]} */
  const steps = [
    {
      stage: 'select', cmd: () => 'EXAMINE INBOX',
      untagged: (entry) => { const v = imapUidValidityOf(entry); if (v) live = v; },
    },
    {
      stage: 'fetch',
      cmd: () => `UID FETCH ${safeUid} (UID)`,
      untagged: (entry) => { if (/\bFETCH\b/i.test(entry)) seen = true; },
    },
  ];
  return imapSession(opts, user, pass, steps, deps).then(() => {
    if (uidValidityVerdict(wantUidValidity, live) === 'rebuilt') return null;
    return !seen;
  });
}

// `deps.shadow` is the item's shadow, handed down by probeGoneIds: it carries
// the generation this UID was fetched under. Absent (an older note, another
// caller) the probe behaves as it did before 0.15.1.
/**
 * @param {PlannerSettings} settings
 * @param {SourceItemRef} item
 * @param {SourceDeps} [deps]
 */
async function emailProbeGone(settings, item, deps) {
  const s = settings || {};
  if (!CONNECTORS.email.configured(s)) return null;
  const want = deps && deps.shadow ? deps.shadow.uidvalidity : null;
  try {
    return await imapProbeGoneRaw(imapTransportOptions(s), trimmed(s.imapUser), trimmed(s.imapPassword), item.id, deps, want);
  } catch { return null; }
}

export {
  imapSplitResponses, imapQuote, imapUidOrThrow, IMAP_PROVIDERS, imapProviderOf, classifyImapError, IMAP_PRESETS,
  imapPresetFields, imapActivePreset, isLoopbackHost, isIpLiteral, imapTransportOptions, imapTlsOptions,
  imapStarttlsError, imapConnect, imapReplyError, imapSession, imapItemsFromFetch, imapFetchStarredRaw,
  imapReasonToConnector, imapPreflight, EMAIL_MAX_ITEMS, emailFetchStarred, imapProbe, imapSetStarredRaw,
  imapUidValidityOf, uidValidityVerdict, imapProbeGoneRaw, emailProbeGone,
};
