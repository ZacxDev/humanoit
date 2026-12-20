"""Run the P3/P3b synthetic recovery fits (p2-criteria.md "P3 plan" 3-7, "P3b plan") against rendered targets.

  py run_recovery.py --targets SPECS.jsonl --renders DIR --out DIR --what single,multi,baseline,... \
      [--mode canonical|avg4|oracle] [--camera true|fitted] [--travel 55] [--iters 4]

--renders holds run.mjs --specs outputs: normal/ (512 px), nose/ and chin/ (native views, 512 px), photo/ (1024 px,
baseline only). Each fit appends one JSON line to <out>/<what>.jsonl; a rerun skips finished keys.
what: single, multi (per identity x distance), baseline (product), positive (truth reading), negative (target = the
start state's candidate reading, neutral only), camera (P3 report: candidate camera x1.15 distance, +3 deg yaw),
cameras (P3b: fit the camera of every target and report it against the truth; no nose fit).
Candidate modes (P3b plan 2): canonical (P3: one clean render, canonical light), avg4 (the reading averaged over
AVG_REALISM, degradation on, fixed noise seeds), oracle (the target's own realismSeed; run the server on the
held-out split: --server-split heldout).
"""
import argparse
import base64
import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fitter import SLIDERS, MAX_ITERS, TRAVEL, Reader, fit, truth_reading  # noqa: E402
from client import RenderServer  # noqa: E402
from camera import fit_camera, camera_mask  # noqa: E402
import estimator as EST  # noqa: E402

CANONICAL_REALISM = 3_900_014
CANONICAL_LIGHT = {'light': 'softbox', 'lightAngle': 0, 'keyElevation': 25, 'exposure': 1.0}
AVG_REALISM = (3_900_101, 3_900_102, 3_900_103, 3_900_104)
ORACLE_NOISE = 7
FITTED_FOCAL = 50  # focal is not identified (the crop is framed by fill); a fixed non-true value


def ckpts_of(a):
    """The reader's checkpoints: fitter.CKPTS with --stage2 / --stage3 overrides (P3d's new net)."""
    from fitter import CKPTS
    return {**CKPTS, **({'stage2': Path(a.stage2)} if getattr(a, 'stage2', None) else {}),
            **({'stage3': Path(a.stage3)} if getattr(a, 'stage3', None) else {})}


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


def est_override(base, entry, deg):
    """A candidate override under one bank lighting entry and one degradation (estimator.degradation dict)."""
    return {**base, 'look': {**base['look'], **entry['look']}, 'realismSeed': entry['realismSeed'], 'realism': deg}


def renders_for(t, x, mode, camera=None, est=None):
    """(override, augment, noise seed) of each render whose reading is averaged for one candidate.
    est (P3c modes est1 / est3 / estmid): the target's estimate {'top': [bank indices], 'deg': [blur, jpeg, shot]}."""
    base = candidate(t, x, camera)
    if mode in ('est1', 'est3', 'estmid'):
        B = EST.bank()
        deg = EST.degradation(**EST.MID) if mode == 'estmid' else EST.degradation(*est['deg'])
        return [(est_override(base, B[i], deg), True, EST.EST_NOISE) for i in est['top'][:3 if mode == 'est3' else 1]]
    if mode == 'canonical':
        return [(base, False, None)]
    if mode == 'avg4':
        return [({**base, 'realismSeed': r}, True, k + 1) for k, r in enumerate(AVG_REALISM)]
    if mode == 'oracle':
        return [({**base, 'look': dict(t['override']['look']), 'realismSeed': t['override']['realismSeed']}, True, ORACLE_NOISE)]
    raise ValueError(mode)


BLANK_STD = 4.0  # 8-bit grey levels


def check_rendered(jpeg, kind=''):
    """Raise on a blank (near-uniform) render: a degraded GPU context still returns valid labels."""
    from fitter import decode
    std = float(decode(jpeg).float().std())
    if std < BLANK_STD:
        raise RuntimeError(f'blank {kind} render (pixel std {std:.2f})')
    return std


def group_mean(reading, sizes):
    """Consecutive groups of `sizes` rows of reading [N, 4] -> each group's mean row (one candidate photo's
    reading averaged over its renders)."""
    out, k = [], 0
    for n in sizes:
        out.append(np.asarray(reading[k:k + n], float).mean(0))
        k += n
    if k != len(reading):
        raise ValueError(f'{len(reading)} readings for groups totalling {k}')
    return out


