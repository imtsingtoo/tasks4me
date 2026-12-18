#!/usr/bin/env bash
# Cut a release: bump the version, tag it, push. CI builds and drafts the release.
#   npm run release -- patch | minor | major | 1.4.0
set -euo pipefail

BUMP="${1:-patch}"

if [ -n "$(git status --porcelain)" ]; then
  echo "Working tree is dirty. Commit or stash first." >&2
  exit 1
fi

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
if [ "$BRANCH" != "main" ]; then
  echo "On '$BRANCH', not 'main'. Switch branches first." >&2
  exit 1
fi

npm test

VERSION="$(npm version "$BUMP" -m 'Release v%s')"   # commits and tags
echo "Bumped to $VERSION"

git push origin "$BRANCH"
git push origin "$VERSION"

cat <<MSG

Pushed $VERSION.

GitHub Actions is now building the Mac app. When it finishes, the release is
waiting as a DRAFT here:

  https://github.com/$(git config --get remote.origin.url \
    | sed -E 's#.*github\.com[:/]([^/]+/[^/.]+).*#\1#')/releases

Check the .dmg files are attached, then press Publish release.
MSG
