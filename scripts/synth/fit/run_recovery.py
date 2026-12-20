"""Run the P3 synthetic recovery fits (p2-criteria.md "P3 plan" 3-7) against rendered targets.

  py run_recovery.py --targets P3/targets.jsonl --renders P3/targets --out P3/fits --what single,multi,baseline,...

--renders holds run.mjs --specs outputs: normal/ (512 px), nose/ and chin/ (native views, 512 px), photo/ (1024 px,
baseline only). Each fit appends one JSON line to <out>/<what>.jsonl; a rerun skips finished keys.
what: single (72), multi (24), baseline (product, 72), positive (truth reading, 72), negative (target = start
render, 24 neutral), camera (candidate camera x1.15 distance, +3 deg yaw, 24 neutral).
"""
import argparse
import base64
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fitter import SLIDERS, Reader, fit, truth_reading  # noqa: E402
from client import RenderServer  # noqa: E402

CANONICAL_REALISM = 3_900_014
CANONICAL_LIGHT = {'light': 'softbox', 'lightAngle': 0, 'keyElevation': 25, 'exposure': 1.0}


def load_targets(path):
    return [json.loads(l) for l in open(path)]


def load_views(d):
    d = Path(d)
    return {r['seed']: r for r in map(json.loads, open(d / 'labels.jsonl'))} if (d / 'labels.jsonl').exists() else {}


def candidate(t, x, camera=None):
    """The fitter's candidate for target row t: its character with nose sliders x, its camera and expression,
    canonical lighting."""
    o = t['override']
    sliders = {**t['tag']['identity_sliders'], **{k: int(v) for k, v in zip(SLIDERS, x)}}
    return {'sliders': sliders, 'expression': o['expression'], 'camera': camera or o['camera'],
            'look': {**o['look'], **CANONICAL_LIGHT}, 'realismSeed': CANONICAL_REALISM}


class Harness:
    def __init__(self, a):
        self.a = a
        self.rs = None
        self.reader = None
        self.views = {k: load_views(Path(a.renders) / k) for k in ('normal', 'nose', 'chin', 'photo')}
        self.renders = 0

    def server(self):
        if self.rs is None:
            self.rs = RenderServer(gpu=self.a.gpu, log=open(Path(self.a.out) / 'server.log', 'a'))
        return self.rs

    def read(self, scenes):
        if self.reader is None:
            self.reader = Reader(threads=self.a.threads)
        return self.reader.read(scenes)[1]

    def target_scene(self, t):
        s = t['seed']
        sc = {}
        for k in ('normal', 'nose', 'chin'):
            r = self.views[k][s]
            jpg = (Path(self.a.renders) / k / 'img' / f'{s}.jpg').read_bytes()
            sc[k] = (jpg, r['camera'])
        sc['normal_labels'] = self.views['normal'][s]['labels']
        return sc

    def render_scene(self, override):
        v = self.server().views(override)
        self.renders += 3
        return {k: (v[k]['jpeg'], v[k]['camera']) for k in ('normal', 'nose', 'chin')} | {'normal_labels': v['normal']['labels']}

    def evaluator(self, rows, truth=False, camera=None):
        """evaluate(xs) for a fit over target rows (one row = single photo; several = multi-photo, stacked)."""
        cache = {}

        def evaluate(xs):
            todo = [tuple(int(v) for v in x) for x in xs]
            new = [x for x in dict.fromkeys(todo) if x not in cache]
            if new:
                scenes = [self.render_scene(candidate(t, x, camera and camera(t))) for x in new for t in rows]
                reading = truth_reading(scenes, self.P()) if truth else self.read(scenes)
                for i, x in enumerate(new):
                    cache[x] = reading[i * len(rows):(i + 1) * len(rows)].reshape(-1)
            return [cache[x] for x in todo]
        return evaluate

    def P(self):
        if self.reader is not None:
            return self.reader.P
        from data import load_vertices
        from measures import measure_points
        return measure_points(load_vertices())

    def validator(self, key, t):
        start = {**t['tag']['identity_sliders'], **t['tag']['start']}
        self.server().call('guard', id=key, sliders=start, expression=t['override']['expression'])
        rejected = []

        def valid(x):
            s = {**t['tag']['identity_sliders'], **{k: int(v) for k, v in zip(SLIDERS, x)}}
            r = self.server().call('check', id=key, sliders=s)
            if not r['ok']:
                rejected.append({'x': [int(v) for v in x], **r})
            return r['ok']
        return valid, rejected


