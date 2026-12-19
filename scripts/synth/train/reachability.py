"""Gate-3 reachability on THIS harness (no model): prediction = ground-truth
sweep labels + independent isotropic Gaussian noise of sigma source px on every
point, per image. Reports the gate-3 smile ratio and the repeat floor per
measure vs sigma (median of 20 noise draws), to read off the per-point
precision the statistic demands. Gate statistic unchanged (measures.gate_stats).

  python reachability.py --sweep /tmp/hd-nose-synth/p2/sweep \
      --labels EVAL/sweep-pred-stage1.npz --out reachability.json
"""
import argparse, json
import numpy as np
from measures import measure_points, nose_measures, gate_stats
from data import load_vertices

ap = argparse.ArgumentParser()
ap.add_argument('--sweep', required=True, help='sweep dir (specs.jsonl)')
ap.add_argument('--labels', required=True, help='an evaluate.py sweep-pred-*.npz (its ground-truth labels are used)')
ap.add_argument('--out', required=True)
a = ap.parse_args()
V = load_vertices(); P = measure_points(V)
specs = [json.loads(l) for l in open(a.sweep + '/specs.jsonl')]
order = np.argsort([s['seed'] for s in specs])
tags = [specs[i]['tag'] for i in order]
labels = np.load(a.labels)['labels']
gt = nose_measures(labels, P)
rng = np.random.default_rng(0)
out = {}
for sigma in (0.025, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3):
    rows = []
    for _ in range(20):
        pred = labels + rng.normal(0, sigma, labels.shape)
        g = gate_stats(tags, gt, nose_measures(pred, P))
        rows.append([[g[m]['expression']['smile']['ratio_to_step'], g[m]['expression']['repeat_floor']['ratio_to_step']]
                     for m in ('M1', 'M2', 'M3', 'M4')])
    med = np.median(np.array(rows), 0)
    out[sigma] = {m: {'smile_ratio': round(float(med[j, 0]), 3), 'repeat_floor': round(float(med[j, 1]), 3)}
                  for j, m in enumerate(('M1', 'M2', 'M3', 'M4'))}
    print(sigma, json.dumps(out[sigma]))
json.dump(out, open(a.out, 'w'), indent=1)
