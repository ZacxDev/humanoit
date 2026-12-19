"""Evaluate a checkpoint against the P2 gate (/tmp/hd-nose-synth/p2-criteria.md).

  python evaluate.py --ckpt RUN/best.pt --heldout /tmp/hd-nose-synth/p1/heldout \
      --sweep /tmp/hd-nose-synth/p2/sweep --out RUN/eval [--control-ckpt RUN/epoch0.pt]

Inputs are the whole rendered frame resized to the network size (the same
identity framing the training augmentation is centred on); no ground truth is
used to place the crop. Predictions are mapped back to the source pixels.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
from torchvision.io import decode_jpeg, ImageReadMode

from data import ShardSamples, warp_batch, load_vertices, decode_labels, sample_matrix, grid_theta, nose_matrix
from model import LandmarkNet
from measures import measure_points, nose_measures, gate_stats

DEVICE = {'dev': 'cuda'}
RAYLEIGH_MEDIAN = float(np.sqrt(2 * np.log(2)))  # median |d| / sigma for an isotropic 2-D Gaussian


def load_model(path, dev=None):
    dev = dev or DEVICE['dev']
    ck = torch.load(path, map_location=dev, weights_only=False)
    a = ck['args']
    V = load_vertices()
    m = LandmarkNet(len(V['ids']), width=a.get('width', 256), backbone=a.get('backbone', 'resnet34'))
    m.load_state_dict(ck['model'])
    return m.to(dev).eval(), a.get('size', 256), ck


@torch.no_grad()
def predict(model, imgs_u8, M, size, dev=None):
    """imgs_u8: uint8 [B,3,H,W] tensor; M: [B,3,3] source->network matrices.
    Returns source-pixel xy [B,K,2], sigma (source px) [B,K], vis probs [B,K,3]."""
    dev = dev or DEVICE['dev']
    B, _, H, W = imgs_u8.shape
    theta = torch.from_numpy(np.stack([grid_theta(m, W, H, size) for m in M]))
    x = warp_batch(imgs_u8.to(dev).float().div_(255), theta.to(dev), size)
    # bf16 autocast on the GPU (as in training); plain float32 on the CPU.
    with torch.autocast('cuda', dtype=torch.bfloat16, enabled=dev == 'cuda'):
        xy, logvar, vlog = model(x.contiguous(memory_format=torch.channels_last))
    xy, logvar, vp = xy.float().cpu().numpy(), logvar.float().cpu().numpy(), torch.softmax(vlog.float(), -1).cpu().numpy()
    out = np.empty_like(xy)
    sig = np.empty_like(logvar)
    for b in range(B):
        Minv = np.linalg.inv(M[b])
        p = Minv @ np.concatenate([xy[b].T, np.ones((1, xy.shape[1]))])
        out[b] = p[:2].T
        scale = np.sqrt(abs(np.linalg.det(M[b][:2, :2])))
        sig[b] = np.exp(logvar[b] / 2) * size / scale
    if TTA['flip']:
        # Post-hoc option (added after the first gate read, see Results): also
        # predict the mirrored crop, permute back through the mirror table and
        # average positions, sigmas and visibility.
        mirror = load_vertices()['mirror']
        F = np.array([[-1.0, 0, size], [0, 1, 0], [0, 0, 1]])
        TTA['flip'] = False
        try:
            o2, s2, v2 = predict(model, imgs_u8, np.stack([F @ m for m in M]), size, dev)
        finally:
            TTA['flip'] = True
        out = (out + o2[:, mirror]) / 2
        sig = (sig + s2[:, mirror]) / 2
        vp = (vp + v2[:, mirror]) / 2
    return out, sig, vp


TTA = {'flip': False}


class Pipeline:
    """Stage 1 on the given (whole-frame) matrices, then crop stages framed from
    the stage-1 points (data.nose_matrix, no jitter):
      stage 2 (nose crop) replaces the nose-region vertices and the inner canthi,
      stage 3 (chin crop, P2d, optional) replaces the chin vertex and the region
      'chin' vertices,
    each only where its own prediction lies inside its crop. Each crop stage can
    read a native render of the same scene (NativeSource) instead of the stage-1
    image; its points are mapped back to stage-1 image pixels before the merge."""

    def __init__(self, s1, s2, V, native=None, chin=None):
        (self.m1, self.size1), (self.m2, self.size2) = s1, s2
        self.native = native  # NativeSource: stage 2 reads the native nose render of the same scene (P2c)
        P = measure_points(V)
        self.replace = (V['region'] == 'nose').copy()
        self.replace[list(P['en'])] = True
        self.named, self.mirror = V['named'], V['mirror']
        # chin = (model, size, NativeSource or None)
        self.chin = chin
        self.replace_chin = (V['region'] == 'chin').copy()
        self.replace_chin[P['chin']] = True
        if (self.replace & self.replace_chin).any():
            raise ValueError('stage-2 and stage-3 replacement sets overlap')

    # Post-hoc option (added after the first P2b gate read, see Results):
    # average stage 2 over several framings (centre offsets in sides along the
    # de-rolled axes, and mirrored), to average out framing-phase variance.
    framings = [dict()]

    def _crop(self, model, size, native, centre, imgs_u8, xy1, keys, framings):
        """Run one crop stage; returns its xy, sigma, vis in stage-1 image px and the inside-crop mask."""
        B = len(xy1)
        if native is None:
            src, T = imgs_u8, [np.eye(3)] * B
        else:
            # stage-1 points (normal-render px) -> native-render px; the stage reads the native render
            got = [native.get(int(k)) for k in keys]
            src, T = torch.stack([g[0] for g in got]), [g[1] for g in got]
        pts = [apply_affine(T[b], xy1[b]) for b in range(B)]
        M2 = np.stack([nose_matrix(pts[b], self.named, self.mirror, size, centre=centre) for b in range(B)])
        acc = []
        for f in framings:
            Mf = np.stack([nose_matrix(pts[b], self.named, self.mirror, size, centre=centre, **f) for b in range(B)])
            o = predict(model, src, Mf, size)
            acc.append([a[:, self.mirror] for a in o] if f.get('flip') else list(o))
        xy2, sig2, vp2 = [np.mean([a[k] for a in acc], 0) for k in range(3)]
        inside = []
        for b in range(B):
            q = (M2[b] @ np.concatenate([xy2[b].T, np.ones((1, xy2.shape[1]))]))[:2].T
            inside.append((q >= 0).all(-1) & (q < size).all(-1))
            if native is not None:  # back to normal-render px
                Ti = np.linalg.inv(T[b])
                xy2[b] = apply_affine(Ti, xy2[b])
                sig2[b] = sig2[b] * np.sqrt(abs(np.linalg.det(Ti[:2, :2])))
        return xy2, sig2, vp2, inside

    def __call__(self, imgs_u8, M, keys=None):
        xy, sig, vp = predict(self.m1, imgs_u8, M, self.size1)
        xy1 = xy.copy()
        stages = [(self.m2, self.size2, self.native, 'nose', self.replace, self.framings)]
        if self.chin is not None:
            stages.append((self.chin[0], self.chin[1], self.chin[2], 'chin', self.replace_chin, [dict()]))
        for model, size, native, centre, replace, framings in stages:
            xy2, sig2, vp2, inside = self._crop(model, size, native, centre, imgs_u8, xy1, keys, framings)
            for b in range(len(xy)):
                sel = replace & inside[b]
                xy[b, sel], sig[b, sel], vp[b, sel] = xy2[b, sel], sig2[b, sel], vp2[b, sel]
        return xy, sig, vp


def run(model, imgs_u8, M, size, keys=None):
    return model(imgs_u8, M, keys) if isinstance(model, Pipeline) else predict(model, imgs_u8, M, size)


def apply_affine(T, xy):
    return (T @ np.concatenate([xy.T, np.ones((1, len(xy)))]))[:2].T


def view_map(src, dst):
    """3x3 affine: pixels of a render with sensor crop src=(x, y, side) at size s -> pixels of a
    render of the same camera with crop dst at size t. Arguments: ((x, y, side), s), ((x, y, side), t)."""
    (sx, sy, ss), s = src
    (dx, dy, ds), t = dst
    k = (ss / s) * (t / ds)
    return np.array([[k, 0, (sx - dx) * t / ds], [0, k, (sy - dy) * t / ds], [0, 0, 1.0]])


class NativeSource:
    """Native nose-view renders (run.mjs --nose-view) by seed: from shards (<key>.jpg + <key>.json) or
    from a render dir (img/<seed>.jpg + labels.jsonl). get(seed) -> (uint8 image, normal->native affine).
    The normal render's crop is the native record's camera.faceCrop (normal renders are 384 px)."""

    def __init__(self, paths, normal_size=384):
        import tarfile
        self.normal_size, self.where, self.meta = normal_size, {}, {}
        for path in [Path(p) for p in paths]:
            tars = sorted(path.glob('shard-*.tar'))
            if tars:
                for p in tars:
                    with tarfile.open(p) as t:
                        for m in t.getmembers():
                            key, ext = m.name.rsplit('.', 1)
                            if ext in ('jpg', 'json'):
                                self.where.setdefault(int(key), {})[ext] = (str(p), m.offset_data, m.size)
            else:
                for l in open(path / 'labels.jsonl'):
                    r = json.loads(l)
                    self.meta[r['seed']] = {'camera': r['camera'], 'size': r['size'], 'img': path / 'img' / f"{r['seed']}.jpg"}

    def _read(self, p, off, n):
        with open(p, 'rb') as f:
            f.seek(off)
            return f.read(n)

    def get(self, seed):
        if seed in self.where:
            w = self.where[seed]
            jpg = self._read(*w['jpg'])
            meta = json.loads(self._read(*w['json']))
        else:
            meta = self.meta[seed]
            jpg = meta['img'].read_bytes()
        img = decode_jpeg(torch.frombuffer(bytearray(jpg), dtype=torch.uint8), mode=ImageReadMode.RGB)
        cam = meta['camera']
        T = view_map((cam['faceCrop'], self.normal_size), (cam['crop'], meta['size']))
        return img, T


def eval_heldout(model, size, heldout_dir, V, P, batch=16, limit=0):
    paths = sorted(Path(heldout_dir).glob('shard-*.tar'))
    S = ShardSamples(paths)
    n = len(S) if not limit else min(limit, len(S))
    nose = V['region'] == 'nose'
    errs, nerrs, sig_all, err_all, hid_ok, vis3_ok = [], [], [], [], [], []
    for s in range(0, n, batch):
        imgs, Ms, gts, keys = [], [], [], []
        for i in range(s, min(n, s + batch)):
            jpg, lbl, key = S.raw(i)
            keys.append(key)
            x, y, vis, w, h = decode_labels(lbl)
            imgs.append(decode_jpeg(torch.frombuffer(bytearray(jpg), dtype=torch.uint8), mode=ImageReadMode.RGB))
            Ms.append(sample_matrix(w, h, size))
            gts.append((np.stack([x, y], -1), vis))
        pred, sig, vp = run(model, torch.stack(imgs), np.stack(Ms), size, keys)
        for b, (gxy, vis) in enumerate(gts):
            iod = np.linalg.norm(gxy[P['ex'][0]] - gxy[P['ex'][1]])
            e = np.linalg.norm(pred[b] - gxy, axis=-1)
            v2 = vis == 2
            errs.append(e[v2] / iod)
            nerrs.append(e[v2 & nose] / iod)
            sig_all.append(sig[b][v2])
            err_all.append(e[v2])
            hid_ok.append((vp[b].argmax(-1) == 0) == (vis == 0))
            vis3_ok.append(vp[b].argmax(-1) == vis)
    e, ne = np.concatenate(errs), np.concatenate(nerrs)
    sg, ea = np.concatenate(sig_all), np.concatenate(err_all)
    return {'samples': n, 'visible_points': int(len(e)), 'median_err_iod': float(np.median(e)),
            'nose_median_err_iod': float(np.median(ne)), 'p90_err_iod': float(np.percentile(e, 90)),
            'nose_p90_err_iod': float(np.percentile(ne, 90)),
            'hidden_vs_visible_acc': float(np.concatenate(hid_ok).mean()), 'vis3_acc': float(np.concatenate(vis3_ok).mean()),
            'pass': bool(np.median(e) <= 0.015 and np.median(ne) <= 0.02 and np.concatenate(hid_ok).mean() >= 0.9)}, (sg, ea)


def load_sweep(sweep_dir):
    sweep_dir = Path(sweep_dir)
    tags = {json.loads(l)['seed']: json.loads(l)['tag'] for l in open(sweep_dir / 'specs.jsonl')}
    rows = [json.loads(l) for l in open(sweep_dir / 'render' / 'labels.jsonl')]
    rows.sort(key=lambda r: r['seed'])
    seeds = [r['seed'] for r in rows]
    labels = np.array([[l[:2] for l in r['labels']] for r in rows], dtype=np.float64)
    vis = np.array([[l[2] for l in r['labels']] for r in rows])
    return seeds, [tags[s] for s in seeds], labels, vis


def predict_files(model, size, files, batch=16):
    preds, sigs = [], []
    for s in range(0, len(files), batch):
        imgs = [decode_jpeg(torch.frombuffer(bytearray(Path(f).read_bytes()), dtype=torch.uint8), mode=ImageReadMode.RGB)
                for f in files[s:s + batch]]
        H, W = imgs[0].shape[-2:]
        M = np.stack([sample_matrix(W, H, size)] * len(imgs))
        p, sg, _ = run(model, torch.stack(imgs), M, size, [int(Path(f).stem) for f in files[s:s + batch]])
        preds.append(p)
        sigs.append(sg)
    return np.concatenate(preds), np.concatenate(sigs)


def identity_mean_nose(tags, labels, V):
    """Control: every sweep label with its nose-region vertices replaced by the
    mean nose of the same identity and camera distance (over that identity's
    neutral sweep renders)."""
    nose = V['region'] == 'nose'
    out = labels.copy()
    groups = {}
    for i, t in enumerate(tags):
        groups.setdefault((t['identity'], t['distance']), []).append(i)
    for key, idx in groups.items():
        neutral = [i for i in idx if tags[i]['expression'] == 'neutral']
        mean = labels[neutral][:, nose].mean(0)
        for i in idx:
            out[i, nose] = mean
    return out


def summary_line(g):
    return {m: {k: round(g[m][k], 4) for k in ('slope', 'r2', 'within_slope', 'within_r2', 'step', 'distance_ratio_to_step')} | {
        'smile_ratio': round(g[m]['expression']['smile']['ratio_to_step'], 3),
        'surprise_ratio': round(g[m]['expression']['surprise']['ratio_to_step'], 3),
        'smile_signed_ratio': round(g[m]['expression']['smile']['signed_ratio_to_step'], 3),
        'repeat_floor_ratio': round(g[m]['expression'].get('repeat_floor', {}).get('ratio_to_step', float('nan')), 3)} for m in ('M1', 'M2', 'M3', 'M4')} | {
        'pooled_r2': round(g['pooled']['r2'], 4), 'gate2': g['gate2'], 'gate2_strict': g['gate2_strict'],
        'gate3': g['gate3'], 'gate4': g['gate4']}


def calibration(sig, err, out_png):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    q = np.quantile(sig, np.linspace(0, 1, 11))
    rows = []
    for a, b in zip(q[:-1], q[1:]):
        m = (sig >= a) & (sig <= b)
        rows.append({'sigma_lo': float(a), 'sigma_hi': float(b), 'median_sigma': float(np.median(sig[m])),
                     'median_err': float(np.median(err[m])), 'expected_median_err': float(np.median(sig[m]) * RAYLEIGH_MEDIAN),
                     'n': int(m.sum())})
    ratio = float(np.median(err / sig) / RAYLEIGH_MEDIAN)
    fig, ax = plt.subplots(figsize=(5, 4.5))
    xs = [r['median_sigma'] for r in rows]
    ax.plot(xs, [r['median_err'] for r in rows], 'o-', label='actual median error')
    ax.plot(xs, [r['expected_median_err'] for r in rows], 'k--', label='expected (1.177 sigma)')
    ax.set_xlabel('predicted sigma (source px), decile bins')
    ax.set_ylabel('median error (source px)')
    ax.set_title(f'Held-out calibration (visible points)\nmedian(err/sigma)/1.177 = {ratio:.2f}')
    ax.legend()
    ax.grid(alpha=.3)
    fig.tight_layout()
    fig.savefig(out_png, dpi=120)
    return {'bins': rows, 'median_err_over_sigma_ratio': ratio,
            'spearman_sigma_err': float(np.corrcoef(np.argsort(np.argsort(sig)), np.argsort(np.argsort(err)))[0, 1])}


def scatter(tags, gt, pred, out_png, title):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig, axs = plt.subplots(1, 4, figsize=(16, 4))
    for j, m in enumerate(('M1', 'M2', 'M3', 'M4')):
        idx = [i for i, t in enumerate(tags) if t['measure'] == m and t['expression'] == 'neutral']
        ax = axs[j]
        for d, c in ((0.4, 'tab:blue'), (1.5, 'tab:orange')):
            k = [i for i in idx if tags[i]['distance'] == d]
            ax.scatter(gt[k, j], pred[k, j], s=10, c=c, label=f'{d} m')
        lo, hi = gt[idx, j].min(), gt[idx, j].max()
        ax.plot([lo, hi], [lo, hi], 'k--', lw=1)
        ax.set_title(m)
        ax.set_xlabel('truth')
        ax.set_ylabel('prediction')
        ax.legend()
    fig.suptitle(title)
    fig.tight_layout()
    fig.savefig(out_png, dpi=100)


def curves(log_path, out_png):
    """Training curves from train.py's log.jsonl."""
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    rows = [json.loads(l) for l in open(log_path)]
    tr = [r for r in rows if 'nll' in r]
    ho = [r for r in rows if 'heldout' in r]
    fig, axs = plt.subplots(1, 3, figsize=(15, 4))
    axs[0].plot([r['step'] for r in tr], [r['loss'] for r in tr], lw=.6, label='train (batch)')
    axs[0].plot([r['step'] for r in ho], [r['heldout']['loss'] for r in ho], 'o-', label='held-out 1k')
    axs[0].set_title('loss (NLL + 0.5 CE)')
    axs[1].plot([r['step'] for r in tr], [r['median_px'] for r in tr], lw=.6, label='train (batch)')
    axs[1].plot([r['step'] for r in ho], [r['heldout']['median_px'] for r in ho], 'o-', label='held-out 1k')
    axs[1].set_title('median visible error (network px, 256 input)')
    axs[1].set_yscale('log')
    axs[2].plot([r['step'] for r in ho], [r['heldout']['hidden_acc'] for r in ho], 'o-')
    axs[2].set_title('held-out hidden-vs-visible accuracy')
    for ax in axs:
        ax.set_xlabel('step')
        ax.grid(alpha=.3)
    axs[0].legend()
    axs[1].legend()
    fig.tight_layout()
    fig.savefig(out_png, dpi=100)


