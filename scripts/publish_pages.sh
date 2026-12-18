#!/usr/bin/env bash
# Publish the static site to the `gh-pages` branch, which is what GitHub Pages
# serves for this repository (https://forlig85.github.io/cloud9-utility-lens/).
#
# `main` stays the source of truth; run this after changing the dashboard or
# regenerating data/insights*.json.
set -euo pipefail

cd "$(dirname "$0")/.."
SRC="$PWD"
URL="$(git -C "$SRC" remote get-url origin)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if ! git clone --quiet --branch gh-pages --single-branch "$URL" "$TMP/site" 2>/dev/null; then
  echo "gh-pages branch missing on the remote; creating it" >&2
  git init --quiet "$TMP/site"
  git -C "$TMP/site" remote add origin "$URL"
  git -C "$TMP/site" checkout --quiet -b gh-pages
fi

# copy the site files only (no pipeline sources or build evidence)
tar -C "$SRC" -cf - \
  --exclude='.git' --exclude='.github' --exclude='scripts' \
  --exclude='docs/evidence/*.txt' --exclude='requirements.txt' --exclude='.idea' . \
  | tar -C "$TMP/site" -xf -

cd "$TMP/site"
git add -A
if git diff --cached --quiet; then
  echo "nothing to publish"
  exit 0
fi
git -c user.name="$(git -C "$SRC" config user.name)" \
    -c user.email="$(git -C "$SRC" config user.email)" \
    commit --quiet -m "Publish dashboard ($(date -u +%Y-%m-%dT%H:%MZ))"
git push --quiet origin gh-pages
echo "published to gh-pages"
