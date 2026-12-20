"""Tests for the P3 nose fitter (literal expected values). Run: py scripts/synth/fit/test_fit.py (unittest)"""
import sys
from pathlib import Path

import numpy as np
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
import fitter as F  # noqa: E402
import recovery_stats as RS  # noqa: E402
from recovery_specs import start_of, build  # noqa: E402
from run_recovery import candidate, CANONICAL_REALISM  # noqa: E402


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


def load_tests(loader, tests, pattern):
    suite = unittest.TestSuite()
    for name, fn in sorted(globals().items()):
        if name.startswith('test_') and callable(fn):
            suite.addTest(unittest.FunctionTestCase(fn, description=name))
    return suite


if __name__ == '__main__':
    unittest.main(verbosity=2)
