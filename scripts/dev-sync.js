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
 * Requires an unpacked install, which `npm run install:local` produces. Run
 * that once -- and again whenever dependencies or anything outside src/
 * changes, since this script only ever touches src/.
 *
 *   npm run install:local   # build once, put it in /Applications
 *   npm run dev             # then leave this running
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const APP = '/Applications/tasks4me.app';
const RES = path.join(APP, 'Contents', 'Resources');
const APP_DIR = path.join(RES, 'app');
const DEST = path.join(APP_DIR, 'src');

function die(msg) {
  console.error(`\n${msg}\n`);
  process.exit(1);
}

if (!fs.existsSync(APP)) {
  die(`No app at ${APP}.\nRun:  npm run install:local`);
}
if (!fs.existsSync(APP_DIR)) {
  const packed = fs.existsSync(path.join(RES, 'app.asar'));
  die(
    packed
      ? `${APP} is packed into an asar archive, which cannot be written into.\n` +
        `Run:  npm run install:local   (it builds unpacked so this can work)`
      : `${APP} has no Resources/app folder. Run:  npm run install:local`
  );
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

console.log(`Watching src/ -> ${DEST}`);
console.log('Save a file and the app reloads. Ctrl-C to stop.\n');
schedule('initial sync');

fs.watch(SRC, { recursive: true }, (_event, file) => {
  if (!file) return;
  if (file.endsWith('~') || path.basename(file).startsWith('.')) return;
  schedule(file);
});
