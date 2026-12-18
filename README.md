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

- **Sidebar** with all your task lists and live open-task counts
- **My Day** — a daily working set, cleared each morning, like Microsoft To Do
- **Important** — star tasks to pull them into one view
- **Detail pane** for notes, due dates and deletion
- Completed tasks hidden by default, one click to reveal
- Background refresh every 60s, so edits made on your phone appear here
- Full keyboard menu: ⌘N new task, ⌘⇧N new list, ⌘1/2/3 views, ⌘R refresh
- Light and dark, following the system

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

### One honest limitation

**My Day and Important are local to this Mac.** The Google Tasks API v1 exposes no
starred field and has no concept of a daily list, so both are stored on your machine
rather than invented into Google. Your *tasks* sync everywhere; which ones you starred
or planned for today will not follow you to your phone. Due dates, titles, notes and
completion all sync properly, because those are real API fields.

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
