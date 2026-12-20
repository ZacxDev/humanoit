"""P3 closed-loop nose fitter (p2-criteria.md "P3 plan" 2).

The reading R of an image set is the P2e pipeline's nose measures M1..M4 in steps. A fit moves the four measure
sliders x of a candidate (the current character at the target's camera and expression, canonical lighting) until
R(candidate) matches R(target):

  per iteration (at most MAX_ITERS): r = R(target) - R(candidate(x)); forward-difference Jacobian, PROBE units per
  slider (toward the interior at a bound); u = argmin |r - J u|^2 + MU |u|^2 (u in steps, dx = 50 u, rounded);
  |dx| <= MAX_DX, x in [-100, 100], |x - x_start| <= TRAVEL; the step must pass the face-control protections and
  lower |r| when re-rendered, else it is halved (at most HALVINGS times) or the fit stops; stop also when the
  accepted max |dx| < MIN_DX.

`fit` is pure: evaluate(list of x) -> list of stacked readings (steps), valid(x) -> bool.
"""
import sys
from pathlib import Path

import numpy as np

SLIDERS = ('noseWidth', 'noseLength', 'tipAngle', 'wingFlare')
STEPS = np.array([0.1263, 0.0084, 0.0542, 0.0303])  # P2 steps: ground-truth change per 50 slider units, M1..M4
UNIT = 50.0  # slider units per step
PROBE, MU, MAX_ITERS, MAX_DX, TRAVEL, HALVINGS, MIN_DX = 25, 0.02, 4, 40, 55, 2, 2
LO, HI = -100, 100


def limits(x0, travel=TRAVEL):
    x0 = np.asarray(x0, float)
    return np.maximum(LO, x0 - travel), np.minimum(HI, x0 + travel)


def probe_deltas(x, x0, h=PROBE, travel=TRAVEL):
    """Per slider: +h, or -h where x + h would leave the bounds (slider range or travel)."""
    lo, hi = limits(x0, travel)
    x = np.asarray(x, float)
    return np.where(x + h <= hi, h, -h).astype(float)


def solve_step(r, J, mu=MU):
    """Regularized least-squares step in slider units: 50 * argmin |r - J u|^2 + mu |u|^2."""
    J = np.asarray(J, float)
    u = np.linalg.solve(J.T @ J + mu * np.eye(J.shape[1]), J.T @ np.asarray(r, float))
    return UNIT * u


def bound_step(x, dx, x0, travel=TRAVEL):
    """Round, clip each |dx| <= MAX_DX, then keep x + dx inside the slider range and the travel limit."""
    lo, hi = limits(x0, travel)
    x = np.asarray(x, float)
    dx = np.clip(np.round(np.asarray(dx, float)), -MAX_DX, MAX_DX)
    return np.clip(x + dx, lo, hi) - x


def halve(dx):
    return np.trunc(np.asarray(dx, float) / 2)


def fit(evaluate, valid, target, x0, max_iters=MAX_ITERS, travel=TRAVEL):
    """evaluate([x, ...]) -> [reading, ...] (stacked readings in steps); valid(x) -> bool; target: stacked reading.
    Returns (x_hat, log)."""
    target = np.asarray(target, float)
    x0 = np.asarray(x0, float)
    x = x0.copy()
    rc = np.asarray(evaluate([x])[0], float)
    r = target - rc
    cost = float(np.linalg.norm(r))
    log = {'evaluations': 1, 'iterations': [], 'start_cost': cost, 'stop': 'max_iters', 'travel': travel}
    for _ in range(max_iters):
        d = probe_deltas(x, x0, travel=travel)
        probes = evaluate([x + d[j] * np.eye(4)[j] for j in range(4)])
        log['evaluations'] += 4
        J = np.stack([(np.asarray(p, float) - rc) / (d[j] / UNIT) for j, p in enumerate(probes)], 1)
        dx = bound_step(x, solve_step(r, J), x0, travel)
        it = {'x': x.tolist(), 'cost': cost, 'proposed': dx.tolist(), 'tries': []}
        accepted = None
        for _ in range(HALVINGS + 1):
            if not np.any(dx):
                break
            if not valid(x + dx):
                it['tries'].append({'dx': dx.tolist(), 'invalid': True})
                dx = halve(dx)
                continue
            rn = np.asarray(evaluate([x + dx])[0], float)
            log['evaluations'] += 1
            cn = float(np.linalg.norm(target - rn))
            it['tries'].append({'dx': dx.tolist(), 'cost': cn})
            if cn < cost:
                accepted = (dx, rn, cn)
                break
            dx = halve(dx)
        log['iterations'].append(it)
        if accepted is None:
            log['stop'] = 'no_accepted_step'
            break
        dx, rc, cost = accepted
        x = x + dx
        r = target - rc
        if np.max(np.abs(dx)) < MIN_DX:
            log['stop'] = 'small_step'
            break
    log['final_cost'] = cost
    log['final_x'] = x.tolist()
    return x, log


