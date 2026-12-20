"""Tests for the P3 nose fitter (literal expected values). Run: py scripts/synth/fit/test_fit.py (unittest)"""
import json
import sys
from pathlib import Path

import numpy as np
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fitter as F  # noqa: E402
import recovery_stats as RS  # noqa: E402
from recovery_specs import start_of, build  # noqa: E402
from run_recovery import candidate, CANONICAL_REALISM, renders_for, fitted_camera, group_mean, check_rendered  # noqa: E402
import camera as C  # noqa: E402
from recovery_specs import SETS  # noqa: E402
import estimator as EST  # noqa: E402
from run_recovery import est_override  # noqa: E402


def approx(expected, abs=1e-9):
    """Comparable to a float or a list of floats within abs."""
    class A:
        def __eq__(self, got):
            return np.allclose(np.asarray(got, float), np.asarray(expected, float), rtol=0, atol=abs)

        def __repr__(self):
            return f'approx({expected})'
    return A()


def test_start_of_offsets_and_flips():
    assert start_of({'noseWidth': 36, 'noseLength': 0, 'tipAngle': -68, 'wingFlare': -8}, [1, 1, 1, -1]) == \
        {'noseWidth': 76, 'noseLength': 40, 'tipAngle': -28, 'wingFlare': -48}
    # 80 + 40 would leave the range: flipped to 40; -75 - 40 likewise to -35.
    assert start_of({'noseWidth': 80, 'noseLength': -75, 'tipAngle': 60, 'wingFlare': -60}, [1, -1, 1, -1]) == \
        {'noseWidth': 40, 'noseLength': -35, 'tipAngle': 100, 'wingFlare': -100}


def test_build_set_shape_and_seeds():
    params = [{'key': 'jawWidth', 'side': None, 'region': 'Jaw', 'lo': -100, 'hi': 100},
              {'key': 'noseWidth', 'side': None, 'region': 'Nose', 'lo': -100, 'hi': 100}]
    rows = build(params)
    assert len(rows) == 72
    assert rows[0]['seed'] == 3000001 and rows[-1]['seed'] == 3000072
    assert rows[0]['override']['realismSeed'] == 3500001 and rows[-1]['override']['realismSeed'] == 3500072
    assert [r['tag']['expression'] for r in rows[:3]] == ['neutral', 'smile', 'surprise']
    for r in rows:
        t = r['tag']
        assert all(abs(t['start'][k] - t['truth'][k]) == 40 for k in F.SLIDERS)
        assert 'noseWidth' not in t['identity_sliders']


def test_probe_deltas_turn_inward_at_bounds():
    # hi = min(100, x0 + 55) = [55, 55, 100, -25]
    d = F.probe_deltas([0, 40, 90, 0], [0, 0, 60, -80])
    assert d.tolist() == [25.0, -25.0, -25.0, -25.0]


def test_solve_step_ridge():
    dx = F.solve_step([1, 0, 0, 0], np.eye(4))
    assert dx[0] == approx(49.0196078, abs=1e-6)
    assert dx[1:].tolist() == [0.0, 0.0, 0.0]


def test_bound_step_limits():
    dx = F.bound_step([0, 0, 90, 0], [49.02, -3.4, 20, -60.6], [0, 0, 60, 0])
    assert dx.tolist() == [40.0, -3.0, 10.0, -40.0]
    # travel: x0 = 0, x = 50, proposed +20 -> capped at 55
    assert F.bound_step([50, 0, 0, 0], [20, 0, 0, 0], [0, 0, 0, 0]).tolist() == [5.0, 0.0, 0.0, 0.0]


def test_halve_toward_zero():
    assert F.halve([9, -9, 1, 0]).tolist() == [4.0, -4.0, 0.0, 0.0]


A = np.array([[1.0, 0, 0, 0.3], [0, 2.0, 0.2, 0], [0, 0.1, 1.0, 0], [0.2, 0, 0, 1.5]])


