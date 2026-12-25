#!/usr/bin/env bash
# Plays battles of 400 for 20 minutes, or as many as given, and fails if memory
# keeps growing. Not part of the other checks, because it takes that long.
set -euo pipefail
cd "$(dirname "$0")/.."

./scripts/build.sh
cd web
node --experimental-strip-types --disable-warning=ExperimentalWarning tools/soak.ts "$@"
