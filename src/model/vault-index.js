/* ICOR Planner: the vault as the Planner reads it, kept current by Obsidian's events (1.25.0, ICOR-83). */
import { TFile } from '../obsidian.js';
import { itemFromFile, collectItems } from './items.js';
import { typeOf, KEY_ELEMENT_TYPE } from './habits.js';
import { HABIT_TYPE } from '../constants.js';
import { PROJECT_TYPE, GOAL_TYPE, myLifeNotePlaceOk, projectFromNote } from '../projects/projects.js';

/* ========================================================================== *
 * One index of what the Planner reads from the vault (ICOR-83, the 20,000-note
 * scale test of 7 Dec 2026). Up to 1.24 every API call (api.projects, navItem,
 * today, day, projectTasks) walked every note of the vault for the project and
 * goal notes, read every task, and resolved every task's link again: 20 to
 * 90 ms per call at 20,000 notes, several calls per view, and the App
 * navigation asked twice on every redraw.
 *
 * Now the index holds:
 *   - `typed`: the project, goal, Key Element and habit notes ({ path, basename,
 *     type, fm }), outside the planner folder, the system folder and the
 *     templates;
 *   - `items`: every planner task (itemFromFile), in the folder's order;
 *   - `links`: each task link as Obsidian resolves it (target and the note it
 *     is written in), and the context built from them: the tasks, where each
 *     one points, the projects, the drafts, and the tasks per linked note.
 *
 * Correct first. Stale data is worse than slow, so the index trusts nothing it
 * has not been told about:
 *   - It only caches while it watches the events (watch(), from onload). A
 *     Planner object that never watched (a test, an early call) reads the vault
 *     fresh on every call, as 1.24 did.
 *   - metadataCache `changed` for a task, a project, a goal or a Key Element
 *     (as it is now, or as the index knew it) marks that one note to read again.
 *     A daily note being typed in is none of these: it costs nothing.
 *   - vault `create`, `delete` and `rename` mark the note (both paths on a
 *     rename) and forget every resolved link, because a link to "Garden Shed"
 *     can point elsewhere once a note of that name comes or goes. A folder
 *     renamed or deleted, or the planner or templates folder changing, drops
 *     the whole index: the next read builds it again.
 *   - The first metadataCache `resolved` drops it once too: an index built
 *     before Obsidian finished reading its cache is rebuilt from the full one.
 *   - Each change moves `generation`; the context is rebuilt at the next read
 *     after it moved, never before (reads are lazy, events are O(1)).
 *
 * The arrays it hands out are frozen: a caller that wants to sort one copies it.
 * ========================================================================== */

/** @typedef {import('../types/planner').Frontmatter} Frontmatter */
/** @typedef {import('./items.js').PlannerItem} PlannerItem */
/** @typedef {ReturnType<typeof projectFromNote>} Project A project note as the view and the API read it. */
/** @typedef {Readonly<{ path: string, basename: string, type: string, fm: Frontmatter | undefined }>} TypedNote A project, goal, Key Element or habit note the index keeps. */
/**
 * @typedef {Readonly<{ items: ReadonlyArray<PlannerItem>, linked: Map<string, string | null>, projects: ReadonlyArray<Readonly<Project>>,
 *   drafts: Set<string>, byLinked: Map<string, PlannerItem[]>, generation: number }>} IndexContext
 *   The tasks, where each points, the projects, the drafts and the tasks per linked note.
 */
/**
 * @typedef {object} IndexHost What the index reads through: the plugin.
 * @property {import('obsidian').App} app
 * @property {() => string} root the planner folder
 * @property {() => string | null} templates Obsidian's templates folder, or null
 * @property {(generation: number) => void} [onChange]
 */
/** @typedef {import('obsidian').EventRef & { name: string }} EventRefInternal An event listener as Obsidian keeps it: with its event's name. */

// The note types the index keeps. Read at call time (the constants live in modules loaded later).
/** @param {string} t */
function indexedType(t) { return t === PROJECT_TYPE || t === GOAL_TYPE || t === KEY_ELEMENT_TYPE || t === HABIT_TYPE; }
const PLANNER_ITEM_TYPE = 'planner-item';
// How often the safety net compares the index with the vault (in idle time).
const RECONCILE_MS = 3 * 60 * 1000;

