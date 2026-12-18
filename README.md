# Tasks for Mac

A desktop client for **Google Tasks** on macOS, because Google never shipped one.

Google Tasks is the source of truth: everything you change here goes straight to the
API, so it shows up on your phone. The look borrows the calm of the Google Tasks iOS
app and the shape of Microsoft To Do — a list sidebar on the left, a **My Day** view
for what you're actually doing today, and a detail pane on the right.

> This repo also contains the one-off migration that moved my lists off Microsoft To
> Do, which is being retired on 30 June 2027.

![MIT](https://img.shields.io/badge/license-MIT-blue)

## Features

Modelled on Microsoft To Do, built on what the Google Tasks API actually supports.

| | |
|---|---|
| **My Day** | A daily working set that clears each morning |
| **Important** | Star tasks into their own view |
| **Planned** | Everything with a due date, grouped Overdue / Today / Tomorrow / This week / Later |
| **All Tasks** | One flat view across every list |
| **Lists** | Create, rename, delete, with live open-task counts |
| **Steps** | Real subtasks, nested in Google, counted as "1 of 2" on the parent |
| **Repeat** | Daily, weekdays, weekly, monthly, yearly — regenerated automatically |
| **Due dates** | Set, clear, and see overdue in red |
| **Notes** | Free text, synced |
| **Search** | ⌘F across titles and notes |
| **Sort** | My order, due date, alphabetical, importance, recently added |
| **Move between lists** | From the detail pane |
| **Reminders** | A macOS notification for anything due today |
| **Completed** | Hidden by default, ⌘⇧C to reveal |

Keyboard: ⌘N task, ⌘⇧N list, ⌘1–4 views, ⌘F find, ⌘⇧C completed, ⌘R refresh, Esc to close.

Light and dark, following the system.

## Setup

### 1. Create a Google OAuth client

The Tasks API needs credentials tied to your own Google account. Once, about five minutes:

1. Create a project: <https://console.cloud.google.com/projectcreate>
2. Enable the API: <https://console.cloud.google.com/apis/library/tasks.googleapis.com>
3. **APIs & Services → OAuth consent screen** → External. Fill in the app name and
   your email. Leave it in **Testing** and add your own address under **Test users** —
   no verification review needed.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**. Download the JSON.
5. Drop that file in the project root. Either name works:
   `credentials.json` or the `client_secret_*.json` Google gives you.

It must be a **Desktop app** client. A Web application client will be rejected with a
clear error.

### 2. Run it

```bash
npm install
npm start
```

Click **Sign in with Google**. Your browser opens, you approve, the window fills in.
You'll see an "unverified app" warning — it's your own app, so **Advanced → Go to …**.

## Migrating from Microsoft To Do

```bash
cd migrate
pip install google-auth-oauthlib requests
python migrate_to_google_tasks.py --dry-run   # see the plan
python migrate_to_google_tasks.py             # run it
```

`todo_export.json` holds the exported lists. The script is **idempotent** — lists are
matched by title and tasks already present are skipped, so re-running won't duplicate.
It writes bottom-up because Google's API inserts each new task at the top.

## How it works

```
src/
  main.js            Electron main — window, menu, IPC, 60s polling
  preload.js         contextBridge; the renderer gets no Node access
  google/auth.js     OAuth 2.0 loopback flow for a Desktop client, token refresh
  google/tasks.js    REST client: lists, tasks, move, clear, with retry/backoff
  store.js           local JSON for state the API has no field for
  renderer/          the interface — vanilla JS, no framework
migrate/             the one-off Microsoft To Do import
test/                31 tests: API client, local store, and the UI under jsdom
```

**Security posture.** `contextIsolation` is on and `nodeIntegration` is off, so the
renderer talks to the main process only through the narrow `preload.js` bridge. A
strict CSP blocks remote scripts. All user-supplied text is written with `textContent`,
never `innerHTML` — there are tests that specifically try to inject markup and assert
it stays inert. Your client secret and tokens never enter the renderer.

**Where things are stored.** The client secret stays in the (gitignored) project root.
Tokens live in `~/Library/Application Support/Tasks/token.json`, mode 600 — never in
the repo. Local metadata sits beside it in `state.json`.

### Honest limitations

The Google Tasks API is narrower than Microsoft To Do, so some things are approximated
and some are simply impossible. Nothing here is faked silently.

**My Day and Important live on this Mac.** The API has no starred field and no concept
of a daily list, so both are stored locally rather than invented into Google. Your
*tasks* sync everywhere; which ones you starred or pulled into today will not follow
you to your phone. Titles, notes, due dates, steps and completion all sync properly,
because those are real API fields.

**Repeat is this app's own.** The API has no recurrence field — Google's own apps can
set a repeat, but third-party clients can neither read nor write it. So the rule is
stored as a `🔁 daily` line in the task's notes, which *does* sync, and this app
materialises the next occurrence once every instance of a series is complete. That
means: complete the task on your phone and nothing regenerates until you next open
this app, which then catches up. It will not create every missed day — it jumps to the
next occurrence on or after today.

**Reminders fire while the app is running** and only for the day something is due.
Google's `due` field is date-only; it ignores any time you set, so time-of-day
reminders cannot sync.

**Not possible through the API at all:** file attachments, sharing a list with someone,
assigning a task to a person, list colours or themes, and grouping lists into folders.
Drag-to-reorder is possible but isn't built yet.

## Development

```bash
npm test     # 31 tests, no network or credentials needed
```

The tests stub `fetch` for the API client and drive the real renderer inside jsdom with
a fake IPC bridge, so the UI logic is covered without launching Electron.

## Packaging

To get a double-clickable `.app`:

```bash
npm install --save-dev @electron/packager
npx electron-packager . Tasks --platform=darwin --arch=arm64 --out=dist
```

Unsigned, so the first launch needs right-click → Open.

## License

MIT — see [LICENSE](LICENSE).
