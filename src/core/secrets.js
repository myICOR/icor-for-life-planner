/* ICOR Planner: Secret vault: where the credentials live, and the env file backend. */
import { DEFAULT_ENV_FILE_PATH, LEGACY_ENV_FILE_PATH } from '../constants.js';
import { trimmed } from '../sources/registry.js';
import { DEFAULT_SETTINGS } from './structure.js';
import { normalizeCalendarFeed, calendarFeeds, migrateCalendarSettings } from '../sources/ics.js';

/** @typedef {import('./structure.js').PlannerSettings} PlannerSettings */
/** @typedef {import('./structure.js').CalendarFeed} CalendarFeed */
/**
 * @typedef {Partial<PlannerSettings> & { icsUrl?: string, habitsFolder?: string }} StoredSettings The settings as data.json
 *   holds them: any of the fields, and the keys of releases before (icsUrl before 0.8.0, habitsFolder before 0.10.0).
 */
/**
 * @typedef {object} SecretHolder A store of secrets by id: Obsidian's keychain (app.secretStorage), the env file
 *   (EnvFileStore) or data.json seen the same way (dataJsonStore).
 * @property {(id: string) => string | null} getSecret
 * @property {(id: string, value: string) => void | boolean | Promise<boolean>} setSecret the env file answers with its
 *   write's own promise (true landed, false failed)
 * @property {() => string[]} listSecrets
 * @property {() => Promise<void>} [settle] once every queued write is on disk (the env file)
 * @property {string} [error] the last read or write failure (the env file)
 */

// The path data.json names, adopted: the old default reads as the new one,
// because nobody chose it; it was simply what every earlier release wrote.
/** @param {unknown} v */
function adoptEnvFilePath(v) {
  const p = normalizeEnvFilePath(v).path;
  return !p || p === LEGACY_ENV_FILE_PATH ? DEFAULT_ENV_FILE_PATH : p;
}

// The older file the default path falls back to, or '' for a path the
// member chose (that one is read as typed, with no fallback).
/** @param {string | null | undefined} path */
function legacyEnvFileFor(path) {
  return trimmed(path) === DEFAULT_ENV_FILE_PATH ? LEGACY_ENV_FILE_PATH : '';
}

/* ========================================================================== *
 * Secret vault (0.9.0) - where the credentials live.
 *
 * API facts, verified against obsidian.d.ts (obsidian-api, master, fetched
 * 2026-09-06), not recalled from memory:
 *   - `app.secretStorage: SecretStorage`, tagged @since 1.11.4. The class
 *     extends Events and declares exactly three methods, all SYNCHRONOUS:
 *       setSecret(id: string, secret: string): void   (throws on a bad id)
 *       getSecret(id: string): string | null
 *       listSecrets(): string[]
 *     There is NO delete method in the typings. An entry is cleared by
 *     writing the empty string; this layer treats '' and null alike.
 *   - The id rule, from the setSecret doc: "Lowercase alphanumeric ID with
 *     optional dashes". A colon is not allowed, so keys are prefixed with
 *     `icor-for-life-planner-` (dash), never `icor-for-life-planner:`.
 *   - The namespace is GLOBAL, not per plugin: listSecrets() returns every
 *     id in the store, and the SettingSecretControl added in 1.13.2 persists
 *     a key reference any plugin could name. Hence the prefix on every key,
 *     and `secretKey` sanitising whatever it is handed into that alphabet.
 *   - Where the data goes, per Obsidian's docs: "stored in local storage,
 *     keyed to the specific vault". Outside the vault folder and outside
 *     data.json, desktop and mobile alike, so it is never synced or
 *     committed with the notes. It is not a system keyring and the plugin
 *     never calls it one. Nor does it depend on the backing: it feature-detects
 *     the two methods it uses and falls back to data.json, so minAppVersion
 *     stays where it was.
 *   - `SecretComponent` (a masked input bound to the store) is 1.11.1+ and
 *     is not used here: the settings tab keeps its own password inputs so
 *     the same rows work in both modes.
 *
 * The shape. `SecretVault` wraps the store (mode 'store') or nothing
 * (mode 'data-json'). The settings object on disk carries a secret ONLY in
 * data-json mode. In store mode `migrateSecrets` moves each one out on
 * load, blanks its field, and every consumer that needs a credential
 * receives `withSecrets(settings)`: a shallow copy with the fields and the
 * feed addresses filled back in. The connectors, the fetchers and
 * `sourceConfigured` stay pure and keep reading plain fields; they are
 * simply never handed the raw settings any more (gated by the test suite).
 * ========================================================================== */

const SECRET_KEY_PREFIX = 'icor-for-life-planner-';
// Settings field -> key suffix. The four Outlook fields are one sign-in: the
// refresh token (the credential), the access token with its expiry (a
// short-lived cache, refreshed from the first), and the account name shown
// in settings. Signing out clears all four.
const SECRET_FIELDS = {
  todoistToken: 'todoist-token',
  clickupToken: 'clickup-token',
  asanaToken: 'asana-token',
  imapPassword: 'imap-password',
  outlookRefreshToken: 'outlook-refresh-token',
  outlookAccessToken: 'outlook-access-token',
  outlookExpiresAt: 'outlook-expires-at',
  outlookAccount: 'outlook-account',
};
/** @typedef {keyof typeof SECRET_FIELDS} SecretField A settings field that holds a secret. */
const SECRET_FIELD_NAMES = /** @type {SecretField[]} */ (Object.keys(SECRET_FIELDS));

