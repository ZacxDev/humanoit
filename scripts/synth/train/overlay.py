"""Domain-gap preview: predictions drawn on real photos (report only, not gating).

  python overlay.py --ckpt RUN/best.pt --manifest /tmp/hd-eval/manifest.json --img /tmp/hd-eval/img \
      --keys biden,harris,... --out RUN/overlays

The crop needs no face detector: square crops at four sizes on a coarse grid
over the photo are scored by the network's own median predicted sigma; the
three most confident are each re-centred twice on their predicted points at
the training framing (the 607 points' box filling 70% of the side) and
re-scored, and the best refined crop wins (find_crop).
Each output is the 256 px network input with the predicted points: green =
predicted visible, yellow = contour, red = hidden; cyan rings = the measure
points. With --stage2 the points are the two-stage output, and <key>-nose.png /
sheet-nose.png show the stage-2 crop.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw
from torchvision.io import decode_image, ImageReadMode

from data import load_vertices, crop_matrix, grid_theta, warp_batch, nose_matrix
import evaluate
from evaluate import load_model, predict, Pipeline
from measures import measure_points

FILL = 0.7
DISPLAY = 2  # the 256 px input is shown at 2x


def best_crop(model, size, img):
    H, W = img.shape[-2:]
    cands = []
    for frac in (1.4, 1.0, 0.7, 0.5):  # 1.4: a face filling the photo, padded to the training framing
        side = frac * min(W, H)
        span = lambda n, L: np.linspace(side / 2, L - side / 2, n) if side < L else [L / 2]
        for fy in span(4, H):
            for fx in span(3, W):
                cands.append(crop_matrix(fx, fy, side, size))
    scored = []
    for s in range(0, len(cands), 12):
        Ms = np.stack(cands[s:s + 12])
        _, sig, _ = predict(model, img[None].expand(len(Ms), -1, -1, -1), Ms, size)
        for M, sg in zip(Ms, sig):
            # sigma in source px, relative to the crop side
            scored.append((float(np.median(sg) * M[0, 0] / size), M))
    scored.sort(key=lambda t: t[0])
    return scored


def find_crop(model, size, img, top=3):
    """P2b crop finder: the `top` most confident grid candidates are each
    refined twice, re-scored by their refined median sigma (relative to the
    crop side), and the best refined crop wins."""
    best = None
    for _, M in best_crop(model, size, img)[:top]:
        M, xy, sig, vp = refine(model, size, img, M)
        rel = float(np.median(sig) * M[0, 0] / size)
        if best is None or rel < best[0]:
            best = (rel, M)
    return best[1]


def refine(model, size, img, M, iters=2):
    for _ in range(iters):
        xy, sig, vp = predict(model, img[None], M[None], size)
        p = xy[0]
        x0, y0 = p.min(0)
        x1, y1 = p.max(0)
        M = crop_matrix((x0 + x1) / 2, (y0 + y1) / 2, max(x1 - x0, y1 - y0) / FILL, size)
    xy, sig, vp = predict(model, img[None], M[None], size)
    return M, xy[0], sig[0], vp[0]


def draw(img, M, xy, vp, keypoints, size):
    # The exact network input: same resampling as training and predict().
    H, W = img.shape[-2:]
    theta = torch.from_numpy(grid_theta(M, W, H, size))[None]
    x = warp_batch(img[None].float() / 255, theta, size)[0]
    crop = Image.fromarray((x.clamp(0, 1) * 255).round().byte().permute(1, 2, 0).numpy())
    crop = crop.resize((DISPLAY * size, DISPLAY * size), Image.BICUBIC)  # display only
    d = ImageDraw.Draw(crop)
    p = (M @ np.concatenate([xy.T, np.ones((1, len(xy)))]))[:2].T * DISPLAY
    cls = vp.argmax(-1)
    for i in range(len(p)):
        c = [(255, 50, 80), (255, 212, 0), (0, 255, 100)][cls[i]]
        d.ellipse([p[i, 0] - 1, p[i, 1] - 1, p[i, 0] + 1, p[i, 1] + 1], fill=c)
    # The measure points (alae, alar crests, nasion, tip, subnasale, inner canthi, chin), large and cyan.
    for i in keypoints:
        d.ellipse([p[i, 0] - 3, p[i, 1] - 3, p[i, 0] + 3, p[i, 1] + 3], outline=(0, 230, 255), width=1)
    return crop


def contact(tiles, size, cols=6):
    rows = (len(tiles) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * (DISPLAY * size + 4), rows * (DISPLAY * size + 18)), (255, 255, 255))
    d = ImageDraw.Draw(sheet)
    for i, (key, t) in enumerate(tiles):
        x, y = (i % cols) * (DISPLAY * size + 4), (i // cols) * (DISPLAY * size + 18)
        sheet.paste(t, (x, y + 16))
        d.text((x + 2, y + 2), key, fill=(0, 0, 0))
    return sheet


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', required=True)
    ap.add_argument('--stage2', help='stage-2 nose checkpoint: draw the two-stage output and nose crops')
    ap.add_argument('--stage3', help='P2d stage-3 chin checkpoint (with --stage2): three-stage output')
    ap.add_argument('--manifest', required=True)
    ap.add_argument('--img', required=True)
    ap.add_argument('--keys', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--device', default='cuda', help='cuda or cpu')
    a = ap.parse_args()
    evaluate.DEVICE['dev'] = a.device
    if a.device == 'cpu':
        torch.set_num_threads(6)
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    model, size, _ = load_model(a.ckpt)
    V = load_vertices()
    nose = V['region'] == 'nose'
    P = measure_points(V)
    keypoints = [i for v in P.values() for i in (v if isinstance(v, tuple) else (v,))]
    by = {x['key']: x for x in json.load(open(a.manifest))['images']}
    tiles, nose_tiles, report = [], [], []
    pipe = None
    if a.stage2:
        m2, size2, _ = load_model(a.stage2)
        chin = None
        if a.stage3:
            m3, size3, _ = load_model(a.stage3)
            chin = (m3, size3, None)  # real photos: the chin crop is taken from the full-resolution photo
        pipe = Pipeline((model, size), (m2, size2), V, None, chin)
    for key in a.keys.split(','):
        e = by[key]
        img = decode_image(str(Path(a.img) / e['file']), mode=ImageReadMode.RGB)
        if e.get('crop'):
            H, W = img.shape[-2:]
            x, y, w, h = e['crop']
            img = img[:, int(y * H):int((y + h) * H), int(x * W):int((x + w) * W)].contiguous()
        M = find_crop(model, size, img)
        M, xy, sig, vp = refine(model, size, img, M)
        if pipe:
            xy, sig, vp = pipe(img[None], M[None])
            xy, sig, vp = xy[0], sig[0], vp[0]
            M2 = nose_matrix(predict(model, img[None], M[None], size)[0][0], V['named'], V['mirror'], pipe.size2)
            nt = draw(img, M2, xy, vp, keypoints, pipe.size2)
            nt.save(out / f'{key}-nose.png')
            nose_tiles.append((key, nt))
        tile = draw(img, M, xy, vp, keypoints, size)
        tile.save(out / f'{key}.png')
        tiles.append((key, tile))
        k = M[0, 0]
        report.append({'key': key, 'median_sigma_net_px': float(np.median(sig) * k),
                       'nose_median_sigma_net_px': float(np.median(sig[nose]) * k),
                       'predicted_hidden_share': float((vp.argmax(-1) == 0).mean())})
    contact(tiles, size).save(out / 'sheet.png')
    if nose_tiles:
        contact(nose_tiles, size).save(out / 'sheet-nose.png')
    (out / 'report.json').write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
