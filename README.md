# ICOR Planner

**Plan your week once, in one place.**

Your tasks are in Todoist, in ClickUp, in starred emails and in four
calendars. Planning a week means re-reading all of them and holding the
answer in your head. This brings them into one board: drag a card onto a
morning or an afternoon, and that part of the week is decided.

Part of the [ICOR for Life](https://myicor.com) suite.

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
p2 due friday" is planned tomorrow afternoon, with priority 2 and a due date
on Friday. The planner understands today, tomorrow, weekdays, next week, this
weekend, in 3 days, 15.12., morning and afternoon, times like 3pm, p1 to p4,
and "due" with a day, in English and German.

Tasks you planned on a day that has passed wait at the top of the tray under
LEFT OVER, with **Plan all today**. A card's menu plans it today, tomorrow or
next week, sets its priority and due date, renames it, and deletes your own.

Other apps are optional. Connect them when you want their tasks and events
here too, one at a time, from the settings page.

## What you can connect

**Tasks.** Todoist and ClickUp.

**Email.** Starred or flagged mail becomes a task. Gmail, iCloud and Fastmail
have one-click presets and ask for an app password, never your account
password. Any other IMAP host works by typing it in. Outlook and Microsoft
365 connect through their own sign-in.

**Calendars.** As many as you like, one iCal address each: Google, iCloud,
Proton, Outlook or anything else that publishes a feed. Each gets a name and
a colour, an event in two calendars shows once, and one feed failing leaves
the others working and tells you which one broke.

Every source is optional. Connect none and the board still works.

## The one rule: your notes are a mirror

Tasks from a connected source are a mirror of that source.

- **Complete here and it completes there.** That is the "Complete on source"
  switch, and it is off until you turn it on.
- **Edit here and it syncs there.** Title, due date, priority and the note
  body go back to Todoist and ClickUp, behind the "Push edits to source"
  switch.
- **Changed there, changed here.** Every sync pulls what changed at the
  source. If the same thing changed on both sides, the source wins.
- **Deleted there, it disappears here.** The note moves to Obsidian's trash,
  where you can get it back.

Your own planning is never part of this. The day a card sits on, its half of
the day, its order, the star for the week and the note you linked it to live
only in your vault, and no sync touches them.

## The board and the tray

The **board** is your week: each day a morning card and an afternoon card.
Drag a card onto one and it is scheduled. Between them, on the board's own
ground, one line runs across the whole week where the morning ends: the
split time, or your lunch break when it is on. Your habits are a row at the
foot, folded to a count and a dot per habit until you open it. When the
week does not fit, it scrolls sideways; on a narrow pane one day fills the
width, starting on today.

**Every task has a page.** Click a card and it opens as a dialog: the check
and the title on top, what the task is about under it (the note's text, which
you edit right there), its subtasks, and its properties on the right
(planned, due, priority, the note it is for, pinned to the week, where it
comes from). Each property is the button that changes it. The dialog opens
full size in a tab with the same layout, and a task note opened anywhere else
opens as its page too. **Open as note** shows the plain note; the setting
*Open tasks as task pages* turns the pages off.

**Routines and habits have pages too.** A routine opens with its steps for
the day and a month calendar of how it went: done, partly done, missed or
skipped, a month at a time, with the month's score and the streak. A habit's
check-ins (Open check-ins in the HABITS tab) open the same way. The log
table in the note stays the record; the page draws it.

The **tray** sits in the right sidebar with four tabs: unscheduled tasks,
your calendar, your routines and your habits.

**Routines and habits** live here too, so the things you do every week are on
the same surface as the things you only do once.

A **habit** is your own My Life note (`type: habit`, in `02 My Life/Habits`):
its rhythm and its status are fields on it, set in the HABITS tab, and it
links to the goals it carries. The planner keeps the check-ins in a log note
per habit under `07 Planner/Habits`, and never writes your habit note's text.
A vault whose habits lived in the planner before 0.21.0 moves them onto My
Life with one button in the HABITS tab.

Any card can be **pinned to this week** from its menu. Pinned cards sit at the
top of the tray under PINNED THIS WEEK and wear a WEEK chip on the board.

## The week note

Beside the board there is one note per week, in `07 Planner/Weeks/`, and a tab
that reads and writes it. It holds two things.

**Weekly priorities.** What you are trying to achieve this week, one line
each, with a box you tick when it is done. Not tasks: outcomes. A task can
serve one.

**Daily highlights.** One sentence per day: the one thing that, if it happens,
makes the day a win. You set it in the morning and confirm it in the evening,
done or not done. Only today's row takes input; the rest of the week is what
it already says.

The note is plain markdown with two headings, so you can write in it by hand
and the tab reads exactly what you wrote. It is created the first time you put
something in it, and never before.

## Linking a task to a note

A card's menu can point it at the note the work is really for, usually a
project or a key element. The link lives on the planner side only, nothing is
written into the note you point at, and no sync run ever changes it.

## Where your keys live

One setting decides whether your keys stay on this device or follow the vault
to every device you sync. The setting explains both options in plain words
before you choose.

Keys are held in Obsidian's own keychain, outside your notes.

If you choose the file instead, it is `.icor-for-life/.env`, in the vault's
hidden system folder, the same file ICOR Connect and AI Chat use.
Obsidian's file list does not show that folder. A vault that still keeps the
file in the old `06 AI Team` folder keeps working: the planner reads it there,
and its settings offer to copy it to the new place. The old file stays until
you remove it.

## What it touches

**Your vault.** Every task, event and routine becomes a plain markdown note
in `07 Planner/`, and so does each habit's check-in log; the habit itself is
your note in My Life, where the planner writes only its rhythm and status. You can read and edit them without this plugin. A vault
that still has the ICOR for Life 2.x folder `02 Planner` (or `06 Planner` from
early 3.0) keeps using it until the vault moves to `07 Planner`; the planner
folder is a setting.

**The services you connect, and only those.** With a key configured it talks
to Todoist, ClickUp, your own IMAP host, the iCal addresses you paste, and
Microsoft's sign-in if you use Outlook. Nothing passes through myICOR: your
Microsoft registration is yours, and so are the tokens.

**It reads by default.** It writes back only what you switched on:
completing a task or clearing an email flag ("Complete on source"), and
title, due date, priority and body edits ("Push edits to source"). Both are
off until you turn them on. It never deletes anything at a source.

Without a key for a source, that source is simply off.

## Good to know

- **Desktop and mobile.**
- **Proton Mail** connects through Proton Bridge, which must be running.
- **Outlook** needs about ten minutes of one-time setup in your own Microsoft
  account; there is a step-by-step guide in `docs/`.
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

ICOR Planner is one of the plugins of ICOR for Life: your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- [ICOR Objects](https://github.com/myICOR/icor-for-life-objects): your notes as connected objects, each of the right type in its folder.
- [ICOR Journal](https://github.com/myICOR/icor-for-life-journal): your journal entries as a calm journal you can browse.
- **ICOR Planner** (this plugin): your week on one board, with tasks, starred email and calendars.
- [ICOR AI Chat](https://community.obsidian.md/plugins/icor-for-life-chat): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- [ICOR SQLite Viewer](https://github.com/myICOR/icor-for-life-sqlite-viewer): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com](https://myicor.com).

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