// A store id in the alphabet the API accepts: lowercase, digits, dashes.
/** @param {string | number | null | undefined} suffix */
function secretKey(suffix) {
  const slug = String(suffix == null ? '' : suffix).toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return SECRET_KEY_PREFIX + (slug || 'unnamed');
}
/** @param {SecretField} field */
function fieldSecretKey(field) {
  if (!SECRET_FIELDS[field]) throw new Error(`not a secret field: ${field}`);
  return secretKey(SECRET_FIELDS[field]);
}
/** @param {string} feedId */
function calendarSecretKey(feedId) { return secretKey(`calendar-${feedId}`); }

// Feature detection: the two methods this layer calls, and nothing else.
/** @param {{ getSecret?: unknown, setSecret?: unknown } | null | undefined} storage */
function secretStorageUsable(storage) {
  return !!(storage && typeof storage.getSecret === 'function' && typeof storage.setSecret === 'function');
}

class SecretVault {
  // `storage` is Obsidian's store (feature-detected). `env` is an
  // EnvFileStore (0.12.0); when it is given it IS the backend and the store
  // is ignored, because the selected backend is the only one read. There is
  // no fallback from one to the other: a fallback hides a misconfiguration.
  /** @param {SecretHolder | null | undefined} storage @param {EnvFileStore | null} [env] */
  constructor(storage, env) {
    /** @type {EnvFileStore | null} */
    this.env = secretStorageUsable(env) ? /** @type {EnvFileStore} */ (env) : null;
    /** @type {SecretHolder | null} */
    this.storage = !this.env && secretStorageUsable(storage) ? /** @type {SecretHolder} */ (storage) : null;
  }
  get mode() { return this.env ? 'env-file' : (this.storage ? 'store' : 'data-json'); }
  // The settings value this vault answers to, or 'data-json' when neither
  // backend is there (an older Obsidian with the default setting).
  get backend() { return this.env ? 'env-file' : (this.storage ? 'secret-storage' : 'data-json'); }
  available() { return !!(this.env || this.storage); }
  /** @returns {SecretHolder | null} */
  target() { return this.env || this.storage; }
  // true when a write is on disk by the time set() returns (the store, or
  // nothing). The env file writes through a queue, so there it is false and
  // only put() can say that the value is held.
  get immediate() { return !this.env; }
  // '' when absent, unreadable, or cleared; never null, never a throw.
  /** @param {string} key @returns {string} */
  get(key) {
    const t = this.target();
    if (!t) return '';
    try { return trimmed(t.getSecret(key)); } catch { return ''; }
  }
  // true when the backend holds the value now, on disk. false means the
  // caller must keep the value where it was: a blank is written to
  // data.json only after the backend accepted the secret. The env file
  // cannot answer that synchronously, so for a value it returns false and
  // writes nothing (the caller keeps it; put() moves it once the write has
  // landed). A clear still queues there: no caller blanks anything on its
  // answer, and a clear that fails leaves an old line, never a lost key.
  /** @param {string} key @param {unknown} value @returns {boolean} */
  set(key, value) {
    const t = this.target();
    if (!t) return false;
    const v = trimmed(value);
    if (!v) return this.delete(key);
    if (!this.immediate) return false;
    try { void t.setSecret(key, v); return true; } catch { return false; }
  }
  // The same, awaited: resolves true only once the backend holds the value
  // (for the env file, once its own write reached disk without an error).
  // Never rejects.
  /** @param {string} key @param {unknown} value @returns {Promise<boolean>} */
  async put(key, value) {
    const t = this.target();
    if (!t) return false;
    const v = trimmed(value);
    if (!v && this.immediate) return this.delete(key);
    if (this.immediate) return this.set(key, v);
    try { return (await t.setSecret(key, v)) === true; } catch { return false; }
  }
  /** @param {string} key @returns {boolean} */
  delete(key) {
    const t = this.target();
    if (!t) return false;
    if (this.get(key) === '') return true;
    try { void t.setSecret(key, ''); return true; } catch { return false; }
  }
  // Resolves once every write the env file has queued is on disk. A store
  // write is synchronous, so there the promise is already settled.
  /** @returns {Promise<void>} */
  settle() { return this.env && typeof this.env.settle === 'function' ? this.env.settle() : Promise.resolve(); }
}