// By name, as String#localeCompare(b, undefined, { sensitivity: 'base' }) orders them (one collator, made once).
/** @type {Intl.Collator | null} */
let nameCollator = null;
/** @param {{ name: string }} a @param {{ name: string }} b */
const byName = (a, b) => {
  if (!nameCollator) nameCollator = new Intl.Collator(undefined, { sensitivity: 'base' });
  return nameCollator.compare(a.name, b.name);
};

// An event listener moved to the front of its event's list (Obsidian's Events keep them in `_[name]`, in order), so the
// index hears of a change before any other plugin's listener of the same event can ask the API. Our listeners only mark
// what to read again; nothing is read until the next ask. Where the list is not there, the order stays as it was.
/** @param {{ _?: Record<string, unknown[]> } | null | undefined} emitter @param {import('obsidian').EventRef} ref */
function first(emitter, ref) {
  try {
    const list = emitter && emitter._ && ref ? emitter._[/** @type {EventRefInternal} */ (ref).name] : null;
    const i = Array.isArray(list) ? list.indexOf(ref) : -1;
    if (i > 0) { list.splice(i, 1); list.unshift(ref); }
  } catch (e) { void e; }
  return ref;
}

class PlannerIndex {
  // `host`: { app, root() (the planner folder), templates() (Obsidian's templates folder or null), onChange() }.
  /** @param {IndexHost} host */
  constructor(host) {
    this.host = host;
    this.generation = 0;
    this.live = false;
    this.sawResolved = false;
    this.builds = 0;
    this.drift = 0;
    this.drop();
  }

  // Forget everything; the next read builds the index again from the vault.
  drop() {
    /** @type {Map<string, TypedNote> | null} */
    this.typed = null;
    /** @type {Map<string, PlannerItem> | null} */
    this.items = null;
    /** @type {Map<string, Frontmatter | undefined> | null} */
    this.itemFm = null;
    /** @type {Set<string>} */
    this.dirty = new Set();
    /** @type {Set<string>} */
    this.pending = new Set();
    /** @type {string | null} */
    this.key = null;
    /** @type {Map<string, string | null>} */
    this.links = new Map();
    /** @type {ReadonlyArray<PlannerItem> | null} */
    this.itemArr = null;
    this.reorder = false;
    /** @type {ReadonlyArray<Readonly<Project>> | null} */
    this.projectArr = null;
    /** @type {IndexContext | null} */
    this.ctx = null;
    /** @type {Set<string> | null} */
    this.targets = null;
  }

  app() { return this.host.app; }
  root() { return this.host.root(); }
  /** @param {unknown} path @returns {path is string} */
  inside(path) { const r = this.root(); return typeof path === 'string' && !!r && path.startsWith(`${r}/`); }

  // Something the API answers changed: the counter moves and whoever listens hears it.
  bump() {
    this.generation += 1;
    this.ctx = null;
    if (typeof this.host.onChange === 'function') {
      try { this.host.onChange(this.generation); } catch (e) { void e; }
    }
  }

  // Something else the API answers changed (a routine, a habit, the calendar, the settings, the day): the counter
  // moves, the context (which none of those change) stays.
  touch() {
    this.generation += 1;
    if (typeof this.host.onChange === 'function') {
      try { this.host.onChange(this.generation); } catch (e) { void e; }
    }
  }

  // The events that keep it current, registered through the plugin (so they go with it on unload).
  /** @param {import('obsidian').Component} plugin */
  watch(plugin) {
    const app = this.app();
    const mc = app.metadataCache;
    const v = app.vault;
    plugin.registerEvent(first(mc, mc.on('changed', (file, data, cache) => this.onChanged(file, cache))));
    plugin.registerEvent(first(mc, mc.on('resolve', (file) => this.onResolve(file))));
    plugin.registerEvent(mc.on('resolved', () => this.onResolved()));
    plugin.registerEvent(first(v, v.on('create', (file) => this.onFile(file))));
    plugin.registerEvent(first(v, v.on('delete', (file) => this.onFile(file))));
    plugin.registerEvent(first(v, v.on('rename', (file, oldPath) => this.onFile(file, oldPath))));
    // The safety net: a reconcile in idle time every few minutes (reconcile()).
    if (typeof window !== 'undefined' && typeof window.setInterval === 'function' && typeof plugin.registerInterval === 'function') {
      plugin.registerInterval(window.setInterval(() => this.reconcileSoon(), RECONCILE_MS));
    }
    // Unloaded: the events are gone, so nothing is kept any more (a caller still holding the API reads fresh).
    if (typeof plugin.register === 'function') plugin.register(() => { this.live = false; this.drop(); });
    this.live = true;
    this.drop();
  }

