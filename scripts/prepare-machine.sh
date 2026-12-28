#!/usr/bin/env bash
# Puts a machine together from the parts of a generated GLB, in web/src/models.
# Usage: prepare-machine.sh <recipe.json> <name>
# What a recipe says is described in web/tools/prepare-machine.ts.
set -euo pipefail
recipe=$(realpath "$1")
cd "$(dirname "$0")/../web"
mkdir -p src/models
node --experimental-strip-types --disable-warning=ExperimentalWarning \
  tools/prepare-machine.ts "src/models/$2.glb" "$recipe"