// The address of one feed: the entry's own url when it has one (data-json
// mode, or a feed already resolved by withSecrets), else the store's.
// Every reader of a feed address goes through here.
/** @param {{ id?: string, url?: string } | null | undefined} feed @param {SecretVault | null} [vault] @returns {string} */
function feedUrl(feed, vault) {
  const v = trimmed(feed && feed.url);
  if (v || !vault || !vault.available() || !feed || !feed.id) return v;
  return vault.get(calendarSecretKey(feed.id));
}
/** @param {{ id?: string, url?: string }} feed @param {unknown} value @param {SecretVault | null | undefined} vault */
function setFeedUrl(feed, value, vault) {
  const v = trimmed(value);
  if (feed && feed.id && vault && vault.available() && vault.set(calendarSecretKey(feed.id), v)) {
    feed.url = '';
    return true;
  }
  feed.url = v;
  return false;
}
/** @param {{ id?: string } | null | undefined} feed @param {SecretVault | null | undefined} vault */
function forgetFeedSecret(feed, vault) {
  if (feed && feed.id && vault) vault.delete(calendarSecretKey(feed.id));
}

// One secret-typed settings field, read and written through the layer.
/** @param {StoredSettings | null | undefined} settings @param {SecretVault | null | undefined} vault @param {SecretField} field */
function readSecret(settings, vault, field) {
  const v = trimmed(settings && settings[field]);
  if (v || !vault || !vault.available()) return v;
  return vault.get(fieldSecretKey(field));
}
// Returns true when the value lives in the store now (the field is blank).
// In env-file mode a value stays in the field (set() answers false there)
// until persistSettings moves it through migrateSecretsSettled; the caller
// that needs the move now asks for a save.
/** @param {StoredSettings} settings @param {SecretVault | null | undefined} vault @param {SecretField} field @param {unknown} value */
function writeSecret(settings, vault, field, value) {
  const v = trimmed(value);
  if (vault && vault.available() && vault.set(fieldSecretKey(field), v)) {
    settings[field] = '';
    if (v) settings.secretsInStore = true;
    return true;
  }
  settings[field] = v;
  return false;
}

// Move every secret the settings object still carries into the store, IN
// PLACE (the settings tab holds references into `calendars`, so entries are
// blanked, never replaced). The stale `icsUrl` of releases before 0.8.0 is
// dropped in both modes: the calendar migration has already turned it into
// the first feed, and a second copy of a credential is one more to leak.
// Returns { changed, moved }. Idempotent: a second call moves nothing.
/** @param {StoredSettings | null | undefined} settings @param {SecretVault | null | undefined} vault @returns {{ changed: boolean, moved: string[] }} */
function migrateSecrets(settings, vault) {
  /** @type {StoredSettings} */
  const s = settings || {};
  /** @type {string[]} */
  const moved = [];
  let changed = false;
  if (Object.prototype.hasOwnProperty.call(s, 'icsUrl')) { delete s.icsUrl; changed = true; }
  if (!vault || !vault.available()) return { changed, moved };
  for (const field of SECRET_FIELD_NAMES) {
    const v = trimmed(s[field]);
    if (!v) continue;
    if (!vault.set(fieldSecretKey(field), v)) continue;
    s[field] = '';
    moved.push(field);
    changed = true;
  }
  if (Array.isArray(s.calendars)) {
    s.calendars.forEach((f, i) => {
      if (!f || typeof f !== 'object') return;
      const v = trimmed(f.url);
      if (!v) return;
      if (!f.id) f.id = normalizeCalendarFeed(f, i).id; // the key needs a stable id
      if (!vault.set(calendarSecretKey(f.id), v)) return;
      f.url = '';
      moved.push(`calendar:${f.id}`);
      changed = true;
    });
  }
  if (moved.length && s.secretsInStore !== true) { s.secretsInStore = true; changed = true; }
  return { changed, moved };
}

// Whether the settings object still carries a secret in any field or feed.
/** @param {StoredSettings | null | undefined} settings */
function settingsHoldSecrets(settings) {
  /** @type {StoredSettings} */
  const s = settings || {};
  if (SECRET_FIELD_NAMES.some((field) => trimmed(s[field]))) return true;
  // Through the accessor: with no vault given it answers the entry's own address.
  return Array.isArray(s.calendars) && s.calendars.some((f) => f && typeof f === 'object' && !!feedUrl(f));
}

// migrateSecrets, then for a backend that cannot confirm a write
// synchronously (the env file) every value still in the settings goes
// through put(), and its field is blanked only once that write is on disk.
// A value whose write failed stays where it was, so a save that follows
// writes it back to data.json rather than nowhere. Same result shape.
/** @param {StoredSettings | null | undefined} settings @param {SecretVault | null | undefined} vault */
async function migrateSecretsSettled(settings, vault) {
  const r = migrateSecrets(settings, vault);
  if (!vault || !vault.available() || vault.immediate) return r;
  /** @type {StoredSettings} */
  const s = settings || {};
  /** @type {Array<{ obj: Record<string, unknown>, prop: string, name: string, key: string, value: string }>} */
  const slots = [];
  for (const field of SECRET_FIELD_NAMES) {
    const v = trimmed(s[field]);
    if (v) slots.push({ obj: /** @type {Record<string, unknown>} */ (s), prop: field, name: field, key: fieldSecretKey(field), value: v });
  }
  if (Array.isArray(s.calendars)) {
    s.calendars.forEach((f, i) => {
      if (!f || typeof f !== 'object') return;
      const v = trimmed(f.url);
      if (!v) return;
      if (!f.id) f.id = normalizeCalendarFeed(f, i).id;
      slots.push({ obj: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (f)), prop: 'url', name: `calendar:${f.id}`, key: calendarSecretKey(f.id), value: v });
    });
  }
  // Every write queued first, then each awaited in order: the queue lands
  // them in that order, and each slot answers for its own write only.
  const writes = slots.map((slot) => vault.put(slot.key, slot.value));
  for (let i = 0; i < slots.length; i++) {
    if (!(await writes[i])) continue;
    slots[i].obj[slots[i].prop] = '';
    r.moved.push(slots[i].name);
    r.changed = true;
  }
  if (r.moved.length && s.secretsInStore !== true) { s.secretsInStore = true; r.changed = true; }
  return r;
}

