"""P2c step 2: does native nose detail cut stage-2 scatter? (report only)

Runs one stage-2 checkpoint with GROUND-TRUTH framing (data.nose_matrix from the
labels of the image it reads) on
  - 'upsampled': the normal 384 px sweep renders (P2b's input), and
  - 'native':    the native nose-view renders of the same scenes (run.mjs --nose-view),
maps every prediction into the normal render's pixels through the two views'
sensor crops, and reports per-point error and repeat scatter, plus the gate
statistics of a merged prediction (stage-1 points from --stage1-npz, the
nose-region vertices and inner canthi from stage 2).

  python native_check.py --stage2 CKPT --sweep /tmp/hd-nose-synth/p2/sweep \
      --native /tmp/hd-nose-synth/p2c/sweep-native --stage1-npz EVAL/sweep-pred-stage1.npz --out OUT.json [--device cpu]
"""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
from torchvision.io import decode_jpeg, ImageReadMode

import evaluate
from data import load_vertices, nose_matrix
from measures import measure_points, nose_measures, gate_stats


def rows(d):
    r = [json.loads(l) for l in open(Path(d) / 'labels.jsonl')]
    return {x['seed']: x for x in r}


def view_map(src, dst):
    """3x3 affine: pixels of a render with camera.crop `src` (size s) -> pixels of one with crop `dst` (size t)."""
    (sx, sy, ss), s = src
    (dx, dy, ds), t = dst
    k = (ss / s) * (t / ds)
    return np.array([[k, 0, (sx - dx) * t / ds], [0, k, (sy - dy) * t / ds], [0, 0, 1.0]])


def apply(T, xy):
    return (T @ np.concatenate([xy.T, np.ones((1, len(xy)))]))[:2].T


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--stage2', required=True)
    ap.add_argument('--sweep', required=True)
    ap.add_argument('--native', required=True)
    ap.add_argument('--stage1-npz', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--device', default='cuda')
    a = ap.parse_args()
    evaluate.DEVICE['dev'] = a.device
    if a.device == 'cpu':
        torch.set_num_threads(6)
    V = load_vertices()
    P = measure_points(V)
    named, mirror = V['named'], V['mirror']
    replace = (V['region'] == 'nose').copy()
    replace[list(P['en'])] = True
    model, size, _ = evaluate.load_model(a.stage2)
    tags = {json.loads(l)['seed']: json.loads(l)['tag'] for l in open(Path(a.sweep) / 'specs.jsonl')}
    normal, native = rows(Path(a.sweep) / 'render'), rows(a.native)
    seeds = sorted(normal)
    s1 = np.load(a.stage1_npz)
    assert list(s1['seeds']) == seeds
    labels = np.array([[l[:2] for l in normal[s]['labels']] for s in seeds])
    out = {}
    for variant in ('upsampled', 'native'):
        preds = []
        for b0 in range(0, len(seeds), 16):
            imgs, Ms, back = [], [], []
            for s in seeds[b0:b0 + 16]:
                r = normal[s] if variant == 'upsampled' else native[s]
                d = Path(a.sweep) / 'render' / 'img' if variant == 'upsampled' else Path(a.native) / 'img'
                imgs.append(decode_jpeg(torch.frombuffer(bytearray((d / f'{s}.jpg').read_bytes()), dtype=torch.uint8),
                                        mode=ImageReadMode.RGB))
                gxy = np.array([l[:2] for l in r['labels']], dtype=np.float64)
                Ms.append(nose_matrix(gxy, named, mirror, size))
                if variant == 'native':
                    # the native render must be the same scene: its stored face crop is the normal render's crop
                    assert np.allclose(r['camera']['faceCrop'], normal[s]['camera']['crop'], atol=1e-6), s
                    back.append(view_map((r['camera']['crop'], r['size']), (normal[s]['camera']['crop'], normal[s]['size'])))
                else:
                    back.append(np.eye(3))
            xy, _, _ = evaluate.predict(model, torch.stack(imgs), np.stack(Ms), size)
            preds += [apply(T, p) for T, p in zip(back, xy)]
        pred = np.array(preds)
        merged = s1['pred'].copy()
        merged[:, replace] = pred[:, replace]
        err = merged - labels
        tg = [tags[s] for s in seeds]
        reps = {}
        for i, t in enumerate(tg):
            if t['expression'] == 'neutral' and t['value'] == 0:
                reps.setdefault((t['face'], t['distance']), []).append(i)
        pts = {'nasion': P['nasion'], 'tip': P['tip'], 'subnasale': P['base'], 'ala_R': P['al'][0], 'alar_crest_R': P['ac'][0],
               'inner_canthus_R': P['en'][0]}
        point = {n: {'repeat_scatter_px': float(np.median([np.linalg.norm(err[idx, i] - err[idx, i].mean(0), axis=-1).mean()
                                                           for idx in reps.values()])),
                     'median_err_px': float(np.median(np.linalg.norm(err[:, i], axis=-1)))} for n, i in pts.items()}
        g = gate_stats(tg, nose_measures(labels, P), nose_measures(merged, P))
        out[variant] = {'points_normal_render_px': point,
                        'gate': {m: {'slope': round(g[m]['slope'], 4), 'r2': round(g[m]['r2'], 4),
                                     'smile_ratio': round(g[m]['expression']['smile']['ratio_to_step'], 3),
                                     'smile_signed_ratio': round(g[m]['expression']['smile']['signed_ratio_to_step'], 3),
                                     'repeat_floor_ratio': round(g[m]['expression']['repeat_floor']['ratio_to_step'], 3),
                                     'distance_ratio': round(g[m]['distance_ratio_to_step'], 3)} for m in ('M1', 'M2', 'M3', 'M4')}}
        print(variant, json.dumps(out[variant], indent=1))
        np.savez_compressed(Path(a.out).with_suffix(f'.{variant}.npz'), seeds=np.array(seeds), merged=merged, labels=labels)
    Path(a.out).write_text(json.dumps(out, indent=1))


if __name__ == '__main__':
    main()
