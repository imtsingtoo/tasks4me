<p align="center">
  <img src="build/logo/logo-120.png" width="112" alt="">
</p>

<h1 align="center">tasks4me</h1>

<p align="center">A desktop app for <strong>Google Tasks</strong> on macOS, because Google never shipped one.</p>

<p align="center">
  <img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue">
</p>

Google Tasks is the source of truth. Everything you change here goes straight to
the API, so it shows up on your phone before you've put your laptop down. The
shape borrows from Microsoft To Do — a list sidebar, a **My Day** working set,
and a detail pane — without the parts you never used.

## Download

Get the latest `.dmg` from [**Releases**](../../releases) — `arm64` for Apple
Silicon, `x64` for Intel — and drag **tasks4me** into Applications.

**First launch needs one extra step.** Builds are signed *ad hoc*: a real
signature, but not one from Apple, because a Developer ID costs $99/year. So
Gatekeeper asks once:

> **Right-click tasks4me.app → Open → Open**

Or open it normally and allow it under **System Settings → Privacy & Security →
Open Anyway**. Once only — after that it launches like anything else.

Then click **Sign in with Google**. Google requires sign-in to happen in a real
browser; approve it there and the window comes back on its own.

## Features

| | |
|---|---|
| **My Day** | A daily working set that clears each morning |
| **My Day on your phone** | Anything in My Day is starred in Google Tasks, so the Starred tab is today's list |
| **Important** | Mark tasks into their own view, on this Mac |
| **Planned** | Everything with a due date, grouped Overdue / Today / Tomorrow / This week / Later |
| **All Tasks** | One flat view across every list |
| **Lists** | Create, rename, delete, with live open-task counts |
| **Steps** | Real subtasks, nested in Google, counted as "1 of 2" on the parent |
| **Repeating routines** | A repeat carries its steps to the next occurrence, unticked; mark a step *Just today* to leave it behind |
| **Series edits** | Change the schedule and every occurrence follows; delete one and the whole series goes |
| **Repeat** | Daily, weekdays, weekly, monthly, yearly, or your own pick of weekdays — regenerated automatically |
| **Due dates** | Set, clear, and see overdue in red |
| **Push to the next day** | Move a task on by a day — the arrow on any row, or ⌘] — and it steps out of today |
| **Notes** | Free text, synced |
| **Search** | ⌘F across titles and notes |
| **Sort** | My order, due date, alphabetical, importance, recently added |
| **Move between lists** | From the detail pane |
| **Drag to reorder** | Set your own priority order; syncs to Google in a list view |
| **Drag onto the sidebar** | Drop a task on a list to move it, or on My Day or Important |
| **Reorder lists** | Drag lists in the sidebar into the order you want |
| **Rollover** | Due today lands in My Day by itself; overdue tasks move forward instead of piling up |
| **Reminders** | A macOS notification for anything due today |
| **Completed** | Hidden by default, ⌘⇧C to reveal |

Keyboard: ⌘N task, ⌘⇧N list, ⌘1–4 views, ⌘F find, ⌘⇧C completed, ⌘] push to
the next day, ⌘R refresh, Esc to close. Light and dark, following the system.

## Limitations

The Google Tasks API is narrower than Microsoft To Do. Some things are
approximated, some are impossible, and none of it is faked silently.

**My Day, Important and list order live on this Mac.** The API has no concept
of a daily list and no position on a tasklist, so these are stored locally.
Titles, notes, due dates, steps and completion all sync properly — those are
real API fields.

**Google's star means My Day.** Whatever is in My Day is starred in Google
Tasks, and unstarred when it leaves, is completed, or the day ends, so the
phone app's Starred tab shows today. It goes one way: starring something on
your phone does not add it to My Day, and a star you set there yourself is
never removed. This app's own Important mark is separate and stays on this Mac.
Stars only change while the app is running, so yesterday's clear when it next
opens. The REST API has no starred field, so this uses Google's Tasks MCP
server, which must be
[enabled](https://console.cloud.google.com/flows/enableapi?apiid=tasksmcp.googleapis.com)
in the Google Cloud project your credentials come from. Google also asks for
**Use this client for an AI-powered agent** to be selected on the OAuth client.

**Repeat is this app's own.** The API has no recurrence field: Google's own apps
can set a repeat, but third-party clients can neither read nor write it. The
rule is kept as a `🔁 daily` line in the task's notes, which *does* sync, and
this app materialises the next occurrence once every instance is complete. So
completing a task on your phone regenerates nothing until you next open this
app, which then catches up. It jumps to the next occurrence on or after today
rather than backfilling every missed day.

**Overdue tasks are moved, not left.** Anything due today joins My Day on its
own, once — take it out and it stays out. Anything overdue has its due date
moved forward: a plain task to today, a repeating one to its next occurrence
under its own rule. That means an overdue date is not preserved as a record of
when you meant to do something, because it is rewritten on Google.

**Reminders fire only while the app is running,** and only for the day something
is due. Google's `due` field is date-only — it discards any time you set, so
time-of-day reminders cannot sync.

**Not possible through the API at all:** file attachments, sharing a list,
assigning a task to someone, list colours, and grouping lists into folders.

**Google will warn you on first sign-in.** tasks4me asks for a *sensitive* scope
(your tasks) and hasn't been through Google's verification review, so you'll see
*"Google hasn't verified this app"* — click **Advanced → Go to tasks4me**. It
also reads your name, email and avatar, which is only used to show you which
account you're signed into. The app talks to Google's API from your Mac and
nothing passes through any server of ours.

Unverified apps are capped at **100 users in total, permanently** — the cap does
not reset. If it's ever reached, use **Choose credentials file…** on the sign-in
screen with your own free Google client and you're unaffected by anyone else's
usage. [CONTRIBUTING.md](CONTRIBUTING.md) has the steps.

**No silent auto-update.** tasks4me checks GitHub for a newer release after
launch and from **tasks4me → Check for Updates…**, then offers to open the
release page. It cannot install updates itself: macOS auto-update runs through
Squirrel.Mac, which refuses to update an app without an Apple Developer ID
signature. Your sign-in and settings survive replacing the app.

## Contributing

Building from source, running the tests, the Microsoft To Do migration and the
release process are all in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT — see [LICENSE](LICENSE).