def estimate_from(R, target_jpeg, pts_t, vp_t, render, base, M_target=None):
    """P3c estimator (estimator.py) for one target image. R: Reader; pts_t/vp_t: the network's points/visibility on it;
    render(override, augment, noise_seed) -> (jpeg, labels) of a normal-view candidate; base: the candidate override
    (start nose, its camera). Returns the bank ranking, the chosen degradation and the scores."""
    from data import sample_matrix, grid_theta, warp_batch
    import torch
    from fitter import decode

    def crop_of(jpeg, M=None):
        img = decode(jpeg)
        H, W = img.shape[-2:]
        M = sample_matrix(W, H, R.size1) if M is None else M
        x = warp_batch(img[None].float() / 255, torch.from_numpy(grid_theta(M, W, H, R.size1))[None], R.size1)[0]
        return img.float().numpy() / 255, x.numpy(), M

    def to_crop(M, p):
        return (M @ np.concatenate([p.T, np.ones((1, len(p)))]))[:2].T

    # The target is framed by its own stage-1 crop: the whole frame for renders, overlay.py's crop for photos.
    img_t, crop_t, M_t = crop_of(target_jpeg, M_target)
    mask = EST.skin_mask(R.V['region'], np.asarray(vp_t).argmax(-1))
    col_t = EST.sample_colors(crop_t, to_crop(M_t, pts_t[mask]))
    feat_t = EST.features(img_t, crop_t, to_crop(M_t, pts_t[mask]), pts_t[mask])
    B = EST.bank()
    scores = []
    mid = EST.degradation(**EST.MID)
    for entry in B:
        jpg, labels = render(est_override(base, entry, mid), True, EST.EST_NOISE)
        _, crop_c, M_c = crop_of(jpg)
        lab = np.array([l[:2] for l in labels], float)
        scores.append(EST.color_distance(col_t, EST.sample_colors(crop_c, to_crop(M_c, lab[mask]))))
    order = EST.rank(scores)
    deg_scores = []
    for b, j, sh in EST.grid():
        jpg, labels = render(est_override(base, B[order[0]], EST.degradation(b, j, sh)), True, EST.EST_NOISE)
        img_c, crop_c, M_c = crop_of(jpg)
        lab = np.array([l[:2] for l in labels], float)
        deg_scores.append(EST.feature_distance(feat_t, EST.features(img_c, crop_c, to_crop(M_c, lab[mask]), lab[mask])))
    best = EST.grid()[EST.rank(deg_scores)[0]]
    jpg, labels = render({**base}, False, None)  # canonical lighting, for the report
    _, crop_c, M_c = crop_of(jpg)
    lab = np.array([l[:2] for l in labels], float)
    canon = EST.color_distance(col_t, EST.sample_colors(crop_c, to_crop(M_c, lab[mask])))
    return {'top': order[:3], 'scores': [scores[i] for i in order[:3]], 'deg': list(best), 'deg_score': min(deg_scores),
            'canonical_deltaE': canon, 'points': int(mask.sum()), 'feat_target': feat_t.tolist()}


def oracle_delta_e(H, t, x0):
    """Skin Delta E between the target and the start-state candidate rendered with the target's own realism."""
    from data import sample_matrix, grid_theta, warp_batch
    import torch
    from fitter import decode
    R = H.get_reader()
    pts_t, vp_t = H.target_points(t)
    mask = EST.skin_mask(R.V['region'], np.asarray(vp_t).argmax(-1))

    def colors(jpeg, p):
        img = decode(jpeg)
        h, w = img.shape[-2:]
        M = sample_matrix(w, h, R.size1)
        x = warp_batch(img[None].float() / 255, torch.from_numpy(grid_theta(M, w, h, R.size1))[None], R.size1)[0].numpy()
        return EST.sample_colors(x, (M @ np.concatenate([p.T, np.ones((1, len(p)))]))[:2].T)
    tj = (Path(H.a.renders) / 'normal' / 'img' / f"{t['seed']}.jpg").read_bytes()
    (o, aug, ns), = renders_for(t, x0, 'oracle')
    jpg, labels = H.render_normal(o, aug, ns)
    lab = np.array([l[:2] for l in labels], float)
    return {'oracle_deltaE': EST.color_distance(colors(tj, pts_t[mask]), colors(jpg, lab[mask]))}


def fitted_camera(t, cam):
    """Override camera from a fitted (yaw, pitch, distance)."""
    yaw, pitch, dist = cam
    return {'distance': dist, 'focal': FITTED_FOCAL, 'yaw': yaw, 'pitch': pitch, 'roll': 0, 'aimX': 0, 'aimY': 0,
            'fill': .7, 'jitterX': 0, 'jitterY': 0}


