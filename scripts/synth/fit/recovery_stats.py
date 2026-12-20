"""P3 pass bars with cluster-bootstrap uncertainty (p2-criteria.md "P3 plan" 6).

  py recovery_stats.py --fits P3/fits --out P3/fits/stats.json

A bar passes only if its whole 95% CI is on the passing side, fails if the whole CI is on the failing side, else it
is unresolved. The bootstrap resamples identities (the 12 clusters) with replacement.
"""
import argparse
import json
from pathlib import Path

import numpy as np

SLIDERS = ('noseWidth', 'noseLength', 'tipAngle', 'wingFlare')
BARS = {'single': {'median': 10, 'p90': 25}, 'multi': {'median': 8, 'p90': 20}}
RATIO_BAR = 0.5
AGREEMENT_BAR = 15
N_BOOT = 10_000


def verdict(lo, hi, bar, strict=False):
    """'pass' if the CI [lo, hi] is entirely on the passing side of `bar` (statistic <= bar, or < bar if strict),
    'fail' if entirely on the failing side, else 'unresolved'."""
    ok_hi = hi < bar if strict else hi <= bar
    bad_lo = lo >= bar if strict else lo > bar
    return 'pass' if ok_hi else 'fail' if bad_lo else 'unresolved'


def cluster_bootstrap(clusters, stat, n=N_BOOT, seed=0):
    """clusters: list of per-cluster arrays (rows = fits); stat(rows) -> float or array. Returns [n, ...] draws."""
    rng = np.random.default_rng(seed)
    k = len(clusters)
    out = []
    for _ in range(n):
        pick = rng.integers(0, k, size=k)
        out.append(stat(np.concatenate([clusters[i] for i in pick])))
    return np.array(out)


def ci(draws):
    return np.percentile(draws, 2.5, axis=0), np.percentile(draws, 97.5, axis=0)


def by_identity(rows, value):
    ids = sorted({r['identity'] for r in rows})
    return [np.array([value(r) for r in rows if r['identity'] == i], float) for i in ids]


def errors(rows):
    return lambda r: np.abs(np.array(r['x_hat'], float) - np.array(r['truth'], float))


def accuracy_bars(rows, bars, n=N_BOOT):
    cl = by_identity(rows, errors(rows))
    e = np.concatenate(cl)
    out = {}
    for name, fn in (('median', lambda a: np.median(a, 0)), ('p90', lambda a: np.percentile(a, 90, 0))):
        point, (lo, hi) = fn(e), ci(cluster_bootstrap(cl, fn, n))
        out[name] = {s: {'value': float(point[j]), 'ci': [float(lo[j]), float(hi[j])], 'bar': bars[name],
                         'verdict': verdict(lo[j], hi[j], bars[name])} for j, s in enumerate(SLIDERS)}
    return out


def baseline_bars(rows, base, n=N_BOOT):
    """Fit vs baseline on the same keys: median(e_fit) / median(e_base) <= RATIO_BAR and median(e_fit - e_base) < 0."""
    b = {r['key']: r for r in base}
    keys = [r for r in rows if r['key'] in b]
    pair = lambda r: np.concatenate([errors(None)(r), errors(None)(b[r['key']])])
    cl = by_identity(keys, pair)
    both = np.concatenate(cl)

    def ratio(a):
        with np.errstate(divide='ignore', invalid='ignore'):
            return np.median(a[:, :4], 0) / np.median(a[:, 4:], 0)

    def diff(a):
        return np.median(a[:, :4] - a[:, 4:], 0)
    out = {'n': len(keys), 'baseline_median': {s: float(v) for s, v in zip(SLIDERS, np.median(both[:, 4:], 0))},
           'baseline_p90': {s: float(v) for s, v in zip(SLIDERS, np.percentile(both[:, 4:], 90, 0))}}
    for name, fn, bar, strict in (('ratio', ratio, RATIO_BAR, False), ('paired_diff', diff, 0.0, True)):
        point, (lo, hi) = fn(both), ci(cluster_bootstrap(cl, fn, n))
        out[name] = {s: {'value': float(point[j]), 'ci': [float(lo[j]), float(hi[j])], 'bar': bar,
                         'verdict': verdict(lo[j], hi[j], bar, strict)} for j, s in enumerate(SLIDERS)}
    return out


