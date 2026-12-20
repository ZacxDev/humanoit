"""P3 synthetic recovery set (p2-criteria.md "P3 plan" 3) as run.mjs --specs lines plus the fit metadata.

  python recovery_specs.py --params /tmp/hd-nose-synth/p1/params.json --out /tmp/hd-nose-synth/p3/targets.jsonl

12 identities x 2 distances (0.4, 1.5 m) x 3 expressions (neutral, smile, surprise) = 72 targets. Spec seeds
3,000,001.., realismSeed 3,500,001.. (one per target). Truth: the four measure sliders integer U[-80, 80] per
identity, the other nose sliders 0. Start: truth + 40 s per slider (s = +-1, flipped if it would leave [-100, 100]),
shared by an identity's photos. Render with --split heldout --no-hands (write-time degradation on).
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'train'))
from sweep_specs import SMILE, SURPRISE  # noqa: E402

SLIDERS = ('noseWidth', 'noseLength', 'tipAngle', 'wingFlare')
N_IDENTITIES = 12
DISTANCES = (0.4, 1.5)
EXPRESSIONS = (('neutral', {}), ('smile', SMILE), ('surprise', SURPRISE))
FIRST_SEED = 3_000_001
REALISM_BASE = 3_500_001
OFFSET = 40
HAIRS = ('none', 'crop', 'bun')
HAIR_COLORS = ('#1b1512', '#4f392c', '#a8794b', '#2e2019', '#7a5638', '#d2b17d', '#7d7a78')
EYE_COLORS = ('#3b2416', '#4a6f8c', '#845229', '#5d7a3a', '#2a1a10', '#7b8c95')
MOODS = ('daylight', 'softbox', 'nocturne', 'sand', 'graphite')


def start_of(truth, signs, offset=OFFSET):
    """Start sliders: truth + offset * sign, the sign flipped where that would leave [-100, 100]."""
    out = {}
    for k, s in zip(SLIDERS, signs):
        v = truth[k] + offset * s
        if not -100 <= v <= 100:
            v = truth[k] - offset * s
        out[k] = int(v)
    return out


# P3b sets (p2-criteria.md "P3b plan" 1): numpy seed, identities, first spec seed, first realism seed, start offset,
# expressions kept.
SETS = {'p3': dict(seed=11, n_identities=12, first_seed=FIRST_SEED, realism_base=REALISM_BASE, offset=OFFSET),
        'tuning': dict(seed=12, n_identities=4, first_seed=3_100_001, realism_base=3_600_001, offset=40),
        'travel': dict(seed=12, n_identities=4, first_seed=3_100_101, realism_base=3_600_101, offset=70,
                       expressions=('neutral',)),
        'judged': dict(seed=13, n_identities=12, first_seed=3_200_001, realism_base=3_700_001, offset=40),
        # P3c (p2-criteria.md "P3c plan" 2)
        'tuning_c': dict(seed=14, n_identities=4, first_seed=3_250_001, realism_base=3_750_001, offset=40),
        'judged_c': dict(seed=15, n_identities=12, first_seed=3_300_001, realism_base=3_800_001, offset=40),
        # P3d (p2-criteria.md "P3d plan" 4)
        'tuning_d': dict(seed=16, n_identities=4, first_seed=3_350_001, realism_base=3_850_001, offset=40),
        'judged_d': dict(seed=17, n_identities=12, first_seed=3_400_001, realism_base=3_860_001, offset=40)}


def build(params, seed=11, n_identities=N_IDENTITIES, first_seed=FIRST_SEED, realism_base=REALISM_BASE,
          offset=OFFSET, expressions=None):
    rng = np.random.default_rng(seed)
    rows, seed_no = [], first_seed
    for k in range(n_identities):
        ident = {}
        for p in params:
            if p['region'] == 'Nose':
                continue
            if rng.random() < .6:
                ident[p['key'] + (':' + p['side'] if p['side'] else '')] = int(round(rng.uniform(p['lo'] * .7, p['hi'] * .7)))
        truth = {s: int(rng.integers(-80, 81)) for s in SLIDERS}
        start = start_of(truth, rng.choice([-1, 1], size=4), offset)
        yaw, pitch = round(float(rng.uniform(-10, 10)), 2), round(float(rng.uniform(-6, 6)), 2)
        look = {'skinTone': round(0.03 + 0.94 * k / (n_identities - 1), 3), 'hair': HAIRS[k % 3],
                'hairColor': HAIR_COLORS[k % len(HAIR_COLORS)], 'eyeColor': EYE_COLORS[k % len(EYE_COLORS)],
                'light': MOODS[k % len(MOODS)], 'lightAngle': [-30, 20, 45, -50, 10, 35][k % 6], 'keyElevation': 25,
                'exposure': 1.0}
        for dist in DISTANCES:
            cam = {'distance': dist, 'focal': 35, 'yaw': yaw, 'pitch': pitch, 'roll': 0, 'aimX': 0, 'aimY': 0,
                   'fill': .7, 'jitterX': 0, 'jitterY': 0}
            for name, expr in EXPRESSIONS:
                if expressions and name not in expressions:
                    continue
                rows.append({'seed': seed_no,
                             'override': {'sliders': {**ident, **truth}, 'expression': dict(expr), 'camera': cam,
                                          'look': look, 'realismSeed': realism_base + seed_no - first_seed},
                             'tag': {'identity': k, 'distance': dist, 'expression': name, 'truth': truth,
                                     'start': start, 'identity_sliders': ident}})
                seed_no += 1
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--params', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--set', default='p3', choices=sorted(SETS))
    a = ap.parse_args()
    rows = build(json.load(open(a.params)), **SETS[a.set])
    with open(a.out, 'w') as f:
        for r in rows:
            f.write(json.dumps(r) + '\n')
    print(len(rows), 'targets')


if __name__ == '__main__':
    main()
