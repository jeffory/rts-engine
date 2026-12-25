#!/usr/bin/env bash
# Everything that must pass before a commit. Independent checks run together,
# but the battles come last: they use every core, and tests with a time limit
# would fail next to them.
# Browser tests are separate, in qa.sh, because they need a display or GPU.
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/build.sh

logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
names=()
pids=()
failed=0

check() {
  local name=$1
  shift
  "$@" >"$logs/$name" 2>&1 &
  names+=("$name")
  pids+=($!)
}

# Waits for all checks that were started and says how they went.
finish() {
  for i in "${!pids[@]}"; do
    if wait "${pids[$i]}"; then
      echo "ok      ${names[$i]}"
    else
      echo "FAILED  ${names[$i]}"
      sed 's/^/        /' "$logs/${names[$i]}"
      failed=1
    fi
  done
  names=()
  pids=()
}

rust_checks() {
  cargo fmt --check
  cargo clippy --quiet --workspace --all-targets -- -D warnings
  cargo test --quiet --workspace
}

check web-lint npm --prefix web run --silent lint
check web-types npm --prefix web run --silent typecheck
check web-tests npm --prefix web run --silent test
finish

check rust rust_checks
check scenarios ./scripts/run-scenarios.sh
check native-vs-wasm ./scripts/compare-hashes.sh
finish
exit $failed
