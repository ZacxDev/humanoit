"""Nose measures M1..M4 from 2-D rig-vertex positions, and the P2 gate statistics.

One function (nose_measures) reads both the network's prediction and the
ground-truth label; positions are a [607, 2] array in vertices.json order.
All four are ratios of 2-D image distances, so image scale cancels.

  M1 alar width / inter-canthal width: |al_R - al_L| / |en_R - en_L|
     al = the fit's 'wing' vertex and its mirror, en = 'eyeInner' and its mirror.
  M2 nose length / face height: |nasion - tip| / |nasion - chin|
  M3 tip-to-base vertical offset / nose length (tip-angle proxy):
     |(subnasale - tip) . up| / |nasion - tip|, 'up' perpendicular to the eye line
     (outer canthus to outer canthus), so in-plane roll cancels.
  M4 alar flare: |ac_R - ac_L| / |al_R - al_L|, ac = vertex 3654 (alar-facial
     groove, posterior to the wing; picked from frontal and 60-degree renders of
     the neutral head as the lateral lower-nose vertex that moves about half as
     much as 'wing' under the wingFlare slider) and its mirror.
"""
import numpy as np

from data import load_vertices

AC_VERTEX = 3654


def measure_points(V=None):
    V = V or load_vertices()
    n, mir = V['named'], V['mirror']
    ac = int(np.where(V['ids'] == AC_VERTEX)[0][0])
    return {'al': (n['wing'], int(mir[n['wing']])), 'ac': (ac, int(mir[ac])),
            'en': (n['eyeInner'], int(mir[n['eyeInner']])), 'ex': (n['eyeOuter'], int(mir[n['eyeOuter']])),
            'nasion': n['nasion'], 'tip': n['tip'], 'base': n['noseBase'], 'chin': n['chin']}


def nose_measures(p, P):
    """p: [..., K, 2] positions; P: measure_points(). Returns [..., 4] (M1..M4)."""
    p = np.asarray(p, dtype=np.float64)
    d = lambda a, b: np.linalg.norm(p[..., a, :] - p[..., b, :], axis=-1)
    eye = p[..., P['ex'][1], :] - p[..., P['ex'][0], :]
    eye = eye / np.linalg.norm(eye, axis=-1, keepdims=True)
    up = np.stack([-eye[..., 1], eye[..., 0]], -1)
    length = d(P['nasion'], P['tip'])
    m1 = d(*P['al']) / d(*P['en'])
    m2 = length / d(P['nasion'], P['chin'])
    m3 = np.abs(((p[..., P['base'], :] - p[..., P['tip'], :]) * up).sum(-1)) / length
    m4 = d(*P['ac']) / d(*P['al'])
    return np.stack([m1, m2, m3, m4], -1)


