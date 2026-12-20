"""P3c tuning decision and estimator-accuracy report (p2-criteria.md "P3c plan" 1, 3).

  py p3c_decide.py --dir /tmp/hd-nose-synth/p3/p3c --prefix tc --out decide.json

Choice: est1 (estimated lighting top-1 + estimated degradation) is the default; est3 (top-3 averaged) or estmid
(top-1 lighting, fixed mid degradation) replaces it only if its score is lower by >= 1 unit (the lowest such wins).
Score = mean over sliders of the median error (recovery_stats.tuning_score).
"""
import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from recovery_stats import tuning_score, choose, load  # noqa: E402
import estimator as EST  # noqa: E402


def pick_mode(sc):
    """est1 unless est3 / estmid is lower by >= 1 unit; then the lowest of those."""
    better = [m for m in ('est3', 'estmid') if choose(sc[m], sc['est1'])]
    return min(better, key=lambda m: sc[m]) if better else 'est1'


def bank_realism(envs=365):
    """sample.js sampleRealism of every bank seed (train split: 365 HDRIs): light mode and exposure offset."""
    seeds = [e['realismSeed'] for e in EST.bank()]
    js = ("import('./sample.js').then(({sampleRealism})=>console.log(JSON.stringify(" + json.dumps(seeds) +
          f".map(s=>{{const r=sampleRealism(s,{{envs:{envs},gestures:0}});return {{mode:r.light.mode,ev:r.ev}}}}))))")
    return json.loads(subprocess.run(['node', '-e', js], cwd=HERE.parent, capture_output=True, text=True, check=True).stdout)


def accuracy(est_rows, oracle_rows=()):
    B, R = EST.bank(), bank_realism()
    od = {r['key']: r['oracle_deltaE'] for r in oracle_rows}
    rows = []
    for r in est_rows:
        t, top = r['truth_realism'], r['top'][0]
        blur, jpeg, shot = r['deg']
        rows.append({'blur_err': abs(blur - t['blur']), 'jpeg_err': abs(jpeg - t['jpeg']), 'shot_log2': float(np.log2(shot / t['shot'])),
                     'ev_err': abs(R[top]['ev'] - t['ev']), 'mode_match': R[top]['mode'] == t['mode'],
                     'mood_match': B[top]['look']['light'] == t['mood'], 'deltaE': r['scores'][0],
                     'canonical_deltaE': r['canonical_deltaE'], 'oracle_deltaE': od.get(r['key'])})
    med = lambda k: float(np.median([x[k] for x in rows if x[k] is not None])) if any(x[k] is not None for x in rows) else None
    return {'n': len(rows), 'median_blur_err_px': med('blur_err'), 'median_jpeg_err': med('jpeg_err'),
            'median_abs_shot_log2': float(np.median([abs(x['shot_log2']) for x in rows])), 'median_ev_err': med('ev_err'),
            'mode_match': float(np.mean([x['mode_match'] for x in rows])), 'mood_match': float(np.mean([x['mood_match'] for x in rows])),
            'median_deltaE_estimated': med('deltaE'), 'median_deltaE_canonical': med('canonical_deltaE'),
            'median_deltaE_oracle': med('oracle_deltaE'),
            'chance_mode': 1 / 3, 'chance_mood': 1 / len(EST.MOODS)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', required=True)
    ap.add_argument('--prefix', default='tc')
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    d = Path(a.dir)
    sc = {m: tuning_score(load(d / f'{a.prefix}-{m}' / 'single.jsonl')) for m in ('est1', 'est3', 'estmid')}
    mode = pick_mode(sc)
    res = {'score': sc, 'choice': mode,
           'accuracy': accuracy(load(d / f'{a.prefix}-est1' / 'estimates.jsonl'), load(d / f'{a.prefix}-oracle-de' / 'oracle_de.jsonl'))}
    Path(a.out).write_text(json.dumps(res, indent=1))
    print(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
