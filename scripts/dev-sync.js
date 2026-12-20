#!/usr/bin/env node
'use strict';
/**
 * Watch src/ and push changes straight into the installed app.
 *
 * The slow part of iterating is not Electron starting, it is electron-builder
 * packaging an asar archive and a DMG. None of that is needed to change a few
 * lines of JS or CSS: the installed app is just a folder, so the files can be
 * copied in and the app restarted. Typically well under a second.
 *
 * This is what `npm start` runs. It builds and installs on its own when it
 * needs to -- first run, a packed install it cannot write into, or a change
 * to dependencies or build config -- and otherwise goes straight to watching.
 * So there is one command to remember, and a build only happens when
 * something outside src/ actually changed.
 *
 *   npm start
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const APP = '/Applications/tasks4me.app';
const RES = path.join(APP, 'Contents', 'Resources');
const APP_DIR = path.join(RES, 'app');
const DEST = path.join(APP_DIR, 'src');

const STAMP = path.join(APP_DIR, '.dev-stamp');

/**
 * What the installed app was built from, beyond src/.
 *
 * A change to any of this needs a real build; a change to src/ does not.
 * Hashing it is what lets `npm start` decide for itself instead of making
 * you remember which kind of change you just made.
 */
function buildFingerprint() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        main: pkg.main,
        deps: pkg.dependencies,
        devDeps: pkg.devDependencies,
        build: pkg.build,
      })
    )
    .digest('hex');
}

function needsBuild() {
  if (!fs.existsSync(APP)) return `no app at ${APP}`;
  if (!fs.existsSync(APP_DIR)) {
    return fs.existsSync(path.join(RES, 'app.asar'))
      ? 'the installed app is packed into an asar archive, which cannot be written into'
      : 'the installed app has no Resources/app folder';
  }
  let was = null;
  try {
    was = fs.readFileSync(STAMP, 'utf8').trim();
  } catch {
    return 'no build stamp, so this install predates the dev workflow';
  }
  if (was !== buildFingerprint()) return 'dependencies or build config changed';
  return null;
}

function install(why) {
  console.log(`Building and installing: ${why}.`);
  console.log('This happens only when something outside src/ changes.\n');
  execFileSync('bash', [path.join(__dirname, 'install-local.sh')], { stdio: 'inherit' });
  fs.writeFileSync(STAMP, `${buildFingerprint()}\n`);
  console.log('');
}

const running = () => {
  try {
    execFileSync('pgrep', ['-xq', 'tasks4me'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

function restart() {
  if (running()) {
    try {
      execFileSync('osascript', ['-e', 'quit app "tasks4me"'], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
    const until = Date.now() + 8000;
    while (running() && Date.now() < until) {
      try {
        execFileSync('sleep', ['0.1']);
      } catch {
        break;
      }
    }
  }
  execFileSync('open', [APP]);
}

function sync() {
  fs.rmSync(DEST, { recursive: true, force: true });
  fs.cpSync(SRC, DEST, { recursive: true });
}

let timer = null;
let pending = new Set();

function schedule(file) {
  if (file) pending.add(file);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const names = [...pending].sort();
    pending = new Set();
    const started = Date.now();
    try {
      sync();
      restart();
      const what = names.length <= 3 ? names.join(', ') : `${names.length} files`;
      console.log(`  ${stamp()}  ${what}  ->  reloaded in ${Date.now() - started}ms`);
    } catch (err) {
      console.error(`  ${stamp()}  sync failed: ${err.message}`);
    }
  }, 120); // coalesce the burst an editor makes when saving
}

const stamp = () => new Date().toLocaleTimeString('en-GB');

const why = needsBuild();
if (why) {
  install(why);
} else {
  console.log('Installed app is current; skipping the build.\n');
}

console.log(`Watching src/ -> ${DEST}`);
console.log('Save a file and the app reloads. Ctrl-C to stop.\n');
schedule('initial sync');

fs.watch(SRC, { recursive: true }, (_event, file) => {
  if (!file) return;
  if (file.endsWith('~') || path.basename(file).startsWith('.')) return;
  schedule(file);
});