  /** @param {import('obsidian').TFile | null | undefined} file @param {import('obsidian').CachedMetadata | null | undefined} cache */
  onChanged(file, cache) {
    if (!file || typeof file.path !== 'string') return;
    const path = file.path;
    /** @type {import('obsidian').CachedMetadata} */
    const c = cache || this.app().metadataCache.getFileCache(file) || {};
    const type = typeOf(c.frontmatter);
    // Known: a note the index holds, or one a task links to (its type decides whether the task is aligned).
    const known = (this.typed && this.typed.has(path)) || (this.items && this.items.has(path)) || (this.targets && this.targets.has(path));
    if (!known && !indexedType(type) && !(type === PLANNER_ITEM_TYPE && this.inside(path))) return;
    if (this.typed !== null) this.dirty.add(path);
    this.pending.delete(path);
    this.bump();
  }

  // A note read by Obsidian (each one, once its links are resolved): one the index found without its metadata is read now.
  /** @param {import('obsidian').TFile | null | undefined} file */
  onResolve(file) {
    if (!file || !this.pending.has(file.path)) return;
    this.pending.delete(file.path);
    if (this.typed !== null) this.dirty.add(file.path);
    this.bump();
  }

  /** @param {import('obsidian').TAbstractFile} file @param {string} [oldPath] */
  onFile(file, oldPath) {
    /** @type {Map<string, string | null>} */
    this.links = new Map();
    this.projectArr = null;
    if (!(file instanceof TFile)) {
      // A folder: its notes moved or went with it. Build again.
      this.typed = null;
      this.items = null;
      this.itemArr = null;
      /** @type {Set<string>} */
      this.dirty = new Set();
    } else if (this.typed !== null) {
      // (Before the first build there is nothing to mark: at start Obsidian announces every note it loads.)
      this.dirty.add(file.path);
      if (typeof oldPath === 'string') this.dirty.add(oldPath);
    }
    this.bump();
  }

  onResolved() {
    if (this.sawResolved) return;
    this.sawResolved = true;
    if (this.typed === null) return;
    this.drop();
    this.bump();
  }

  // The index, current: built when there is none (or when not watching), else the marked notes read again.
  ensure() {
    const app = this.app();
    const root = this.root();
    const templates = this.host.templates();
    const key = `${root}\n${templates || ''}`;
    if (!this.live || key !== this.key) {
      // The planner or templates folder changed: built again, and the generation moves (the answers do).
      const moved = this.live && this.key !== null;
      this.drop();
      this.key = key;
      if (moved) this.bump();
    }
    // A note met before Obsidian had read it: read it as soon as its metadata is there.
    if (this.pending.size && this.typed !== null) {
      for (const path of [.../** @type {Set<string>} */ (this.pending)]) {
        const f = app.vault.getAbstractFileByPath(path);
        if (!(f instanceof TFile)) { this.pending.delete(path); continue; }
        if (app.metadataCache.getFileCache(f)) { this.pending.delete(path); this.dirty.add(path); this.generation += 1; }
      }
    }
    if (this.typed === null || this.items === null) {
      this.builds += 1;
      const { typed, items, itemFm } = this.scan(root, templates);
      this.typed = typed;
      this.items = items;
      this.itemFm = itemFm;
      /** @type {Set<string>} */
      this.dirty = new Set();
      this.itemArr = null;
      this.projectArr = null;
      this.ctx = null;
      return;
    }
    if (!this.dirty.size) return;
    const paths = [.../** @type {Set<string>} */ (this.dirty)];
    /** @type {Set<string>} */
    this.dirty = new Set();
    let typedMoved = false;
    for (const path of paths) {
      const f = app.vault.getAbstractFileByPath(path);
      const file = f instanceof TFile && f.extension === 'md' ? f : null;
      if (file && !app.metadataCache.getFileCache(file)) this.pending.add(path);
      const was = this.typed.get(path);
      if (file) this.readTyped(file, root, templates);
      else this.typed.delete(path);
      if (this.typed.get(path) !== was) typedMoved = true;
      const it = file && this.inside(path) ? itemFromFile(app, file) : null;
      // A task that changes keeps its place (Map.set on a key it has); one that comes or goes reorders the list.
      const had = this.items.has(path);
      if (it) { this.items.set(path, it); this.itemFm.set(path, this.fmOf(file)); } else { this.items.delete(path); this.itemFm.delete(path); }
      if (had !== !!it) this.reorder = true;
    }
    this.itemArr = null;
    // The projects are read from the typed notes and the links only: a task that changed leaves them as they are.
    if (typedMoved) this.projectArr = null;
    this.ctx = null;
  }

