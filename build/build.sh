#!/bin/bash
# The publish build of one customer backend repo, as a hosting platform runs
# it: once in a throwaway machine (or container) that exits when done. With
# KAMU_MODE=update it makes an update's two files instead (see "Update mode"
# below).
#
# It holds no platform token, no git host token and no registry token:
# nothing in the machine is worth stealing for the repo code it runs. What
# it gets, all for this one publish only:
#   KAMU_SOURCE_URL    presigned GET: the repo at the commit, a .tar.gz with
#                      one top directory (a git host's archive)
#   KAMU_PACKAGES_URL  presigned GET: the @kamubase tarballs the commit's
#                      pnpm-lock.yaml names, fetched by the platform
#                      (kamu-packages.mjs: checked against the lockfile and
#                      put in the pnpm store before any code of the repo
#                      runs)
#   KAMU_LAYER_URL     presigned PUT: where the finished /app goes, a .tar.gz
#   KAMU_RESULT_URL    presigned PUT: result.json, read by the platform
#
# Steps (the platform shows the failed one and its output): source, rules,
# install, typecheck, test, build, package. result.json is
#   {"ok": true}  or  {"ok": false, "step": "<step>", "output": "<last lines>"}
# `test` runs the repo's own `pnpm test` (a generated repo has one that boots
# the app), at most 10 minutes; a repo without a test script skips it. The
# platform builds the image itself from the layer (its own runtime base plus
# this one layer); a Dockerfile in the repo is not used.
#
# Update mode (KAMU_MODE=update): moves the repo to another version of its
# @kamubase package without building it. Gets KAMU_SOURCE_URL and
# KAMU_RESULT_URL as above, plus
#   KAMU_UPDATE_VERSION  x.y.z, the version of the repo's own @kamubase
#                        package (an app repo's app package, a base repo's
#                        @kamubase/core; bump.mjs)
#   KAMU_UPDATE_PACKAGE  optional: the package the version is of, for a repo
#                        that depends on more than one app package
#   KAMU_FILES_URL       presigned PUT: {"package.json": "...",
#                        "pnpm-lock.yaml": "..."}, the two changed files
# Steps: source, rules, bump, lock. `lock` resolves the new lockfile from the
# registry the repo's .npmrc names (`pnpm install --lockfile-only
# --ignore-scripts`, then `pnpm update --lockfile-only "@kamubase/*"` so
# @kamubase/core under an app package is the newest its range allows, not
# the one the old lockfile had; nothing is installed or run). The same
# version as now only refreshes core within the range. The platform commits the
# two files to a version branch, and an ordinary publish of that branch then
# builds, tests and checks the new version.
#
# KAMU_BUILD_HOME, KAMU_APP_DIR and KAMU_STORE_DIR only exist so kamubase's
# `pnpm test:repo` can run this very script outside the image; the image
# uses the defaults. KAMU_APP_DIR must end in /app (the layer's path).
set -uo pipefail

MODE="${KAMU_MODE:-build}"
case "$MODE" in
  build) : "${KAMU_SOURCE_URL:?}" "${KAMU_PACKAGES_URL:?}" "${KAMU_LAYER_URL:?}" "${KAMU_RESULT_URL:?}" ;;
  update) : "${KAMU_SOURCE_URL:?}" "${KAMU_UPDATE_VERSION:?}" "${KAMU_FILES_URL:?}" "${KAMU_RESULT_URL:?}" ;;
  *) echo "KAMU_MODE must be build or update, got $MODE" >&2; exit 2 ;;
esac
unset FLY_API_TOKEN
# Repos generated before the packages were public read a registry token from
# this variable in their .npmrc; none is needed, so define it empty and an
# old repo's install does not stop on an unset variable.
export KAMU_NPM_TOKEN=""