def linear(calls):
    def evaluate(xs):
        calls.append(len(xs))
        return [A @ np.asarray(x, float) / 50 for x in xs]
    return evaluate


def test_fit_recovers_linear_truth():
    calls = []
    truth = np.array([10, -20, 30, 0])
    x, log = F.fit(linear(calls), lambda x: True, A @ truth / 50, [50, 20, -10, 40])
    assert x.tolist() == [10.0, -20.0, 30.0, 0.0]
    assert log['stop'] == 'small_step'
    assert log['evaluations'] == 11  # start + (4 probes + 1 verify) x 2 iterations
    assert calls == [1, 4, 1, 4, 1]


def test_fit_rejected_by_protections_stays_at_start():
    x, log = F.fit(linear([]), lambda x: False, A @ np.array([10, -20, 30, 0]) / 50, [50, 20, -10, 40])
    assert x.tolist() == [50.0, 20.0, -10.0, 40.0]
    assert log['stop'] == 'no_accepted_step'
    assert log['evaluations'] == 5
    assert [t['invalid'] for t in log['iterations'][0]['tries']] == [True, True, True]


def test_fit_rejects_steps_that_raise_cost():
    # The reading ignores x on re-render except at the start: every verified step looks worse.
    def evaluate(xs):
        return [np.zeros(4) if not np.any(np.asarray(x) - [50, 20, -10, 40]) or len(xs) == 4 else np.full(4, 9.0)
                for x in xs] if len(xs) != 4 else [A @ np.asarray(x, float) / 50 - A @ np.array([50, 20, -10, 40]) / 50
                                                   for x in xs]
    x, log = F.fit(evaluate, lambda x: True, np.array([0.5, 0, 0, 0]), [50, 20, -10, 40])
    assert x.tolist() == [50.0, 20.0, -10.0, 40.0]
    assert log['stop'] == 'no_accepted_step'
    assert len(log['iterations'][0]['tries']) == 3
    assert log['final_cost'] == approx(0.5)


def test_fit_respects_max_iters():
    # Half-strength response: every step overshoots the model's own prediction, so 4 iterations are used.
    calls = []
    truth = np.array([30, 30, 30, 30])

    def evaluate(xs):
        calls.append(len(xs))
        return [np.tanh(np.asarray(x, float) / 60) for x in xs]
    x, log = F.fit(evaluate, lambda x: True, np.tanh(truth / 60), [-10, -10, -10, -10], max_iters=1)
    assert len(log['iterations']) == 1 and calls[:2] == [1, 4]


def test_candidate_matches_camera_expression_with_canonical_light():
    t = {'override': {'expression': {'smile': .76}, 'camera': {'distance': .4, 'yaw': 3},
                      'look': {'skinTone': .5, 'light': 'nocturne', 'lightAngle': 45, 'hairColor': '#1b1512'},
                      'sliders': {'noseWidth': 36}, 'realismSeed': 3500001},
         'tag': {'identity_sliders': {'jawWidth': 12, 'chinLength:left': -3}}}
    c = candidate(t, [1.0, -2.0, 3.0, 4.0])
    assert c['sliders'] == {'jawWidth': 12, 'chinLength:left': -3, 'noseWidth': 1, 'noseLength': -2, 'tipAngle': 3,
                            'wingFlare': 4}
    assert c['expression'] == {'smile': .76} and c['camera'] == {'distance': .4, 'yaw': 3}
    assert c['look'] == {'skinTone': .5, 'light': 'softbox', 'lightAngle': 0, 'hairColor': '#1b1512',
                         'keyElevation': 25, 'exposure': 1.0}
    assert c['realismSeed'] == CANONICAL_REALISM == 3900014