// The settings with every secret filled back in: a shallow copy, so the
// `_shadow` map inside is the live one. In data-json mode the copy is the
// settings as they are. Only ever handed to readers; never saved.
/**
 * @template {StoredSettings} S
 * @param {S | null | undefined} settings @param {SecretVault | null | undefined} vault
 * @returns {S}
 */
function withSecrets(settings, vault) {
  const s = /** @type {S} */ (Object.assign({}, settings || {}));
  // Hidden links back to what the copy was made from, for the one writer
  // that runs inside a connector (a rotated Outlook refresh token,
  // saveOutlookTokens): a write must land in the store, or in the settings
  // that will be saved, never on this throwaway copy. Non-enumerable, so
  // neither JSON nor a further copy carries them.
  Object.defineProperty(s, '_live', { value: settings || null, enumerable: false });
  Object.defineProperty(s, '_vault', { value: vault || null, enumerable: false });
  if (!vault || !vault.available()) return s;
  for (const field of SECRET_FIELD_NAMES) {
    if (trimmed(s[field])) continue;
    const v = vault.get(fieldSecretKey(field));
    if (v) s[field] = v;
  }
  s.calendars = calendarFeeds(s).map((f) => Object.assign({}, f, { url: feedUrl(f, vault) }));
  return s;
}

// What the plugin does with the bytes loadData returned, in order: the
// calendar migration (icsUrl -> calendars[0]) on the raw object BEFORE the
// defaults are laid under it, so the default `calendars: []` never masks
// the old single-URL shape; then the secret migration; then the defaults.
// `changed` says whether data.json must be written back once.
// 0.10.0: the habits moved into the planner folder and the old setting,
// the My Life folder the planner used to read, became the import folder.
// The value is carried over once and the old key dropped; a data.json that
// already has the new key keeps it. Same object back when there is nothing
// to do, so `changed` stays honest.
/** @param {StoredSettings | null | undefined} raw @returns {StoredSettings} */
function migrateHabitSettings(raw) {
  /** @type {StoredSettings} */
  const s = raw && typeof raw === 'object' ? raw : {};
  if (!Object.prototype.hasOwnProperty.call(s, 'habitsFolder')) return s;
  const out = Object.assign({}, s);
  if (out.habitsImportFolder == null && typeof out.habitsFolder === 'string') out.habitsImportFolder = out.habitsFolder;
  delete out.habitsFolder;
  return out;
}

// 1.8.0 (R3-44): "Push edits to source" is off for a new install. Up to
// 1.7.0 it was on by default, so a saved data.json without the key (one
// written before the switch existed) meant on, and stays on. A saved value
// is always kept as it is. Pure.
/** @param {StoredSettings | null | undefined} raw @returns {{ pushEdits?: boolean }} */
function pushEditsKept(raw) {
  /** @type {StoredSettings} */
  const r = raw && typeof raw === 'object' ? raw : {};
  if (Object.prototype.hasOwnProperty.call(r, 'pushEdits')) return { pushEdits: r.pushEdits };
  return Object.keys(r).length ? { pushEdits: true } : {};
}

/** @param {unknown} loaded @param {SecretVault | null | undefined} vault */
function adoptSettings(loaded, vault) {
  const raw = /** @type {StoredSettings} */ (loaded && typeof loaded === 'object' ? loaded : {});
  const migrated = migrateHabitSettings(migrateCalendarSettings(raw));
  const secrets = migrateSecrets(migrated, vault);
  // A backend that takes a value only through put() (the env file) leaves
  // it in place here; the write-back that follows moves it settled.
  const pending = !!(vault && vault.available() && !vault.immediate && settingsHoldSecrets(migrated));
  /** @type {import('./structure.js').PlannerSettings} */
  const settings = Object.assign({}, DEFAULT_SETTINGS, migrated, pushEditsKept(raw));
  return { settings, changed: migrated !== raw || secrets.changed || pending, moved: secrets.moved, pending };
}

