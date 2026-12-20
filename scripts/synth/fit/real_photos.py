"""P3 real-photo step (report only; p2-criteria.md "P3 plan" 8).

  py real_photos.py --keys-file /tmp/hd-skin/faces.txt --n 23 --manifest /tmp/hd-eval/manifest.json \
      --img /tmp/hd-eval/img --out P3/real

Per public face: the product's head, expression and face steps from the default character give the character
state; the fitter starts from the product's nose; candidates are rendered frontal at 1.0 m, 50 mm, fill 0.7 with the
product's head turn and expression and canonical lighting. Writes report.jsonl, per-face overlays
<key>.png (photo | final render, points) and <key>-nose.png (nose crops), sheet.png and sheet-nose.png.
Never reads /tmp/*/private or ~/Downloads: only the manifest's public rows named in --keys-file.
"""
import argparse
import base64
import io
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fitter import SLIDERS, MAX_ITERS, Reader, fit, decode, TRAVEL  # noqa: E402
from client import RenderServer  # noqa: E402
from run_recovery import CANONICAL_LIGHT, CANONICAL_REALISM, renders_for, group_mean, fitted_camera, check_rendered, estimate_from, ckpts_of  # noqa: E402
from camera import fit_camera, camera_mask  # noqa: E402

CAMERA = {'distance': 1.0, 'focal': 50, 'yaw': 0, 'pitch': 0, 'roll': 0, 'aimX': 0, 'aimY': 0, 'fill': .7,
          'jitterX': 0, 'jitterY': 0}
LOOK = {'skinTone': .5, 'hair': 'none', 'hairColor': '#2e2019', 'eyeColor': '#845229', **CANONICAL_LIGHT}


