#!/usr/bin/env bash
# P3 recovery targets (p2-criteria.md "P3 plan" 3): the four views of every spec in TARGETS, one headless Chromium at
# a time: normal 512 px, native nose and chin views 512 px (margin 1.6), and the 1024 px normal view (baseline photo).
# Held-out HDRIs, no hands, write-time degradation on.
#   HUMANOIT_URL=http://127.0.0.1:5884/ CHROME=... render_targets.sh TARGETS OUT [vulkan|swiftshader]
set -euo pipefail
W=$(cd "$(dirname "$0")/../../.." && pwd)
T=$1 OUT=$2 GPU=${3:-vulkan}
common=(--specs "$T" --hdri /tmp/hd-nose-synth/p1/hdri --split heldout --no-hands --jobs 1 --gpu "$GPU")
run() { local name=$1; shift; [ -s "$OUT/$name/labels.jsonl" ] && [ -f "$OUT/$name/summary.json" ] && { echo "skip $name"; return; }
  systemd-run --user --scope -q -p MemoryMax=8G -p MemorySwapMax=0 -p RuntimeMaxSec=3600 \
    node "$W/scripts/synth/run.mjs" "${common[@]}" --out "$OUT/$name" "$@"; }
run normal --size 512
run nose --size 512 --nose-view 1.6
run chin --size 512 --chin-view 1.6
run photo --size 1024