  /** @param {import('obsidian').TFile} file @param {string} root @param {string | null} templates @param {Map<string, TypedNote>} [into] */
  readTyped(file, root, templates, into) {
    const map = into || this.typed;
    const fm = (/** @type {import('obsidian').CachedMetadata} */ (this.app().metadataCache.getFileCache(file) || {})).frontmatter;
    const type = typeOf(fm);
    if (indexedType(type) && myLifeNotePlaceOk(file.path, root, templates)) map.set(file.path, Object.freeze({ path: file.path, basename: file.basename, type, fm }));
    else map.delete(file.path);
  }

  /** @param {import('obsidian').TFile | null | undefined} file @returns {Frontmatter | undefined} */
  fmOf(file) { return file ? (/** @type {import('obsidian').CachedMetadata} */ (this.app().metadataCache.getFileCache(file) || {})).frontmatter : undefined; }

  // The vault read from scratch: the typed notes and the tasks, as a first build has them.
  /** @param {string} root @param {string | null} templates */
  scan(root, templates) {
    const app = this.app();
    /** @type {Map<string, TypedNote>} */
    const typed = new Map();
    const files = typeof app.vault.getMarkdownFiles === 'function' ? app.vault.getMarkdownFiles() : [];
    for (const f of files) this.readTyped(f, root, templates, typed);
    /** @type {Map<string, PlannerItem>} */
    const items = new Map();
    // the frontmatter each task was read from (Obsidian makes a new object at every parse): what reconcile compares
    /** @type {Map<string, Frontmatter | undefined>} */
    const itemFm = new Map();
    for (const it of collectItems(app, root)) { items.set(it.path, it); itemFm.set(it.path, this.fmOf(it.file)); }
    return { typed, items, itemFm };
  }

  /* ---- the safety net ---- */

  // 1.25.0 (ICOR-83, reliability): every few minutes, when the window is idle, the index is read again from the
  // vault's metadata and compared with the one the events kept. Where they differ (an event Obsidian never sent, or
  // sent in an order nothing here expected), the fresh one replaces it, the generation moves, and `drift` counts it
  // (shown in the console at debug level only). Answers true when it repaired something.
  reconcile() {
    if (!this.live || this.typed === null || this.items === null) return false;
    this.ensure();
    if (this.typed === null || this.items === null) return false;
    const root = this.root();
    const templates = this.host.templates();
    const fresh = this.scan(root, templates);
    /** @type {string[]} */
    const why = [];
    if (fresh.typed.size !== this.typed.size) why.push('typed count');
    else {
      for (const [p, n] of fresh.typed) {
        const had = this.typed.get(p);
        if (!had || had.type !== n.type || had.fm !== n.fm || had.basename !== n.basename) { why.push(`typed ${p}`); break; }
      }
    }
    const liveItems = this.itemList();
    const freshPaths = [...fresh.items.keys()];
    if (liveItems.length !== freshPaths.length) why.push('task count');
    else {
      for (let i = 0; i < freshPaths.length; i++) {
        const p = freshPaths[i];
        if (liveItems[i].path !== p || this.itemFm.get(p) !== fresh.itemFm.get(p)) { why.push(`task ${p}`); break; }
      }
    }
    if (!why.length) {
      for (const [k, path] of this.links) {
        const [target, from] = k.split('\u0000');
        const f = this.app().metadataCache.getFirstLinkpathDest(target, from || '');
        if ((f instanceof TFile ? f.path : null) !== path) { why.push(`link ${target}`); break; }
      }
    }
    if (!why.length) return false;
    this.drift += 1;
    try { console.debug(`ICOR Planner: the index drifted from the vault (${why.join(', ')}); read again (${this.drift} so far).`); } catch (e) { void e; }
    this.typed = fresh.typed;
    this.items = fresh.items;
    this.itemFm = fresh.itemFm;
    /** @type {Set<string>} */
    this.dirty = new Set();
    /** @type {Set<string>} */
    this.pending = new Set();
    /** @type {Map<string, string | null>} */
    this.links = new Map();
    this.itemArr = null;
    this.reorder = false;
    this.projectArr = null;
    this.bump();
    return true;
  }