// The settings tab's one line on where the secrets are. The store is named
// the way Obsidian names it, "Obsidian's keychain", and the member is
// pointed at the section by its path (Settings, General, Keychain). It is
// never called the operating system's own store, because it is not one: an
// encrypted blob per vault on desktop, a per-device native store on mobile,
// in both cases outside the vault and outside data.json.
/** @param {string} mode @param {boolean | undefined} secretsInStore @param {string | null | undefined} envPath */
function secretsNoteText(mode, secretsInStore, envPath) {
  if (mode === 'env-file') return `Secrets are stored in the env file at ${trimmed(envPath) || DEFAULT_ENV_FILE_PATH} (inside the vault, one KEY=value line each; a folder whose name starts with a dot is hidden from Obsidian's file list). Only that file is read while it is selected; Obsidian's keychain is not consulted.`;
  if (mode === 'store') return 'Secrets are stored in Obsidian\'s keychain (Settings, General, Keychain): outside the vault and outside data.json, so they are never synced or committed with your notes.';
  const base = 'Secrets are stored in this plugin\'s data.json (Obsidian 1.11.4 or newer keeps them in Obsidian\'s keychain, outside the vault; on this Obsidian, choose the env file above to move them out of data.json).';
  if (secretsInStore) {
    return `${base} A newer Obsidian moved this vault's secrets into its keychain; this version cannot read them, so paste them again here or update Obsidian.`;
  }
  return base;
}

/* ---- the env file backend (0.12.0) ---------------------------------------
 * KEY=value lines in one file inside the vault, read and written through
 * the vault adapter (desktop and mobile alike; a dotfile is fine, the
 * adapter does not care what the file explorer hides). The parser: blank
 * lines and `#` comments skipped, an `export ` prefix tolerated, the key
 * [A-Za-z_][A-Za-z0-9_]*, the value everything after the first `=` with
 * the surrounding whitespace and one pair of matching quotes dropped, no
 * interpolation, and the FIRST occurrence of a key wins (which is also the
 * line the writer edits, so reader and writer agree). The writer changes
 * exactly one line, or appends one; every other byte of the file comes back
 * as it went in, CRLF included. A value is never logged, never put in a
 * Notice, never part of an error sentence.
 */
const SECRETS_BACKENDS = ['secret-storage', 'env-file'];
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ENV_LINE_RE = /^(\s*)(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;
/** @type {Record<string, string>} */
const BACKEND_LABELS = { 'secret-storage': 'Obsidian\'s keychain', 'env-file': 'the env file', 'data-json': 'this plugin\'s data.json' };

/** @param {unknown} v @returns {'env-file' | 'secret-storage'} */
function normalizeSecretsBackend(v) { return v === 'env-file' ? 'env-file' : 'secret-storage'; }
/** @param {string} backend */
function secretsBackendLabel(backend) { return BACKEND_LABELS[backend] || BACKEND_LABELS['data-json']; }

// A vault-relative file path: forward slashes, no leading slash, no `..`.
/** @param {unknown} v @returns {{ ok: boolean, path: string, error: string }} */
function normalizeEnvFilePath(v) {
  const raw = trimmed(v).replace(/\\/g, '/');
  if (!raw) return { ok: false, path: '', error: `Enter a path inside the vault, for example ${DEFAULT_ENV_FILE_PATH}.` };
  if (/^([a-zA-Z]:)?\//.test(raw) || raw.startsWith('~')) return { ok: false, path: '', error: 'The path is relative to the vault root, not an absolute path.' };
  const parts = raw.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..')) return { ok: false, path: '', error: 'The path must stay inside the vault (no "..").' };
  if (!parts.length) return { ok: false, path: '', error: 'Enter a file name, not a folder.' };
  return { ok: true, path: parts.join('/'), error: '' };
}

// The env key for a store id: the suffix after the plugin prefix in upper
// snake case (todoist-token becomes TODOIST_TOKEN). A calendar feed's
// address keeps a PLANNER_ prefix, because the feed id is the member's own.
/** @param {string | null | undefined} secretId */
function envKeyFor(secretId) {
  const id = String(secretId == null ? '' : secretId);
  const suffix = id.startsWith(SECRET_KEY_PREFIX) ? id.slice(SECRET_KEY_PREFIX.length) : id;
  const snake = suffix.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase();
  const key = suffix.startsWith('calendar-') ? `PLANNER_${snake}` : snake;
  if (!ENV_KEY_RE.test(key)) throw new Error('not an env key');
  return key;
}

/** @param {string | null | undefined} text @returns {Record<string, string>} */
function parseEnvText(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const raw of String(text == null ? '' : text).split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const m = ENV_LINE_RE.exec(line);
    if (!m) continue;
    const key = m[2];
    if (Object.prototype.hasOwnProperty.call(out, key)) continue;
    let v = m[3].trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === '\'') && v[v.length - 1] === v[0]) v = v.slice(1, -1);
    out[key] = v;
  }
  return out;
}

// The line the plugin writes: bare, unquoted; a value cannot carry a line break.
/** @param {string} key @param {string | null | undefined} value */
function envLineFor(key, value) {
  if (!ENV_KEY_RE.test(String(key))) throw new Error('not an env key');
  return `${key}=${String(value == null ? '' : value).replace(/[\r\n]+/g, '')}`;
}

