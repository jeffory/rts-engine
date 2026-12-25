#!/usr/bin/env bash
# Runs every scenario natively, with as many seeds as it asks for, and fails if
# any assertion does not hold.
set -euo pipefail
cd "$(dirname "$0")/.."

failed=0
for scenario in scenarios/*.json; do
  if output=$(./target/release/sim-cli check "$scenario"); then
    echo "$(basename "$scenario" .json): passed"
  else
    echo "$(basename "$scenario" .json): FAILED"
    echo "$output"
    failed=1
  fi
done
exit $failed