  // Run reconcile when the window has a moment (requestIdleCallback), else at once.
  reconcileSoon() {
    const w = typeof window !== 'undefined' ? window : null;
    // A moment long enough for it (about 25 ms at 20,000 notes), else the next one; after 30 s it runs anyway.
    if (w && typeof w.requestIdleCallback === 'function') {
      w.requestIdleCallback((d) => {
        if (d && !d.didTimeout && typeof d.timeRemaining === 'function' && d.timeRemaining() < 30) { this.reconcileSoon(); return; }
        this.reconcile();
      }, { timeout: 30000 });
    }
    else this.reconcile();
  }

  // Where a link written in `from` points, as Obsidian resolves it now: a path, or null.
  /** @param {string | null | undefined} target @param {string | null | undefined} from @returns {string | null} */
  resolve(target, from) {
    if (!target) return null;
    const k = `${target}\u0000${from || ''}`;
    if (this.live && this.links.has(k)) return this.links.get(k);
    const f = this.app().metadataCache.getFirstLinkpathDest(target, from || '');
    const path = f instanceof TFile ? f.path : null;
    if (this.live) this.links.set(k, path);
    return path;
  }

  /* ---- reads ---- */

  // The project, goal, Key Element and habit notes: { path, basename, type, fm }.
  notes() {
    this.ensure();
    return [...this.typed.values()];
  }
  // Every planner task, in the folder's order (a frozen array).
  // A task that came, went or was renamed is put where a walk of the folder finds it, so the order is always the
  // folder's (the order a fresh read gives; ties in every sort after it come out the same).
  itemList() {
    this.ensure();
    if (this.reorder) {
      this.reorder = false;
      /** @type {Map<string, PlannerItem>} */
      const ordered = new Map();
      /** @param {import('obsidian').TFolder} folder */
      const walk = (folder) => {
        for (const c of folder.children || []) {
          if (c instanceof TFile) { const it = this.items.get(c.path); if (it) ordered.set(c.path, it); } else if (c && c.children) walk(c);
        }
      };
      const dir = this.app().vault.getAbstractFileByPath(this.root());
      if (dir && dir.children) walk(dir);
      for (const [p, it] of this.items) if (!ordered.has(p)) ordered.set(p, it);
      this.items = ordered;
      this.itemArr = null;
    }
    if (!this.itemArr) this.itemArr = Object.freeze([...this.items.values()]);
    return this.itemArr;
  }
  // The projects as the view and the API read them, by name (a frozen array).
  projectList() {
    this.ensure();
    if (!this.projectArr) {
      /** @param {string | null | undefined} t @param {string | null | undefined} from */
      const resolve = (t, from) => this.resolve(t, from);
      /** @type {Readonly<Project>[]} */
      const out = [];
      for (const n of this.typed.values()) if (n.type === PROJECT_TYPE) out.push(Object.freeze(projectFromNote(n, resolve)));
      this.projectArr = Object.freeze(out.sort(byName));
    }
    return this.projectArr;
  }
  // The tasks, where each points, the projects, the drafts and the tasks per linked note; one object per generation.
  /** @returns {IndexContext} */
  context() {
    this.ensure();
    if (this.ctx) return this.ctx;
    const items = this.itemList();
    /** @type {Map<string, string | null>} */
    const linked = new Map();
    /** @type {Map<string, PlannerItem[]>} */
    const byLinked = new Map();
    for (const it of items) {
      const p = it.linkedNoteTarget ? this.resolve(it.linkedNoteTarget, it.path) : null;
      linked.set(it.path, p);
      if (!p) continue;
      const list = byLinked.get(p);
      if (list) list.push(it); else byLinked.set(p, [it]);
    }
    for (const list of byLinked.values()) Object.freeze(list);
    // The notes tasks link to: a change to one of them (its type) is heard even when the index does not keep it.
    if (this.live) this.targets = new Set(byLinked.keys());
    const projects = this.projectList();
    const drafts = new Set(projects.filter((p) => p.status === 'draft').map((p) => p.path));
    const ctx = Object.freeze({ items, linked, projects, drafts, byLinked, generation: this.generation });
    if (this.live) this.ctx = ctx;
    return ctx;
  }
}

// The tasks a view draws: from the Planner's index (one read per change, not one per draw), else from the folder.
/** @param {import('../plugin.js').IcorPlannerPlugin} plugin @returns {ReadonlyArray<PlannerItem>} */
function plannerItems(plugin) {
  return plugin && typeof plugin.allItems === 'function' ? plugin.allItems() : collectItems(plugin.app, plugin.paths().root);
}

export { PlannerIndex, indexedType, plannerItems, RECONCILE_MS };