// The file with `key` set to `value`: the first matching line rewritten
// (its own line ending kept), else one line appended, after a separator
// when the file does not end in one. Every byte before the change is the
// byte that came in. The same text back when nothing has to change: the
// line already reads so, or the key is absent and the value is empty (an
// empty value is never appended; clearing a present key leaves `KEY=`).
/** @param {string | null | undefined} text @param {string} key @param {string | null | undefined} value */
function upsertEnvLine(text, key, value) {
  const src = String(text == null ? '' : text);
  const line = envLineFor(key, value);
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const cr = lines[i].endsWith('\r');
    const bare = cr ? lines[i].slice(0, -1) : lines[i];
    const m = ENV_LINE_RE.exec(bare);
    if (!m || m[2] !== key) continue;
    if (bare === line) return src;
    lines[i] = line + (cr ? '\r' : '');
    return lines.join('\n');
  }
  if (String(value == null ? '' : value) === '') return src;
  const nl = src.includes('\r\n') ? '\r\n' : '\n';
  return src + (src === '' || src.endsWith('\n') ? '' : nl) + line + nl;
}

// A failure sentence that cannot carry a value: the error's message only.
/** @param {unknown} e */
function envErrorText(e) { return trimmed(e && /** @type {{ message?: unknown }} */ (e).message ? /** @type {{ message?: unknown }} */ (e).message : e) || 'unknown error'; }