def groups_of(targets):
    g = {}
    for t in targets:
        g.setdefault((t['tag']['identity'], t['tag']['distance']), []).append(t)
    return g


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--targets', required=True)
    ap.add_argument('--renders', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--what', required=True)
    ap.add_argument('--gpu', default='vulkan')
    ap.add_argument('--threads', type=int, default=4)
    ap.add_argument('--limit', type=int, default=0, help='first N fits of each kind (smoke)')
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    targets = load_targets(a.targets)
    H = Harness(a)
    try:
        for what in a.what.split(','):
            path = out / f'{what}.jsonl'
            done = {json.loads(l)['key'] for l in open(path)} if path.exists() else set()
            jobs = []
            neutral = [t for t in targets if t['tag']['expression'] == 'neutral']
            if what in ('single', 'positive', 'baseline'):
                jobs = [(str(t['seed']), [t]) for t in targets]
            elif what in ('negative', 'camera'):
                jobs = [(str(t['seed']), [t]) for t in neutral]
            elif what == 'multi':
                jobs = [(f'{k}-{d}', rows) for (k, d), rows in sorted(groups_of(targets).items())]
            else:
                raise SystemExit(f'unknown --what {what}')
            if a.limit:
                jobs = jobs[:a.limit]
            for key, rows in jobs:
                if key in done:
                    continue
                t0, r0 = time.time(), H.renders
                tag = rows[0]['tag']
                x0 = np.array([tag['start'][k] for k in SLIDERS], float)
                rec = {'key': key, 'what': what, 'seeds': [t['seed'] for t in rows], 'identity': tag['identity'],
                       'distance': tag['distance'], 'expressions': [t['tag']['expression'] for t in rows],
                       'truth': [tag['truth'][k] for k in SLIDERS], 'start': x0.tolist()}
                if what == 'baseline':
                    t = rows[0]
                    jpeg = base64.b64encode((Path(a.renders) / 'photo' / 'img' / f"{t['seed']}.jpg").read_bytes()).decode()
                    r = H.server().call('product', jpeg=jpeg, sliders={**tag['identity_sliders'], **tag['start']},
                                        expression=t['override']['expression'])
                    got = r.get('sliders')
                    rec['product'] = {k: v for k, v in r.items() if k != 'sliders'}
                    # A skipped fit leaves the nose where it was (the start).
                    rec['x_hat'] = [float(got.get(k, 0)) if got else x0[i] for i, k in enumerate(SLIDERS)]
                    rec['skipped'] = r.get('skipped')
                else:
                    truth = what == 'positive'
                    cam = (lambda t: {**t['override']['camera'], 'distance': t['override']['camera']['distance'] * 1.15,
                                      'yaw': t['override']['camera']['yaw'] + 3}) if what == 'camera' else None
                    evaluate = H.evaluator(rows, truth=truth, camera=cam)
                    if what == 'negative':
                        scenes = [H.render_scene(candidate(t, x0)) for t in rows]
                    else:
                        scenes = [H.target_scene(t) for t in rows]
                    target = (truth_reading(scenes, H.P()) if truth else H.read(scenes)).reshape(-1)
                    valid, rejected = H.validator(key, rows[0])
                    x, log = fit(evaluate, valid, target, x0)
                    rec |= {'x_hat': x.tolist(), 'target_reading': target.tolist(), 'log': log, 'rejected': rejected}
                rec['seconds'] = round(time.time() - t0, 1)
                rec['renders'] = H.renders - r0
                with open(path, 'a') as f:
                    f.write(json.dumps(rec) + '\n')
                err = np.abs(np.array(rec['x_hat']) - np.array(rec['truth']))
                print(what, key, 'err', err.astype(int).tolist(), f"{rec['seconds']}s", rec.get('log', {}).get('stop', ''),
                      flush=True)
    finally:
        if H.rs:
            H.rs.close()


if __name__ == '__main__':
    main()