HOME_DIR="${KAMU_BUILD_HOME:-/kamu-build}"
APP="${KAMU_APP_DIR:-/app}"
STORE="${KAMU_STORE_DIR:-/var/cache/kamu-pnpm-store}"
WORK=$(mktemp -d)
LOG="$WORK/step.log"
[ "$(basename "$APP")" = app ] || { echo "KAMU_APP_DIR must end in /app" >&2; exit 2; }

result() {
  curl -fsS --retry 3 -X PUT -H 'content-type: application/json' \
    --data-binary @- "$KAMU_RESULT_URL" >/dev/null
}

fail() {
  local step="$1"
  # The last 200 lines, at most 16 KiB: enough to read a compiler error.
  tail -n 200 "$LOG" | tail -c 16384 |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(JSON.stringify({ok:false,step:process.argv[1],output:s})))' "$step" |
    result
  echo "$MODE failed at $step" >&2
  exit 1
}

# Runs one step with its output in the log (and the machine's own log).
step() {
  local name="$1"; shift
  : >"$LOG"
  echo "== $name"
  if ! "$@" 2>&1 | tee -a "$LOG"; then fail "$name"; fi
}

mkdir -p "$APP"
cd "$APP" || exit 1

fetch_source() {
  curl -fsS --retry 3 "$KAMU_SOURCE_URL" | tar -xz --strip-components=1 -C "$APP" &&
    if [ "$MODE" = build ]; then
      curl -fsS --retry 3 -o "$WORK/packages.json" "$KAMU_PACKAGES_URL"
    fi
}
step source fetch_source

# Before anything of the repo runs, so nothing in it can change the check.
step rules node "$HOME_DIR/platform-rule.mjs" src

if [ "$MODE" = update ]; then
  step bump node "$HOME_DIR/bump.mjs" package.json "$KAMU_UPDATE_VERSION" "${KAMU_UPDATE_PACKAGE:-}"
  lock() {
    pnpm install --lockfile-only --ignore-scripts --store-dir "$STORE" &&
      pnpm update --lockfile-only --ignore-scripts --store-dir "$STORE" "@kamubase/*" &&
      node -e 'const fs=require("fs");process.stdout.write(JSON.stringify({"package.json":fs.readFileSync("package.json","utf8"),"pnpm-lock.yaml":fs.readFileSync("pnpm-lock.yaml","utf8")}))' \
        >"$WORK/files.json" &&
      curl -fsS --retry 3 -X PUT -H 'content-type: application/json' \
        --data-binary @"$WORK/files.json" "$KAMU_FILES_URL" >/dev/null
  }
  step lock lock
  echo '{"ok":true}' | result
  echo "update done"
  exit 0
fi

# The @kamubase packages go into the store from the platform's bundle, checked
# against the lockfile, before the repo's own config or code is used; the
# frozen install then takes them from the store. --store-dir on the command
# line wins over any store setting in the repo.
install_deps() {
  node "$HOME_DIR/kamu-packages.mjs" "$WORK/packages.json" pnpm-lock.yaml "$STORE" &&
    pnpm install --frozen-lockfile --store-dir "$STORE"
}
step install install_deps

step typecheck pnpm exec tsc --noEmit -p tsconfig.json
step test timeout 600 pnpm run --if-present test
step build pnpm run --if-present build

# A fresh production install from the store: pruning in place leaves the dev
# packages in node_modules/.pnpm.
package_app() {
  rm -rf node_modules &&
    pnpm install --frozen-lockfile --prod --offline --store-dir "$STORE" &&
    tar -czf "$WORK/layer.tar.gz" --exclude=app/.git --owner=0 --group=0 --numeric-owner \
      -C "$(dirname "$APP")" app &&
    curl -fsS --retry 3 -X PUT -H 'content-type: application/gzip' \
      --data-binary @"$WORK/layer.tar.gz" "$KAMU_LAYER_URL" >/dev/null
}
step package package_app

echo '{"ok":true}' | result
echo "publish build done"
