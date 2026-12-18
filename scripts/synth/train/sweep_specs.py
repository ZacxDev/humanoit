"""Write the P2 gate's sweep set as run.mjs --specs lines.

  python sweep_specs.py --params /tmp/hd-nose-synth/p1/params.json --out /tmp/hd-nose-synth/p2/sweep/specs.jsonl

Six base identities (skin tone dark to fair, other face sliders drawn like P1:
each non-nose slider moves with probability .6 over .7 of its range) x two
camera distances (0.4 m, 1.5 m) x each measure's slider at 9 values over
[-100, 100], neutral expression, every other nose slider at 0. Plus, per
identity and distance, the base face and each measure slider at +-100 with a
smile and with a surprise expression. Render with --no-hands and the held-out
HDRIs only (--split heldout).

Seeds start at 2,000,001 (train is 1..100,000, held-out 1,000,001..1,005,000).
Lighting: realismSeed is shared by renders of the same face (identity,
slider, value) at both distances and every expression, and differs between
sweep points, so paired comparisons see the same light.
"""
import argparse
import json

import numpy as np

MEASURE_SLIDERS = {'M1': 'noseWidth', 'M2': 'noseLength', 'M3': 'tipAngle', 'M4': 'wingFlare'}
VALUES = [-100, -75, -50, -25, 0, 25, 50, 75, 100]
DISTANCES = [0.4, 1.5]
SKIN = [0.97, 0.8, 0.6, 0.4, 0.2, 0.03]  # sample.js skinHex: 0 = light, 1 = deep
POSE = [(-10, 0), (-5, 5), (0, -5), (0, 0), (5, 5), (10, -5)]  # (yaw, pitch) per identity
SMILE = {'smile': .76, 'upperLip': .19, 'jawOpen': .11}  # catalog.js presets at full strength
SURPRISE = {'browRaise': .79, 'widen': .58, 'jawOpen': .41, 'funnel': .36}
FIRST_SEED = 2_000_001
REALISM_BASE = 2_500_001


def identity(k, params, rng):
    sliders = {}
    for p in params:
        if p['region'] == 'Nose':
            continue
        if rng.random() < .6:
            sliders[p['key'] + (':' + p['side'] if p['side'] else '')] = int(round(rng.uniform(p['lo'] * .7, p['hi'] * .7)))
    look = {'skinTone': SKIN[k], 'hair': ['none', 'crop', 'bun'][k % 3],
            'hairColor': ['#1b1512', '#4f392c', '#a8794b', '#2e2019', '#7a5638', '#d2b17d'][k],
            'eyeColor': ['#3b2416', '#4a6f8c', '#845229', '#5d7a3a', '#2a1a10', '#7b8c95'][k],
            'light': ['daylight', 'softbox', 'nocturne', 'sand', 'graphite', 'daylight'][k],
            'lightAngle': [-30, 20, 45, -50, 10, 35][k], 'keyElevation': 25, 'exposure': 1.0}
    return sliders, look


def build(params, seed=7):
    rng = np.random.default_rng(seed)
    ids = [identity(k, params, rng) for k in range(6)]
    rows, faces = [], {}
    nseed = FIRST_SEED

    def face_seed(key):
        if key not in faces:
            faces[key] = REALISM_BASE + len(faces)
        return faces[key]

    def add(k, dist, measure, value, expr_name, expr):
        nonlocal nseed
        sliders, look = ids[k]
        s = dict(sliders)
        if measure:
            s[MEASURE_SLIDERS[measure]] = value
        yaw, pitch = POSE[k]
        cam = {'distance': dist, 'focal': 35, 'yaw': yaw, 'pitch': pitch, 'roll': 0, 'aimX': 0, 'aimY': 0,
               'fill': .7, 'jitterX': 0, 'jitterY': 0}
        rs = face_seed((k, measure if value else None, value))
        rows.append({'seed': nseed, 'override': {'sliders': s, 'expression': dict(expr), 'camera': cam, 'look': look,
                                                 'realismSeed': rs},
                     'tag': {'identity': k, 'distance': dist, 'measure': measure, 'slider': MEASURE_SLIDERS.get(measure),
                             'value': value, 'expression': expr_name, 'face': rs}})
        nseed += 1

    for k in range(6):
        for dist in DISTANCES:
            for m in MEASURE_SLIDERS:
                for v in VALUES:
                    add(k, dist, m, v, 'neutral', {})
            for name, expr in (('smile', SMILE), ('surprise', SURPRISE)):
                add(k, dist, None, 0, name, expr)
                for m in MEASURE_SLIDERS:
                    for v in (-100, 100):
                        add(k, dist, m, v, name, expr)
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--params', required=True)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    params = json.load(open(a.params))
    rows = build(params)
    with open(a.out, 'w') as f:
        for r in rows:
            f.write(json.dumps(r) + '\n')
    print(len(rows), 'renders')


if __name__ == '__main__':
    main()