def test_verdict_three_way():
    assert RS.verdict(1, 9, 10) == 'pass'
    assert RS.verdict(1, 10, 10) == 'pass'
    assert RS.verdict(11, 12, 10) == 'fail'
    assert RS.verdict(9, 11, 10) == 'unresolved'
    assert RS.verdict(-2, -1, 0, strict=True) == 'pass'
    assert RS.verdict(-1, 0, 0, strict=True) == 'unresolved'
    assert RS.verdict(0, 1, 0, strict=True) == 'fail'


def rows_of(errs, ids):
    return [{'key': str(i), 'identity': k, 'distance': .4, 'x_hat': [e, -e, 2 * e, 0], 'truth': [0, 0, 0, 0],
             'start': [40, 40, 40, 40], 'seeds': [i]} for i, (e, k) in enumerate(zip(errs, ids))]


def test_accuracy_bars_literal():
    rows = rows_of([2, 4, 6, 8, 30, 3], [0, 0, 1, 1, 2, 2])
    b = RS.accuracy_bars(rows, {'median': 10, 'p90': 25}, n=200)
    assert b['median']['noseWidth']['value'] == 5.0
    assert b['median']['tipAngle']['value'] == 10.0
    assert b['p90']['noseWidth']['value'] == approx(19.0)  # 8 + 0.5 * (30 - 8)
    assert b['median']['wingFlare']['verdict'] == 'pass'
    assert b['p90']['tipAngle']['verdict'] in ('fail', 'unresolved')


def test_baseline_bars_literal():
    fit = rows_of([2, 2, 4, 4], [0, 0, 1, 1])
    base = rows_of([10, 20, 10, 20], [0, 0, 1, 1])
    b = RS.baseline_bars(fit, base, n=200)
    assert b['ratio']['noseWidth']['value'] == approx(3 / 15)
    assert b['paired_diff']['noseWidth']['value'] == approx(-12.0)
    assert b['ratio']['noseWidth']['verdict'] == 'pass' and b['paired_diff']['noseWidth']['verdict'] == 'pass'
    assert b['baseline_median']['noseLength'] == 15.0


def test_agreement_and_multi_baseline():
    rows = [{'key': str(i), 'identity': k, 'distance': d, 'x_hat': x, 'seeds': [i]} for i, (k, d, x) in enumerate([
        (0, .4, [0, 0, 0, 0]), (0, .4, [10, 5, 0, 0]), (0, .4, [4, 1, 0, 30]),
        (1, .4, [0, 0, 0, 0]), (1, .4, [2, 2, 2, 2]), (1, .4, [1, 1, 1, 1]),
        (2, 1.5, [0, 0, 0, 0]), (2, 1.5, [3, 3, 3, 3])])]
    assert [g['range'] for g in RS.expression_ranges(rows)] == [[10.0, 5.0, 0.0, 30.0], [2.0, 2.0, 2.0, 2.0],
                                                               [3.0, 3.0, 3.0, 3.0]]
    a = RS.agreement_bar(rows, n=100)
    assert a['noseWidth']['value'] == 3.0 and a['wingFlare']['value'] == 3.0  # medians (means: 5.0, 11.67)
    mb = RS.multi_baseline(rows, [{'key': 'm', 'identity': 0, 'distance': .4, 'seeds': [0, 1, 2], 'x_hat': [9, 9, 9, 9]}])
    assert mb[0]['x_hat'] == [4.0, 1.0, 0.0, 0.0]


def test_steps_are_the_p2_constants():
    assert F.STEPS.tolist() == [0.1263, 0.0084, 0.0542, 0.0303]
    assert (F.UNIT, F.PROBE, F.MU, F.MAX_ITERS, F.MAX_DX, F.TRAVEL, F.HALVINGS, F.MIN_DX) == (50.0, 25, 0.02, 4, 40, 55, 2, 2)


def test_truth_reading_steps():
    P = {'al': (0, 1), 'ac': (2, 3), 'en': (4, 5), 'ex': (6, 7), 'nasion': 8, 'tip': 9, 'base': 10, 'chin': 11}
    pts = [[-1, 0], [1, 0], [-.5, 0], [.5, 0], [-2, -1], [2, -1], [-4, -1], [4, -1], [0, -1], [0, 1], [0, 1.5], [0, 5]]
    m = F.truth_reading([{'normal_labels': [p + [2] for p in pts]}], P)[0] * F.STEPS
    assert m.tolist() == approx([0.5, 1 / 3, 0.25, 0.5])


