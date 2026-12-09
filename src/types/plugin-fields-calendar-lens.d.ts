/* ICOR Planner: the plugin's fields that src/calendar/calendar-lens.js sets (see planner.d.ts), and the board view's:
 * the Calendar lens keeps its state on the board view (PlannerBoardView), and only calendar-lens.js sets it. The
 * fields board.js assigns itself (cal, _todayCol) are typed there. */
import type {
  CalendarUndoBefore, CalendarPatch, CalendarDayModel, CalendarCacheEntry, CalendarRailEl, LensBack, LensName,
  LensSelection,
} from '../calendar/calendar-lens.js';
import type { BoardItem } from '../model/completion.js';

declare module '../plugin.js' {
  interface IcorPlannerPlugin {
    /** The last step that can be undone (a drop in the Calendar, a move, tick, star or link on the board). */
    _calUndo?: { path: string; before: CalendarUndoBefore; at: number } | null;
  }
}

declare module '../views/board.js' {
  interface PlannerBoardView {
    /** Which lens the board shows; unset until the first switch (the Planner). */
    lens?: LensName;
    _lensBack?: LensBack | null;
    _lensSel?: LensSelection | null;
    /** The view's number in view-transition names. */
    _vtSeq?: number;
    _dragPath?: string | null;
    _calDragActive?: boolean;
    _calRenderPending?: boolean;
    _calPatch?: Map<string, CalendarPatch>;
    _calItems?: Map<string, BoardItem>;
    _calModels?: Map<string, CalendarDayModel>;
    _calCache?: Map<string, CalendarCacheEntry>;
    /** The Highlight's path, by day. */
    _calHl?: Map<string, string>;
    _calWeekNarrow?: boolean;
    _calRails?: Map<string, CalendarRailEl>;
    _calScroll?: HTMLElement | null;
    _calLit?: HTMLElement | null;
    _calGhost?: HTMLElement | null;
    _calDayCount?: number;
    _calNow?: HTMLElement | null;
  }
}
