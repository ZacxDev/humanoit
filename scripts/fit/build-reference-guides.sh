#!/bin/sh
# Link a local build of GroomLab 0.55.0. This script does not download or install anything.
set -eu
if [ "$#" != 3 ]; then
  echo 'Usage: sh scripts/fit/build-reference-guides.sh GROOMLAB_SOURCE BUILD_DIR NEW_PRIVATE_OUTPUT_DIR' >&2
  exit 2
fi
src=$1
build=$2
dest=$3
test -f "$src/engine/core/include/groomlab/reference_guides.h" || { echo 'Missing GroomLab sources' >&2; exit 1; }
lib="$build/engine/core/libgroomlab_core.a"
test -f "$lib" || { echo 'Build the GroomLab core first' >&2; exit 1; }
umask 077
mkdir "$dest"
if git -C "$dest" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  rmdir "$dest"
  echo 'Choose an output folder outside Git' >&2
  exit 1
fi
"${CXX:-c++}" -std=c++17 -O2 -ffp-contract=off -fno-fast-math \
  -DGROOMLAB_PORTABLE_MATH=1 -DGROOMLAB_HAS_TBB=0 -DGROOMLAB_PARALLEL_POOL=1 \
  -I"$src/engine/core/include" -I"$build/engine/core/generated" -I"$build/_deps/nlohmann_json-src/include" \
  "$(dirname "$0")/reference-guides.cpp" "$lib" -pthread -o "$dest/reference-guides"
echo "$dest/reference-guides"
