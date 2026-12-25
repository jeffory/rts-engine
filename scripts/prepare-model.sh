#!/usr/bin/env bash
# Turns a generated GLB into a game model in web/src/models.
# Usage: prepare-model.sh <in.glb> <name> --height METRES --triangles N [--turn DEGREES]
#        [--broad TIMES]
#        [--item <in.glb> --item-length METRES --item-triangles N [--item-turn DEGREES]]
set -euo pipefail
source=$(realpath "$1")
name=$2
shift 2
cd "$(dirname "$0")/../web"
mkdir -p src/models
node --experimental-strip-types --disable-warning=ExperimentalWarning \
  tools/prepare-model.ts "$source" "src/models/$name.glb" "$@"