# ---- P3b -------------------------------------------------------------------------------------------------------------

def test_project_orbit_camera_literal():
    uv = C.project([[0.1, 0.2, 0.0], [0.1, 0.0, 0.5]], [0, 0, 0], 0, 0, 1.0)
    assert uv.tolist() == approx([[0.1, -0.2], [0.2, 0.0]], abs=1e-12)
    # yaw 90: the camera sits on +x looking back at the pivot; +z is image left.
    assert C.project([[0.0, 0.0, 0.1]], [0, 0, 0], 90, 0, 1.0).tolist() == approx([[-0.1, 0.0]], abs=1e-12)
    # pitch 90 would be degenerate; pitch 30 at distance 2: a point on the pivot projects to the centre.
    assert C.project([[1.0, 2.0, 3.0]], [1.0, 2.0, 3.0], 12, 30, 2.0).tolist() == approx([[0.0, 0.0]], abs=1e-12)


def test_procrustes_similarity_and_no_reflection():
    m = np.array([[0.0, 0.0], [1.0, 0.0], [0.0, 2.0], [0.5, 0.3]])
    c, s = np.cos(np.radians(30)), np.sin(np.radians(30))
    t = 2 * m @ np.array([[c, s], [-s, c]]) + [3, 4]
    aligned, r = C.procrustes(m, t)
    assert r == approx(0.0, abs=1e-12) and aligned.tolist() == approx(t.tolist(), abs=1e-12)
    _, r = C.procrustes(m, m * [-1, 1])
    assert r > 0.3


def test_fit_camera_recovers_known_camera():
    rng = np.random.default_rng(5)
    pts = rng.normal(0, [0.07, 0.09, 0.05], size=(300, 3)) + [0.01, 1.62, 0.08]
    pivot = [0.0, 1.65, 0.05]
    target = 900 * C.project(pts, pivot, 7.0, -4.0, 0.6) @ np.array([[0.99, 0.14], [-0.14, 0.99]]) + [250, 260]
    (yaw, pitch, dist), cost = C.fit_camera(pts, pivot, target)
    assert abs(yaw - 7.0) < 0.3 and abs(pitch + 4.0) < 0.3 and abs(dist - 0.6) < 0.02 and cost < 1e-3


def test_camera_mask_visible_non_nose():
    V = {'region': np.array(['nose', 'chin', 'chin', 'eye', 'jaw'])}
    vp = np.array([[0, 0, 1], [0, 0, 1], [1, 0, 0], [0, .4, .6], [0, .7, .3]])  # last: contour (class 1)
    assert C.camera_mask(V, vp).tolist() == [False, True, False, True, False]


def test_travel_parameter_and_x_after():
    assert F.bound_step([60, 0, 0, 0], [20, 0, 0, 0], [0, 0, 0, 0], travel=100).tolist() == [20.0, 0.0, 0.0, 0.0]
    assert F.bound_step([60, 0, 0, 0], [20, 0, 0, 0], [0, 0, 0, 0]).tolist() == [-5.0, 0.0, 0.0, 0.0]
    assert F.probe_deltas([70, 0, 0, 0], [0, 0, 0, 0], travel=100).tolist() == [25.0, 25.0, 25.0, 25.0]
    log = {'iterations': [{'x': [0, 0, 0, 0]}, {'x': [5, 0, 0, 0]}, {'x': [7, 0, 0, 0]}], 'final_x': [8, 1, 0, 0]}
    assert F.x_after(log, 1) == [5, 0, 0, 0] and F.x_after(log, 2) == [7, 0, 0, 0] and F.x_after(log, 4) == [8, 1, 0, 0]
    assert F.x_after(log, 3) == [8, 1, 0, 0]


