# Contributing

## Running from source

```bash
npm install
npm start
```

## Signing in during development

A downloaded release has an OAuth client baked in. The repo does not — Google's
terms say developer credentials may not be embedded in an open source project,
so CI injects them at build time from repository secrets. Bring your own:

1. Create a project: <https://console.cloud.google.com/projectcreate>
2. Enable the API: <https://console.cloud.google.com/apis/library/tasks.googleapis.com>
3. **Google Auth Platform → Audience** → External, then **Publish app**. While it
   stays in *Testing*, Google expires your sign-in every 7 days.
4. **Clients → Create client → Desktop app**. Download the JSON.
5. Drop it in the project root, or use **Choose credentials file…** on the
   sign-in screen, which copies it into the app's data folder.

The app looks in, in order: `$GOOGLE_CLIENT_SECRET_FILE`, its own data folder,
the project root, then whatever was bundled at build time. `npm run pack` and
`npm run dist` bundle a client file found in the project root, because a
packaged app cannot see the repo it was built from.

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
test/                79 tests: API client, local store, and the UI under jsdom
```

**Security posture.** `contextIsolation` is on and `nodeIntegration` is off, so
the renderer reaches the main process only through the narrow `preload.js`
bridge. A strict CSP blocks remote scripts and remote images — the account
avatar is fetched in the main process and passed down as a data URL. All
user-supplied text is written with `textContent`, never `innerHTML`, and there
are tests that inject markup and assert it stays inert. The client secret and
tokens never enter the renderer. Sign-in uses PKCE (S256) over a loopback
redirect per [RFC 8252](https://www.rfc-editor.org/info/rfc8252/), and the
callback checks a random `state` before accepting a code.

**Where things are stored.** Tokens in
`~/Library/Application Support/tasks4me/token.json`, mode 600. Local metadata
beside it in `state.json`, and the cached avatar in `avatar.json`. The client
secret stays in the gitignored project root. None of it enters the repo.

## Tests

```bash
npm test     # 79 tests, no network or credentials needed
```

They stub `fetch` for the API client and drive the real renderer inside jsdom
with a fake IPC bridge, so the UI is covered without launching Electron.

## Migrating from Microsoft To Do

```bash
cd migrate
pip install google-auth-oauthlib requests
python migrate_to_google_tasks.py --dry-run   # see the plan
python migrate_to_google_tasks.py             # run it
```

Microsoft's default list is called "Tasks" and Google's is "My Tasks". They
mean the same thing, so `LIST_ALIASES` maps one onto the other rather than
leaving you with two general lists -- Google's default cannot be deleted.

`todo_export.json` holds the exported lists. The script is **idempotent** —
lists are matched by title and tasks already present are skipped, so re-running
will not duplicate. It writes bottom-up because Google's API inserts each new
task at the top.

## Working on the installed app

Rebuilding and reinstalling for every edit is the slow way round. The slow
part is not Electron starting, it is electron-builder packing an asar archive
and a disk image -- none of which a few lines of CSS need.

```bash
npm run install:local   # build once, replace /Applications/tasks4me.app
npm run dev             # then leave this running
```

`install:local` builds **unpacked** (`-c.asar=false`) and installs to
`/Applications`, ad-hoc signing it the way the release build does, since
copying an app invalidates its signature and Apple Silicon will not run an
unsigned binary. Release builds are unaffected and still use asar.

`dev` then watches `src/` and copies changes straight into the installed app,
restarting it. No build, typically well under a second.

Run `install:local` again when dependencies, `package.json`, the icon or
anything else outside `src/` changes -- `dev` only ever touches `src/`.

## Building

```bash
npm run pack     # unpackaged .app in dist/, fast
npm run dist     # .dmg and .zip for arm64 and x64
```

## Releasing

Two GitHub Actions workflows:

- **CI** runs the tests on every push and pull request.
- **Release** fires on a `v*` tag: runs the tests, checks the tag matches
  `package.json`, builds on a macOS runner, and attaches the `.dmg` and `.zip`
  to a **draft** release.

```bash
npm run release -- patch     # or minor, major, or an explicit 1.4.0
```

That bumps the version, commits, tags and pushes. Watch the Actions tab; when it
goes green, open the draft, check the files are attached and press **Publish
release**. The draft step is deliberate — nothing reaches anyone until you look.

**Repository secrets.** Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` under
Settings → Secrets and variables → Actions, so downloads sign in with one click.
Without them the build still succeeds; users are asked for their own client file.

**Signing properly.** Builds are ad-hoc signed (`identity: "-"`), which is the
minimum Apple Silicon will execute. For a real signature add `CSC_LINK` (your
`.p12`, base64-encoded) and `CSC_KEY_PASSWORD`, set `hardenedRuntime: true` in
the `mac` block of `package.json`, and add `APPLE_ID`,
`APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` for notarization. That also
unlocks true auto-update: swap the updater for `electron-updater`.
