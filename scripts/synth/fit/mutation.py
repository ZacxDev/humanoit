"""Mutation proof for test_fit.py: each mutant must make the NAMED test fail; files are restored and checked by
sha256 after every mutant. Run without bytecode caches (a same-size edit within one second would otherwise run the
original bytecode):  PYTHONDONTWRITEBYTECODE=1 py scripts/synth/fit/mutation.py [--out FILE]
Mutant 0 is a positive control (the fitter returns its start): it must be caught, or the sweep itself is broken.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MUTANTS = [
    ('fitter.py', "    log['final_x'] = x.tolist()\n    return x, log", "    log['final_x'] = x.tolist()\n    return x0, log",
     'test_fit_recovers_linear_truth'),  # positive control
    ('fitter.py', 'MAX_DX, TRAVEL, HALVINGS, MIN_DX = 25, 0.02, 4, 40, 55', 'MAX_DX, TRAVEL, HALVINGS, MIN_DX = 25, 0.02, 4, 400, 55',
     'test_bound_step_limits'),
    ('fitter.py', 'MAX_DX, TRAVEL, HALVINGS, MIN_DX = 25, 0.02, 4, 40, 55', 'MAX_DX, TRAVEL, HALVINGS, MIN_DX = 25, 0.02, 4, 40, 555',
     'test_bound_step_limits'),
    ('fitter.py', 'np.where(x + h <= hi, h, -h)', 'np.where(x + h <= HI, h, -h)', 'test_probe_deltas_turn_inward_at_bounds'),
    ('fitter.py', 'J.T @ J + mu * np.eye', 'J.T @ J + 0 * np.eye', 'test_solve_step_ridge'),
    ('fitter.py', 'np.trunc(np.asarray(dx, float) / 2)', 'np.floor(np.asarray(dx, float) / 2)', 'test_halve_toward_zero'),
    ('fitter.py', '            if cn < cost:', '            if True:', 'test_fit_rejects_steps_that_raise_cost'),
    ('fitter.py', '            if not valid(x + dx):', '            if False:', 'test_fit_rejected_by_protections_stays_at_start'),
    ('fitter.py', 'if np.max(np.abs(dx)) < MIN_DX:', 'if np.max(np.abs(dx)) < 0:', 'test_fit_recovers_linear_truth'),
    ('fitter.py', '/ (d[j] / UNIT) for j', '/ d[j] for j', 'test_fit_recovers_linear_truth'),
    ('fitter.py', "lab = np.array([[l[:2] for l", "lab = np.array([[l[1:3] for l", 'test_truth_reading_steps'),
    ('fitter.py', '0.1263, 0.0084, 0.0542', '0.1263, 0.0085, 0.0542', 'test_steps_are_the_p2_constants'),
    ('recovery_specs.py', '        if not -100 <= v <= 100:\n', '        if False:\n', 'test_start_of_offsets_and_flips'),
    ('run_recovery.py', "'look': {**o['look'], **CANONICAL_LIGHT}", "'look': {**o['look']}",
     'test_candidate_matches_camera_expression_with_canonical_light'),
    ('run_recovery.py', "'realismSeed': CANONICAL_REALISM}", "'realismSeed': o['realismSeed']}",
     'test_candidate_matches_camera_expression_with_canonical_light'),
    ('recovery_stats.py', 'ok_hi = hi < bar if strict else hi <= bar', 'ok_hi = hi <= bar', 'test_verdict_three_way'),
    ('recovery_stats.py', 'np.median(a[:, :4], 0) / np.median(a[:, 4:], 0)', 'np.median(a[:, 4:], 0) / np.median(a[:, :4], 0)',
     'test_baseline_bars_literal'),
    ('recovery_stats.py', "point = np.median(np.concatenate(cl), 0)", "point = np.mean(np.concatenate(cl), 0)",
     'test_agreement_and_multi_baseline'),
    ('recovery_stats.py', "'x_hat': np.median(np.array(xs, float), 0)", "'x_hat': np.mean(np.array(xs, float), 0)",
     'test_agreement_and_multi_baseline'),
    ('recovery_stats.py', "lambda a: np.percentile(a, 90, 0)", "lambda a: np.percentile(a, 80, 0)", 'test_accuracy_bars_literal'),
    # P3b
    ('camera.py', 'return np.stack([(rel @ x) / depth, -(rel @ up) / depth], -1)',
     'return np.stack([(rel @ x) / depth, (rel @ up) / depth], -1)', 'test_project_orbit_camera_literal'),
    ('camera.py', 'a = np.vdot(zm, zt) / np.vdot(zm, zm)', 'a = np.vdot(zt, zm) / np.vdot(zm, zm)',
     'test_procrustes_similarity_and_no_reflection'),
    ('camera.py', 'def fit_camera(points, pivot, target, rounds=24):', 'def fit_camera(points, pivot, target, rounds=0):',
     'test_fit_camera_recovers_known_camera'),
    ('camera.py', "return (np.asarray(vis_probs).argmax(-1) == 2) &", "return (np.asarray(vis_probs).argmax(-1) >= 1) &",
     'test_camera_mask_visible_non_nose'),
    ('fitter.py', 'np.minimum(HI, x0 + travel)', 'np.minimum(HI, x0 + TRAVEL)', 'test_travel_parameter_and_x_after'),
    ('fitter.py', 'dx = bound_step(x, solve_step(r, J), x0, travel)', 'dx = bound_step(x, solve_step(r, J), x0)',
     'test_fit_with_travel_100_reaches_far_truth'),
    ('fitter.py', 'return list(its[k][\'x\']) if len(its) > k else', 'return list(its[k][\'x\']) if len(its) >= k else',
     'test_travel_parameter_and_x_after'),
    ('run_recovery.py', "True, k + 1) for k, r in enumerate(AVG_REALISM)]", "True, 1) for k, r in enumerate(AVG_REALISM)]",
     'test_renders_for_modes'),
    ('run_recovery.py', "{**base, 'look': dict(t['override']['look']), 'realismSeed'", "{**base, 'realismSeed'",
     'test_renders_for_modes'),
    ('run_recovery.py', 'out.append(np.asarray(reading[k:k + n], float).mean(0))', 'out.append(np.asarray(reading[k], float))',
     'test_group_mean_averages_each_candidate'),
    ('run_recovery.py', 'FITTED_FOCAL = 50', 'FITTED_FOCAL = 35', 'test_fitted_camera_override'),
    ('recovery_specs.py', "realism_base=3_600_101, offset=70,", "realism_base=3_600_101, offset=55,", 'test_p3b_sets'),
    ('recovery_stats.py', "x_after(r['log'], iters) if iters is not None else r['x_hat']", "r['x_hat']",
     'test_tuning_score_and_choice'),
    ('recovery_stats.py', 'return score_new <= score_old - margin', 'return score_new < score_old',
     'test_tuning_score_and_choice'),
    ('run_recovery.py', '    if std < BLANK_STD:', '    if std < 0:', 'test_check_rendered_rejects_blank'),
    # P3c estimator
    ('estimator.py', "    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)",
     "    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.2)", 'test_srgb_to_lab_reference_values'),
    ('estimator.py', 'def sample_colors(crop, pts, r=1):', 'def sample_colors(crop, pts, r=0):', 'test_sample_colors_window_mean'),
    ('estimator.py', "return float(np.linalg.norm(srgb_to_lab(a) - srgb_to_lab(b), axis=-1).mean())",
     "return float(np.abs(srgb_to_lab(a) - srgb_to_lab(b)).sum(-1).mean())", 'test_color_distance_literal'),
    ('estimator.py', 'lap = np.abs(4 * g[1:-1, 1:-1]', 'lap = np.abs(3 * g[1:-1, 1:-1]', 'test_texture_stats_checkerboard_and_flat'),
    ('estimator.py', 'for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9', 'for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 8',
     'test_texture_stats_checkerboard_and_flat'),
    ('estimator.py', 'bx = ((np.arange(dx.shape[1]) + ox) % 8) == 7', 'bx = ((np.arange(dx.shape[1]) + ox) % 8) == 0',
     'test_blockiness_literal'),
    ('estimator.py', 'return float(np.abs(np.log(np.maximum(a, 1e-9) / np.maximum(b, 1e-9))).sum())',
     'return float(np.log(np.maximum(a, 1e-9) / np.maximum(b, 1e-9)).sum())', 'test_feature_distance_and_rank'),
    ('estimator.py', "np.argsort(np.asarray(scores, float), kind='stable')", "np.argsort(-np.asarray(scores, float), kind='stable')",
     'test_feature_distance_and_rank'),
    ('estimator.py', "    m = np.isin(np.asarray(regions), SKIN)", "    m = np.isin(np.asarray(regions), SKIN + ('nose',))",
     'test_skin_mask_excludes_nose_and_hidden'),
    ('estimator.py', "BLURS, JPEGS, SHOTS = (0.0, 0.5, 1.0), (55, 75, 92), (3e-4, 2e-3)",
     "BLURS, JPEGS, SHOTS = (0.0, 0.5, 1.0), (55, 75, 95), (3e-4, 2e-3)", 'test_bank_and_grid_shape'),
    ('estimator.py', "'noise': {'shot': float(shot), 'read': 0.002, 'luma': 0.55}}}", "'noise': {'shot': float(shot)}}}",
     'test_degradation_override_literal'),
    ('run_recovery.py', "for i in est['top'][:3 if mode == 'est3' else 1]]", "for i in est['top'][:2 if mode == 'est3' else 1]]",
     'test_est_modes_in_renders_for'),
    ('run_recovery.py', "deg = EST.degradation(**EST.MID) if mode == 'estmid' else EST.degradation(*est['deg'])",
     "deg = EST.degradation(*est['deg'])", 'test_est_modes_in_renders_for'),
    ('run_recovery.py', "return {**base, 'look': {**base['look'], **entry['look']}, 'realismSeed'",
     "return {**base, 'look': {**entry['look']}, 'realismSeed'", 'test_est_modes_in_renders_for'),
    ('p3c_decide.py', "return min(better, key=lambda m: sc[m]) if better else 'est1'", "return better[0] if better else 'est1'",
     'test_p3c_pick_mode'),
    ('p3c_decide.py', "better = [m for m in ('est3', 'estmid') if choose(sc[m], sc['est1'])]",
     "better = [m for m in ('est3', 'estmid') if sc[m] < sc['est1']]", 'test_p3c_pick_mode'),
    # P3d (JS, ../sample.js)
    ('../sample.js', 'export const lightingGrid=[0,.5,1].flatMap(b=>[55,75,92]', 'export const lightingGrid=[0,.5,1].flatMap(b=>[55,75,95]',
     'test_pair_lighting_draw'),
    ('../sample.js', '  const r=rng(mix32(seed^0x6c8e9cf5))', '  const r=Math.random', 'test_pair_lighting_draw'),
    ('../sample.js', '  const [blur,jpeg,shot]=lightingGrid[Math.floor(r()*lightingGrid.length)]',
     '  const [blur,jpeg,shot]=lightingGrid[Math.floor(r()*lightingGrid.length/2)]', 'test_pair_lighting_covers_the_grid'),
    ('../sample.js', "  if(!(measure?.visibility?.[2]>0))return 'no visible label'", "  if(!(measure?.visibility?.[2]>=0))return 'no visible label'",
     'test_blank_reason'),
    ('../sample.js', "  if(!(measure.faceY>0))return 'no face luminance'", "  if(measure.faceY<0)return 'no face luminance'", 'test_blank_reason'),
    ('../sample.js', "noise:{shot,read:.002,luma:.55}}}}", "noise:{shot}}}}", 'test_pair_lighting_draw'),
    ('../sample.js', 'return {realismSeed,handSeed:seed,look,', 'return {realismSeed,handSeed:seed+1,look,', 'test_pair_lighting_draw'),
    ('run_recovery.py', "**({'stage2': Path(a.stage2)} if getattr(a, 'stage2', None) else {}),", "", 'test_ckpts_of_overrides'),
    ('recovery_specs.py', "'judged_d': dict(seed=17, n_identities=12, first_seed=3_400_001, realism_base=3_860_001",
     "'judged_d': dict(seed=17, n_identities=12, first_seed=3_400_001, realism_base=3_850_001", 'test_p3d_sets'),
]


def sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def run_tests():
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE='1')
    r = subprocess.run([sys.executable, str(HERE / 'test_fit.py')], capture_output=True, text=True, env=env, cwd=HERE)
    # FunctionTestCase failures read 'FAIL: unittest.case.FunctionTestCase (test_name)'.
    failed = sorted({l.rsplit('(', 1)[-1].rstrip(')') for l in r.stderr.splitlines() if l.startswith(('FAIL:', 'ERROR:'))})
    return r.returncode, failed


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out')
    a = ap.parse_args()
    files = sorted({m[0] for m in MUTANTS})
    before = {f: sha(HERE / f) for f in files}
    rc, failed = run_tests()
    assert rc == 0 and not failed, f'suite not green before mutating: {failed}'
    rows = []
    for i, (f, old, new, test) in enumerate(MUTANTS):
        p = HERE / f
        src = p.read_text()
        n = src.count(old)
        if n != 1:
            rows.append({'i': i, 'file': f, 'error': f'pattern matched {n} times'})
            continue
        try:
            p.write_text(src.replace(old, new))
            rc, failed = run_tests()
        finally:
            p.write_text(src)
        assert sha(p) == before[f], f'{f} not restored'
        rows.append({'i': i, 'file': f, 'expect': test, 'failed': failed, 'killed': test in failed})
        print(i, f, 'KILLED' if test in failed else 'SURVIVED', test, failed, flush=True)
    assert all(sha(HERE / f) == before[f] for f in files)
    rc, failed = run_tests()
    summary = {'mutants': len(rows), 'killed': sum(r.get('killed', False) for r in rows), 'positive_control_killed': rows[0].get('killed'),
               'restored_sha256': before, 'green_after': rc == 0, 'rows': rows}
    print(json.dumps({k: v for k, v in summary.items() if k != 'rows'}))
    if a.out:
        Path(a.out).write_text(json.dumps(summary, indent=1))


if __name__ == '__main__':
    main()