def expression_ranges(rows):
    """Per (identity, distance): range of x_hat over its photos; rows grouped by identity for the bootstrap."""
    g = {}
    for r in rows:
        g.setdefault((r['identity'], r['distance']), []).append(np.array(r['x_hat'], float))
    return [{'identity': k[0], 'distance': k[1], 'range': (np.max(v, 0) - np.min(v, 0)).tolist()}
            for k, v in sorted(g.items()) if len(v) > 1]


def agreement_bar(rows, n=N_BOOT):
    groups = expression_ranges(rows)
    cl = by_identity(groups, lambda r: np.array(r['range']))
    point = np.median(np.concatenate(cl), 0)
    lo, hi = ci(cluster_bootstrap(cl, lambda a: np.median(a, 0), n))
    return {s: {'value': float(point[j]), 'ci': [float(lo[j]), float(hi[j])], 'bar': AGREEMENT_BAR,
                'verdict': verdict(lo[j], hi[j], AGREEMENT_BAR)} for j, s in enumerate(SLIDERS)}


def multi_baseline(single_base, multi_rows):
    """The product's multi-photo stand-in: per slider, the median of its single-photo results over a group's seeds."""
    by_seed = {r['seeds'][0]: r for r in single_base}
    out = []
    for m in multi_rows:
        xs = [by_seed[s]['x_hat'] for s in m['seeds'] if s in by_seed]
        if len(xs) == len(m['seeds']):
            out.append({**m, 'x_hat': np.median(np.array(xs, float), 0).tolist()})
    return out


def tuning_score(rows, iters=None):
    """P3b plan 2-4 choice score: mean over sliders of the median error; with iters, the state after that many
    iterations read from each fit's log."""
    from fitter import x_after
    xs = [x_after(r['log'], iters) if iters is not None else r['x_hat'] for r in rows]
    e = np.abs(np.array(xs, float) - np.array([r['truth'] for r in rows], float))
    return float(np.median(e, 0).mean())


def choose(score_new, score_old, margin=1.0):
    """The plan's rule: the new option is adopted only if its score is lower by at least `margin` units."""
    return score_new <= score_old - margin


def load(path):
    p = Path(path)
    return [json.loads(l) for l in open(p)] if p.exists() else []


def summarize(fits, n=N_BOOT, baseline=None):
    fits = Path(fits)
    single, multi = load(fits / 'single.jsonl'), load(fits / 'multi.jsonl')
    base = load(baseline or fits / 'baseline.jsonl')
    res = {}
    if single:
        res['single'] = accuracy_bars(single, BARS['single'], n)
        res['agreement'] = agreement_bar(single, n)
        if base:
            res['single_vs_baseline'] = baseline_bars(single, base, n)
            res['baseline_agreement'] = agreement_bar(base, n)
    if multi:
        res['multi'] = accuracy_bars(multi, BARS['multi'], n)
        if base:
            mb = multi_baseline(base, multi)
            res['multi_vs_baseline'] = baseline_bars(multi, mb, n)
    for kind in ('positive', 'negative', 'camera'):
        rows = load(fits / f'{kind}.jsonl')
        if rows:
            e = np.array([errors(None)(r) for r in rows])
            moved = np.array([np.abs(np.array(r['x_hat']) - np.array(r['start'])) for r in rows])
            res[kind] = {'n': len(rows), 'median_err': dict(zip(SLIDERS, np.median(e, 0).tolist())),
                         'p90_err': dict(zip(SLIDERS, np.percentile(e, 90, 0).tolist())),
                         'median_moved_from_start': dict(zip(SLIDERS, np.median(moved, 0).tolist()))}
    verdicts = [v['verdict'] for k in ('single', 'multi') if k in res for stat in res[k].values() for v in stat.values()]
    verdicts += [v['verdict'] for k in ('single_vs_baseline', 'multi_vs_baseline') if k in res
                 for stat in ('ratio', 'paired_diff') for v in res[k][stat].values()]
    verdicts += [v['verdict'] for v in res.get('agreement', {}).values()]
    res['overall'] = ('pass' if verdicts and all(v == 'pass' for v in verdicts) else
                      'fail' if 'fail' in verdicts else 'unresolved')
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--fits', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--baseline', help='baseline.jsonl of the product fits (default: <fits>/baseline.jsonl)')
    a = ap.parse_args()
    res = summarize(a.fits, baseline=a.baseline)
    Path(a.out).write_text(json.dumps(res, indent=1))
    print(json.dumps({k: v for k, v in res.items()}, indent=1)[:6000])


if __name__ == '__main__':
    main()
