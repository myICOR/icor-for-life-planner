/* ICOR Planner: the types the plain-JavaScript modules in src/ share (2.0.4).
 *
 * Nothing here runs or reaches main.js: esbuild reads only the modules src/main.js imports, and a JSDoc
 * `import('../types/planner').X` is a comment to it. TypeScript reads this file (tsconfig.json includes src/, and
 * src/plugin.js references it), so the typed lint the Obsidian directory runs over src/ sees real types where a
 * plain-JavaScript value would be `any`.
 *
 * The plugin's halves: src/main.js copies four objects of methods onto IcorPlannerPlugin.prototype
 * (Object.assign). The class below is the same class, told about them, and each half sees the plugin as its `this`
 * (`@satisfies {ThisType<IcorPlannerPlugin>}` where it is declared). */
import type { interfacePluginHalf } from '../interface/draw.js';
import type { editApiPluginHalf } from '../interface/edit-api.js';
import type { dailySidePluginHalf } from '../context/daily-side.js';
import type { projectsViewPluginHalf } from '../projects/projects-view.js';

type InterfaceHalf = typeof interfacePluginHalf;
type EditApiHalf = typeof editApiPluginHalf;
type DailySideHalf = typeof dailySidePluginHalf;
type ProjectsViewHalf = typeof projectsViewPluginHalf;

declare module '../plugin.js' {
  interface IcorPlannerPlugin extends InterfaceHalf, EditApiHalf, DailySideHalf, ProjectsViewHalf {}
}

/* The plugin's fields that only a half or a view module sets (never plugin.js, so no assignment there declares them):
 * one file per module that owns them, beside this one. */
import './plugin-fields-daily-side';
import './plugin-fields-projects-view';
import './plugin-fields-calendar-lens';

/** One frontmatter value as the Planner reads it: a scalar, or a list of scalars (tags, links, days). A nested YAML
 *  object is none of the fields the Planner reads; the code checks every value's shape before it uses it. */
export type FrontmatterValue = string | number | boolean | null | undefined | Array<string | number | boolean | null>;
/** A note's frontmatter as Obsidian hands it over (FrontMatterCache, `any` per field in obsidian.d.ts). */
export type Frontmatter = Record<string, FrontmatterValue>;

declare global {
  interface ObjectConstructor {
    /** A prototype is whatever object the value was made from: `unknown` until the code says which (lib.es5: `any`). */
    getPrototypeOf(o: unknown): unknown;
  }
  interface JSON {
    /** Parsed JSON is whatever the text held: `unknown` until the code checks its shape (lib.es5.d.ts says `any`). */
    parse(text: string, reviver?: (this: unknown, key: string, value: unknown) => unknown): unknown;
  }
}
