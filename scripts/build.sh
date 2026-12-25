#!/usr/bin/env bash
# Builds the headless runner and the WASM module.
# Pass --web to also produce the deployable site in web/dist.
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build --quiet --release -p sim-cli
cargo build --quiet --release -p sim-wasm --target wasm32-unknown-unknown
mkdir -p web/generated
cp target/wasm32-unknown-unknown/release/sim_wasm.wasm web/generated/sim.wasm

[ -d web/node_modules ] || npm --prefix web ci
if [ "${1:-}" = "--web" ]; then
  npm --prefix web run build
fi