// The env file seen through the store interface (getSecret, setSecret,
// listSecrets), so SecretVault wraps it exactly like Obsidian's store. Reads
// are from memory (load once, reload before a sync and before the settings
// tab draws); a write lands in memory at once and on disk through one
// queue, each write reading the file again first so lines another tool
// wrote meanwhile survive. setSecret returns that write's own promise
// (true landed, false failed, never a throw), and a failed write takes the
// value back out of memory, so the store never claims what the disk
// refused. `error` is the last read or write failure.
//
// The fallback (0.17.0): the default path names a file in the vault's
// system folder, and vaults made before it keep theirs at
// LEGACY_ENV_FILE_PATH. While the file at `path` is missing and the
// fallback is there, the fallback is the file this store reads AND writes
// (`active`, `onLegacy`), so nothing a member set up stops working and no
// half-empty new file appears beside the full old one. adoptLegacy() copies
// it over once, on request; trashLegacy() moves the old copy to the trash,
// on request. Neither ever runs by itself.
class EnvFileStore {
  /** @param {import('obsidian').DataAdapter | null | undefined} adapter @param {string | null | undefined} path @param {string} [fallback] */
  constructor(adapter, path, fallback) {
    this.adapter = adapter || null;
    this.path = trimmed(path) || DEFAULT_ENV_FILE_PATH;
    this.fallback = fallback === undefined ? legacyEnvFileFor(this.path) : trimmed(fallback);
    if (this.fallback === this.path) this.fallback = '';
    this.active = this.path;
    this.onLegacy = false;
    this.legacyExists = false;
    /** @type {Record<string, string>} */
    this.values = {};
    this.loaded = false;
    this.exists = false;
    this.error = '';
    /** @type {Promise<unknown>} */
    this._chain = Promise.resolve();
    /** @type {Record<string, { key: string, value: string }>} */
    this._latest = {}; // key -> the most recent write of it, for the revert
  }
  // Is there a file at p? An adapter without exists() is trusted for the
  // configured path only; an exists() that throws counts as present for
  // the configured path (the read then reports the error) and as absent
  // for the fallback (which is never worth an error of its own).
  /** @param {string} p @returns {Promise<boolean>} */
  async _has(p) {
    if (!this.adapter) return false;
    if (typeof this.adapter.exists !== 'function') return p === this.path;
    try { return !!(await this.adapter.exists(p)); } catch { return p === this.path; }
  }
  async _present() { return this._has(this.active); }
  // Which file is in use now: the configured one, unless it is missing and
  // the fallback is there. Asked again before every read and every write,
  // so a move made meanwhile (by this plugin or another) is followed.
  async _resolve() {
    let active = this.path;
    let legacy = false;
    if (this.fallback) {
      legacy = await this._has(this.fallback);
      if (legacy && !(await this._has(this.path))) active = this.fallback;
    }
    this.active = active;
    this.onLegacy = active !== this.path;
    this.legacyExists = legacy;
    return active;
  }
  // The folder a file sits in, made when it is missing (the system folder of
  // a vault made before 0.17.0, say). The adapter's mkdir makes every level.
  /** @param {string} p */
  async _ensureParent(p) {
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    if (!dir || !this.adapter || typeof this.adapter.mkdir !== 'function') return;
    if (typeof this.adapter.exists === 'function' && await this.adapter.exists(dir)) return;
    await this.adapter.mkdir(dir);
  }
  // Read the file into memory, after any queued write has landed. A missing
  // file is an empty store, not an error; an unreadable one is an error and
  // an empty store (never a stale one).
  async load() {
    await this.settle();
    let text = '';
    this.exists = false;
    this.error = '';
    try {
      await this._resolve();
      if (await this._present()) { text = await this.adapter.read(this.active); this.exists = true; }
    } catch (e) { this.error = envErrorText(e); text = ''; }
    this.values = parseEnvText(text);
    this.loaded = true;
    return this;
  }
  // The one-time move: the old file's bytes, unchanged, copied to `path`,
  // read back to be sure, and the store reloaded from the new place. The
  // old file stays where it is (trashLegacy is a separate, asked-for step).
  // Answers 'moved', 'already' (the new file exists), 'none' (no old file)
  // or 'failed' (with `error` set, never carrying a value). Queued behind
  // any pending write, so a write in flight lands in the copy.
  adoptLegacy() {
    const run = this._chain.then(async () => {
      if (!this.adapter || !this.fallback) return 'none';
      if (await this._has(this.path)) return 'already';
      if (!(await this._has(this.fallback))) return 'none';
      const text = await this.adapter.read(this.fallback);
      await this._ensureParent(this.path);
      await this.adapter.write(this.path, text);
      if ((await this.adapter.read(this.path)) !== text) throw new Error('the copy did not read back the same');
      return 'moved';
    });
    this._chain = run.then(() => undefined, () => undefined);
    return run.then(async (r) => { await this.load(); return r; }, async (e) => {
      await this.load();
      this.error = envErrorText(e);
      return 'failed';
    });
  }
  // The old copy to the trash (the system trash, else the vault's .trash),
  // only once the new file is there to read. True when it went.
  async trashLegacy() {
    await this.settle();
    if (!this.adapter || !this.fallback) return false;
    if (!(await this._has(this.path)) || !(await this._has(this.fallback))) return false;
    let gone = false;
    try {
      if (typeof this.adapter.trashSystem === 'function') gone = !!(await this.adapter.trashSystem(this.fallback));
      if (!gone && typeof this.adapter.trashLocal === 'function') { await this.adapter.trashLocal(this.fallback); gone = true; }
    } catch (e) { this.error = envErrorText(e); gone = false; }
    await this._resolve();
    return gone;
  }
  /** @param {string} id @returns {string | null} */
  getSecret(id) {
    const k = envKeyFor(id);
    return Object.prototype.hasOwnProperty.call(this.values, k) ? this.values[k] : null;
  }
  listSecrets() { return Object.keys(this.values); }
  /** @param {string} id @param {string | null | undefined} value @returns {Promise<boolean>} */
  setSecret(id, value) {
    const k = envKeyFor(id);
    const v = String(value == null ? '' : value).replace(/[\r\n]+/g, '');
    const w = { key: k, value: v };
    this.values[k] = v;
    this._latest[k] = w;
    const write = this._chain.then(() => this._flush(w)).then(() => true, (e) => { this.error = envErrorText(e); return false; });
    this._chain = write.then(() => undefined);
    return write;
  }
  /** @param {{ key: string, value: string }} w */
  async _flush(w) {
    this.error = '';
    let cur = null;
    try {
      if (!this.adapter) throw new Error('no vault adapter');
      const target = await this._resolve();
      cur = (await this._present()) ? await this.adapter.read(target) : '';
      const next = upsertEnvLine(cur, w.key, w.value);
      if (next === cur) { this.exists = this.exists || cur !== ''; return; }
      if (cur === '') await this._ensureParent(target);
      await this.adapter.write(target, next);
      this.exists = true;
    } catch (e) {
      this._revert(w, cur);
      throw e;
    }
  }
  // After a failed write, memory goes back to what the disk holds for that
  // key: the bytes read just before the write, or nothing when even the
  // read failed (load() would answer the same). A later write of the same
  // key that is still queued answers for itself, so it is left alone.
  /** @param {{ key: string, value: string }} w @param {string | null} cur */
  _revert(w, cur) {
    if (this._latest[w.key] !== w) return;
    const disk = cur == null ? {} : parseEnvText(cur);
    if (Object.prototype.hasOwnProperty.call(disk, w.key)) this.values[w.key] = disk[w.key];
    else delete this.values[w.key];
  }
  /** @returns {Promise<void>} */
  settle() { return /** @type {Promise<void>} */ (this._chain); }
}

// The settings object seen through the same interface, so a value still in
// data.json can be moved like any other. An id resolves to its field or to
// the calendar entry it names; anything else is unknown (null, no write).
/** @param {StoredSettings | null | undefined} settings @returns {SecretHolder} */
function dataJsonStore(settings) {
  /** @type {StoredSettings} */
  const s = settings || {};
  /** @type {(id: string) => { obj: Record<string, unknown>, prop: string } | null} */
  const slot = (id) => {
    for (const field of SECRET_FIELD_NAMES) if (fieldSecretKey(field) === id) return { obj: /** @type {Record<string, unknown>} */ (s), prop: field };
    for (const f of (Array.isArray(s.calendars) ? s.calendars : [])) {
      if (f && typeof f === 'object' && f.id && calendarSecretKey(f.id) === id) return { obj: /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (f)), prop: 'url' };
    }
    return null;
  };
  return {
    getSecret(id) { const t = slot(id); return t ? trimmed(t.obj[t.prop]) : null; },
    setSecret(id, value) { const t = slot(id); if (!t) throw new Error('unknown secret'); t.obj[t.prop] = trimmed(value); },
    listSecrets() { return []; },
  };
}

