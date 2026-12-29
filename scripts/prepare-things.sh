#!/usr/bin/env bash
# Joins generated GLBs into one model with one picture, in web/src/models.
# Usage: prepare-things.sh <name> [--texture PIXELS] [--columns N] [--seams N]
#        NAME=<in.glb>,HEIGHT_M,TRIANGLES,DEGREES[,PIXELS]...
#        [NAME=<in.png>,PIXELS]...
# The files are given with their full paths.
set -euo pipefail
name=$1
shift
cd "$(dirname "$0")/../web"
mkdir -p src/models
node --experimental-strip-types --disable-warning=ExperimentalWarning \
  tools/prepare-things.ts "src/models/$name.glb" "$@"
