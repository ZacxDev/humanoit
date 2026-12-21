"""Real-photo nose gap for the editor's nose fit (humanoit feat/match-nose-fit, criteria bar 2).

For each row: the research reader (Reader.read_photo: stage-1 crop found by the network, stages 2/3 on the full image)
reads the photo and each run's `<key>.render.png` (the committed character from the photo's camera). Gap = |reading
(photo) - reading(render)| per measure M1..M4 in P2 steps; g = mean over the four. CPU float32.

    python nose_gap.py --manifest <match-eval-manifest.json> --img <dir> --keys k1,k2,... \
        --run base=<run dir> --run cand=<run dir> --nets shipped|p2e --out gap.json
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fitter import Reader, ARCHIVE  # noqa: E402
from real_photos import photo_tensor  # noqa: E402

NETS = {
    # The networks the editor ships (ONNX exports of these; parity <= 0.0004 px).
    'shipped': {'stage1': ARCHIVE / 'p2/stage1b/best.pt',
                'stage2': ARCHIVE / 'p3/p3d/cluster/out/stage2L/last.pt',
                'stage3': ARCHIVE / 'p3/p3d/cluster/out/stage3L/last.pt'},
    # Cross-check: the P2e networks (not lighting-invariant).
    'p2e': {'stage1': ARCHIVE / 'p2/stage1b/best.pt',
            'stage2': ARCHIVE / 'p2e/cluster-out/stage2e/last.pt',
            'stage3': ARCHIVE / 'p2e/cluster-out/stage3e/last.pt'},
}


def frame(xy, P):
    """The stage-2 nose frame on the reader's own points: centre between nasion and subnasale, side 1.45 x the
    outer-canthus distance (pixels of that image). Used for the crop sheet, so photo and renders share one framing."""
    xy = np.asarray(xy, float)
    c = (xy[P['nasion']] + xy[P['base']]) / 2
    ex = P['ex']
    return {'cx': float(c[0]), 'cy': float(c[1]), 'side': float(1.45 * np.linalg.norm(xy[ex[0]] - xy[ex[1]]))}


def render_tensor(path):
    import torch
    from PIL import Image
    im = Image.open(path).convert('RGB')
    return torch.from_numpy(np.asarray(im).copy()).permute(2, 0, 1).contiguous()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--manifest', required=True)
    ap.add_argument('--img', required=True)
    ap.add_argument('--keys', required=True)
    ap.add_argument('--run', action='append', required=True, help='name=<run dir>')
    ap.add_argument('--nets', default='shipped', choices=sorted(NETS))
    ap.add_argument('--threads', type=int, default=2)
    ap.add_argument('--out', required=True)
    a = ap.parse_args()
    runs = dict(r.split('=', 1) for r in a.run)
    by = {x['key']: x for x in json.load(open(a.manifest))['images']}
    R = Reader(threads=a.threads, ckpts=NETS[a.nets])
    rows = {}
    for key in a.keys.split(','):
        e = by[key]
        assert 'private' not in str(e.get('file', '')), key
        img, _ = photo_tensor(Path(a.img) / e['file'], e.get('crop'))
        _, xy, photo, _, _ = R.read_photo(img)
        row = {'photo': photo.tolist(), 'photo_frame': frame(xy, R.P)}
        for name, d in runs.items():
            png = Path(d) / (key + '.render.png')
            if not png.exists():
                row[name] = None
                continue
            _, xy, r, _, _ = R.read_photo(render_tensor(png))
            gap = np.abs(photo - r)
            row[name] = {'reading': r.tolist(), 'gap': gap.tolist(), 'g': float(gap.mean()), 'frame': frame(xy, R.P)}
        rows[key] = row
        print(key, {n: (round(row[n]['g'], 3) if row[n] else None) for n in runs}, flush=True)
    json.dump({'nets': {k: str(v) for k, v in NETS[a.nets].items()}, 'runs': runs, 'rows': rows},
              open(a.out, 'w'), indent=1)


if __name__ == '__main__':
    main()
