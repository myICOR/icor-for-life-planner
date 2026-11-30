# Changelog

All notable changes to ICOR for Life - Planner.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow [Semantic Versioning](https://semver.org/).
Releases before 0.12.0 carry their notes on the GitHub release itself
(the commit subjects since the previous tag).

## [0.25.5] - 2026-11-30

### Changed
- Comments and notes reworded; no change in behaviour.

## [0.25.4] - 2026-11-30

### Changed
- **Licence:** from this version on, PolyForm Shield 1.0.0, held by Paperless Movement, S.L. (source available: use it for anything, change it for your own use, no competing product or service). Earlier versions stay under the MIT License.
- Changes contributed from outside before this version keep their MIT notice in NOTICE-mit.md.

## [0.25.3] - 2026-11-30

### Changed
- **A stylesheet the plugin directory accepts.** The bundled INKLINE kit is 2.1.2, and the Planner's own rules follow the community directory's CSS checks: fonts written out in full with a generic family last, no `user-select`, `resize` or `!important`, nothing beyond the widely available baseline. Reduced motion now works through the Planner's one motion setting instead of overriding every rule. `npm run lint` runs the directory's CSS rules on the built `styles.css`.

## [0.25.2] - 2026-11-30

### Fixed
- **Task titles without their file's tail.** Where the Planner shows a title from a task's file name (a note without a `title`, a task page's tab), the source and id the name ends in ("(manual-mw54f4lc-67f0aa)", "(todoist-…)") are left off.

## [0.25.1] - 2026-11-30

### Fixed
- **Rings and edges hold under any theme.** The bundled INKLINE kit is 2.1.1: without the INKLINE theme, the buttons', cards' and segments' rings no longer vanish.

## [0.25.0] - 2026-11-30

The Planner wears INKLINE's plugin kit: the same buttons, chips, fields and lists as the theme, one orange thing per view.

### Changed
- **One orange thing per view.** The board's one marker is **Add task** in the masthead, with its key: press N on the board to add a task. An event's is **Join meeting**; a dialog's is its main button, with ↵ on Quick add. Today, the drop line, the now line, selected segments, the kickers and the countdown no longer use the marker: today's column has a stronger edge and its date in full weight, the drop line is the text ink, the day's progress bar is the Output light.
- **The kit's controls.** Buttons, icon buttons, the Week | Day switch and the tray's tabs, chips, the add-task fields, section heads, the page title and the day's progress bar are INKLINE's (bundled in the plugin, so it looks the same under any theme). A chosen segment is lifted, never orange. The task page's title is the 22 px page title.
- **Readable labels.** No label under 12 px and no small capitals in a monospaced face any more: labels are in the body face and in sentence case (Week, Day, Today, Habits, Pinned this week, Join meeting), and times, dates and counts use figures of one width so a ticking countdown does not move.
- **Cards.** The morning and afternoon cards, the task cards, the habits row and the month calendar are INKLINE cards: stepped surfaces with a lit top edge and a ring; hover is a fill. A task pinned to the week keeps its Week chip and no longer tints its card. The lunch band is a plain fill.
- **Less motion.** With reduced motion on, nothing in the Planner moves: no spinning sync icon, no pulsing stale events, no transitions.

## [0.24.1] - 2026-11-30

### Fixed
- **The next-event strip no longer jumps to the top of the window.** When a vault opened with another left-sidebar tab in front (AI Chat's Bots, Search), Obsidian had not loaded the file explorer yet, and the strip fell back to the top of the sidebar, over the macOS window buttons. It now waits for the file explorer and appears above the logo when its tab is shown. In a vault without a file explorer it sits under the sidebar's tabs, never above them.

## [0.24.0] - 2026-11-29

A day has a morning and an afternoon, and the week keeps its shape at any width.

### Changed
- **Morning and afternoon are two cards.** Each day is a morning card (with the day's head) and an afternoon card, with the board's own ground between them. The lunch line runs across the week in that gap, or the lunch box with its hours when the lunch break is on. Morning and afternoon share the height there is.
- **Habits are a row of their own** at the foot of the week. Folded (the start), each day shows HABITS, its count and a dot per habit (filled when done); one click on any head unfolds the whole row to every habit to tick, and folds it again. The board remembers which.
- **The week never wraps.** When the days do not fit, the board scrolls sideways instead of stacking days under each other; on a narrow pane one day fills the width, starting on today, and the others are a swipe away. A re-render after a tick keeps where you scrolled to.

## [0.23.0] - 2026-11-29

Routines and habits have pages, with a calendar of how they went.

### Added
- **The routine page.** Clicking a routine on the board opens it the way a task opens: its name and rhythm on top, the steps of the day to tick, and its properties on the right (type, time, days, active, streak, steps). Under the steps, a **month calendar**: every day it was due, done in full, partly done (with a bar for how far), missed or skipped; arrows go back month by month, a click on a day shows and ticks that day's steps, and the head says the month's score ("3 of 4 days done · 1 partly"). On a day the routine is off, the page opens on the last day it ran.
- **The habit page.** A habit's check-ins (Open check-ins in the HABITS tab) open the same way: the habit's rhythm, the day to tick, the month calendar of done and missed days, its streak, and a link to the habit's My Life note.
- A routine note and a habit's log note opened anywhere open as their page too (the setting *Open tasks as task pages*); **Open as note** shows the plain note.

### Fixed
- **Routine notes read as notes.** The log table rendered as raw text, because it sat right under its marker comment; there is a blank line between them now, and a routine note no longer repeats its name as a heading. Notes written before are tidied once when the planner starts; nothing else in them changes.
- A task dialog no longer opens with a focus ring on its first button.

## [0.22.0] - 2026-11-29

Every task has a page, and the week has one lunch line.

### Added
- **The task page.** Clicking a card opens the task as a dialog: the check and the title on top, the description under it, then its subtasks, with its properties in a column on the right: planned, due, priority, the note it is for, pinned to the week, labels, repeats and where it comes from. Each property is the button that changes it, and only what can go back to a synced task's source can be changed. Click the title or the description to edit them; the description is the note's text, so a synced task's description goes back to its source the way an edit in the note does.
- **Full size in a tab.** The dialog's expand button opens the same page in a tab of its own. A task note opened anywhere else (a link, search, the file list) opens as its page too; **Open as note** shows the plain note, and the setting *Open tasks as task pages* turns this off.

### Changed
- **One lunch line across the week.** The days share one grid, so every morning ends at the same height and a single line (or the lunch band) runs across the whole week, with the time once at its start. In a narrow window, where the days wrap, each day keeps its own divider.
- The card menu's "Open note" is now **Open task page** and **Open as note**.

## [0.21.0] - 2026-11-29

A habit is one object: your My Life habit. The planner tracks it.

### Changed
- **Your habits are your My Life notes.** The planner reads every note with `type: habit` (usually in `02 My Life/Habits`). Its cadence, its days and its status are fields on that note, and the HABITS tab sets them there. A habit with no cadence yet shows in the tab with "Set a rhythm" and lands on no day.
- **Check-ins live in a log note per habit**, `07 Planner/Habits/<habit> log.md`, linked to the habit and made on the first check-in. The planner never writes your habit note's text.
- **New habit makes a My Life habit** from the folder's habit template, in the My Life Habits folder (a setting).
- **Abandoned, not archived**, as the habit's status says in My Life. The planner's old "archived" reads as abandoned.

### Added
- **Move to My Life.** A vault whose habits lived in the planner (`planner-habit` notes) moves them with one button in the HABITS tab. The rhythm and the status go onto the matching My Life habit, or a new one is made; a linked Key Element becomes its `key_elements`; the check-ins go into the log note; the planner note goes to the trash.

### Removed
- The import from My Life, its pointer line and the two-note link fixing: there is one note per habit now.
- Delete in the HABITS tab: the habit is your note, deleted where you keep it.

## [0.20.0] - 2026-11-29

The planner works on its own. Nothing has to be connected first: your own tasks go straight onto your days, and other apps are optional extra context.

### Added
- **Add a task on any day.** Every morning and afternoon on the board has an **+ ADD** row. Type, press Enter, and the task is planned right there; the field stays open for the next one.
- **Quick add reads the line.** "Call the plumber tomorrow afternoon p2 due friday" becomes the task "Call the plumber", planned tomorrow afternoon, priority 2, due Friday. It understands today, tomorrow, weekdays, next week, this weekend, in 3 days, 15.12., morning and afternoon, times like 3pm or 15:00, p1 to p4, and due dates, in English and German. It works in the tray's field, on every lane and in the **Add a task** command, which now opens from anywhere and shows what it understood as you type.
- **Left over.** Open tasks planned on a day that has passed are listed at the top of the tray, with **Plan all today**.
- **A fuller card menu.** Today, Tomorrow and Next week at the top; Priority, Due date and Rename; Delete for your own tasks (to the trash, so it can come back). On a synced task, priority, due date and rename show only when Push edits to source is on, since the next sync would undo them otherwise.

### Changed
- **No more "Nothing is connected yet" warning.** The board says nothing about other apps; the foot of the tray offers them in one quiet line, **Connect apps**.
- **Your own tasks are "My tasks"** (they were "Manual"). Only the name changes: the folder and `source: manual` stay, so nothing moves.
- **Today is always on the board.** With weekends hidden, a Saturday or Sunday still gets its column, so the week on screen always has today in it.

## [0.19.0] - 2026-11-28

### Changed
- The Workbench layout: the planner's folder is `07 Planner` and the habits import reads `02 My Life/Habits`. A saved old default (`02 Planner` from 2.x, `06 Planner` from early 3.0; `04` or `02 Inner World/My Life/Habits`) stays while the vault still has that folder and follows once the vault has moved. A renamed planner folder is still adopted when it is the only one.

## [0.18.3] - 2026-11-23

### Changed
- The display name is now ICOR Planner (it was ICOR for Life - Planner). The plugin id stays `icor-for-life-planner`, so installed vaults, settings and hotkeys carry on unchanged.

## [0.18.2] - 2026-11-23

### Changed
- **The Planner opens from the ribbon on the left.** The button under the
  sidebar logo is gone (Tom, 2026-11-23: every plugin's launcher moves to
  Obsidian's own ribbon). The calendar icon in the ribbon opens the board, as
  does **Open weekly planner** in the command palette. Like any ribbon icon,
  you can move or hide it in Settings, Appearance, Ribbon menu. The strip with
  your next event above the logo is unchanged.

## [0.18.1] - 2026-11-23

Ready for the Obsidian community directory's review.

### Fixed
- **Keys always stay in Obsidian's keychain, and your words in a task note
  are kept** (the 0.17.0 fixes below, now in this line too). The planner
  needs Obsidian 1.11.4, the first with Obsidian's own keychain.
- **A renamed settings folder is respected.** The planner used to assume
  Obsidian's settings live in `.obsidian`; it now reads the folder from
  Obsidian, for the folder check and for the `.gitignore` line.

## [0.18.0] - 2026-11-23

ICOR for Life 3.0 moves the planner from `02 Planner` to `06 Planner`, and
Inner World from `04 Inner World` to `02 Inner World`. The planner follows.

### Changed
- **The planner folder is `06 Planner` by default.** If your settings still
  say `02 Planner` and your vault still has that folder, the planner keeps
  using it. Once the vault has `06 Planner` instead, the planner moves to it
  on start and saves the setting. A folder you chose yourself is left as it
  is, and `06 AI Team`, a 2.x folder with the same number, is never taken for
  the planner.
- **The My Life Habits folder the import reads is
  `02 Inner World/My Life/Habits` by default.** The 2.x default stays while
  your vault still has `04 Inner World`, and follows once the vault has
  `02 Inner World`.
- The README names the new folders.

## [0.17.0] - 2026-11-20

### Changed
- **The env file's default place is `.icor-for-life/.env`.** The ICOR for Life
  vault no longer has the `06 AI Team` folder, so the keys file moved to the
  vault's hidden system folder, the same file ICOR for Life - Connect and AI
  Chat read. Obsidian does not index a folder whose name starts with a dot, so
  the planner reads and writes it through the vault adapter only, as before.
  The system folder is made on the first save when it is missing. This only
  matters if you chose the env file in Settings, Secrets; Obsidian's keychain
  is still the default.
- **Existing vaults keep working.** The old default path in `data.json` now
  reads as the new one. While `.icor-for-life/.env` is missing and
  `06 AI Team/AI Team Knowledge/.env` is there, the planner reads and writes
  the old file. Once, at start, it offers to copy the file to the new place;
  the settings tab keeps an "Old keys file" row with the same button. The copy
  is byte for byte and is read back before it is used. The old file is never
  deleted by itself: once the new file exists, the same row offers to move the
  old one to the trash.
- While the env file is selected, it is added to the vault's `.gitignore` too
  (the file in use and the new place), the way Connect has always done.
  No value is ever logged or shown; every new sentence names paths only.

### Fixed
- **Keys stay in Obsidian's keychain.** Planner now needs Obsidian 1.11.4 or
  newer, the first with Obsidian's own keychain. On older versions it used to keep keys in
  plain text without saying so. The env file is still there for a member who
  chooses it in settings.
- **Your words in a task note are never lost.** The note's text is the
  task's description, and the source wins a conflict. When the description
  changed at the source while you had written in the note, your words were
  replaced without a copy. They now go to a note beside the task first,
  named "<task> (your words, <day>)", and a notice says where. If that copy
  cannot be written, the note is left as it is and the task waits for the
  next sync.

## [0.16.3] - 2026-11-17

### Fixed
- **A recurring event that was moved into another week shows up in that week.** A
  calendar event whose single occurrence was moved (a RECURRENCE-ID) to a day in a
  different week disappeared from the board and the upcoming list: the week it
  left dropped the card, and the week it landed in never looked for it. Moves
  within the same week already worked. The planner now also looks at the original
  day of a moved occurrence when the new day (or the event's span) falls in the
  week you are viewing, so the card appears on the day it was moved to.
  Cancelled dates, end dates and occurrence limits still apply. Thanks to
  @Egger1513 for the fix (#58, closes #57).

## [0.16.2] - 2026-09-26

### Fixed
- **A My Life habit note that links only to itself can be imported.** A
  habit note whose planner_habit line named the note itself, not a planner
  habit note, counted as already imported, so it was never offered for
  import and never got its planner note. The import now counts a note as
  imported only when its planner_habit links to a planner habit note that
  exists. A My Life note whose planner note you deleted is offered again;
  nothing is imported unless you tick it. The settings text says the same.
  Thanks to Brian Carroll (@brijcarroll) for the fix (#28, closes #27).
- **Done notes left by tasks deleted before 0.15.0 are cleaned up.** Before
  0.15.0 a task deleted in Todoist or ClickUp was marked done here instead,
  and its note stayed forever. Once per source, the planner asks Todoist and
  ClickUp about your done task notes. A note whose task the source no longer
  has (answer "not found") moves to the system trash, where you can restore
  it. If you switched to another Todoist or ClickUp account, or left a
  shared project, check the trash after the first syncs. The check uses the
  same read-only request as the existing deletion check, within its limit
  of 25 requests per sync, and never writes to Todoist or ClickUp. Thanks
  to Brian Carroll (@brijcarroll) for the fix (#25, closes #24).

## [0.16.1] - 2026-09-23

### Fixed
- **A ClickUp task that only leaves your synced view stays open.** When a
  task was unassigned from you, or was a subtask whose parent was closed, it
  dropped out of what the planner syncs while it was still open in ClickUp,
  and the planner marked its note done. It now asks ClickUp for the task's
  status first: a task that is done or closed is completed here as before,
  and a task that is still open is left exactly as it is. Thanks to Brian
  Carroll (@brijcarroll) for the fix (#18, closes #17).
- **A monthly calendar event on "the third Sunday" stays on the third
  Sunday.** A repeating event defined by a weekday in the month, such as the
  third Sunday or the last Friday, was repeated on the same date as the
  first one, so from the second month on it landed on the wrong day, and a
  moved or cancelled occurrence of it was not matched. The planner now reads
  the weekday rule; an event that repeats on a date of the month works as
  before. Thanks to Matt Zymet (@zymetm) for the fix (#19).

## [0.16.0] - 2026-09-21

### Changed
- Relicensed under MIT. Releases before 0.16.0 remain under the ICOR for Life
  Source-Available License (Code) v1.0.

## [0.15.1] - 2026-09-17

### Fixed
- **Your starred-email notes survive a mailbox rebuild.** Mail servers
  occasionally renumber every message in a mailbox: after a server rebuild,
  a migration to another provider, or a restore from backup, the numbers the
  planner stored point at nothing. The planner used to read that as "every
  starred mail was deleted" and move all of those notes to the trash at
  once, taking the day, the half, the order, the week star and the linked
  note with them. It now checks whether the numbering still holds before it
  believes an answer, and when it does not, it changes nothing and says so
  in plain words instead. Where it can tell which note belongs to which mail
  (by the message's own permanent id) it simply re-matches the note to the
  mail, so nothing is lost and nothing is duplicated. Gmail almost never
  renumbers; other providers do.
- **An edit you type right after a sync is no longer held back.** The
  planner needs to tell its own writing from yours, and it used to do that
  with a three second stopwatch, which meant your edit inside those three
  seconds waited for the next sync, and a slow vault could confuse the two
  in the other direction. It now compares the file itself, which is exact:
  your edit is picked up the moment you make it, however busy the vault is.
- **Nothing the planner scheduled runs after you disable or update it.** A
  pending change on its way to a source and a pending settings save are both
  finished or dropped cleanly when the plugin unloads.

## [0.15.0] - 2026-09-17

### Changed
- **Tasks from a connected source are a mirror.** One rule, stated once and
  true everywhere: complete here and it completes there, edit here and it
  syncs there, changed there and it changes here, deleted there and it
  disappears here. Your own planning is never part of that. The day a card
  sits on, its half of the day, its order, the star for the week and the
  note you linked it to live only in your vault, and no sync touches them.

### Added
- **A task deleted in Todoist or ClickUp now disappears from your vault
  too.** Until now a deleted task left its note behind forever, as a card
  you could not open and could not get rid of, and every attempt to update
  it failed with a message you could do nothing about, over and over, every
  five minutes. The planner now asks the source what happened before it
  decides: a task that was completed is marked done as before, and a task
  that is really gone takes its note with it. The note moves to Obsidian's
  trash, so you can bring it back if you want it. You are told once per
  sync, in plain words, and never with an error code again. The same holds
  for starred email and Outlook flags: a message that is no longer in the
  mailbox takes its note with it.
- **The title of a task now syncs both ways.** Rename a task in its note and
  the new name reaches Todoist or ClickUp, the way the due date, the
  priority and the body already did. Rename it at the source and the note
  follows. If you rename it in both places between two syncs, the source
  wins and your note is updated to match.

### Fixed
- **No more repeating "HTTP 404" messages.** Any write that comes back
  saying the task no longer exists is now understood rather than retried.

### Note
- Nothing you delete in Obsidian is ever deleted at the source. The mirror
  runs one way for deletion: your vault follows the source.

## [0.14.3] - 2026-09-17

### Fixed
- **A task you complete in Todoist or ClickUp can no longer be reopened by
  the planner.** With Complete on source switched on, finishing a task in
  the source app made the planner mark its card done, as it should. What it
  then did wrong: it read its own note back a second later, decided the card
  looked unfinished, and set the task at the source to the first open status
  it could find. In ClickUp that meant a published podcast episode quietly
  went back to `not started`, minutes after it was published, again and
  again. The rule is now stated once and holds everywhere: the source
  always wins. What happens at the source is mirrored into your vault and
  never sent back out, and the planner never changes a status at the source
  to make it agree with a note. Complete on source means exactly one thing,
  which the setting now says in full: checking a card here closes the task
  there, and unchecking a card you had checked reopens it. Nothing else
  crosses. This affected every source that can be completed, Todoist,
  ClickUp, starred email and Outlook flags alike, and the fix is in the one
  place all four go through.

  Two things changed underneath, and either alone would have been enough.
  A sync now says so when it writes to a note, so the note-changed watcher
  can tell the plugin's own hand from your edit. And when a sync marks a
  card done because the source closed it, it writes both completion flags
  at once, so there is no disagreement left for anything to misread.

  Three new tests hold the rule in place, each one first run against the
  old code to prove it catches the problem: a task closed at the source
  now sends nothing back to it, a card you check here sends exactly one
  completion, and with the setting off nothing is sent at all.

## [0.14.2] - 2026-09-16

### Fixed
- **The link under a habit note now points where you expect.** Every
  habit in My Life carries a line reading Schedule and check-ins that
  takes you to its planner note. Because a habit lives in two notes that
  share a name by design, that link was ambiguous, and Obsidian resolved
  it to whichever note was closest, which from My Life meant the note you
  were already reading. It now carries the full planner path, so it opens
  the planner note. Notes written before this release are fixed in place
  the next time you press Import, one line each, once, and nothing else
  in the note moves. A note that already points somewhere is never
  pointed a second time, and a pointer whose planner note has been moved
  out of the planner folder is left exactly as it is, because a link that
  still works beats a tidier one that does not.

  Reported by Brian Carroll in the bug-reports channel.
- Housekeeping: the countdown strip toggles a class instead of an inline
  style, six error handlers say why they swallow, one regex escape
  removed; behaviour unchanged, pinned by a new source-hygiene test.

## [0.14.1] - 2026-09-16

### Fixed
- **A habit lives in two notes: the one in My Life, where you write about
  it, and the one in the planner, where its schedule and its check-ins
  live.** Both notes have the same name, which is the point, but it meant
  the links between them said only the name and not which note they meant.
  Obsidian then guessed, and guessed wrong: Open linked note in the planner
  opened the planner note you were already on, and anything scanning your
  vault read the My Life note as unlinked. Both links now carry the full
  path, taken from the two folders you set, so each one names exactly one
  note. Your existing habits are fixed the next time you run the import:
  each link is rewritten once, nothing else in the note is touched, your
  comments and your text stay exactly as they were, and a link that already
  carries a path is left alone. If there is nothing new to import, pressing
  Import in the plugin settings still fixes the existing links and tells you
  how many; a link whose note is not in the folder is left as it was.

  Reported by Brian Carroll in the bug-reports channel.

## [0.14.0] - 2026-09-15

### Added
- **The week note, and a tab that reads and writes it.** Beside the board
  there is now one note per week in `02 Planner/Weeks/`, holding the two
  things the board could never answer: what you are trying to achieve this
  week, and what would make today a win. Open it from the board, from the
  command palette, or by opening the note itself; it is plain markdown with
  two headings, so writing in it by hand works exactly as well.
- **Weekly priorities.** One line per outcome with a box you tick. Ticking it
  in the tab writes the box in the note, and ticking it in the note shows up
  in the tab. Not tasks: outcomes. A task can serve one.
- **Daily highlights.** One sentence per day, set in the morning and
  confirmed in the evening as done, not done, or left pending. Only today's
  row takes input; the rest of the week shows what it already says, because
  the highlight belongs to the day it was chosen on.
- **The week note is created the first time you put something in it**, and
  never before. A week nobody planned leaves no file behind, and a note
  already there is never overwritten.
- **Link a task to the note it is for.** A card's menu can point a task at a
  project, a key element, or any other note, and open it from the same menu.
  The link lives on the planner side only: nothing is written into the note
  you point at, and no sync run ever changes it, the same way your day
  placement and your pins have always survived a sync.

### Changed
- **A starred task is now "pinned to this week", not a "weekly goal".** The
  tray section reads PINNED THIS WEEK, the tab reads PINNED, the chip on the
  card reads WEEK, and the card menu offers to pin and unpin. Nothing about
  what the star does has changed, and nothing in your notes changed: the
  field in the file keeps its name. The word "goal" now means one thing in
  the suite, the goal note in your own vault.

## [0.13.0] - 2026-09-15

### Fixed
- **Sync no longer marks live tasks as done when it could not read all of
  them.** When a source has more open items than one sync can read in one
  go, the planner used to treat everything it had not seen as finished,
  tick it off in your vault, and, if you had switched on completing at the
  source, close it in Todoist, ClickUp or your mailbox too. It now notices
  when it has only read part of your open list, shows one line on the board
  saying so, and marks nothing done until it has read the whole list. The
  same applies when a mailbox has more starred mail than one read takes,
  when Microsoft hands back a paging link the planner will not follow, and
  when you change your ClickUp filter, so switching subtasks off no longer
  records them as achievements. Everything it did read still lands on the
  board as usual.

  Reported by Ian Slattery in the bug reports channel.

## [0.12.0] - 2026-09-08

### Added
- Where your keys live: a switch in settings between Obsidian's keychain
  (Settings, General, Keychain; the default, unchanged for everyone who
  already has keys there) and an env file inside the vault
  (`06 AI Team/AI Team Knowledge/.env` by default, the path is a setting).
  The env file holds one `KEY=value` line per secret (`TODOIST_TOKEN`,
  `CLICKUP_TOKEN`, `IMAP_PASSWORD`, `OUTLOOK_REFRESH_TOKEN`,
  `OUTLOOK_ACCESS_TOKEN`, and `PLANNER_CALENDAR_<ID>` per pasted
  calendar); the plugin edits exactly that line and leaves every other
  byte of the file as it was.
- Only the selected backend is read. Choosing the other one moves
  nothing by itself; the settings tab shows, per key, where a value
  exists and offers "Move to ..." per key and for all of them at once.
- The env file is read again before every sync, so a line edited by hand
  is picked up without a restart.
- A key is blanked in `data.json` only after its line is on disk in the
  env file. When the file cannot be written, the key stays in `data.json`,
  the settings tab says so once, and the next save that succeeds moves it.

### Changed
- The settings tab and the README call the store by Obsidian's own name
  for it, "Obsidian's keychain (Settings, General, Keychain)". It is still
  never called the operating system's own store, because it is not one.
- On an Obsidian older than 1.11.4 the option for Obsidian's keychain is
  shown but cannot be picked; `data.json` stays the fallback there until the env file is
  chosen, as in every release since 0.9.0.