// Which backends hold a value for one id. `holders` maps a backend name to
// a store-like object, or null when that backend is not there.
/** @param {string} id @param {Record<string, SecretHolder | null | undefined> | null | undefined} holders @returns {string[]} */
function secretPresence(id, holders) {
  /** @type {string[]} */
  const out = [];
  for (const name of Object.keys(holders || {})) {
    const h = holders[name];
    if (!h) continue;
    /** @type {string | null} */
    let v = null;
    try { v = h.getSecret(id); } catch { v = null; }
    if (trimmed(v)) out.push(name);
  }
  return out;
}

// Copy one secret from one backend into another, then blank the source. The
// source is blanked only after the target holds the value: for the env file
// that means after its write reached disk without an error. false when the
// source has nothing or the target refused; the source is then untouched.
/** @param {string} id @param {SecretHolder | null | undefined} from @param {SecretHolder | null | undefined} to */
async function moveSecret(id, from, to) {
  if (!from || !to || from === to) return false;
  let v = '';
  try { v = trimmed(from.getSecret(id)); } catch { v = ''; }
  if (!v) return false;
  try { void to.setSecret(id, v); } catch { return false; }
  if (typeof to.settle === 'function') {
    await to.settle();
    if (to.error) return false;
  }
  try { void from.setSecret(id, ''); } catch { /* the target holds it; the status row shows both until the source is cleared */ }
  if (typeof from.settle === 'function') await from.settle();
  return true;
}

// The rows of the settings tab's key list: the five credentials by name,
// then every pasted calendar address. The Outlook expiry and the account
// name travel with the access token (one sign-in, four keys).
const SECRET_SLOT_LABELS = {
  todoistToken: 'Todoist API token',
  clickupToken: 'ClickUp API token',
  asanaToken: 'Asana personal access token',
  imapPassword: 'Mailbox app password',
  outlookRefreshToken: 'Outlook refresh token',
  outlookAccessToken: 'Outlook access token',
};
/** @type {Partial<Record<SecretField, SecretField[]>>} */
const SECRET_SLOT_COMPANIONS = { outlookAccessToken: ['outlookExpiresAt', 'outlookAccount'] };
/** @typedef {{ id: string, label: string, envKey: string, ids: string[] }} SecretSlot A row of the settings tab's key list. */
/** @param {StoredSettings | null | undefined} settings @returns {SecretSlot[]} */
function secretSlots(settings) {
  const slots = /** @type {Array<keyof typeof SECRET_SLOT_LABELS>} */ (Object.keys(SECRET_SLOT_LABELS)).map((field) => {
    const id = fieldSecretKey(field);
    return { id, label: SECRET_SLOT_LABELS[field], envKey: envKeyFor(id), ids: /** @type {SecretField[]} */ ([field]).concat(SECRET_SLOT_COMPANIONS[field] || []).map(fieldSecretKey) };
  });
  for (const f of calendarFeeds(settings)) {
    if (!f || !f.id || f.kind === 'graph') continue;
    const id = calendarSecretKey(f.id);
    slots.push({ id, label: `Calendar address: ${f.name || f.id}`, envKey: envKeyFor(id), ids: [id] });
  }
  return slots;
}

// One key's status line: where a value exists, and whether the copy in the
// selected backend is the one in use.
/** @param {string[]} present @param {string} selected */
function secretStatusText(present, selected) {
  const names = present.map(secretsBackendLabel);
  if (!names.length) return 'Not set.';
  const where = names.length === 1 ? `Stored in ${names[0]}.` : `Stored in ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}.`;
  if (present.includes(selected)) return names.length > 1 ? `${where} The copy in ${secretsBackendLabel(selected)} is the one in use.` : where;
  return `${where} Not in ${secretsBackendLabel(selected)}, the backend in use, so it is not read until it is moved.`;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export {
  adoptEnvFilePath, legacyEnvFileFor, SECRET_KEY_PREFIX, SECRET_FIELDS, secretKey, fieldSecretKey, calendarSecretKey,
  secretStorageUsable, SecretVault, feedUrl, setFeedUrl, forgetFeedSecret, readSecret, writeSecret, migrateSecrets,
  settingsHoldSecrets, migrateSecretsSettled, withSecrets, migrateHabitSettings, pushEditsKept, adoptSettings,
  secretsNoteText, SECRETS_BACKENDS, BACKEND_LABELS, normalizeSecretsBackend, secretsBackendLabel,
  normalizeEnvFilePath, envKeyFor, parseEnvText, envLineFor, upsertEnvLine, envErrorText, EnvFileStore,
  dataJsonStore, secretPresence, moveSecret, SECRET_SLOT_LABELS, SECRET_SLOT_COMPANIONS, secretSlots,
  secretStatusText, DAY_NAMES,
};
