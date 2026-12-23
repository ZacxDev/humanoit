"""Shortcut check (plan11): is tooth-band height alone enough to tell the synthetic classes apart?

  python band.py DIR [DIR ...]    (gen-run.mjs output with PARSE=1: meta.band = parser teeth extent, lip-height units)

Per directory: per-class band histograms (bins .025), the overlap coefficient sum(min(p, q)) for every class pair, and
the best single-threshold accuracy of band height alone for upper vs bite (balanced: mean of the two class recalls).
Bar (plan11): upper-vs-bite overlap >= .5 and threshold accuracy <= .75.
"""
import json, sys, itertools
import numpy as np

S = ['closed', 'upper', 'bite', 'open']


def analyse(d):
    rows = [json.loads(l) for l in open(d + '/meta.jsonl')]
    b = {s: np.array([r['meta']['band'] for r in rows if r['ok'] and r['state'] == s and r['meta'].get('band') is not None]) for s in S}
    bins = np.arange(0, max(.6, max(v.max() for v in b.values() if len(v))) + .025, .025)
    h = {s: np.histogram(v, bins)[0] / max(1, len(v)) for s, v in b.items()}
    ov = {f'{a}-{c}': round(float(np.minimum(h[a], h[c]).sum()), 3) for a, c in itertools.combinations(S, 2)}
    u, t = b['upper'], b['bite']
    best = 0
    for th in np.unique(np.concatenate([u, t])):
        for sign in (1, -1):
            acc = ((sign * u < sign * th).mean() + (sign * t >= sign * th).mean()) / 2
            best = max(best, acc)
    return {'n': {s: len(v) for s, v in b.items()}, 'median': {s: round(float(np.median(v)), 4) for s, v in b.items()},
            'p10_p90': {s: [round(float(np.quantile(v, .1)), 4), round(float(np.quantile(v, .9)), 4)] for s, v in b.items()},
            'overlap': ov, 'upper_vs_bite_threshold_acc': round(float(best), 3),
            'hist': {s: h[s].round(3).tolist() for s in S}, 'bins': bins.round(3).tolist()}


if __name__ == '__main__':
    out = {d: analyse(d) for d in sys.argv[1:]}
    for d, r in out.items():
        print(d, 'n', r['n'], 'median', r['median'], 'p10/p90', r['p10_p90'])
        print('  overlap', r['overlap'], 'upper-vs-bite threshold acc', r['upper_vs_bite_threshold_acc'])
    json.dump(out, open('/tmp/hd-mouth9/band-check.json', 'w'), indent=1)
