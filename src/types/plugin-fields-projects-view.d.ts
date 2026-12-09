/* ICOR Planner: the plugin's fields that src/projects/projects-view.js sets (see planner.d.ts). */
import type { PlannerProjectsView } from '../projects/projects-view.js';
type ApiContext = ReturnType<import('../model/vault-index.js').PlannerIndex['context']>;
declare module '../plugin.js' {
  interface IcorPlannerPlugin {
    _projectsView?: PlannerProjectsView | null;
    _pvEmptyOpen?: Set<string>;
    _navTimer?: number | null;
    _navSaid?: string;
    _navCounts?: { ctx: ApiContext; today: string; counts: { started: number; today: number } };
  }
}