def evaluate_variant(name, model, size, a, V, P, sweep, out):
    """Gate 1 on the held-out set and the sweep statistics for one predictor."""
    seeds, tags, labels, files, gt_m = sweep
    r = {}
    r['heldout'], (sg, ea) = eval_heldout(model, size, a.heldout, V, P, limit=a.limit)
    r['calibration'] = calibration(sg, ea, out / f'calibration-{name}.png')
    pred, _ = predict_files(model, size, files)
    pr_m = nose_measures(pred, P)
    r['sweep'] = gate_stats(tags, gt_m, pr_m)
    r['sweep_summary'] = summary_line(r['sweep'])
    scatter(tags, gt_m, pr_m, out / f'sweep-scatter-{name}.png', f'{name}: prediction vs truth, neutral sweeps')
    np.savez_compressed(out / f'sweep-pred-{name}.npz', seeds=np.array(seeds), pred=pred, labels=labels, gt_m=gt_m, pr_m=pr_m)
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', required=True, help='stage 1')
    ap.add_argument('--stage2', help='stage 2 (nose crop); evaluates stage 1 alone and the pipeline')
    ap.add_argument('--heldout', required=True)
    ap.add_argument('--sweep', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--control-ckpt', help='early stage-1 checkpoint (alone) as a negative control')
    ap.add_argument('--control-stage2', help='early stage-2 checkpoint, in the pipeline with --ckpt, as a negative control')
    ap.add_argument('--native', nargs='*', default=[], help='P2c: native nose-view render dirs (held-out shards, sweep);'
                    ' stage 2 then reads the native render of the same scene')
    ap.add_argument('--stage3', help='P2d: stage-3 chin checkpoint (needs --stage2)')
    ap.add_argument('--native3', nargs='*', default=[], help='P2d: native chin-view render dirs (held-out shards, sweep)')
    ap.add_argument('--control-stage3', help='early stage-3 checkpoint, in the full pipeline, as a negative control')
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--tta-flip', action='store_true', help='post-hoc: average with the mirrored prediction')
    ap.add_argument('--s2-framings', type=int, default=1, help='post-hoc: 1 = single framing; 10 = 5 offsets x mirror')
    ap.add_argument('--device', default='cuda', help='cuda or cpu (cpu: when the shared GPU has no room)')
    a = ap.parse_args()
    DEVICE['dev'] = a.device
    if a.device == 'cpu':
        torch.set_num_threads(6)
    TTA['flip'] = a.tta_flip
    if a.s2_framings == 10:
        Pipeline.framings = [dict(dx=dx, dy=dy, flip=fl) for dx, dy in ((0, 0), (.03, 0), (-.03, 0), (0, .03), (0, -.03))
                             for fl in (False, True)]
    elif a.s2_framings != 1:
        raise SystemExit('--s2-framings must be 1 or 10')
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    V = load_vertices()
    P = measure_points(V)
    model, size, ck = load_model(a.ckpt)
    res = {'ckpt': a.ckpt, 'epoch': ck['epoch'], 'step': ck['step'], 'tta_flip': a.tta_flip, 's2_framings': a.s2_framings}
    for c in (a.ckpt, a.stage2):
        if c and (Path(c).parent / 'log.jsonl').exists():
            curves(Path(c).parent / 'log.jsonl', out / f'curves-{Path(c).parent.name}.png')
    seeds, tags, labels, vis = load_sweep(a.sweep)
    files = [Path(a.sweep) / 'render' / 'img' / f'{s}.jpg' for s in seeds]
    gt_m = nose_measures(labels, P)
    sweep = (seeds, tags, labels, files, gt_m)
    res['stage1'] = evaluate_variant('stage1', model, size, a, V, P, sweep, out)
    if a.stage2:
        m2, size2, ck2 = load_model(a.stage2)
        res['stage2_ckpt'] = {'path': a.stage2, 'epoch': ck2['epoch'], 'step': ck2['step']}
        native = NativeSource(a.native) if a.native else None
        res['native'] = a.native
        chin = None
        if a.stage3:
            m3, size3, ck3 = load_model(a.stage3)
            chin = (m3, size3, NativeSource(a.native3) if a.native3 else None)
            res['stage3_ckpt'] = {'path': a.stage3, 'epoch': ck3['epoch'], 'step': ck3['step']}
            res['native3'] = a.native3
        res['pipeline'] = evaluate_variant('pipeline', Pipeline((model, size), (m2, size2), V, native, chin), size, a, V, P, sweep, out)
    # Controls on the same harness.
    pos = gate_stats(tags, gt_m, nose_measures(labels, P))
    neg = gate_stats(tags, gt_m, nose_measures(identity_mean_nose(tags, labels, V), P))
    res['controls'] = {'positive_ground_truth': summary_line(pos), 'negative_identity_mean_nose': summary_line(neg)}
    if a.control_ckpt:
        cm, csize, cck = load_model(a.control_ckpt)
        cp, _ = predict_files(cm, csize, files)
        res['controls']['negative_early_stage1'] = {'ckpt': a.control_ckpt, 'epoch': cck['epoch'], 'step': cck['step']} | summary_line(
            gate_stats(tags, gt_m, nose_measures(cp, P)))
    if a.control_stage2:
        cm2, csize2, cck2 = load_model(a.control_stage2)
        cp, _ = predict_files(Pipeline((model, size), (cm2, csize2), V, NativeSource(a.native) if a.native else None, chin), size, files)
        res['controls']['negative_early_stage2_in_pipeline'] = {'ckpt': a.control_stage2, 'epoch': cck2['epoch'], 'step': cck2['step']} | summary_line(
            gate_stats(tags, gt_m, nose_measures(cp, P)))
    if a.control_stage3:
        cm3, csize3, cck3 = load_model(a.control_stage3)
        cp, _ = predict_files(Pipeline((model, size), (m2, size2), V, native, (cm3, csize3, chin[2])), size, files)
        res['controls']['negative_early_stage3_in_pipeline'] = {'ckpt': a.control_stage3, 'epoch': cck3['epoch'], 'step': cck3['step']} | summary_line(
            gate_stats(tags, gt_m, nose_measures(cp, P)))
    (out / 'results.json').write_text(json.dumps(res, indent=1))
    brief = {k: {'heldout': res[k]['heldout'], 'sweep': res[k]['sweep_summary'],
                 'calibration_ratio': res[k]['calibration']['median_err_over_sigma_ratio']} for k in ('stage1', 'pipeline') if k in res}
    print(json.dumps(brief | {'controls': res['controls']}, indent=1))


if __name__ == '__main__':
    main()