def x_after(log, k):
    """The fit's state after at most k iterations, read from a (possibly longer) fit's log."""
    its = log['iterations']
    return list(its[k]['x']) if len(its) > k else list(log['final_x'])


# ---- reading images with the P2e pipeline ------------------------------------------------------------------------

TRAIN = Path(__file__).resolve().parent.parent / 'train'
if str(TRAIN) not in sys.path:
    sys.path.insert(0, str(TRAIN))

ARCHIVE = Path.home() / 'workspace/nose-train/archive'
CKPTS = {'stage1': ARCHIVE / 'p2/stage1b/best.pt', 'stage2': ARCHIVE / 'p2e/cluster-out/stage2e/last.pt',
         'stage3': ARCHIVE / 'p2e/cluster-out/stage3e/last.pt'}


def decode(jpeg):
    import torch
    from torchvision.io import decode_jpeg, ImageReadMode
    return decode_jpeg(torch.frombuffer(bytearray(jpeg), dtype=torch.uint8), mode=ImageReadMode.RGB)


class MemorySource:
    """evaluate.NativeSource over in-memory views: key -> (uint8 image, normal->native affine)."""

    def __init__(self):
        self.items = {}

    def get(self, key):
        return self.items[key]


class Reader:
    """The P2e pipeline (stage 1b -> stage 2e native nose -> stage 3e native chin), CPU float32.

    read(scenes) -> [N, 607, 2] points in normal-view px and the M1..M4 readings in steps; a scene is
    {'normal': (jpeg, camera), 'nose': (jpeg, camera), 'chin': (jpeg, camera)}, cameras as page.js returns them."""

    def __init__(self, threads=4, ckpts=CKPTS):
        import torch
        import evaluate as E
        from data import load_vertices
        from measures import measure_points
        torch.set_num_threads(threads)
        E.DEVICE['dev'] = 'cpu'
        self.E = E
        self.V = load_vertices()
        self.P = measure_points(self.V)
        m1 = E.load_model(str(ckpts['stage1']), 'cpu')
        m2 = E.load_model(str(ckpts['stage2']), 'cpu')
        m3 = E.load_model(str(ckpts['stage3']), 'cpu')
        self.nose, self.chin = MemorySource(), MemorySource()
        self.size1 = m1[1]
        self.pipe = E.Pipeline((m1[0], m1[1]), (m2[0], m2[1]), self.V, self.nose, (m3[0], m3[1], self.chin))

    def read(self, scenes, batch=16, full=False):
        """full: also return per-point sigma (normal-view px) and visibility probabilities."""
        from data import sample_matrix
        from measures import nose_measures
        import torch
        pts, sigs, vps = [], [], []
        for s in range(0, len(scenes), batch):
            chunk = scenes[s:s + batch]
            imgs, Ms = [], []
            for i, sc in enumerate(chunk):
                jpg, cam = sc['normal']
                img = decode(jpg)
                H, W = img.shape[-2:]
                imgs.append(img)
                Ms.append(sample_matrix(W, H, self.size1))
                for src, kind in ((self.nose, 'nose'), (self.chin, 'chin')):
                    njpg, ncam = sc[kind]
                    nimg = decode(njpg)
                    src.items[i] = (nimg, self.E.view_map((ncam['faceCrop'], W), (ncam['crop'], nimg.shape[-1])))
            xy, sg, vp = self.pipe(torch.stack(imgs), np.stack(Ms), list(range(len(chunk))))
            pts.append(xy)
            sigs.append(sg)
            vps.append(vp)
        pts = np.concatenate(pts)
        if full:
            return pts, nose_measures(pts, self.P) / STEPS, np.concatenate(sigs), np.concatenate(vps)
        return pts, nose_measures(pts, self.P) / STEPS

    def read_photo(self, img):
        """A real photo (uint8 [3,H,W]): stage-1 crop by overlay.py's finder (no detector), stages 2/3 crop the
        full-resolution photo. Returns the stage-1 crop matrix, points, readings (steps), sigma and visibility."""
        import overlay
        from measures import nose_measures
        m1, m2, m3 = self.pipe.m1, self.pipe.m2, self.pipe.chin[0]
        M = overlay.find_crop(m1, self.size1, img)
        M, _, _, _ = overlay.refine(m1, self.size1, img, M)
        photo = self.E.Pipeline((m1, self.size1), (m2, self.pipe.size2), self.V, None, (m3, self.pipe.chin[1], None))
        xy, sg, vp = photo(img[None], M[None])
        return M, xy[0], nose_measures(xy[0], self.P) / STEPS, sg[0], vp[0]


def truth_reading(scenes, P):
    """Positive control: the exact ground-truth measures from each scene's normal-view labels, in steps."""
    from measures import nose_measures
    lab = np.array([[l[:2] for l in sc['normal_labels']] for sc in scenes], float)
    return nose_measures(lab, P) / STEPS
