#!/usr/bin/env bash
# P3d cluster job (p2-criteria.md "P3d plan" 2): the lambda sweep on the LIGHTING pairs (train/held-out), the fixed
# P2e choice rule, then the full stage-2L (nose) and stage-3L (chin) runs with the chosen lambda. Resumable: a
# finished arm (pair-score.json present) or run (pair-score.json present) is skipped on a rerun.
#
# Layout under $DATA (default /data): code/ (git archive), native/{train,heldout} (P2c nose),
# chin/{train,heldout} (P2d chin), pairs/{nose-train,nose-heldout,chin-train,chin-heldout} (P3d lighting pairs),
# init/{stage2e,stage3e}.pt (P2e verdict checkpoints, last.pt); outputs in out/.
set -euo pipefail
DATA=${DATA:-/data}
OUT=$DATA/out
LAMBDAS=${LAMBDAS:-"0 0.1 0.3 1 3"}
SWEEP_EPOCHS=${SWEEP_EPOCHS:-3}
NOSE_EPOCHS=${NOSE_EPOCHS:-25}
CHIN_EPOCHS=${CHIN_EPOCHS:-20}
WORKERS=${WORKERS:-6}
# Local dry run only (defaults = the real run): DEVICE=cpu LIMIT=<pairs/samples> VAL_N=<n> PAIR_LIMIT=<pairs>
DEVICE=${DEVICE:-cuda}
EXTRA="--device $DEVICE --val-n ${VAL_N:-1000}${LIMIT:+ --limit $LIMIT}${PAIR_LIMIT:+ --pair-limit $PAIR_LIMIT}"
PE="--device $DEVICE${PAIR_LIMIT:+ --limit $PAIR_LIMIT}"
cd "$(dirname "$0")"
log() { echo "$(date '+%F %T') $*"; }
NOSE="--train $DATA/native/train --heldout $DATA/native/heldout --pairs $DATA/pairs/nose-train --framing nose
      --init $DATA/init/stage2e.pt --lr 3e-4 --res-aug 0.25 --workers $WORKERS $EXTRA"
CHIN="--train $DATA/chin/train --heldout $DATA/chin/heldout --pairs $DATA/pairs/chin-train --framing chin
      --init $DATA/init/stage3e.pt --lr 3e-4 --res-aug 0.25 --workers $WORKERS $EXTRA"
mkdir -p "$OUT/sweep"

for l in $LAMBDAS; do
  d=$OUT/sweep/lam-$l
  [ -f "$d/pair-score.json" ] && { log "arm $l done"; continue; }
  rm -rf "$d"
  log "arm lambda=$l"
  python train.py $NOSE --consist "$l" --epochs "$SWEEP_EPOCHS" --out "$d" --max-minutes 15
  python pair_eval.py $PE --ckpt "$d/last.pt" --pairs "$DATA/pairs/nose-heldout" --framing nose --out "$d/pair-score.json"
done
python pair_eval.py --choose $(for l in $LAMBDAS; do echo "$OUT/sweep/lam-$l"; done) --out "$OUT/lambda.json"
L=$(python -c "import json; print(json.load(open('$OUT/lambda.json'))['lambda'])")
log "chosen lambda=$L"

if [ ! -f "$OUT/stage2L/pair-score.json" ]; then
  rm -rf "$OUT/stage2L"
  log "stage 2L"
  python train.py $NOSE --consist "$L" --epochs "$NOSE_EPOCHS" --out "$OUT/stage2L" \
    --pair-heldout "$DATA/pairs/nose-heldout" --max-minutes 80
  python pair_eval.py $PE --ckpt "$OUT/stage2L/last.pt" --pairs "$DATA/pairs/nose-heldout" --framing nose --out "$OUT/stage2L/pair-score.json"
fi
if [ ! -f "$OUT/stage3L/pair-score.json" ]; then
  rm -rf "$OUT/stage3L"
  log "stage 3L"
  python train.py $CHIN --consist "$L" --epochs "$CHIN_EPOCHS" --out "$OUT/stage3L" \
    --pair-heldout "$DATA/pairs/chin-heldout" --max-minutes 45
  python pair_eval.py $PE --ckpt "$OUT/stage3L/last.pt" --pairs "$DATA/pairs/chin-heldout" --framing chin --out "$OUT/stage3L/pair-score.json"
fi
log "P3D-DONE"