def ols(x, y):
    """Slope, intercept and R^2 of y on x."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    xm, ym = x.mean(), y.mean()
    sxx = ((x - xm) ** 2).sum()
    slope = ((x - xm) * (y - ym)).sum() / sxx
    icpt = ym - slope * xm
    res = y - (slope * x + icpt)
    sst = ((y - ym) ** 2).sum()
    r2 = 1 - (res ** 2).sum() / sst if sst > 0 else float('nan')
    return float(slope), float(icpt), float(r2)


def gate_stats(tags, gt, pred):
    """tags: list of sweep tags (sweep_specs.py); gt, pred: [N, 4] measures.

    Returns per-measure slope/R^2 over that measure's neutral slider sweep,
    step (median ground-truth change per 50 slider units over identity x
    distance), expression and distance biases, and the gate verdicts."""
    names = ['M1', 'M2', 'M3', 'M4']
    err = pred - gt
    by_face = {}
    for i, t in enumerate(tags):
        if t['expression'] == 'neutral':
            by_face.setdefault((t['face'], t['distance']), i)
    out = {}
    for j, m in enumerate(names):
        sweep = [i for i, t in enumerate(tags) if t['measure'] == m and t['expression'] == 'neutral']
        slope, icpt, r2 = ols(gt[sweep, j], pred[sweep, j])
        # Report only: the same slope with each (identity, distance) group's
        # mean removed from both sides, i.e. the response to the slider alone.
        # The pooled slope also rewards reading identity differences.
        gx, gy = gt[sweep, j].copy(), pred[sweep, j].copy()
        for key in {(tags[i]['identity'], tags[i]['distance']) for i in sweep}:
            g = np.array([(tags[i]['identity'], tags[i]['distance']) == key for i in sweep])
            gx[g] -= gx[g].mean()
            gy[g] -= gy[g].mean()
        w_slope, _, w_r2 = ols(gx, gy)
        steps = []
        for k in sorted({tags[i]['identity'] for i in sweep}):
            for dist in sorted({tags[i]['distance'] for i in sweep}):
                pts = [i for i in sweep if tags[i]['identity'] == k and tags[i]['distance'] == dist]
                s, _, _ = ols([tags[i]['value'] for i in pts], gt[pts, j])
                steps.append(abs(s) * 50)
        step = float(np.median(steps))
        expr = {}
        for e in ('smile', 'surprise'):
            diffs = [abs(err[i, j] - err[by_face[(t['face'], t['distance'])], j])
                     for i, t in enumerate(tags) if t['expression'] == e and (t['face'], t['distance']) in by_face]
            signed = [err[i, j] - err[by_face[(t['face'], t['distance'])], j]
                      for i, t in enumerate(tags) if t['expression'] == e and (t['face'], t['distance']) in by_face]
            expr[e] = {'median_abs_diff': float(np.median(diffs)), 'n': len(diffs),
                       'ratio_to_step': float(np.median(diffs) / step),
                       'median_signed_diff': float(np.median(signed)),
                       'signed_ratio_to_step': float(np.median(signed) / step)}
        # Report only: noise floor of the same statistic. Each base face (all
        # nose sliders 0) is rendered once per measure sweep, with the same
        # lighting and only the sensor-noise seed differing; |error_a - error_b|
        # over those neutral repeats is what per-image prediction noise alone
        # gives, with no expression change.
        reps = {}
        for i, t in enumerate(tags):
            if t['expression'] == 'neutral' and t['value'] == 0:
                reps.setdefault((t['face'], t['distance']), []).append(i)
        floor = [abs(err[a, j] - err[b, j]) for idx in reps.values() for x, a in enumerate(idx) for b in idx[x + 1:]]
        if floor:
            expr['repeat_floor'] = {'median_abs_diff': float(np.median(floor)), 'n': len(floor),
                                    'ratio_to_step': float(np.median(floor) / step)}
        neutral = [i for i, t in enumerate(tags) if t['expression'] == 'neutral']
        med = {d: float(np.median([err[i, j] for i in neutral if tags[i]['distance'] == d]))
               for d in sorted({tags[i]['distance'] for i in neutral})}
        dists = sorted(med)
        dist_bias = abs(med[dists[0]] - med[dists[-1]])
        out[m] = {'slope': slope, 'intercept': icpt, 'r2': r2, 'n': len(sweep), 'step': step,
                  'within_slope': w_slope, 'within_r2': w_r2,
                  'expression': expr, 'median_error_by_distance': med, 'distance_bias': dist_bias,
                  'distance_ratio_to_step': dist_bias / step,
                  'pass_slope': slope >= 0.8, 'pass_r2': r2 >= 0.8,
                  'pass_expression': expr['smile']['ratio_to_step'] < 0.2,
                  'pass_distance': dist_bias / step < 0.2}
    # Pooled R^2: every measure's sweep points together, each measure
    # z-scored by its ground-truth mean and SD so no measure dominates.
    xs, ys = [], []
    for j, m in enumerate(names):
        sweep = [i for i, t in enumerate(tags) if t['measure'] == m and t['expression'] == 'neutral']
        mu, sd = gt[sweep, j].mean(), gt[sweep, j].std()
        xs.append((gt[sweep, j] - mu) / sd)
        ys.append((pred[sweep, j] - mu) / sd)
    pooled = ols(np.concatenate(xs), np.concatenate(ys))
    out['pooled'] = {'slope': pooled[0], 'r2': pooled[2]}
    out['gate2'] = all(out[m]['pass_slope'] for m in names) and pooled[2] >= 0.8
    out['gate2_strict'] = out['gate2'] and all(out[m]['pass_r2'] for m in names)
    out['gate3'] = all(out[m]['pass_expression'] for m in names)
    out['gate4'] = all(out[m]['pass_distance'] for m in names)
    return out