def photo_tensor(path, crop):
    import torch
    from PIL import Image
    im = Image.open(path).convert('RGB')
    if crop:
        W, H = im.size
        x, y, w, h = crop
        im = im.crop((int(x * W), int(y * H), int((x + w) * W), int((y + h) * H)))
    t = torch.from_numpy(np.asarray(im).copy()).permute(2, 0, 1).contiguous()
    if not crop and Path(path).suffix.lower() in ('.jpg', '.jpeg'):
        # The original bytes: a re-encode would add its own 8x8 grid (the estimator reads JPEG blockiness).
        return t, Path(path).read_bytes()
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=95)  # a manifest crop has to be re-encoded (quality 95; stated in the report)
    return t, buf.getvalue()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--keys-file', required=True)
    ap.add_argument('--n', type=int, default=23)
    ap.add_argument('--manifest', required=True)
    ap.add_argument('--img', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--gpu', default='vulkan')
    ap.add_argument('--mode', default='canonical', choices=('canonical', 'avg4', 'est1', 'est3', 'estmid'))
    ap.add_argument('--camera', default='assumed', choices=('assumed', 'fitted'),
                    help='assumed: P3 (1.0 m frontal + the product head turn); fitted: P3b camera from the dense points')
    ap.add_argument('--travel', type=float, default=TRAVEL)
    ap.add_argument('--iters', type=int, default=MAX_ITERS)
    ap.add_argument('--stage2', help='P3d: nose-stage checkpoint (default: P2e stage 2e)')
    ap.add_argument('--stage3', help='P3d: chin-stage checkpoint (default: P2e stage 3e)')
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    keys = open(a.keys_file).read().strip().split(',')[:a.n]
    by = {x['key']: x for x in json.load(open(a.manifest))['images']}
    import overlay
    from data import sample_matrix, nose_matrix
    R = Reader(ckpts=ckpts_of(a))
    V = R.V
    keypoints = [i for v in R.P.values() for i in (v if isinstance(v, tuple) else (v,))]
    rs = RenderServer(gpu=a.gpu, log=open(out / 'server.log', 'a'))
    done = {json.loads(l)['key'] for l in open(out / 'report.jsonl')} if (out / 'report.jsonl').exists() else set()
    try:
        for key in keys:
            if key in done:
                continue
            t0 = time.time()
            e = by[key]
            assert 'private' not in str(e.get('file', '')), key
            img, jpeg = photo_tensor(Path(a.img) / e['file'], e.get('crop'))
            M, xy_p, read_p, sig_p, vp_p = R.read_photo(img)
            prod = rs.call('product', jpeg=base64.b64encode(jpeg).decode(), sliders={}, expression={}, readExpression=True)
            rec = {'key': key, 'photo_reading': read_p.tolist(), 'product': {k: v for k, v in prod.items() if k != 'sliders'}}
            if not prod.get('sliders') and prod.get('skipped'):
                rec['skipped'] = prod['skipped']
                with open(out / 'report.jsonl', 'a') as f:
                    f.write(json.dumps(rec) + '\n')
                print(key, 'skipped', prod['skipped'], flush=True)
                continue
            base = prod['sliders']
            expr = prod.get('expression') or {}
            x0 = np.array([base.get(k, 0) for k in SLIDERS], float)
            row = {'override': {'expression': expr, 'camera': CAMERA, 'look': LOOK, 'realismSeed': CANONICAL_REALISM},
                   'tag': {'identity_sliders': {k: v for k, v in base.items() if k not in SLIDERS}}}
            if a.camera == 'fitted':
                # The head turn moves to the camera: head angles stay at rest, the orbit camera is fitted.
                angles = {}
                w = rs.call('world', override={**renders_for(row, x0, 'canonical')[0][0], 'angles': angles})
                m = camera_mask(V, vp_p)
                cam, ccost = fit_camera(np.array(w['points'])[m], w['pivot'], xy_p[m])
                row['override']['camera'] = fitted_camera(None, cam)
                rec['fitted_camera'] = {'yaw': cam[0], 'pitch': cam[1], 'distance': cam[2], 'cost': ccost, 'points': int(m.sum())}
            else:
                angles = {'head': prod.get('angles', {}).get('head', [0, 0, 0])}

            est = None
            if a.mode.startswith('est'):
                # P3c: the photo's lighting and degradation estimated from the photo alone (estimator.py).
                def render_normal(o, aug, ns):
                    v = rs.call('views', override={**o, 'angles': angles}, kinds=['normal'], augment=aug, noiseSeed=ns)['normal']
                    j = base64.b64decode(v['image'])
                    check_rendered(j, 'normal')
                    return j, v['labels']
                est = estimate_from(R, jpeg, xy_p, vp_p, render_normal, renders_for(row, x0, 'canonical')[0][0], M_target=M)
                rec['estimate'] = est

            def overrides(x):
                return [({**o, 'angles': angles}, aug, ns) for o, aug, ns in renders_for(row, x, a.mode, est=est)]
            cache = {}

            def scene(o, aug=False, ns=None):
                v = rs.views(o, augment=aug, noise_seed=ns)
                for k in ('normal', 'nose', 'chin'):
                    check_rendered(v[k]['jpeg'], k)
                return {k: (v[k]['jpeg'], v[k]['camera']) for k in ('normal', 'nose', 'chin')} | {'normal_labels': v['normal']['labels']}

            def evaluate(xs):
                todo = [tuple(int(v) for v in x) for x in xs]
                new = [x for x in dict.fromkeys(todo) if x not in cache]
                if new:
                    plans = [overrides(x) for x in new]
                    sc = [scene(*p) for pl in plans for p in pl]
                    for x, r in zip(new, group_mean(R.read(sc)[1], [len(pl) for pl in plans])):
                        cache[x] = r
                return [cache[x] for x in todo]

            def override(x):
                return overrides(x)[0][0]
            rs.call('guard', id=key, sliders=override(x0)['sliders'], expression=expr, angles=angles)
            valid = lambda x: rs.call('check', id=key, sliders=override(x)['sliders'])['ok']
            x, log = fit(evaluate, valid, read_p, x0, max_iters=a.iters, travel=a.travel)
            # The final render shown and read for sigma/visibility: the clean canonical-light render of x.
            sc = scene({**renders_for(row, x, 'canonical')[0][0], 'angles': angles})
            xy_r, read_r, sig_r, vp_r = (z[0] for z in R.read([sc], full=True))
            truth_r = __import__('fitter').truth_reading([sc], R.P)[0]
            nimg = decode(sc['normal'][0])
            H, W = nimg.shape[-2:]
            Mr = sample_matrix(W, H, R.size1)
            rec |= {'product_sliders': x0.tolist(), 'x_hat': x.tolist(), 'render_reading': read_r.tolist(),
                    'render_truth_measures': truth_r.tolist(), 'residual': (read_p - read_r).tolist(),
                    'start_residual': log['start_cost'], 'final_residual': log['final_cost'], 'stop': log['stop'],
                    'evaluations': log['evaluations'],
                    'final_reading_mode': a.mode, 'final_mode_reading': evaluate([x])[0].tolist(),
                    'at_bound': [bool(abs(v) >= 100) for v in x], 'at_travel': [bool(abs(v - s) >= a.travel) for v, s in zip(x, x0)],
                    'mode': a.mode, 'camera': a.camera, 'travel': a.travel, 'iters': a.iters,
                    'photo': {'median_sigma_net_px': float(np.median(sig_p) * M[0, 0]),
                              'hidden_share': float((vp_p.argmax(-1) == 0).mean())},
                    'render': {'median_sigma_net_px': float(np.median(sig_r) * Mr[0, 0]),
                               'hidden_share': float((vp_r.argmax(-1) == 0).mean())},
                    'seconds': round(time.time() - t0, 1)}
            # Overlays: photo crop | final render, points as overlay.py draws them; and the nose crops.
            from PIL import Image
            tp = overlay.draw(img, M, xy_p, vp_p, keypoints, R.size1)
            tr = overlay.draw(nimg, Mr, xy_r, vp_r, keypoints, R.size1)
            pair = Image.new('RGB', (tp.width * 2, tp.height))
            pair.paste(tp, (0, 0))
            pair.paste(tr, (tp.width, 0))
            pair.save(out / f'{key}.png')
            n2 = R.pipe.size2
            npair = Image.new('RGB', (tp.width * 2, tp.height))
            npair.paste(overlay.draw(img, nose_matrix(xy_p, V['named'], V['mirror'], n2), xy_p, vp_p, keypoints, n2), (0, 0))
            npair.paste(overlay.draw(nimg, nose_matrix(xy_r, V['named'], V['mirror'], n2), xy_r, vp_r, keypoints, n2), (tp.width, 0))
            npair.save(out / f'{key}-nose.png')
            with open(out / 'report.jsonl', 'a') as f:
                f.write(json.dumps(rec) + '\n')
            print(key, 'residual', np.round(rec['residual'], 3).tolist(), 'x', x.astype(int).tolist(), 'product', x0.astype(int).tolist(),
                  log['stop'], f"{rec['seconds']}s", flush=True)
    finally:
        rs.close()
    # Contact sheets in key order.
    from PIL import Image, ImageDraw
    for suffix in ('', '-nose'):
        tiles = [(k, Image.open(out / f'{k}{suffix}.png')) for k in keys if (out / f'{k}{suffix}.png').exists()]
        if not tiles:
            continue
        w, h = tiles[0][1].size
        cols = 3
        sheet = Image.new('RGB', (cols * (w + 4), ((len(tiles) + cols - 1) // cols) * (h + 18)), 'white')
        d = ImageDraw.Draw(sheet)
        for i, (k, t) in enumerate(tiles):
            x, y = (i % cols) * (w + 4), (i // cols) * (h + 18)
            sheet.paste(t, (x, y + 16))
            d.text((x + 2, y + 2), k + '  (photo | final render)', fill=(0, 0, 0))
        sheet.save(out / f'sheet{suffix}.png')


if __name__ == '__main__':
    main()
