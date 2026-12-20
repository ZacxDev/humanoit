#!/bin/sh
# The source tree contains the Python modules and verified NeDO checkpoint.
# pip builds only the native accelerator from the same pinned checkout.
set -eu
scripts=$(CDPATH='' cd "$(dirname "$0")" && pwd)
. "$scripts/paths.sh"
machine=$(uname -s)-$(uname -m)
export NEDO_PATH="$root/source" PYTHONNOUSERSITE=1
rev=50feb2ca5fa6e9c20010ca0a78c32f7b3c757720
mkdir -p "$root"
if [ ! -e "$root/source" ]; then
  git clone --no-local "${NEDO_REPO:-https://github.com/Ni-zav/nedo-blender.git}" "$root/source"
  git -C "$root/source" checkout --detach "$rev"
fi
test "$(git -C "$root/source" rev-parse HEAD)" = "$rev" && git -C "$root/source" diff --quiet HEAD -- ||
  { echo 'Unexpected or modified NeDO checkout. Your files were left in place.' >&2; exit 1; }
if [ ! -x "$root/venv/bin/python" ]; then uv venv --python 3.12 "$root/venv"; fi
uv pip install --python "$root/venv/bin/python" numpy==2.5.5 scipy==1.18.1 "$root/source"
PYTHONPATH="$root/source" "$root/venv/bin/python" -B "$scripts/solve.py" --probe
echo
if [ "$machine" = Darwin-x86_64 ]; then
  echo 'Tailored cloth installed. Pattern baking requires Warp, unavailable on Intel Macs.'
  exit 0
fi

metal_rev=6322482fb651c9f0c5016c982587b8d3acc442a2
if [ ! -e "$root/metal" ]; then
  git clone https://github.com/eDeveloperOZ/NeDO-Metal.git "$root/metal"
  git -C "$root/metal" checkout --detach "$metal_rev"
fi
test "$(git -C "$root/metal" rev-parse HEAD)" = "$metal_rev" && git -C "$root/metal" diff --quiet HEAD -- ||
  { echo 'Unexpected or modified NeDO-Metal checkout. Your files were left in place.' >&2; exit 1; }
uv pip install --python "$root/venv/bin/python" warp-lang==1.18.0
if [ "$machine" = Darwin-arm64 ]; then
  if (cd "$root/metal" && uv sync --locked --python 3.12 --extra garments) &&
      PYTHONPATH='' "$root/metal/.venv/bin/python" -B "$scripts/garment.py" --probe --backend metal; then
    exit 0
  fi
  echo 'Metal unavailable. Checking the portable solver.' >&2
  set -- --backend cpu
else
  set --
fi
PYTHONPATH="$root/source:$root/metal/src" "$root/venv/bin/python" -B "$scripts/garment.py" --probe "$@"
