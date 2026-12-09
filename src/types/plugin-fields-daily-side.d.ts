/* ICOR Planner: the plugin's fields that src/context/daily-side.js sets (see planner.d.ts). */
import type { ContextPartHandle, FoldRecord } from '../icor-kit/index.ts';
import type { WorkspaceLeaf, EditorPosition } from 'obsidian';
import type { DatedPage } from '../util/dates.js';
import type { BackSpot } from '../context/daily-side.js';
declare module '../plugin.js' {
  interface IcorPlannerPlugin {
    _datedPages?: Set<DatedPage>;
    /** The Planner's three Context parts (setupContext); null once unloaded. */
    _ctx?: { leftover: ContextPartHandle; task: ContextPartHandle; projects: ContextPartHandle } | null;
    /** The side's folds, kept in the settings (dailySideFolds). */
    _foldStore?: { get(id: string): FoldRecord | undefined; set(id: string, rec: FoldRecord): void };
    /** The path of the task selected on the board (Context's Task part shows it). */
    selTask?: string | null;
    _sideLoadStart?: number;
    /** The day and whether the midday point has passed, as the side last drew them. */
    _sideKey?: string;
    /** A Drop asked once: the second within 5 s drops the task. */
    _sideDropArmed?: { path: string; at: number } | null;
    /** The day Left over shows every row ("Show n more"). */
    _sideLeftAll?: string;
    _agendaHeld?: Set<string>;
    /** Where focus was in the main area when the Agenda took it (Esc goes back). */
    _agendaBackTo?: { leaf: WorkspaceLeaf; el: HTMLElement | null; cursor: EditorPosition | null } | null;
    /** Where "Go to the board" came from (Esc on the board goes back). */
    _boardBackTo?: BackSpot | null;
  }
}

declare global {
  interface HTMLElementEventMap {
    /** The ICOR kit's row key (bubbling, cancelable): the row's owner acts on `detail.key`. */
    'icor-daily:key': CustomEvent<{ key?: string }>;
  }
}
