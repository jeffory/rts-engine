#!/usr/bin/env bash
# Browser tests. Screenshots land in web/test-results: open and look at them.
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/build.sh
cd web
npx playwright test "$@"
