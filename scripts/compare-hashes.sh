#!/usr/bin/env bash
# Runs scenarios natively and in WASM. Every recorded state hash must match.
# Usage: compare-hashes.sh [scenario.json ...]   (default: all of them)
set -euo pipefail
cd "$(dirname "$0")/.."

scenarios=("$@")
[ ${#scenarios[@]} -gt 0 ] || scenarios=(scenarios/*.json)
mkdir -p out

compare() {
  local scenario=$1 name native wasm
  name=$(basename "$scenario" .json)
  native=out/$name.native.json
  wasm=out/$name.wasm.json
  # A failed assertion is reported by run-scenarios.sh. Only hashes matter here.
  ./target/release/sim-cli run "$scenario" >"$native" || [ $? -eq 1 ]
  node --experimental-strip-types --disable-warning=ExperimentalWarning \
    web/tools/wasm-run.ts "$scenario" >"$wasm"
  node -e '
    const [name, ...files] = process.argv.slice(1);
    const [a, b] = files.map((f) => JSON.parse(require("fs").readFileSync(f, "utf8")).hashes);
    if (a.length < 2) throw new Error(`${name}: only ${a.length} hash recorded`);
    const at = a.findIndex((h, i) => String(h) !== String(b[i]));
    if (at >= 0 || a.length !== b.length) {
      console.error(`${name}: native and WASM differ from tick ${a[at]?.[0] ?? "the end"}`);
      process.exit(1);
    }
    console.log(`${name}: ${a.length} hashes match up to tick ${a.at(-1)[0]}`);
  ' "$name" "$native" "$wasm"
}

pids=()
for scenario in "${scenarios[@]}"; do
  compare "$scenario" &
  pids+=($!)
done
failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
exit $failed
