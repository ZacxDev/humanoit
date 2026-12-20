"""P3b tuning decisions (p2-criteria.md "P3b plan" 2-5), on the tuning and travel sets only.

  py p3b_decide.py --dir /tmp/hd-nose-synth/p3/p3b --out decide.json

mode: avg4 replaces canonical only if its score is lower by >= 1 unit; iterations: 6 only if the chosen mode's score
after 6 is lower by >= 1 unit than after 4 (same runs); travel: 100 only if its score on the 70-unit starts is lower
by >= 1 unit than at 55. Score = mean over sliders of the median error (recovery_stats.tuning_score).
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from recovery_stats import tuning_score, choose, load, SLIDERS  # noqa: E402


def medians(rows, iters=None):
    from fitter import x_after
    xs = [x_after(r['log'], iters) if iters is not None else r['x_hat'] for r in rows]
    e = np.abs(np.array(xs, float) - np.array([r['truth'] for r in rows], float))
    return dict(zip(SLIDERS, np.median(e, 0).round(2).tolist()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    d = Path(a.dir)
    runs = {k: load(d / k / 'single.jsonl') for k in ('tune-canonical', 'tune-avg4', 'tune-oracle', 'travel-55', 'travel-100')}
    res = {'n': {k: len(v) for k, v in runs.items()}}
    sc = {m: {it: tuning_score(runs[f'tune-{m}'], it) for it in (4, 6)} for m in ('canonical', 'avg4', 'oracle')}
    res['score'] = sc
    res['medians_at_4'] = {m: medians(runs[f'tune-{m}'], 4) for m in ('canonical', 'avg4', 'oracle')}
    mode = 'avg4' if choose(sc['avg4'][4], sc['canonical'][4]) else 'canonical'
    iters = 6 if choose(sc[mode][6], sc[mode][4]) else 4
    tr = {c: tuning_score(runs[f'travel-{c}'], 6 if iters == 6 else 4) for c in (55, 100)}
    rej = {c: sum(len(r['rejected']) for r in runs[f'travel-{c}']) for c in (55, 100)}
    travel = 100 if choose(tr[100], tr[55]) else 55
    res |= {'travel_score': tr, 'travel_rejections': rej, 'travel_medians': {c: medians(runs[f'travel-{c}'], iters) for c in (55, 100)},
            'choice': {'mode': mode, 'iters': iters, 'travel': travel}}
    Path(a.out).write_text(json.dumps(res, indent=1))
    print(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