def test_fit_with_travel_100_reaches_far_truth():
    truth = np.array([75, 0, 0, 0])
    x, log = F.fit(linear([]), lambda x: True, A @ truth / 50, [0, 0, 0, 0], max_iters=6, travel=100)
    assert x.tolist() == [75.0, 0.0, 0.0, 0.0] and log['travel'] == 100
    x, _ = F.fit(linear([]), lambda x: True, A @ truth / 50, [0, 0, 0, 0], max_iters=6)
    assert x[0] == 55.0


def test_renders_for_modes():
    t = {'override': {'expression': {}, 'camera': {'distance': .4}, 'look': {'skinTone': .5, 'light': 'sand'},
                      'realismSeed': 3700005}, 'tag': {'identity_sliders': {}}}
    (o, aug, ns), = renders_for(t, [0, 0, 0, 0], 'canonical')
    assert (aug, ns, o['realismSeed'], o['look']['light']) == (False, None, 3900014, 'softbox')
    av = renders_for(t, [0, 0, 0, 0], 'avg4')
    assert [(r[0]['realismSeed'], r[1], r[2]) for r in av] == [(3900101, True, 1), (3900102, True, 2),
                                                             (3900103, True, 3), (3900104, True, 4)]
    assert all(r[0]['look']['light'] == 'softbox' for r in av)
    (o, aug, ns), = renders_for(t, [0, 0, 0, 0], 'oracle')
    assert (aug, ns, o['realismSeed'], o['look']) == (True, 7, 3700005, {'skinTone': .5, 'light': 'sand'})
    (o, _, _), = renders_for(t, [0, 0, 0, 0], 'canonical', camera={'distance': 1.0})
    assert o['camera'] == {'distance': 1.0}


def test_group_mean_averages_each_candidate():
    r = np.array([[1, 2, 3, 4], [3, 4, 5, 6], [10, 10, 10, 10], [0, 0, 0, 8], [2, 2, 2, 0], [4, 4, 4, 4], [5, 5, 5, 5]], float)
    got = group_mean(r, [2, 1, 4])
    assert [g.tolist() for g in got] == [[2, 3, 4, 5], [10, 10, 10, 10], [2.75, 2.75, 2.75, 4.25]]
    try:
        group_mean(r, [2, 2])
        raise AssertionError('no error on a size mismatch')
    except ValueError:
        pass


def test_tuning_score_and_choice():
    rows = [{'truth': [0, 0, 0, 0], 'x_hat': [4, 8, 0, 2], 'log': {'iterations': [{'x': [40, 40, 40, 40]}, {'x': [10, 6, 2, 2]}],
                                                                       'final_x': [4, 8, 0, 2]}},
            {'truth': [10, 10, 10, 10], 'x_hat': [10, 0, 30, 10], 'log': {'iterations': [{'x': [50, 50, 50, 50]}],
                                                                           'final_x': [10, 0, 30, 10]}}]
    # medians: |[4,8,0,2]| and |[0,10,20,0]| -> [2, 9, 10, 1] -> mean 5.5
    assert RS.tuning_score(rows) == 5.5
    # after 1 iteration: [10,6,2,2] and final [0,10,20,0] -> medians [5, 8, 11, 1] -> 6.25
    assert RS.tuning_score(rows, iters=1) == 6.25
    assert RS.choose(4.0, 5.0) and not RS.choose(4.5, 5.0) and not RS.choose(6.0, 5.0)


def _jpeg(arr):
    import io
    from PIL import Image
    b = io.BytesIO()
    Image.fromarray(arr.astype(np.uint8)).save(b, 'JPEG', quality=95)
    return b.getvalue()


