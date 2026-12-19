<p align="center">
  <img src="build/logo/logo-120.png" width="120" alt="tasks4me">
</p>

<h1 align="center">tasks4me</h1>

<p align="center">for <strong>Google Tasks</strong> on macOS, because Google never shipped one.</p>

Google Tasks is the source of truth: everything you change here goes straight to the
API, so it shows up on your phone. The look borrows the calm of the Google Tasks iOS
app and the shape of Microsoft To Do — a list sidebar on the left, a **My Day** view
for what you're actually doing today, and a detail pane on the right.

> This repo also contains the one-off migration that moved my lists off Microsoft To
> Do, which is being retired on 30 June 2027.

![MIT](https://img.shields.io/badge/license-MIT-blue)

## The mark

An open **4** whose shoulder and crossbar are also a tick: one descent to a
vertex, one long rise out of it. The stem is separate and lighter — it passes
behind the tick with a knockout gap, so the strokes never meet, which is what
lets the checkmark read on its own.

Everything derives from the golden ratio:

| | |
|---|---|
| mark height | `S / φ` |
| mark width | `H / φ` |
| crossbar | at `H / φ` |
| stem | at `W / φ` |
| tick stroke | `H / φ⁴` |
| stem stroke | `tick / √φ` |
| crossbar rise | `H / φ³·⁴` |
| arm overshoot | `W / φ⁴` |
| knockout gap | `H / φ⁶` |
| tile corner | `S / φ³` |

```bash
python3 scripts/make-logo.py   # regenerates the icon and every logo size
```

## Download

Grab the latest `.dmg` from [**Releases**](../../releases) — `arm64` for Apple
Silicon, `x64` for Intel — and drag **tasks4me** into Applications.

**First launch needs one extra step.** Builds are signed *ad hoc* — a real
signature, but not one from Apple — so Gatekeeper asks before running it once:

> **Right-click tasks4me.app → Open → Open**

or open it normally and then allow it under **System Settings → Privacy &
Security → Open Anyway**. Once only; after that it launches like anything else.

If you ever see *"tasks4me is damaged and can't be opened"*, that is a genuinely
unsigned build, not a corrupt download — Apple Silicon refuses to execute any
binary without at least an ad-hoc signature. Fix a local copy with:

```bash
xattr -cr /Applications/tasks4me.app
codesign --force --deep --sign - /Applications/tasks4me.app
```

Signing costs $99/year for an Apple Developer ID. If you'd rather not trust an
unsigned binary, build it yourself — see [Running from source](#running-from-source).

## Updating

tasks4me checks GitHub for a newer release shortly after launch, and from
**tasks4me → Check for Updates…**. When one exists it offers to open the release
page; download the new `.dmg` and replace the app. Your sign-in and local
settings are untouched.

It does not update itself silently, and that is not an oversight: macOS
auto-update runs through Squirrel.Mac, which refuses to update an app without a
real Apple Developer ID signature. An unsigned app can tell you about an update
but cannot install one. Buying a Developer ID would let this become a true
auto-updater — swap the check for `electron-updater` and remove `identity: null`
from `package.json`.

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
| **Drag to reorder** | Set your own priority order; syncs to Google in a list view |
| **Reminders** | A macOS notification for anything due today |
| **Completed** | Hidden by default, ⌘⇧C to reveal |

Keyboard: ⌘N task, ⌘⇧N list, ⌘1–4 views, ⌘F find, ⌘⇧C completed, ⌘R refresh, Esc to close.

Light and dark, following the system.

## Signing in

**A downloaded release just works.** Click *Sign in with Google*, approve it in
your browser, done. The OAuth client is baked into the build.

Sign-in follows [RFC 8252](https://www.rfc-editor.org/info/rfc8252/): the system
browser, a loopback redirect on `127.0.0.1`, and **PKCE** (S256). Desktop apps
are public clients — Google says plainly that they cannot keep secrets — so the
embedded client secret is not what protects you; PKCE is. Tokens are written to
`~/Library/Application Support/tasks4me/token.json` with mode 600 and never
leave the machine.

### If the sign-in screen warns you

Google shows *"Google hasn't verified this app"* because tasks4me asks for a
**sensitive** scope (your tasks) and has not been through Google's verification
review. Click **Advanced → Go to tasks4me**. The app talks only to Google's own
API from your Mac; nothing passes through any server of ours.

Unverified apps are capped at **100 users in total, for the lifetime of the
project**. If that cap is reached, the app will say so — use **Choose
credentials file…** on the sign-in screen with your own free Google client
(steps below) and you are unaffected by anyone else's usage.

**Building it yourself?** There's no client in the repo, by design: Google's
terms say developer credentials may not be embedded in an open source project,
so CI injects them at build time from repository secrets. Bring your own:

1. Create a project: <https://console.cloud.google.com/projectcreate>
2. Enable the API: <https://console.cloud.google.com/apis/library/tasks.googleapis.com>
3. **OAuth consent screen** → External. Add your own address under **Test users**,
   then **Publish app** — while it stays in Testing, Google expires your sign-in
   every 7 days.
4. **Credentials → Create credentials → OAuth client ID → Desktop app**. Download the JSON.
5. Either drop it in the project root as `credentials.json`, or launch the app
   and use **Choose credentials file…** on the sign-in screen, which copies it
   into the app's data folder.

The app looks in, in order: `$GOOGLE_CLIENT_SECRET_FILE`, its own data folder,
the project root, then whatever was bundled at build time.

## Running from source

```bash
npm install
npm start
```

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
it stays inert. Your client secret and tokens never enter the renderer. Sign-in uses PKCE, and
the OAuth callback checks a random `state` before accepting a code.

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
Drag-to-reorder works inside a
list and syncs, since position *is* a real API field; in My Day the order is kept
locally, because My Day isn't a Google concept at all.

## Development

```bash
npm test     # 31 tests, no network or credentials needed
```

The tests stub `fetch` for the API client and drive the real renderer inside jsdom with
a fake IPC bridge, so the UI logic is covered without launching Electron.

## Building a .app yourself

```bash
npm run dist
```

Writes `dist/tasks4me-<version>-arm64.dmg` (and x64, and `.zip` of each). `npm run pack`
is faster if you just want an unpackaged `.app` to test.

## Releasing

Two GitHub Actions workflows:

- **CI** runs the test suite on every push and pull request.
- **Release** fires on a `v*` tag: it runs the tests, checks the tag matches
  `package.json`, builds the Mac app on a real macOS runner, and attaches the
  `.dmg` and `.zip` files to a **draft** GitHub Release.

To cut one:

```bash
npm run release -- patch     # or minor, major, or an explicit 1.4.0
```

That bumps the version, commits, tags and pushes. Watch the Actions tab; when it
goes green, open the draft release, check the files are attached, and press
**Publish release**. The draft step is deliberate — nothing reaches users until
you look at it.

**Publishing for other people.** Two things beyond the build:

1. Add the repository secrets below, so downloads sign in with one click.
2. In Google Cloud, set the OAuth consent screen to **In production**. While it
   stays in *Testing*, only addresses you list as test users can sign in at all,
   and their sign-in expires every 7 days.

Then know the ceiling: the Tasks scope is *sensitive*, so an unverified app
shows a warning screen and is capped at **100 users total, permanently** — the
cap does not reset. Passing verification needs brand verification, a privacy
policy hosted on your own homepage, a written justification for the scope and a
demo video, and takes around ten business days. Worth doing only if the app
actually gets used; until then the cap and the warning are the price of free.

**Repository secrets.** Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` under
Settings → Secrets and variables → Actions. The release workflow bakes them into
the build so downloads can sign in without any setup. Without them the build
still succeeds — users are just asked for their own client file instead.

To sign the builds later: add `CSC_LINK` (your `.p12`, base64-encoded) and
`CSC_KEY_PASSWORD` as repository secrets, remove `"identity": null` from the
`mac` block in `package.json`, and add `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`
and `APPLE_TEAM_ID` for notarization.

## License

MIT — see [LICENSE](LICENSE).
