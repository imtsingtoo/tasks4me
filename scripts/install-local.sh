#!/usr/bin/env bash
#
# Build tasks4me and put it straight into /Applications, replacing whatever is
# there. Use this when dependencies, package.json or anything outside src/
# changes. For ordinary edits to src/, use `npm run dev` instead -- it copies
# files into the installed app and needs no build at all.
#
# The build is deliberately unpacked (-c.asar=false) so that `npm run dev` can
# write into it afterwards. Release builds are untouched and still use asar.
set -euo pipefail
cd "$(dirname "$0")/.."

APP="tasks4me.app"
DEST="/Applications/$APP"

echo "==> Building (unpacked, so later syncs can skip the build)"
node scripts/write-credentials.js
npx electron-builder --mac --dir -c.asar=false

BUILT="$(find dist -maxdepth 2 -name "$APP" -type d | head -1)"
if [ -z "$BUILT" ]; then
  echo "No $APP found under dist/. Did the build fail?" >&2
  exit 1
fi
echo "    built: $BUILT"

if pgrep -xq tasks4me; then
  echo "==> Quitting the running copy"
  osascript -e 'quit app "tasks4me"' >/dev/null 2>&1 || true
  for _ in $(seq 1 40); do pgrep -xq tasks4me || break; sleep 0.25; done
  pgrep -xq tasks4me && { echo "tasks4me will not quit; close it and re-run." >&2; exit 1; }
fi

echo "==> Installing to $DEST"
rm -rf "$DEST"
ditto "$BUILT" "$DEST"

# Ad-hoc signature, same as the release build. Apple Silicon refuses to run a
# binary with no signature at all, and the copy invalidates the old one.
echo "==> Signing ad hoc"
xattr -cr "$DEST" 2>/dev/null || true
codesign --force --deep --sign - "$DEST" 2>/dev/null || true

echo "==> Launching"
open "$DEST"
echo
echo "Done. From here on, 'npm run dev' picks up src/ changes without rebuilding."