def test_check_rendered_rejects_blank():
    flat = np.full((64, 64, 3), 37)
    try:
        check_rendered(_jpeg(flat), 'normal')
        raise AssertionError('blank render accepted')
    except RuntimeError as e:
        assert 'blank normal render' in str(e)
    ramp = np.tile(np.arange(64)[None, :, None] * 4, (64, 1, 3))  # std ~74
    assert check_rendered(_jpeg(ramp)) > 60


def test_fitted_camera_override():
    assert fitted_camera(None, (4.5, -2.0, 0.55)) == {'distance': 0.55, 'focal': 50, 'yaw': 4.5, 'pitch': -2.0, 'roll': 0,
                                                     'aimX': 0, 'aimY': 0, 'fill': .7, 'jitterX': 0, 'jitterY': 0}


def test_p3b_sets():
    params = [{'key': 'jawWidth', 'side': None, 'region': 'Jaw', 'lo': -100, 'hi': 100}]
    tun, trav, jud = (build(params, **SETS[k]) for k in ('tuning', 'travel', 'judged'))
    assert (len(tun), tun[0]['seed'], tun[0]['override']['realismSeed']) == (24, 3100001, 3600001)
    assert (len(trav), trav[0]['seed'], trav[-1]['seed']) == (8, 3100101, 3100108)
    assert {r['tag']['expression'] for r in trav} == {'neutral'}
    assert all(abs(r['tag']['start'][k] - r['tag']['truth'][k]) == 70 for r in trav for k in F.SLIDERS)
    assert [r['tag']['truth'] for r in trav] == [r['tag']['truth'] for r in tun if r['tag']['expression'] == 'neutral']
    assert (len(jud), jud[0]['seed'], jud[-1]['seed'], jud[-1]['override']['realismSeed']) == (72, 3200001, 3200072, 3700072)


# ---- P3c estimator ---------------------------------------------------------------------------------------------------

def test_bank_and_grid_shape():
    b = EST.bank()
    assert [e['realismSeed'] for e in b] == list(range(3950001, 3950049))
    assert all(e['look']['light'] in ('nocturne', 'daylight', 'sand', 'graphite', 'softbox') for e in b)
    assert all(-70 <= e['look']['lightAngle'] <= 70 and -5 <= e['look']['keyElevation'] <= 60 for e in b)
    assert EST.bank() == b  # deterministic
    g = EST.grid()
    assert len(g) == 18 and g[0] == (0.0, 55, 3e-4) and g[-1] == (1.0, 92, 2e-3)


def test_degradation_override_literal():
    assert EST.degradation(0.5, 75, 1e-3) == {'camera': {'blur': 0.5, 'jpeg': 75, 'vignette': 0.0, 'saturation': 1.0,
                                                         'noise': {'shot': 0.001, 'read': 0.002, 'luma': 0.55}}}


def test_skin_mask_excludes_nose_and_hidden():
    regions = ['nose', 'cheek_L', 'jaw', 'mouth', 'forhead_R', 'chin']
    assert EST.skin_mask(regions).tolist() == [False, True, True, False, True, True]
    assert EST.skin_mask(regions, [2, 2, 1, 2, 0, 2]).tolist() == [False, True, False, False, False, True]


def test_srgb_to_lab_reference_values():
    lab = EST.srgb_to_lab([[1, 1, 1], [0, 0, 0], [1, 0, 0], [0.5, 0.5, 0.5]])
    assert lab.tolist() == approx([[100, 0, 0], [0, 0, 0], [53.24, 80.09, 67.20], [53.39, 0, 0]], abs=0.02)


def test_sample_colors_window_mean():
    crop = np.zeros((3, 8, 8))
    crop[0, 2:5, 2:5] = 0.9  # a 3x3 red block centred at (3, 3)
    crop[1, 3, 3] = 0.9
    got = EST.sample_colors(crop, [[3, 3], [0, 0]])
    # (0,0) clamps to the window centred at (1,1): rows/cols 0..2 overlap the red block in one pixel -> 0.9 / 9
    assert got.tolist() == approx([[0.9, 0.1, 0.0], [0.1, 0.0, 0.0]], abs=1e-12)


