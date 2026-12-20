"""P3b results table: bars A-D per judged arm, against the J0 product baseline.

  py p3b_table.py --dir /tmp/hd-nose-synth/p3/p3b --arms J0,Ja,Jb,Joracle --out table.json
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from recovery_stats import summarize, load  # noqa: E402

SHORT = {'noseWidth': 'W', 'noseLength': 'L', 'tipAngle': 'T', 'wingFlare': 'F'}


def cell(d):
    return ' / '.join(f"{v['value']:.1f} [{v['ci'][0]:.1f}, {v['ci'][1]:.1f}] {v['verdict'][0].upper()}" for v in d.values())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', required=True)
    ap.add_argument('--arms', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    d = Path(a.dir)
    res = {}
    for arm in a.arms.split(','):
        r = summarize(d / arm, baseline=d / 'J0' / 'baseline.jsonl')
        rows = load(d / arm / 'single.jsonl')
        r['stops'] = {s: sum(x['log']['stop'] == s for x in rows) for s in {x['log']['stop'] for x in rows}}
        r['rejections'] = sum(len(x['rejected']) for x in rows)
        r['travel_hits'] = int(sum(any(abs(v - s) >= x['travel'] for v, s in zip(x['x_hat'], x['start'])) for x in rows))
        res[arm] = r
        print(f'== {arm} (single n={len(rows)}) overall {r["overall"]}  stops {r["stops"]}  rejections {r["rejections"]}  travel hits {r["travel_hits"]}')
        for k in ('single', 'multi'):
            if k in r:
                print(f'  {k} median  ', cell(r[k]['median']))
                print(f'  {k} p90     ', cell(r[k]['p90']))
        for k in ('single_vs_baseline', 'multi_vs_baseline'):
            if k in r:
                print(f'  {k} ratio  ', cell(r[k]['ratio']))
                print(f'  {k} diff   ', cell(r[k]['paired_diff']))
        if 'agreement' in r:
            print('  agreement      ', cell(r['agreement']))
        for k in ('positive', 'negative'):
            if k in r:
                print(f'  {k}', r[k]['median_err'], 'moved', r[k]['median_moved_from_start'])
    Path(a.out).write_text(json.dumps(res, indent=1))


if __name__ == '__main__':
    main()