class Harness:
    def __init__(self, a):
        self.a = a
        self.rs = None
        self.reader = None
        self.views = {k: load_views(Path(a.renders) / k) for k in ('normal', 'nose', 'chin', 'photo')}
        self.renders = 0
        self.cams_path = Path(a.out) / 'cameras.json'
        self.cams = json.loads(self.cams_path.read_text()) if self.cams_path.exists() else {}

    def server(self):
        if self.rs is None:
            self.rs = RenderServer(gpu=self.a.gpu, split=self.a.server_split, log=open(Path(self.a.out) / 'server.log', 'a'))
        return self.rs

    def get_reader(self):
        if self.reader is None:
            self.reader = Reader(threads=self.a.threads, ckpts=ckpts_of(self.a))
        return self.reader

    def read(self, scenes):
        return self.get_reader().read(scenes)[1]

    def target_scene(self, t):
        s = t['seed']
        sc = {}
        for k in ('normal', 'nose', 'chin'):
            r = self.views[k][s]
            jpg = (Path(self.a.renders) / k / 'img' / f'{s}.jpg').read_bytes()
            sc[k] = (jpg, r['camera'])
        sc['normal_labels'] = self.views['normal'][s]['labels']
        return sc

    def render_scene(self, override, augment=False, noise_seed=None):
        v = self.server().views(override, augment=augment, noise_seed=noise_seed)
        self.renders += 3
        for k in ('normal', 'nose', 'chin'):
            check_rendered(v[k]['jpeg'], k)
        return {k: (v[k]['jpeg'], v[k]['camera']) for k in ('normal', 'nose', 'chin')} | {'normal_labels': v['normal']['labels']}

    def target_points(self, t):
        """The network's points and visibility on the target (cached per seed)."""
        self._tp = getattr(self, '_tp', {})
        if t['seed'] not in self._tp:
            pts, _, _, vp = self.get_reader().read([self.target_scene(t)], full=True)
            self._tp[t['seed']] = (pts[0], vp[0])
        return self._tp[t['seed']]

    def estimate(self, t, camera=None):
        """P3c estimate of the target's lighting and degradation (cached in <out>/estimates.json)."""
        path = Path(self.a.out) / 'estimates.json'
        self.ests = getattr(self, 'ests', None) or (json.loads(path.read_text()) if path.exists() else {})
        key = str(t['seed'])
        if key in self.ests:
            return self.ests[key]
        from data import sample_matrix
        R = self.get_reader()
        pts_t, vp_t = self.target_points(t)
        jpg = (Path(self.a.renders) / 'normal' / 'img' / f"{t['seed']}.jpg").read_bytes()
        rec = estimate_from(R, jpg, pts_t, vp_t, lambda o, aug, ns: self.render_normal(o, aug, ns),
                            candidate(t, [t['tag']['start'][k] for k in SLIDERS], camera and camera(t)))
        truth = self.views['normal'][t['seed']]
        rec['truth_realism'] = {'blur': truth['realism']['camera']['blur'], 'jpeg': truth['realism']['camera']['jpeg'],
                        'shot': truth['realism']['camera']['noise']['shot'], 'ev': truth['realism']['ev'],
                        'mode': truth['realism']['light']['mode'], 'mood': truth['spec']['look']['light']}
        self.ests[key] = rec
        path.write_text(json.dumps(self.ests))
        return rec

    def render_normal(self, override, augment, noise_seed):
        v = self.server().call('views', override=override, kinds=['normal'], augment=augment, noiseSeed=noise_seed)['normal']
        self.renders += 1
        jpeg = base64.b64decode(v['image'])
        check_rendered(jpeg, 'normal')
        return jpeg, v['labels']

    def camera_of(self, t):
        """The target's camera fitted from the network's points (cached in <out>/cameras.json)."""
        key = str(t['seed'])
        if key not in self.cams:
            R = self.get_reader()
            pts, vp = self.target_points(t)
            pts, vp = pts[None], vp[None]
            x0 = [t['tag']['start'][k] for k in SLIDERS]
            w = self.server().call('world', override=candidate(t, x0))
            m = camera_mask(R.V, vp[0])
            cam, c = fit_camera(np.array(w['points'])[m], w['pivot'], pts[0][m])
            o = t['override']['camera']
            self.cams[key] = {'fitted': list(cam), 'cost': c, 'points': int(m.sum()),
                              'true': [o['yaw'], o['pitch'], o['distance']]}
            self.cams_path.write_text(json.dumps(self.cams))
        return fitted_camera(t, self.cams[key]['fitted'])

    def evaluator(self, rows, truth=False, camera=None, mode='canonical', est=None):
        """evaluate(xs) for a fit over target rows (one row = single photo; several = multi-photo, stacked)."""
        cache = {}

        def evaluate(xs):
            todo = [tuple(int(v) for v in x) for x in xs]
            new = [x for x in dict.fromkeys(todo) if x not in cache]
            if new:
                plan = [(x, i, renders_for(t, x, mode, camera and camera(t), est and est(t))) for x in new for i, t in enumerate(rows)]
                scenes = [self.render_scene(o, aug, ns) for _, _, rr in plan for o, aug, ns in rr]
                reading = truth_reading(scenes, self.P()) if truth else self.read(scenes)
                means = group_mean(reading, [len(rr) for _, _, rr in plan])
                per = {}
                for (x, _, _), m in zip(plan, means):
                    per.setdefault(x, []).append(m)
                for x in new:
                    cache[x] = np.concatenate(per[x])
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
    ap.add_argument('--mode', default='canonical', choices=('canonical', 'avg4', 'oracle', 'est1', 'est3', 'estmid'))
    ap.add_argument('--camera', default='true', choices=('true', 'fitted'))
    ap.add_argument('--travel', type=float, default=TRAVEL)
    ap.add_argument('--iters', type=int, default=MAX_ITERS)
    ap.add_argument('--server-split', default='train')
    ap.add_argument('--gpu', default='vulkan')
    ap.add_argument('--threads', type=int, default=4)
    ap.add_argument('--stage2', help='P3d: nose-stage checkpoint (default: fitter.CKPTS, P2e stage 2e)')
    ap.add_argument('--stage3', help='P3d: chin-stage checkpoint (default: fitter.CKPTS, P2e stage 3e)')
    ap.add_argument('--limit', type=int, default=0, help='first N fits of each kind (smoke)')
    a = ap.parse_args()
    if a.mode == 'oracle' and a.server_split != 'heldout':
        raise SystemExit('oracle mode needs --server-split heldout (the targets use held-out HDRIs)')
    if a.mode != 'oracle' and a.server_split != 'train' and a.what != 'oracle_de':
        raise SystemExit('canonical/avg4 candidates use the train split')
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    (out / 'args.json').write_text(json.dumps(vars(a)))
    targets = load_targets(a.targets)
    H = Harness(a)
    camfn = H.camera_of if a.camera == 'fitted' else None
    try:
        for what in a.what.split(','):
            path = out / f'{what}.jsonl'
            done = {json.loads(l)['key'] for l in open(path)} if path.exists() else set()
            neutral = [t for t in targets if t['tag']['expression'] == 'neutral']
            if what in ('single', 'positive', 'baseline', 'cameras', 'estimates', 'oracle_de'):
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
                       'truth': [tag['truth'][k] for k in SLIDERS], 'start': x0.tolist(), 'mode': a.mode,
                       'camera': a.camera, 'travel': a.travel, 'iters': a.iters}
                if what == 'cameras':
                    H.camera_of(rows[0])
                    rec |= H.cams[key]
                    rec['x_hat'] = x0.tolist()
                elif what == 'oracle_de':
                    # Report: skin Delta E of the start-state candidate under the target's TRUE realism (held-out split).
                    if a.server_split != 'heldout':
                        raise SystemExit('oracle_de needs --server-split heldout')
                    rec |= oracle_delta_e(H, rows[0], x0)
                    rec['x_hat'] = x0.tolist()
                elif what == 'estimates':
                    rec |= H.estimate(rows[0], camfn)
                    rec['x_hat'] = x0.tolist()
                elif what == 'baseline':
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
                    cam = camfn
                    if what == 'camera':
                        cam = lambda t: {**t['override']['camera'], 'distance': t['override']['camera']['distance'] * 1.15,
                                         'yaw': t['override']['camera']['yaw'] + 3}
                    mode = 'canonical' if truth else a.mode
                    estfn = (lambda t: H.estimate(t, camfn)) if mode.startswith('est') else None
                    evaluate = H.evaluator(rows, truth=truth, camera=cam if not truth else None, mode=mode, est=estfn)
                    if what == 'negative':
                        target = np.concatenate(evaluate([x0]))
                    else:
                        scenes = [H.target_scene(t) for t in rows]
                        target = (truth_reading(scenes, H.P()) if truth else H.read(scenes)).reshape(-1)
                    valid, rejected = H.validator(key, rows[0])
                    x, log = fit(evaluate, valid, target, x0, max_iters=a.iters, travel=a.travel)
                    rec |= {'x_hat': x.tolist(), 'target_reading': target.tolist(), 'log': log, 'rejected': rejected}
                    if cam and what != 'camera':
                        rec['cameras'] = [H.cams.get(str(t['seed'])) for t in rows]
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