def test_color_distance_literal():
    a = np.array([[1.0, 1, 1], [0.5, 0.5, 0.5]])
    assert EST.color_distance(a, a) == 0.0
    assert EST.color_distance(a[:1], a[1:]) == approx(46.61, abs=0.02)
    # white vs red: sqrt(46.76^2 + 80.09^2 + 67.20^2) (an L1 sum would give ~194.05)
    assert EST.color_distance(np.array([[1.0, 1, 1]]), np.array([[1.0, 0, 0]])) == approx(114.53, abs=0.05)


def test_texture_stats_checkerboard_and_flat():
    yy, xx = np.mgrid[0:16, 0:16]
    cb = np.repeat(((xx + yy) % 2).astype(float)[None], 3, 0)
    lap, res = EST.texture_stats(cb, [[8, 8]])
    assert (lap, res) == (approx(4.0), approx(4 / 9))
    assert EST.texture_stats(np.full((3, 16, 16), .3), [[8, 8]]) == (approx(0.0), approx(0.0))


def test_blockiness_literal():
    x = np.arange(16)[None, :].repeat(16, 0)
    g = 0.01 * x + 0.1 * (x // 8)
    assert EST.blockiness(np.repeat(g[None], 3, 0), (0, 0, 16, 16)) == approx(11.0)


def test_feature_distance_and_rank():
    assert EST.feature_distance(np.array([1, 2, 4.0]), np.array([2, 2, 1.0])) == approx(np.log(2) + np.log(4))
    assert EST.rank([3, 1, 2, 1]) == [1, 3, 2, 0]


def test_p3c_pick_mode():
    from p3c_decide import pick_mode
    assert pick_mode({'est1': 9.625, 'est3': 11.5, 'estmid': 12.125}) == 'est1'
    assert pick_mode({'est1': 10.0, 'est3': 9.5, 'estmid': 10.5}) == 'est1'   # 0.5 better: not enough
    assert pick_mode({'est1': 10.0, 'est3': 9.0, 'estmid': 7.0}) == 'estmid'  # both qualify: the lowest
    assert pick_mode({'est1': 10.0, 'est3': 8.5, 'estmid': 9.5}) == 'est3'


def test_est_modes_in_renders_for():
    t = {'override': {'expression': {}, 'camera': {'distance': .4}, 'look': {'skinTone': .5, 'light': 'sand', 'lightAngle': 9},
                      'realismSeed': 3800005}, 'tag': {'identity_sliders': {}}}
    est = {'top': [5, 9, 2], 'deg': [1.0, 55, 2e-3]}
    B = EST.bank()
    one = renders_for(t, [0, 0, 0, 0], 'est1', est=est)
    assert len(one) == 1 and one[0][1:] == (True, 11)
    o = one[0][0]
    assert o['realismSeed'] == B[5]['realismSeed'] and o['realism'] == EST.degradation(1.0, 55, 2e-3)
    assert o['look'] == {'skinTone': .5, 'light': B[5]['look']['light'], 'lightAngle': B[5]['look']['lightAngle'],
                         'keyElevation': B[5]['look']['keyElevation'], 'exposure': 1.0}
    three = renders_for(t, [0, 0, 0, 0], 'est3', est=est)
    assert [r[0]['realismSeed'] for r in three] == [B[5]['realismSeed'], B[9]['realismSeed'], B[2]['realismSeed']]
    mid = renders_for(t, [0, 0, 0, 0], 'estmid', est=est)
    assert mid[0][0]['realism'] == EST.degradation(0.5, 75, 1e-3) and mid[0][0]['realismSeed'] == B[5]['realismSeed']
    assert est_override({'look': {'a': 1}, 'realismSeed': 1}, {'realismSeed': 7, 'look': {'light': 'x'}}, {'d': 1}) == \
        {'look': {'a': 1, 'light': 'x'}, 'realismSeed': 7, 'realism': {'d': 1}}


# ---- P3d lighting pairs ----------------------------------------------------------------------------------------------

def _node(js):
    import subprocess
    out = subprocess.run(['node', '--input-type=module', '-e', js], cwd=str(Path(__file__).resolve().parent.parent),
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)


def test_pair_lighting_draw():
    r = _node("import {pairLighting,lightingGrid} from './sample.js';"
              "console.log(JSON.stringify({a:pairLighting(120001),b:pairLighting(120001),c:pairLighting(120002),grid:lightingGrid}))")
    assert r['a'] == r['b'] and r['a'] != r['c']  # deterministic per seed, varies across seeds
    assert (r['a']['handSeed'], r['c']['handSeed']) == (120001, 120002)  # member 1 keeps member 0's hand draw
    # the JS grid IS the estimator's grid (one degradation space for training pairs and the P3c estimator)
    assert [tuple(g) for g in r['grid']] == EST.grid()
    for p in (r['a'], r['c']):
        assert set(p) == {'realismSeed', 'handSeed', 'look', 'realism'}
        assert 0x40000000 <= p['realismSeed'] < 0x80000000
        assert p['look']['light'] in EST.MOODS and -70 <= p['look']['lightAngle'] <= 70 and -5 <= p['look']['keyElevation'] <= 60
        cam = p['realism']['camera']
        assert (cam['blur'], cam['jpeg'], cam['noise']['shot']) in EST.grid()
        assert {k: cam[k] for k in ('vignette', 'saturation')} == {'vignette': 0, 'saturation': 1}
        assert {k: cam['noise'][k] for k in ('read', 'luma')} == {'read': 0.002, 'luma': 0.55}


def test_pair_lighting_covers_the_grid():
    r = _node("import {pairLighting} from './sample.js';const n={};for(let s=120001;s<122001;s++){const c=pairLighting(s).realism.camera;"
              "const k=[c.blur,c.jpeg,c.noise.shot].join();n[k]=(n[k]||0)+1};console.log(JSON.stringify(n))")
    assert len(r) == 18 and min(r.values()) > 60  # 2,000 seeds over 18 cells: every cell drawn, none starved


def test_ckpts_of_overrides():
    from run_recovery import ckpts_of
    from types import SimpleNamespace
    base = ckpts_of(SimpleNamespace())
    assert base == F.CKPTS
    got = ckpts_of(SimpleNamespace(stage2='/x/2L.pt', stage3=None))
    assert got['stage2'] == Path('/x/2L.pt') and got['stage3'] == F.CKPTS['stage3'] and got['stage1'] == F.CKPTS['stage1']


def test_p3d_sets():
    params = [{'key': 'jawWidth', 'side': None, 'region': 'Jaw', 'lo': -100, 'hi': 100}]
    t, j = build(params, **SETS['tuning_d']), build(params, **SETS['judged_d'])
    assert (len(t), t[0]['seed'], t[0]['override']['realismSeed']) == (24, 3350001, 3850001)
    assert (len(j), j[0]['seed'], j[-1]['seed'], j[-1]['override']['realismSeed']) == (72, 3400001, 3400072, 3860072)


def test_blank_reason():
    r = _node("import {blankReason} from './sample.js';console.log(JSON.stringify(["
              "blankReason({visibility:[10,5,300],faceY:.12}),blankReason({visibility:[600,7,0],faceY:.1}),"
              "blankReason({visibility:[1,1,200],faceY:0}),blankReason({visibility:[1,1,200],faceY:null}),blankReason(null)]))")
    assert r == [None, 'no visible label', 'no face luminance', 'no face luminance', 'no visible label']


def load_tests(loader, tests, pattern):
    suite = unittest.TestSuite()
    for name, fn in sorted(globals().items()):
        if name.startswith('test_') and callable(fn):
            suite.addTest(unittest.FunctionTestCase(fn, description=name))
    return suite


if __name__ == '__main__':
    unittest.main(verbosity=2)
