"""P2e held-out pair scores and the loss-weight choice (p2-criteria.md, "P2e plan" 4).

  # score one checkpoint on held-out pairs (run.mjs --pair-expression shards), ground-truth framing
  python pair_eval.py --ckpt ARM/last.pt --pairs /data/pairs-heldout --framing nose --out ARM/pair-score.json
  # apply the fixed rule over the sweep arms (each dir has pair-score.json, log.jsonl, args.json)
  python pair_eval.py --choose ARM0 ARM1 ... --out lambda.json

Score per measure: median over pairs |err(smiling) - err(neutral)| / step, err = measure(mixed) -
measure(truth), where `mixed` is the truth with the stage-owned measure points replaced by the
prediction (the chin and outer canthi stay true for the nose stage). Never run on the gate sweep.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import torch

from data import ShardSamples, decode_labels, index_shards, load_vertices, nose_matrix, pair_index
from measures import measure_points, nose_measures

# P2 Results: median ground-truth change per 50 slider units (the gate's step), fixed constants.
STEPS = {'M1': 0.1263, 'M2': 0.0084, 'M3': 0.0542, 'M4': 0.0303}
MEASURES = ('M1', 'M2', 'M3', 'M4')
TOLERANCE = 1.05  # an arm's held-out visible median error may be at most 5% above the lambda = 0 arm's


def pair_measure_scores(truth, pred, owned, P):
    """truth, pred: [2N, K, 2], rows 2q (neutral) and 2q+1 (smiling) = pair q; owned: point indices
    taken from pred. Returns {M: {'median_abs_diff', 'ratio_to_step'}} and 'max_ratio'."""
    truth = np.asarray(truth, np.float64)
    mixed = truth.copy()
    mixed[:, owned] = np.asarray(pred, np.float64)[:, owned]
    err = nose_measures(mixed, P) - nose_measures(truth, P)
    diff = np.abs(err[0::2] - err[1::2])
    out = {}
    for j, m in enumerate(MEASURES):
        med = float(np.median(diff[:, j]))
        out[m] = {'median_abs_diff': med, 'ratio_to_step': med / STEPS[m]}
    out['max_ratio'] = max(out[m]['ratio_to_step'] for m in MEASURES)
    out['pairs'] = int(len(diff))
    return out


def owned_points(V, framing):
    from train import consistency_points
    return consistency_points(V, framing)[0]


@torch.no_grad()
def pair_scores(model, size, pair_dir, framing, V, dev, limit=0, batch=32):
    """Run `model` (a LandmarkNet, eval mode) on held-out pairs with ground-truth framing."""
    from evaluate import predict
    from torchvision.io import decode_jpeg, ImageReadMode
    paths = sorted(Path(pair_dir).glob('shard-*.tar'))
    samples = ShardSamples(paths, index_shards(paths))
    rows = pair_index(samples.index).reshape(-1)
    if limit:
        rows = rows[:2 * limit]
    owned = owned_points(V, framing)
    P = measure_points(V)
    truth, pred, errs = [], [], []
    for s in range(0, len(rows), batch):
        imgs, Ms, gts, viss = [], [], [], []
        for i in rows[s:s + batch]:
            jpg, lbl, key = samples.raw(int(i))
            x, y, vis, w, h = decode_labels(lbl)
            gt = np.stack([x, y], -1)
            imgs.append(decode_jpeg(torch.frombuffer(bytearray(jpg), dtype=torch.uint8), mode=ImageReadMode.RGB))
            Ms.append(nose_matrix(gt, V['named'], V['mirror'], size, centre=framing))
            gts.append(gt)
            viss.append(vis)
        xy, _, _ = predict(model, torch.stack(imgs), np.stack(Ms), size, dev)
        truth.extend(gts)
        pred.extend(xy)
        for g, p, v in zip(gts, xy, viss):
            sel = np.asarray(owned)[v[owned] == 2]
            errs.extend(np.linalg.norm(p[sel] - g[sel], axis=-1))
    out = pair_measure_scores(np.stack(truth), np.stack(pred), owned, P)
    out['owned_visible_median_px'] = float(np.median(errs))
    return out


def choose(arms):
    """arms: [{'lambda', 'max_ratio', 'heldout_median_px'}]. The lowest max_ratio among arms whose
    held-out median error is <= TOLERANCE x the lambda = 0 arm's; ties -> the smaller lambda."""
    base = [a for a in arms if a['lambda'] == 0]
    if len(base) != 1:
        raise ValueError('need exactly one lambda = 0 arm')
    cap = TOLERANCE * base[0]['heldout_median_px']
    ok = [a for a in arms if a['heldout_median_px'] <= cap]
    best = min(ok, key=lambda a: (a['max_ratio'], a['lambda']))
    return {'lambda': best['lambda'], 'cap_px': cap, 'arms': arms}


def arm_record(d):
    d = Path(d)
    args = json.loads((d / 'args.json').read_text())
    score = json.loads((d / 'pair-score.json').read_text())
    held = [json.loads(l) for l in open(d / 'log.jsonl') if '"heldout"' in l]
    return {'dir': str(d), 'lambda': float(args['consist']), 'max_ratio': score['max_ratio'],
            'heldout_median_px': held[-1]['heldout']['median_px'], 'score': score}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt')
    ap.add_argument('--pairs')
    ap.add_argument('--framing', default='nose', choices=['nose', 'chin'])
    ap.add_argument('--choose', nargs='*')
    ap.add_argument('--out', required=True)
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--device', default='cuda')
    a = ap.parse_args()
    if a.choose:
        res = choose([arm_record(d) for d in a.choose])
    else:
        from evaluate import load_model
        model, size, _ = load_model(a.ckpt, a.device)
        res = pair_scores(model, size, a.pairs, a.framing, load_vertices(), a.device, a.limit)
        res['ckpt'] = a.ckpt
    Path(a.out).write_text(json.dumps(res, indent=1))
    print(json.dumps({k: v for k, v in res.items() if k != 'arms'}, indent=1))


if __name__ == '__main__':
    main()
