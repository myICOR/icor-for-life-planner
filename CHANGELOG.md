# Changelog

All notable changes to ICOR Planner. Versions follow [Semantic Versioning](https://semver.org/).

## [2.1.0] - 2026-12-14

- Open unplanned work from Agenda and read long task titles across lines. The Highlight preserves the time of day and manual order. See overloaded days and how weekly habits are selected.

## [2.0.8] - 2026-12-11

- **Todoist, ClickUp and Asana get just the name.** An object made in a synced task's description (`Order roof felt ![[Order roof felt]]`, `Call [[Priya Raman]]`) reaches the app as its name (`Order roof felt`, `Call Priya Raman`), without link syntax or block ids (`^mgneu9`). The vault keeps the links.
- **A round trip keeps the links.** When the app sends the description back, every line it left as it was is the vault's own line again, links included; a line edited in the app comes in as written there. A description sent with link syntax before 2.0.8 is sent once more, as names.

## [2.0.7] - 2026-12-11

- **Room in the task page's properties**: 8 px between each label and its value, and the properties are one list (screen readers announce it as one).

## [2.0.6] - 2026-12-11

- **Objects in the task description**: with ICOR Objects 2.4.1 or later, a line of a task's description becomes an object with `#` or "Make this an object…", and the new object links the task. Block ids (`^mgneu9`) no longer show in the description, except on the line you are on. Without ICOR Objects the description is Obsidian's editor, as before.
- Escape in the description leaves an open list (Objects' type menu, a suggestion) to close first, also in a pop-out window.

## [2.0.5] - 2026-12-09

- **A habit shows its rhythm in the link picker**: "Every day", "Mon · Thu", "Monthly, on the 1st" under its name, where the line was empty.
- **A project's "last moved" counts a new task**: the day a task for it was made now moves the project, as the day one is planned already did.

## [2.0.4] - 2026-12-09

- Clean for the directory's source review: every value the Planner's code reads now has a real type (JSDoc types on the plain JavaScript, and the shapes it shares in src/types/), so the scan's "Unsafe member access on an error or any typed value" and the other no-unsafe warnings are gone, from about 16,400 to none. Nothing behaves differently: the types are comments, and the built main.js is the same code as before.
- A promise the Planner leaves running on purpose (a click, a timer, a settings field) is started with `void`, so the scan finds no promise dropped or handed where nothing is expected back.
- `npm run lint` runs the directory's typed scan (eslint-plugin-obsidianmd and typescript-eslint with type information), and the gate fails on a value it cannot see.
- ICOR kit 1.16.0: the built-in schema, used when a vault has none, is the ICOR for Life folder's own schema, kept in step by a check.

## [2.0.3] - 2026-12-09

- API "1.4" for ICOR Focus: `task(path)` (the task with what may be changed on it) and `editTask(path, field, at)`, which opens the Planner's own picker for Status, Due or Planned beside the caller's row, and its project dialog; `setTask` takes `due`. A synced task's due date stays its app's unless the app takes the change.
- "Link a project or habit" (L, and Focus's Project row) offers "New project “…”" for a name no project has yet: a Draft project, linked to the task in one step. From Focus it also offers "No project" for a linked task, and gives the focus back to the row after a pick.

## [2.0.2] - 2026-12-08

- ICOR kit 1.15.0: clean for the directory's source and CSS scan (Obsidian's createEl, no unnecessary type assertions, no text-decoration-color, clip-path, column-gap or :has in the settings look); nothing behaves differently
- The directory's source findings: Obsidian is imported as an ES module and its types are checked (obsidian 1.11.4, the minAppVersion, as a dev dependency); IMAP loads Node's tls and net with a desktop-only dynamic import; timers run on the window; no globalThis, this-alias or unused code (the routine card, not drawn since 1.12.1, is gone)
- The directory's CSS findings: no `all: unset` (the explicit resets instead), `gap` instead of `column-gap`, coloured underlines are a 1 px line under the link; a hover underline and the done strike-through now take the text colour, and the task title field is about 1 px shorter
- README: What it touches names reading the list of notes and the one clipboard write (Outlook's Copy code)

## [2.0.1] - 2026-12-08

- Passes the Obsidian directory's checks again: the calendar and the task page set their few fixed styles through Obsidian's own style helpers. Nothing you see changes.

## [2.0.0] - 2026-12-08

- **The ICOR for Life 3.0 launch version.** Planner is rebuilt for the ICOR kit and the INKLINERL design, and works with inline objects in every note and the Context sidebar across the suite. Nothing in your notes, settings or data changes.
- A routine renamed in the settings list shows its new name at once.

## [1.0.1] - 2026-11-30

### Changed
- The README has a section on the ICOR for Life suite: what each plugin does, where to get it, and that they work best together.
- An older Obsidian is only offered versions that can still be downloaded.

## [1.0.0] - 2026-11-30

The first public release under the PolyForm Shield License 1.0.0 (see `LICENSE`).

ICOR Planner puts your week on one board inside your vault: tasks from Todoist and ClickUp, starred email and your calendars arrive as markdown notes you drag onto a morning or an afternoon, with two-way sync behind explicit toggles. Every task has its own page, routines and habits have pages with a month calendar, and everything stays plain markdown you own. Part of the ICOR for Life suite.

Versions before 1.0.0 were published under earlier licences and stay under them: the MIT License from 0.16.0, and the ICOR for Life Source-Available License (Code) v1.0 before that. Their history is not part of this repository.

### Thanks

Fixes contributed from outside before 1.0.0 are part of this release and keep their MIT notice in `NOTICE-mit.md`:

- Brian Carroll (@brijcarroll): two fixes (#18, #28).
- Matt Zymet (@zymetm): a fix (#19).
- @Egger1513: a fix (#58).
