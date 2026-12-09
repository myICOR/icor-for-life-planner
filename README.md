# ICOR Planner

**Beta.** ICOR for Life 3.0 is in beta: it shows how the ICOR methodology works in Obsidian, and it will change as we learn. An update can bring breaking changes; before a breaking update touches your notes, ICOR for Life tells you what changes, makes a backup and waits for your OK.

**Works best with the ICOR for Life folder.** ICOR Planner is part of the ICOR for Life suite, and it is built for the free ICOR for Life folder: the scaffold with the folders, the schema, the templates and the AI instructions the plugins share. Get it at [myicor.com/obsidian](https://myicor.com/obsidian). In a vault without that folder, some features won't find what they expect, and things may not work as this README describes.

**Plan your week once, in one place.**

Your tasks are in Todoist, in ClickUp, in starred emails and in four
calendars. Planning a week means re-reading all of them and holding the
answer in your head. This brings them into one board: drag a card onto a
morning or an afternoon, and that part of the week is decided.

Part of the [ICOR for Life](https://myicor.com/obsidian) suite.

## What it is for

Planning fails at the gathering step, not the deciding step. By the time you
have checked four apps you have spent the energy you needed for the actual
choice, and you are choosing from whatever you still remember.

Put everything on one surface and the choice becomes easy, because you can
finally see all of it at once.

Everything lands in your vault as plain markdown notes, so your plan is yours
and readable without this plugin.

## Getting started

The planner works on its own. You do not need an account to start.
You do not need another app either. Open it from its icon in the ribbon on the left and press **+ ADD** on any morning or
afternoon, or run **Add a task** from the command palette (give it a hotkey).

Type the task the way you would say it: "Call the plumber tomorrow afternoon
due friday" is planned tomorrow afternoon, with a due date on Friday. The
planner understands today, tomorrow, weekdays, next week, this weekend, in 3
days, 15.12., morning and afternoon, times like 3pm, how long it takes (30m,
1h, 1h30), and "due" with a day, in English and German. It still reads p1 to
p4 and keeps them; it shows them only when *Show priority labels* is on
(Advanced).

Under the line, **Add a task** shows what it read as chips: the day, Morning
or Afternoon, the project or habit, how long, and Weekly Goal. Each chip opens
a small picker (type to filter, ↑ ↓ and ↵ to choose, esc to close it) and
what you pick there wins over the words; the foot says where it lands,
"Lands on Friday morning". A time like 3pm only picks the half: tasks never
get a clock time.

Tasks you planned on a day that has passed wait at the top of the tray under
LEFT OVER, with **Plan all today**. A card's menu plans it today, tomorrow or
next week, makes it a Weekly Goal, sets its due date and its time, renames
it, and deletes your own.

**By keyboard.** Tab moves from card to card; Enter, the menu key or
Shift+F10 opens the card's menu. The commands **Plan this task today**,
**Plan this task tomorrow**, **Plan this task on a day...**, **Set this
task's time (how long it takes)...** and **Unplan this task** act on the
focused card, or on the task note that is open. None has a hotkey until you
give it one. On a focused card, **W** makes it a Weekly Goal (or no longer
one), the same key the card's menu and Context show; with no card focused, W
shows the week.

The Week, Day, Today and Projects pages share one tab, named for the page it
shows. **Open project...** selects the project in Projects with the keyboard
on its row, so **S** (or **Projects: set status** in the command palette) acts
on it at once; the palette's Projects commands also act on a project note in
front, and Esc in Context goes back to the project's row.

Other apps are optional. Connect them when you want their tasks and events
here too, one at a time, from the settings page.

## What you can connect

**Tasks.** Todoist, ClickUp and Asana. Each has its own block under
**Connections**, at the top of the Planner settings, and each connects the
same way: the first step opens the exact page where the app makes your token,
you copy it, paste it into the block and press **Connect**. The Planner
checks the token with the app before it keeps it, and the block says
"Connected as" your name. Asana works in the workspace you choose (with one
workspace it is chosen for you); ClickUp in every workspace or the one you
choose. Which tasks come in is the same rule for every app (below). A small
"i" beside a setting says in a sentence or two what it does.

**Which tasks are yours.** The same rule in every app: a task assigned to
you; or a task assigned to no one that you created, or that sits in a
project only you use. A task assigned to someone else stays out. The
setting *Also tasks I gave to others* (Advanced) brings in the ones you
created and assigned to someone else, as waiting for them. A task already in
your vault is never closed or removed by this rule; it is left as it is.

| App | Assigned to you | Unassigned, created by you | Unassigned, in a project only you use | You gave it to someone |
| --- | --- | --- | --- | --- |
| Todoist | yes | yes | yes (a project nobody shares) | with the setting |
| ClickUp | yes | yes, among your newest 300 per workspace | not told apart: ClickUp does not say | with the setting, same window |
| Asana | yes | no | no | no |

Asana's search by creator is a paid Asana feature, so the Planner asks
Asana only for the tasks assigned to you.

**Email.** Starred or flagged mail becomes a task. Pick Gmail, iCloud or
Fastmail, type your address and paste an app password (never your account
password; the block links to the page that makes one), then press
**Connect**. Any other IMAP host works too: pick **Other** and fill in the
server details, folded inside the email block. Outlook and Microsoft 365
connect through Microsoft's own sign-in, with an app you register in your
own Microsoft account (**Use my own Microsoft app**, inside the Outlook
block); without one, your Outlook calendar still joins through its published
link, under Calendars.

**Calendars.** As many as you like, one iCal address each: Google, iCloud,
Proton, Outlook or anything else that publishes a feed. **Add calendar**
says where each provider keeps the address. Each gets a name and a colour,
an event in two calendars shows once, and one feed failing leaves the others
working and tells you which one broke.

Every source is optional. Connect none and the board still works. One app
failing (a token it no longer accepts, a busy server) leaves the others
syncing, and the board says which one and why, in plain words.

## The one rule: your notes are a mirror

Tasks from a connected source are a mirror of that source.

- **Complete here and it completes there.** That is the "Complete in ...
  too" switch ("Complete on source"), and it is off until you turn it on.
  It is one switch for every app, shown in each app's block.
- **Edit here and it syncs there.** Title, due date, priority and the note
  body go back to Todoist and ClickUp, behind the "Send edits to ..." switch
  ("Push edits to source"), also off until you turn it on. To Asana go the title, the due date and the note body: Asana has
  no priority, so a priority you set here stays here.
- **Changed there, changed here.** Every sync pulls what changed at the
  source. If the same thing changed on both sides, the source wins.
- **Deleted there, it disappears here.** The note moves to Obsidian's trash,
  where you can get it back.
- **Given to someone else there, left as it is here.** A ClickUp or Asana
  task that is still open but no longer assigned to you stops updating; the
  note stays, untouched, until you remove it.

Your own planning is never part of this. The day a card sits on, its half of
the day, its order, the Weekly Goal star and the note you linked it to live
only in your vault, and no sync touches them. The small mark that says where
a task comes from shows only on synced tasks; your own tasks carry none.

## The board and the tray

The **board** is your week: each day's column has its **Morning** and its
**Afternoon**, two named groups. Drag a card into one and it is scheduled.
A task has a day, a half and an order, never a clock time: there is no
clock line between the halves. Routines and calendar events keep their own
time on themselves. A workday with nothing on it takes a narrow column. Each
task shows its state by its glyph: an open ring, a half-filled ring when its
app says it is under way, a dashed ring while it waits for someone, a filled
tick when done. Your habits are a row at the foot, folded to a count and a
dot per habit until you open it. When the week does not fit, it scrolls
sideways; on a narrow pane one day fills the width, starting on today.

**Plan the day from one view.** Above the days sit the week's **Weekly
Goals**, "2 done · 5 set", each on its day; past five one quiet line says so,
"6 goals, one over five". Under each day's date is its
**Highlight**: the Weekly Goal planned that day. **Set highlight** on today
or tomorrow picks one of the week's Weekly Goals and plans it there. The
**Day** view shows the same for one day.

**Hours per day.** A task can say how long it takes: type "30m" or "1h30"
with it, or pick **Time** on its menu or its page. Each day's head then
shows the hours of its tasks against what a day holds, for example "4h 30m of
6h", and turns the warning colour, with the word "over", when there is more.
The hours a day holds is the setting *Hours per day*, 6 to start
with, so the 4 to 6 hour check of weekly planning is one look at the board.

**Every task has a page.** Click a card and it opens as a dialog: the check
and the title on top, what the task is about under it (the note's text, which
you edit right there), its subtasks, and its properties on the right
(planned, due, time, the note it is for, Weekly Goal, where it comes from;
priority too when *Show priority labels* is on). Each property is the button that changes it. The dialog opens
full size in a tab with the same layout, and a task note opened anywhere else
opens as its page too. **Open as note** shows the plain note; the setting
*Open tasks as task pages* turns the pages off.

**Routines and habits have pages too.** A routine opens with its steps for
the day and a month calendar of how it went: done, partly done, missed or
skipped, a month at a time, with the month's score and the streak. A habit's
check-ins (Open check-ins in the HABITS tab) open the same way. The table in
the note stays the record (a routine's log, a habit's Check-ins); the page
draws it.

The **tray** sits in the right sidebar with four tabs: **Tasks**, **Habits**,
**Agenda** and **Weekly Goals**. **Tasks** holds the tasks not planned yet;
**Jot a task for later** at the foot of My tasks puts one there to drag onto
the week (the board's **Add task**, key N, is the way to add and plan one). **Habits** is where you make and manage your habits;
in a narrow tray it shows as a calendar icon. **Agenda** is today in order:
events, routines and tasks, and today's habits to tick. **Weekly Goals**
lists this week's Weekly Goals. Tasks and Habits are there while the board
is open; beside any other note the tray shows Agenda and Weekly Goals.

**Routines and habits** live here too, so the things you do every week are on
the same surface as the things you only do once.

A **habit** is your own My Life note (`type: habit`, in the habit folder your vault's schema names, `03 My Life/Habits`):
its rhythm and its status are fields on it, set in the HABITS tab, and it
links to the goals it carries. **New habit** lets you pick that goal from your
goals as you make it (type to filter, or leave it empty). The check-ins live in the habit note too: a
**Check-ins** table at its end, one row a day, newest first, which the
planner adds the first time you tick the habit. It writes only that table's
rows, beside the rhythm and status; your own words above it stay as you
wrote them. There is no separate log note and no `07 Planner/Habits` folder:
a vault from before 1.9.0 has its old log notes merged into their habit
notes once (no row is lost, a day both had is kept once), the old notes go
to the trash your Obsidian settings name, and the empty folder goes too.
A vault whose habits lived in the planner before 0.21.0 moves them onto My
Life with one button in the HABITS tab.

## Weekly Goals and PEA

ICOR plans by time, not by labels. **PEA** is the whole method: **Plan**
(when do I do this?), **Execute** (what do I do now?) and **Align** (am I
doing what I should?).

A **Weekly Goal** is a task you choose as one of the week's most important,
up to five a week, one per workday. It is already linked to its project or
habit, so it already serves a goal: choosing it is the planning. **Make it a
Weekly Goal** on a card's menu (or the command **Mark as Weekly Goal**)
stars it; a sixth is refused. Weekly Goals wear a star chip on the board and
sit in the tray's Weekly Goals tab.

The **Highlight of the Day** is the Weekly Goal planned on that day. There
is no separate sentence to write: plan a Weekly Goal on today, or use **Set
today's Highlight**, and it is today's Highlight on the board and the Today
list.

**Align**: a Weekly Goal linked to no project or habit gets one quiet hint
in the week view, so you can link it or choose another.

## Planner and Calendar

The board has two views of the same days. **Planner** is the board above:
your days as morning and afternoon cards. **Calendar** shows the same days
in hours, with your calendar's events where they are. Switch with the
**Planner | Calendar** buttons in the head, the key **V** on the board, or
the command *Switch Planner and Calendar*. You keep your days and your
selected card, and V again brings you back to exactly where you were.

In the Calendar a task never gets a clock time. It keeps its day, its half
of the day and its order, and fills its share of the free time between your
events. When a gap is too full, it says so in amber. Drag a task
into a gap to plan it there (it then comes after that event), or back to the
tray to take it off its day. Events change in your calendar, not here. Pick
Day, 3 days or Week at the top right; on a phone you see one day and swipe
to the next.

## The week note

Beside the board there is one note per week, in `07 Planner/Weeks/`, and a tab
that reads it. Before 1.10.0 it held the week's priorities and highlights;
since 1.10.0 those are Weekly Goals on your tasks, and nothing new is written
to the note. What it already holds stays as you wrote it and shows, muted,
beside the Weekly Goals. It held two things:

**Weekly priorities.** What you are trying to achieve this week, one line
each, with a box you tick when it is done. Not tasks: outcomes. A task can
serve one.

**Daily highlights.** One sentence per day: the one thing that, if it happens,
makes the day a win. You set it in the morning and confirm it in the evening,
done or not done. Today's row and tomorrow's take input, so tomorrow's can be
set the evening before; the rest of the week is what it already says. The
board shows the same: the priorities above the days, each highlight on its
day.

The note is plain markdown with two headings, and the tab reads exactly what
you wrote. Since 1.10.0 the Planner makes no new week notes.

## The daily page's side

Open a daily note and the Planner's part of the side sits beside it (the column, its fold and its keys come from the ICOR kit; ICOR Focus and ICOR Journal add their parts when they are on). In **Agenda**: the status line ("4h 10m of 6h · 3 of 8 done · Habits 1 of 2"), the day's Highlight in gold (or "Choose today's Highlight"), **Not done this morning** from the midday point, **Morning**, **Afternoon**, **Left over** and **Due**. In **Focus**: the Weekly Goals line. Rows that ask for a decision have a **Move** button: Do now (the top of the afternoon) or Today, Tomorrow, Next week, Pick a day…, Mark done, Drop (your own tasks) or Open in your app. Each move applies at once with Undo. With the side focused: A, T, N, M, D, ⌘↵ and "." for the menu; Esc goes back to the note. The midday point is the afternoon routine's start; without one, the setting **Midday point** (12:30). Folds are kept in the Planner's settings.

## Linking a task to a note

A card's menu can point it at the note the work is really for, usually a
project or a key element. The link lives on the planner side only, nothing is
written into the note you point at, and no sync run ever changes it.

## Tasks and Speedies, and the Today list

**A Speedy takes under 15 minutes; a Task takes 15 minutes or more.** That
is the ICOR way to keep a day honest: Speedies need only their day, and you
do them together, in a batch, in the shallow-work blocks of your day (your
morning and afternoon routines), never scattered between the deep work. A
day holds 7 to 10 things, Speedies included.

Type "speedy" with a task, or a time under 15 minutes ("Pay the invoice
today 5m"), and it is a Speedy; type "task" and it is a Task, however short.
"as a speedy" and "as a task" work too. The word counts only at the end of
the line or right next to a duration ("Reply to the plumber speedy 10m",
"Call the bank tomorrow speedy 5m"); anywhere else, or after "the", "a" or
"my", it is part of the title ("Plan the task list review friday 1h" is a
task called "Plan the task list review"). "#speedy" counts anywhere. A card's menu, the task page (Kind) and the
commands **Make this task a Speedy** and **Make this Speedy a Task** switch
it; a Speedy's card says so, and clicking that word makes it a Task again.
For a Todoist or ClickUp task the label `speedy` is the same thing: added
there, it is a Speedy here, and with **Send edits** on, switching
it here sets the label there. An Asana task with the tag `speedy` is a
Speedy here too; switching it here stays here, since the Planner makes no
tags in your Asana workspace.

**The Today list** (press **Today** beside Week and Day, or run **Open the
Today list**) shows the day the calm way. On top, the day's Highlight, the
Weekly Goal planned today: press **H** (or **Set today's Highlight**) to
choose one of the week's Weekly Goals, and tick it from its box. Then a card with the hours planned
against the hours a day holds, split into deep work (Tasks) and shallow work
(Speedies), and how many things are on the day; your Tasks with their project
and their time, the day's Highlight badged on its row; then your Speedies in
their blocks, the ones not in a block yet, and what is left over from earlier
days. Each day on the board says the same in its head, and a quiet note when
a day holds more than 10 things.

**Speedy blocks.** A morning or an afternoon routine holds Speedies (a
routine's menu switches that: **Holds Speedies**); add blocks of your own
with **New Speedy block...** ("Speedies 16:30 30m") or in the settings.
Move a Speedy into a block from its menu (**Move to a Speedy block...**) or
the command of the same name. On the Today list a block you did not name goes by its time ("16:30 block"). **Do my Speedies** opens a block as a quick
checklist: Space or Enter ticks and goes on, the arrows move, Escape leaves,
and at the end it says what is left today. On the Today list, **S** opens it
on the block you are in (or the next one with Speedies to do); that block's
button shows the S.

**Your tasks without the Planner.** The Planner puts a `Tasks.base` in its
folder (`07 Planner/Tasks.base`, once, never over a file you have): a table
of Obsidian's own Bases with your open tasks, their day, time, project and
kind, and a Done box you can tick with the Planner turned off.

## Projects

**A small project tool for your life's projects.** Press **Projects** beside
Week and Day on the board, or run **Open projects** (or **Open project...** to
jump to one by name). On the left are your projects, the notes of the project
type in My Life, grouped by the goal each serves, with the goal's Key Element
and how many tasks are still open. **Started** shows by default; **Drafts**,
**Paused**, **Finished** and **All** show the others. Click a project, or move
with the arrow keys and press Enter.

In the middle is the project: its goal and Key Elements (each opens its
note), its status (Draft, Started, Paused, Finished or Dropped, changed right
there), **Open the project note**, and a field to add a task to it. As you
type, the field lists the open tasks from every source whose title matches
and that are not in this project yet: pick one (the arrows and Enter, or a
click) and it is linked to the project. The last row, **Create "…"**, makes
a new task the way you would say it ("Order timber tomorrow morning 1h"),
linked to the project. Its tasks sit under Overdue, Today, Upcoming and No
date, with the finished ones folded under Done. Each row shows when it is
planned, when it is due, how long it takes and, for a synced task, where it
comes from.

Click a task, or press Enter on it, and it opens on the right: its title,
when, how long, the note it is for, and its **description**,
which is the task note's text in an Obsidian editor. Type `[[` to link a note
from your vault, and the editor's other helpers (like the @ mentions of ICOR
Objects) work there too. It saves as you type; for a Todoist, ClickUp or
Asana task the description goes back to the source when **Push edits to
source** is on.
Escape closes the task; on a phone, Projects shows one column at a time
(projects, a project, a task) with a way back.

A task belongs to a project when it is linked to the project note, the same
link **Link a note** on a card's menu makes. **Add a task to this project**
adds one from the command palette, to the project that is open.

**Tasks from Todoist, ClickUp or Asana can land in a project.** Under the
project's name, **Tasks from Todoist, ClickUp or Asana land here...** lets
you pick a Todoist project, a ClickUp list or an Asana project (the Planner
settings have the same choice under Projects; an Asana project appears there
after the first sync that brings a task from it). Each new task from there then arrives linked to your project. Tasks
already in your vault keep the link they have.

**Projects from your apps.** With *Projects from your apps* on (it is, to
start with), every Todoist project, ClickUp list and Asana project that holds
a task of yours shows in the Projects sidebar under **From your apps**. Each
has **Link**, to link it to one of your project notes (its tasks with no link
yet get this one), and **Make it a project**, which makes a Draft project note
with the app's link in `external_links` and links it. No project note is made
on its own.

## For other plugins

Other ICOR for Life plugins can add a task the way **Add a task** does:

```js
const planner = app.plugins.plugins["icor-for-life-planner"];
if (planner?.api?.addTask) {
  const { path } = await planner.api.addTask({
    title: "Call the plumber",           // the task's words, without the date words
    when: "tomorrow morning",            // optional: what the add field reads
    linkedNote: "03 My Life/Projects/Shed.md", // optional: the note it is for
    durationMinutes: 45,                 // optional: how long it takes
    source: "objects",                   // optional: who asked
  });
}
```

`api.version` is `"1.1"` since 1.13.0 (it was `"1"`; nothing of `"1"`
changed, so feature-detect the call you need, `planner?.api?.setKind`,
rather than compare the version). The task is a note in `07 Planner/Manual/`,
the same as one typed into the planner, linked to `linkedNote` when given,
named by its title (see below). Without a title the call is refused with an
error. `addTask` also takes `kind: "task" | "speedy"`.

To fill in a dialog of your own first, `api.parse(text)` reads a line the way
the add field does and plans nothing:

```js
planner.api.parse("Order timber for the [[Garden Shed]] tomorrow morning");
// { title: "Order timber for the Garden Shed", when: "tomorrow morning",
//   plannedDay: "<tomorrow, YYYY-MM-DD>", plannedHalf: "am",
//   durationMinutes: null, priority: null, kind: null }
planner.api.parse("Reply to the plumber speedy 10m");
// { title: "Reply to the plumber", when: null, plannedDay: null,
//   plannedHalf: null, durationMinutes: 10, priority: null, kind: "speedy" }
```

Links become the words they show, a list or task mark at the start is left
off, and `when` holds the words that plan it (day, half, priority, due), so
`addTask({ title, when, durationMinutes })` plans what `parse` read; `when`
is null when the line names no day, half, priority or due date. `kind` is
`"speedy"` when the line says so or takes under 15 minutes, `"task"` when it
says "task", else null; the kind word is in neither `title` nor `when`, and
it counts only where the add field counts it (above: at the end of the line
or next to a duration).

Since 1.3.0 the planner also answers what ICOR Focus, the AI and the other
plugins ask about your days and projects. A Task is `{ path, title, done,
plannedDay, plannedHalf, durationMinutes, due, priority, source, linkedNote }`,
with `linkedNote` the path of the note it is for.

```js
await planner.api.today();      // { date, highlight, weeklyGoals, weeklyGoalCount, weeklyGoalLimit,
                                //   legacy, plannedMinutes, capacityMinutes, tasks, routines, habits }
await planner.api.week("2026-W49"); // { week, weeklyGoals, weeklyGoalCount, weeklyGoalLimit, legacy,
                                //   days: [{ date, plannedMinutes, tasks }] }
planner.api.projects({ status: "active" }); // [{ path, title, status, goal, keyElements,
                                //   openTasks, overdueTasks, nextTask, lastActivity }]
planner.api.projectTasks("03 My Life/Projects/Shed.md"); // [Task]
planner.api.events(7);          // [{ title, start, end, allDay, calendar }], from the calendar
await planner.api.setTask(path, { done, plannedDay, plannedHalf, durationMinutes, linkedNote, title, speedyBlock, due });
```

Since 1.4.0 a Task also says its `kind` (`task` or `speedy`), `today()`
adds `deepMinutes`, `shallowMinutes` and `count`, and three more calls
round it off:

```js
await planner.api.open("today");      // "today", "week", "day", "projects", "tray", "week-note", or { project: path }
await planner.api.newHabit({ name: "Walk", cadence: "daily", goal: "03 My Life/Goals/Health.md" }); // { path }
await planner.api.habit("03 My Life/Habits/Walk.md"); // { path, name, streak, last }
await planner.api.addRoutine({ name: "Weekly review", routineType: "afternoon", start: "16:00", end: "16:45",
  weekdays: ["fri"], steps: ["Clear the inbox", "Plan next week"], speedies: true }); // { path }
```

Since 1.5.0 `api.open({ view, date })` opens the board, the Today list or
the week note on the day `date` names (`"2026-12-16"`), the week that holds
it; without a date, or with one that is no day, on today:

```js
await planner.api.open({ view: "week", date: "2026-12-16" }); // "week", "day", "today" or "week-note"
```

Since 1.5.1 `{ view: "projects", path }` opens Projects on the project note at
`path`, as `{ project: path }` does:

```js
await planner.api.open({ view: "projects", path: "03 My Life/Projects/Garden Shed.md" });
```

`addRoutine` makes the same note as **New routine**; what it is not given
is what New routine starts with (the type's times from the settings, the
default weekdays, one step). `newHabit` and `addRoutine` take the name as
`name` or `title`.

Since 1.6.1 a Speedy can be moved into a shallow-work block through the
API, as from its menu (**Move to a Speedy block...**). `api.speedyBlocks(day)`
lists the day's blocks (today without a day); `setTask`'s `speedyBlock` takes
a block's `id`, its name ("Speedies", when one block has it), its start
("16:30") or both ("Speedies, 16:30"), and `null` takes the Speedy out again
(it stays on its day). The block is one of the day the patch plans, else the
task's own day, else today; a task put in a block becomes a Speedy. A block
the day does not have is refused with an error that names the day's blocks.
A Task says its block as `speedyBlock` (the id, or null).

```js
planner.api.speedyBlocks("2026-12-02");
// [{ id: "routine:07 Planner/Routines/Morning.md", name: "Morning", start: "07:00", minutes: 60, kind: "routine" },
//  { id: "block:k3x9", name: "Speedies", start: "16:30", minutes: 30, kind: "block" }]
await planner.api.setTask(path, { plannedDay: "2026-12-02", speedyBlock: "Speedies" });
await planner.api.setTask(path, { speedyBlock: null });
```

Since 1.6.0 the Planner says when its notes change, so a view of yours can
refresh: `api.onChange(cb)` calls `cb` after a task, routine, habit or week
note is created, changed, renamed or deleted, and returns the function that
stops it (call it in your plugin's `onunload`). The same detail goes out as
the workspace event `icor-planner:changed`, for a plugin that would rather
not hold the API:

```js
const off = planner.api.onChange(({ paths, kinds }) => {
  // paths: the notes that changed since the last event, sorted (a rename names both)
  // kinds: which of "task", "routine", "habit", "week" they are
  if (kinds.includes("task")) refreshProjectCard();
});
this.register(off);
// or, without the API:
this.registerEvent(this.app.workspace.on("icor-planner:changed", ({ paths, kinds }) => { /* ... */ }));
```

When the day turns (at midnight, or when the window wakes on a new day) the
listeners hear `{ paths: [], kinds: ["day"], day: "2026-12-03" }`, so a view
that shows today can move to the new one.

Changes are gathered for a quarter of a second and told once, after the
Planner's own views have re-read and Obsidian's metadata cache has the new
note, so `api.projectTasks()` called from the listener already sees a task
that was just added. A listener that throws does not stop the others.

Since 1.10.0 the week is planned with Weekly Goals. `today()` and `week()`
return `weeklyGoals` (`[{ path, title, done, plannedDay, linkedNote,
aligned }]`, `aligned` when it is linked to a project or a habit),
`weeklyGoalCount` and `weeklyGoalLimit` (5); `today().highlight` is today's
Weekly Goal in that shape, or null. The week note's lines from before 1.10.0
are under `legacy`, read only: `today().legacy` is `{ priorities: [{ text,
done }], highlight: { text, done } }`, `week().legacy` is `{ priorities,
highlights: [{ date, text, done }] }`. Five more calls:

```js
planner.api.searchTasks("timber", { notInProject: "03 My Life/Projects/Shed.md", limit: 8 }); // [Task], best match first
await planner.api.linkTask(path, "03 My Life/Projects/Shed.md"); // links a task to a note
planner.api.appProjects(); // [{ source, id, name, url, myTaskCount, linkedProject }], from the last syncs
await planner.api.linkAppProject("todoist", "6Jf8VQXxpwv56VQ7", "03 My Life/Projects/Shed.md"); // number of tasks linked
await planner.api.makeProjectFromApp("clickup", "901234"); // path of the new Draft project note
```

`api.today()` and `api.week()` read the week note, so they return a promise.
A project's status is `draft`, `active`, `paused`, `done` or `dropped`
(shown as Draft, Started, Paused, Finished, Dropped); `projects()` without a
status lists them all. A task of a draft project is left out of `today()` and
`week()`. `setTask` changes a task through the same writes as the board, so
a Todoist, ClickUp or Asana task's edit goes back to its source the same way.

## Where your keys live

One setting decides whether your keys stay on this device or follow the vault
to every device you sync. The setting explains both options in plain words
before you choose. It is one setting for every ICOR plugin, under
**Advanced**, **Keys**, and when you change it the Planner moves its own keys
there.

Keys are held in Obsidian's own keychain, outside your notes.

If you choose the file instead, it is `.icor-for-life/.env`, in the vault's
hidden system folder, the same file ICOR Connect and ICOR Agents use.
Obsidian's file list does not show that folder. A vault from ICOR for Life
2.x that still keeps the file in its old AI folder keeps working: the planner
reads it there, and its settings offer to copy it to the new place. The old
file stays until you remove it.

Since 1.13.0 (`api.version` `"1.1"`, for ICOR Objects' inline objects) a
caller sets a task's kind the way the card's toggle does, and puts a Speedy
in one of the day's Speedy buckets. A `task` is the task note's path or its
id (`external_id`: `manual-…`, or the app's id).

```js
await planner.api.setTask(path, { kind: "speedy" }); // or "task"; any other kind is refused before any write
await planner.api.setKind(task, "speedy");            // the same, by path or id; resolves to the kind
planner.api.speedyBuckets("2026-12-02");              // today without a date
// [{ id: "routine:07 Planner/Routines/Morning.md", name: "Morning", time: "07:00", minutes: 60, kind: "routine" },
//  { id: "block:k3x9", name: "Speedies", time: "16:30", minutes: 30, kind: "block" }]
await planner.api.moveToBucket(task, "block:k3x9");   // or the bucket's name or time; resolves to { path, bucket }
await planner.api.moveToBucket(task, "16:30", "2026-12-03"); // a bucket of another day: planned on that day
await planner.api.moveToBucket(task, null);           // out of its bucket; it stays on its day
```

A bucket is a shallow-work block of the day: a routine marked *Holds
Speedies* (the morning and afternoon routines to start with) or a block
added in the settings ("Speedies 16:30 30m"). `speedyBuckets` is
`speedyBlocks` with the start called `time`; an empty list means the day has
none. A task moved into a bucket is planned on the bucket's day (the date
given, else the task's own day, else today) in the bucket's half, and is a
Speedy from then on; a bucket the day does not have is refused with an error
that names the day's buckets. In a `setTask` patch, `kind` is set before
`speedyBlock`, so a task put in a block is a Speedy whatever `kind` said.

Since 1.17.0 (`api.version` `"1.2"`), `day(date)` gives one day as the daily page's side draws it: `{ date, isToday, afterMidday, middayPoint, highlight, plannedMinutes, capacityMinutes, count, done, habits, weeklyGoals, allDay, notDoneThisMorning, morning, afternoon, leftOver, due }`. `morning` and `afternoon` are the day in order: `{ kind: "task", task }`, `{ kind: "event", title, start, end }` and `{ kind: "routine", path, name, routineType, start, end, speedies }` (a routine's Speedies are counted on it). Left over and Due are filled on today only.

Since 1.25.0 (`api.version` `"1.3"`), `generation()` is a number that moves whenever anything the API answers may have changed: a task, a project, a goal, a Key Element, a habit, a routine, a week note, the calendar, the settings or the day. While it stays the same, every call answers the same (apart from what follows the clock within a day: `day()`'s `afterMidday` and `notDoneThisMorning`), so a caller can keep what it asked for until it moves. It reads nothing. The answers themselves come from one index of the vault that Obsidian's events keep current (a note changed, made, deleted or renamed), so `projects()`, `projectTasks()`, `navItem()` and the rest answer in a millisecond or two at 20,000 notes, and right after a change they answer the new state.

Since 2.0.3 (`api.version` `"1.4"`), another plugin can let the member change a task with the Planner's own pickers (ICOR Focus does this for Status, Due and Project on Home and in Context). `task(path)` answers the task as the other calls do, plus `editable` (`{ status, due, plan, link }`: what may change; a synced task's due date only when its app takes the change). `editTask(path, field, at)` opens the Planner's picker for `'status'` (Open or Done, with Undo), `'due'` (Today, Tomorrow, Friday, Next week, Another day…, No due date), `'plan'` (the Planned row's menu) beside `at`, an element or `{ x, y }`, or `'link'` (a dialog: find a project or habit, make a new Draft project from the typed name, or No project); it answers `false` and opens nothing for a field that cannot change. `setTask`'s `due` takes `"YYYY-MM-DD"` or `null` and refuses a synced task's due date its app keeps.

```js
const t = planner.api.task(path);               // { title, due, linkedNote, …, editable: { status, due, plan, link } }
planner.api.editTask(path, "due", rowElement);  // the Planner's due-date menu under the row
await planner.api.setTask(path, { due: "2026-12-12" });
```

**Task names.** A task note is named by its title alone,
`Call the plumber.md`, whether you made it in Obsidian (Add a task, a lane's
add row, `api.addTask`) or it came from a connected app (since 1.14.0); only
when that name is taken (by another task, or by any note in the vault, so a
project *Garden Shed* keeps `[[Garden Shed]]` to itself) does `" (2)"` go
after it. A title changed on the card or at the source renames the note, and
links follow. Since 1.14.0 the Planner writes no title into `aliases`:
Obsidian's Quick Switcher lists a note once for its name and once more for
every alias, so the 1.13 alias showed each task twice. Notes from before
keep their names until you run **Name task notes by their titles** (command
palette): it names old notes like `Order toner (manual-mw54f4lc-67f0aa).md`
by their title and takes the Planner's title alias off every task note,
keeping any alias you added. It renames through Obsidian, so it runs only
while *Settings → Files and links → Automatically update internal links* is
on, and links follow. Nothing runs on its own. The Planner finds a task by
the `source` and `external_id` in the note, never by its file name.

**Done in the note.** Ticking a task writes `status: done` and
`done_local: true` into its note (since 1.14.0), so a Base, ICOR Agents or
another AI reading the note sees a done task; `done_here: true` beside them
says the status is your tick, not the app's, so the sync still knows the
task is open at the source until it closes there. Unticking writes
`status: open` again.

## What it touches

**Your vault.** Every task, event and routine becomes a plain markdown note
in `07 Planner/`. A habit is your own note in My Life: the planner writes
its rhythm and status, and its check-ins as rows of the Check-ins table at
the end of the note, nothing else.
You can read and edit them without this plugin. A folder inside `07 Planner/`
is made when the first note goes into it, never before: your own tasks go to
`Manual`, a connected app's to its own folder, the week notes to `Weeks`.
A vault from ICOR for Life 2.x keeps its own planner folder until the vault
moves to `07 Planner`; the planner folder is a setting.

**The services you connect, and only those.** With a key configured it talks
to Todoist, ClickUp, Asana, your own IMAP host, the iCal addresses you
paste, and Microsoft's sign-in if you use Outlook. Nothing passes through myICOR: your
Microsoft registration is yours, and so are the tokens.

**The list of your notes.** To know your projects, habits, goals and the
notes a task links to, it goes through the vault's list of markdown files
and the properties Obsidian has already read from them, when the planner
starts and again every few minutes while the window is idle. It reads a
note's text only when it shows or changes that note (its own notes in the
planner folder, a habit's check-ins, the project template when you make a
project). None of it leaves your vault.

**The clipboard, only when you press Copy code.** Signing in to Outlook
shows a device code with a Copy code button, which puts that code on the
clipboard. The planner never reads the clipboard.

**It reads by default.** It writes back only what you switched on:
completing a task or clearing an email flag ("Complete on source"), and
title, due date, priority and body edits ("Push edits to source"). Both are
off until you turn them on. Both switches are in each app's block under
Connections. It never deletes anything at a source.

Without a key for a source, that source is simply off.

## Good to know

- **Desktop and mobile.**
- **Proton Mail** connects through Proton Bridge, which must be running.
- **Outlook** flagged email needs about ten minutes of one-time setup in your
  own Microsoft account (**Use my own Microsoft app**, in the Outlook block);
  there is a step-by-step guide in `docs/`. Your Outlook calendar works
  without it, through its published link.
- **Beta.** In daily use in a real vault, and you will find rough edges.
  Questions and ideas go in the
  [planner channel](https://app.myicor.com/icor-for-life?channel=planner);
  defects go in
  [bug reports](https://app.myicor.com/icor-for-life?channel=bug-reports).

## Support

What myICOR supports: the plugin as published in a tagged release, on the
current version, installed from that release. Bugs go to this repo's issues,
security reports to the process in `SECURITY.md`.

What the community maintains: anything marked community-maintained, including
community source adapters. We review it before it is merged. We do not support
it, we cannot promise it keeps working, and it can be disabled or removed in
any release.

What is yours: your own changes, your fork, your local patch. Please reproduce
the problem on a clean install of the current release before reporting it.

## Part of the ICOR for Life suite

ICOR Planner is one of the plugins of [ICOR for Life](https://myicor.com/obsidian): your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- [ICOR Objects](https://github.com/myICOR/icor-for-life-objects): your notes as connected objects, each of the right type in its folder.
- [ICOR Journal](https://github.com/myICOR/icor-for-life-journal): your journal entries as a calm journal you can browse.
- **ICOR Planner** (this plugin): your week on one board, with tasks, starred email and calendars.
- [ICOR Agents](https://community.obsidian.md/plugins/icor-for-life-chat): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- [ICOR SQLite Viewer](https://github.com/myICOR/icor-for-life-sqlite-viewer): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com/obsidian](https://myicor.com/obsidian).

## Licence

Source available, not open source: this plugin is under the [PolyForm Shield License 1.0.0](LICENSE), held by Paperless Movement, S.L. (myICOR).

In plain words:

- **Use it for anything**: privately, at work, in your business, free of charge.
- **Change it** for your own use, and share your changes with the people you help.
- **Don't build a competing product or service on it**: no plugin, app, suite, course or coaching service, free or paid, that does what ICOR for Life or myICOR does. Coaching and setting up ICOR for Life for others is part of the myICOR membership.

Versions released before 0.25.4 stay under the MIT License, as they were published.
Releases before 0.16.0 stay under the ICOR for Life Source-Available License (Code) v1.0 they were published with.
Changes contributed from outside before 0.25.4 keep their MIT notice; see `NOTICE-mit.md`.

The licence covers the code only. "ICOR", "ICOR for Life", "myICOR" and
"Paperless Movement" are trademarks of Paperless Movement, S.L.; a fork needs
its own plugin id and name. See `TRADEMARK.md`.

Contributions are welcome as pull requests under the same terms as the
project, the PolyForm Shield License 1.0.0, with a DCO sign-off on every
commit. See `CONTRIBUTING.md`.

Bundled third-party components keep their own licences; see
`THIRD-PARTY-NOTICES.md`.
