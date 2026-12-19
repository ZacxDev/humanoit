"""Unit tests for the P2 training code (measures, shard labels + geometry, soft-argmax).

  python -m unittest discover -s scripts/synth/train -p 'test_*.py'
"""
import json
import struct
import unittest

import numpy as np

from data import load_vertices, decode_labels, sample_matrix, transform_labels, grid_theta
from measures import measure_points, nose_measures, ols, gate_stats

V = load_vertices()
P = measure_points(V)
K = len(V['ids'])


def face(rot_deg=0.0, scale=1.0, shift=(0.0, 0.0)):
    """Hand-built 607-point set: only the measure points are placed.
    Before the similarity transform: inner canthi 20 apart, outer canthi 60
    apart on y=0; nasion (0,0), tip (0,30), subnasale (0,36), chin (0,120);
    alae 24 apart at y=40; alar crests 18 apart at y=44."""
    p = np.zeros((K, 2))
    p[P['en'][0]], p[P['en'][1]] = (10, 0), (-10, 0)
    p[P['ex'][0]], p[P['ex'][1]] = (30, 0), (-30, 0)
    p[P['nasion']], p[P['tip']], p[P['base']], p[P['chin']] = (0, 0), (0, 30), (0, 36), (0, 120)
    p[P['al'][0]], p[P['al'][1]] = (12, 40), (-12, 40)
    p[P['ac'][0]], p[P['ac'][1]] = (9, 44), (-9, 44)
    a = np.deg2rad(rot_deg)
    R = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    return (p @ R.T) * scale + np.array(shift)


class Measures(unittest.TestCase):
    def test_literal_values(self):
        # M1 = 24/20, M2 = 30/120, M3 = 6/30, M4 = 18/24
        np.testing.assert_allclose(nose_measures(face(), P), [1.2, 0.25, 0.2, 0.75], atol=1e-12)

    def test_rolled_scaled_face_gives_same_values(self):
        # M3's offset is taken along the eye-line normal, so a 30-degree roll
        # (where the raw y offset would be 6*cos30 against a length of 30) must not change it.
        np.testing.assert_allclose(nose_measures(face(30, 2.5, (100, -40)), P), [1.2, 0.25, 0.2, 0.75], atol=1e-12)

    def test_batched_input(self):
        out = nose_measures(np.stack([face(), face(-15, .5)]), P)
        np.testing.assert_allclose(out, [[1.2, 0.25, 0.2, 0.75]] * 2, atol=1e-12)

    def test_ols_literal(self):
        s, i, r2 = ols([0, 1, 2, 3], [1, 3, 5, 7])
        self.assertAlmostEqual(s, 2.0)
        self.assertAlmostEqual(i, 1.0)
        self.assertAlmostEqual(r2, 1.0)
        s, i, r2 = ols([0, 1, 2, 3], [0, 1, 1, 0])
        self.assertAlmostEqual(s, 0.0)
        self.assertAlmostEqual(r2, 0.0)

    def test_gate_stats_slope_step_and_biases(self):
        # Two identities x two distances x 3 slider values per measure.
        # Truth: measure j = base_k + 0.001*(j+1)*value. Prediction: half the
        # slider response plus an expression-only offset of 0.003 and a
        # distance offset of +0.002 at 0.4 m and -0.001 at 1.5 m.
        tags, gt, pred = [], [], []
        face_id = 0
        for k in range(2):
            for d in (0.4, 1.5):
                for j, m in enumerate(['M1', 'M2', 'M3', 'M4']):
                    for v in (-100, 0, 100):
                        for e in ('neutral', 'smile', 'surprise'):
                            t = np.full(4, 0.5 + 0.1 * k)
                            t[j] += 0.001 * (j + 1) * v
                            pr = t.copy()
                            pr[j] = 0.5 + 0.1 * k + 0.0005 * (j + 1) * v
                            pr += 0.003 * (e == 'smile') + 0.002 * (d == 0.4) - 0.001 * (d == 1.5)
                            tags.append({'identity': k, 'distance': d, 'measure': m, 'value': v, 'expression': e,
                                         'face': face_id})
                            gt.append(t)
                            pred.append(pr)
                        face_id += 1
        g = gate_stats(tags, np.array(gt), np.array(pred))
        for j, m in enumerate(['M1', 'M2', 'M3', 'M4']):
            # step = |0.001*(j+1)| * 50
            self.assertAlmostEqual(g[m]['step'], 0.05 * (j + 1))
            # identity spread (0.1) is reproduced exactly, the slider half: within slope 0.5
            self.assertAlmostEqual(g[m]['within_slope'], 0.5)
            self.assertAlmostEqual(g[m]['expression']['smile']['median_abs_diff'], 0.003)
            self.assertAlmostEqual(g[m]['expression']['surprise']['median_abs_diff'], 0.0)
            self.assertAlmostEqual(g[m]['distance_bias'], 0.003)
        # Pooled slope for M1: x = 0.5+.1k + .001v, y = 0.5+.1k + .0005v (+ offsets).
        x = np.array([0.5 + .1 * k + .001 * v for k in (0, 1) for _ in (0, 1) for v in (-100, 0, 100)])
        y = np.array([0.5 + .1 * k + .0005 * v + .002 * (d == 0) - .001 * (d == 1) for k in (0, 1) for d in (0, 1) for v in (-100, 0, 100)])
        self.assertAlmostEqual(g['M1']['slope'], ols(x, y)[0])
        self.assertAlmostEqual(g['M1']['slope'], 7 / 11)  # cov/var = (.0025+.003333)/(.0025+.006667)
        self.assertLess(g['M1']['slope'], 0.8)
        self.assertFalse(g['gate2'])


class RepeatFloor(unittest.TestCase):
    def test_repeat_floor_and_signed_smile(self):
        # One identity/distance; per measure a 3-value sweep where value 0 is
        # the same face (face 0) rendered once per measure: repeats whose
        # prediction errors differ. Smile shifts the error by +0.002.
        tags, gt, pred = [], [], []
        rep_err = [0.0, 0.004, 0.001, 0.010]  # error of the base face in each measure's sweep
        for j, m in enumerate(['M1', 'M2', 'M3', 'M4']):
            for v in (-100, 0, 100):
                face_id = 0 if v == 0 else 1 + 2 * j + (v > 0)
                for e in ('neutral', 'smile', 'surprise'):
                    t = np.full(4, 1.0)
                    t[j] += 0.001 * v
                    pr = t + (rep_err[j] if v == 0 and e == 'neutral' else 0) + 0.002 * (e == 'smile')
                    tags.append({'identity': 0, 'distance': 0.4, 'measure': m, 'value': v, 'expression': e, 'face': face_id})
                    gt.append(t)
                    pred.append(pr)
        g = gate_stats(tags, np.array(gt), np.array(pred))
        # The base face's error is rep_err[j] in every column when rendered in
        # measure j's sweep, so each column sees the 4 repeats (0, .004, .001, .010):
        # pair diffs .004 .001 .010 .003 .006 .009 -> median .005, ratio .005/.05 = .1 for M1.
        for m in ('M1', 'M2', 'M3', 'M4'):
            self.assertEqual(g[m]['expression']['repeat_floor']['n'], 6)
            self.assertAlmostEqual(g[m]['expression']['repeat_floor']['median_abs_diff'], 0.005)
        self.assertAlmostEqual(g['M1']['expression']['repeat_floor']['ratio_to_step'], 0.1)
        self.assertAlmostEqual(g['M2']['expression']['smile']['median_signed_diff'], 0.002)
        self.assertAlmostEqual(g['M2']['expression']['smile']['signed_ratio_to_step'], 0.04)


def lbl_bytes(x, y, vis, w, h):
    n = len(x)
    return b'HNL1' + struct.pack('<3I', n, w, h) + np.asarray(x, '<f4').tobytes() + np.asarray(y, '<f4').tobytes() + bytes(vis)


class ShardLabels(unittest.TestCase):
    def test_decode_literal(self):
        x, y, vis, w, h = decode_labels(lbl_bytes([1.5, -2.25], [3.0, 400.5], [2, 0], 384, 383))
        np.testing.assert_array_equal(x, [1.5, -2.25])
        np.testing.assert_array_equal(y, [3.0, 400.5])
        np.testing.assert_array_equal(vis, [2, 0])
        self.assertEqual((w, h), (384, 383))

    def test_decode_rejects_bad_records(self):
        # Match the guard's own message: a short record also makes numpy raise
        # ValueError, which would pass a bare assertRaises with no guard at all.
        with self.assertRaisesRegex(ValueError, 'Not a label record'):
            decode_labels(b'XXXX' + lbl_bytes([1], [1], [1], 4, 4)[4:])
        with self.assertRaisesRegex(ValueError, 'Label record length 24 != 25'):
            decode_labels(lbl_bytes([1], [1], [1], 4, 4)[:-1])
        with self.assertRaisesRegex(ValueError, 'Label record length 26 != 25'):
            decode_labels(lbl_bytes([1], [1], [1], 4, 4) + b'\0')

    def test_identity_framing_literal(self):
        M = sample_matrix(384, 384, 256)
        x, y, vis = transform_labels(np.array([0, 192, 384 - 1e-3, 96.0], np.float32), np.array([0, 192, 0, 48.0], np.float32),
                                     np.array([2, 2, 1, 2], np.uint8), M, 256)
        np.testing.assert_allclose(x, [0, 128, 256 - 1e-3 * 2 / 3, 64], atol=1e-4)
        np.testing.assert_allclose(y, [0, 128, 0, 32], atol=1e-4)
        np.testing.assert_array_equal(vis, [2, 2, 1, 2])

    def test_crop_scale_shift_literal_and_outside_hidden(self):
        # scale 2 about the centre, shifted right by a tenth of the output.
        M = sample_matrix(200, 200, 100, scale=2.0, tx=0.1)
        x, y, vis = transform_labels(np.array([100.0, 110, 10], np.float32), np.array([100.0, 90, 100], np.float32),
                                     np.array([2, 1, 2], np.uint8), M, 100)
        # k = 100/200*2 = 1: (100,100)->(60,50); (110,90)->(70,40); (10,100)->(-30,50) outside -> hidden
        np.testing.assert_allclose(x, [60, 70, -30], atol=1e-5)
        np.testing.assert_allclose(y, [50, 40, 50], atol=1e-5)
        np.testing.assert_array_equal(vis, [2, 1, 0])

    def test_flip_applies_mirror_table(self):
        mirror = np.array([1, 0, 2])  # 0 <-> 1 are a left/right pair, 2 is on the midline
        M = sample_matrix(100, 100, 100, flip=True)
        x, y, vis = transform_labels(np.array([30.0, 70, 50], np.float32), np.array([20.0, 25, 60], np.float32),
                                     np.array([2, 1, 2], np.uint8), M, 100, flip=True, mirror=mirror)
        # point 1 (was at 70,25) flips to (30,25) and becomes vertex 0's label; vertex 1 gets (70,20)
        np.testing.assert_allclose(x, [30, 70, 50], atol=1e-5)
        np.testing.assert_allclose(y, [25, 20, 60], atol=1e-5)
        np.testing.assert_array_equal(vis, [1, 2, 2])

    def test_flip_twice_is_identity_on_real_table(self):
        # Invariant guard (holds whether or not the permutation is applied).
        rng = np.random.default_rng(0)
        x0, y0 = rng.uniform(0, 256, K).astype(np.float32), rng.uniform(0, 256, K).astype(np.float32)
        v0 = rng.integers(1, 3, K).astype(np.uint8)
        M = sample_matrix(256, 256, 256, flip=True)
        x1, y1, v1 = transform_labels(x0, y0, v0, M, 256, flip=True, mirror=V['mirror'])
        x2, y2, v2 = transform_labels(x1, y1, v1, M, 256, flip=True, mirror=V['mirror'])
        np.testing.assert_allclose(x2, x0, atol=1e-4)
        np.testing.assert_allclose(y2, y0, atol=1e-4)
        np.testing.assert_array_equal(v2, v0)

    def test_mirror_table_is_an_involution_pairing_left_and_right(self):
        mir = V['mirror']
        np.testing.assert_array_equal(mir[mir], np.arange(K))
        n = V['named']
        self.assertNotEqual(mir[n['wing']], n['wing'])
        self.assertEqual(mir[n['nasion']], n['nasion'])

    def test_image_moves_with_labels(self):
        """A smooth blob resampled through grid_theta has its centroid where
        transform_labels puts the blob's centre (rotation, scale, shift and
        flip). Pixel centres are at +0.5 (corner-origin labels); a half-pixel
        convention slip moves the centroid by ~1/3 px at this scale."""
        import torch
        from data import warp_batch
        w = h = 384
        bx, by = 202.3, 102.7  # blob centre, corner-origin pixel coordinates
        ys, xs = np.mgrid[0:h, 0:w]
        blob = np.exp(-((xs + .5 - bx) ** 2 + (ys + .5 - by) ** 2) / (2 * 4.0 ** 2)).astype(np.float32)
        for params in (dict(), dict(scale=1.15, rot_deg=10, tx=.03, ty=-.04), dict(scale=.9, rot_deg=-7, flip=True)):
            img = torch.from_numpy(blob)[None, None].repeat(1, 3, 1, 1)
            M = sample_matrix(w, h, 256, **params)
            out = warp_batch(img, torch.from_numpy(grid_theta(M, w, h, 256))[None], 256)[0, 0].numpy()
            oy, ox = np.mgrid[0:256, 0:256]
            cx, cy = (out * (ox + .5)).sum() / out.sum(), (out * (oy + .5)).sum() / out.sum()
            ex, ey, _ = transform_labels(np.array([bx], np.float32), np.array([by], np.float32),
                                         np.array([2], np.uint8), M, 256)
            self.assertAlmostEqual(cx, float(ex[0]), delta=0.02, msg=str(params))
            self.assertAlmostEqual(cy, float(ey[0]), delta=0.02, msg=str(params))


class NoseFraming(unittest.TestCase):
    def points(self, rot_deg=0.0):
        n, mir = V['named'], V['mirror']
        p = np.zeros((K, 2))
        p[n['nasion']], p[n['noseBase']] = (100, 100), (100, 140)
        p[n['eyeOuter']], p[mir[n['eyeOuter']]] = (140, 90), (60, 90)
        a = np.deg2rad(rot_deg)
        R = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
        return p @ R.T, n, mir

    def test_frame_literal(self):
        from data import nose_frame, nose_matrix
        p, n, mir = self.points()
        cx, cy, side, angle = nose_frame(p, n, mir)
        self.assertAlmostEqual(cx, 100)
        self.assertAlmostEqual(cy, 120)
        self.assertAlmostEqual(side, 1.45 * 80)
        self.assertAlmostEqual(angle, 0)
        M = nose_matrix(p, n, mir, 256)
        q = M @ np.array([[100, 120, 1], [100, 100, 1], [140, 90, 1]], float).T
        k = 256 / 116
        np.testing.assert_allclose(q[:2].T, [[128, 128], [128, 128 - 20 * k], [128 + 40 * k, 128 - 30 * k]], atol=1e-9)

    def test_rolled_face_is_derolled(self):
        from data import nose_matrix
        p, n, mir = self.points(30)
        M = nose_matrix(p, n, mir, 256)
        q = (M @ np.concatenate([p[[n['nasion'], n['noseBase'], n['eyeOuter']]].T, np.ones((1, 3))]))[:2].T
        k = 256 / 116
        np.testing.assert_allclose(q, [[128, 128 - 20 * k], [128, 128 + 20 * k], [128 + 40 * k, 128 - 30 * k]], atol=1e-9)

    def test_jitter_moves_along_derolled_axes(self):
        from data import nose_matrix
        p, n, mir = self.points(90)
        # dx = +0.1 side along the eye line; the crop centre moves there, so the
        # true centre lands 0.1*256 px to the LEFT of the output centre.
        M = nose_matrix(p, n, mir, 256, dx=0.1)
        c = (p[n['nasion']] + p[n['noseBase']]) / 2
        q = M @ np.array([c[0], c[1], 1])
        np.testing.assert_allclose(q[:2], [128 - 25.6, 128], atol=1e-9)


class PipelineMerge(unittest.TestCase):
    def test_stage2_replaces_nose_and_inner_canthi_inside_its_crop_only(self):
        import evaluate
        n, mir = V['named'], V['mirror']
        s1 = np.full((1, K, 2), 100.0)
        s1[0, n['nasion']], s1[0, n['noseBase']] = (100, 100), (100, 140)
        s1[0, n['eyeOuter']], s1[0, mir[n['eyeOuter']]] = (140, 90), (60, 90)
        s2 = s1 + 1.0
        far = int(np.where(V['region'] == 'nose')[0][0])
        s2[0, far] = (1000, 1000)  # outside the stage-2 crop -> stage 1 kept

        def fake(model, imgs, M, size):
            xy = (s1 if model == 's1' else s2).copy()
            return xy, np.full((1, K), 1.0 if model == 's1' else 2.0), np.zeros((1, K, 3))

        real = evaluate.predict
        evaluate.predict = fake
        try:
            xy, sig, _ = evaluate.Pipeline(('s1', 256), ('s2', 256), V)(None, np.eye(3)[None])
        finally:
            evaluate.predict = real
        expect = (V['region'] == 'nose').copy()
        expect[[n['eyeInner'], mir[n['eyeInner']]]] = True
        expect[far] = False
        np.testing.assert_array_equal(sig[0] == 2.0, expect)
        np.testing.assert_allclose(xy[0][expect], s2[0][expect])
        np.testing.assert_allclose(xy[0][~expect], s1[0][~expect])
        self.assertEqual(int(expect.sum()), int((V['region'] == 'nose').sum()) + 2 - 1)


class ChinStageMerge(unittest.TestCase):
    def test_three_stage_merge_sets(self):
        """Stage 2 owns the nose region + inner canthi, stage 3 owns the chin vertex
        + region 'chin', inside their own crops; the chin crop is framed on the chin."""
        import evaluate
        n, mir = V['named'], V['mirror']
        s1 = np.full((1, K, 2), 100.0)
        s1[0, n['nasion']], s1[0, n['noseBase']] = (100, 100), (100, 140)
        s1[0, n['eyeOuter']], s1[0, mir[n['eyeOuter']]] = (140, 90), (60, 90)
        s1[0, n['chin']] = (100, 230)
        chin_pts = (V['region'] == 'chin')
        s1[0, chin_pts] = (100, 220)
        seen = {}

        def fake(model, imgs, M, size):
            centre = (np.linalg.inv(M[0]) @ np.array([size / 2, size / 2, 1]))[:2]
            seen[model] = centre
            off = {'s1': 0.0, 's2': 1.0, 's3': 2.0}[model]
            return s1 + off, np.full((1, K), 1.0 + off), np.zeros((1, K, 3))

        real = evaluate.predict
        evaluate.predict = fake
        try:
            xy, sig, _ = evaluate.Pipeline(('s1', 256), ('s2', 256), V, None, ('s3', 256, None))(None, np.eye(3)[None])
        finally:
            evaluate.predict = real
        np.testing.assert_allclose(seen['s2'], [100, 120], atol=1e-9)
        np.testing.assert_allclose(seen['s3'], [100, 230], atol=1e-9)
        nose = (V['region'] == 'nose').copy()
        nose[[n['eyeInner'], mir[n['eyeInner']]]] = True
        chin = chin_pts.copy()
        chin[n['chin']] = True
        self.assertFalse((nose & chin).any())
        np.testing.assert_array_equal(sig[0] == 2.0, nose)
        np.testing.assert_array_equal(sig[0] == 3.0, chin)
        np.testing.assert_array_equal(sig[0] == 1.0, ~nose & ~chin)


class NativeView(unittest.TestCase):
    def test_view_map_literal(self):
        from evaluate import view_map, apply_affine
        # normal render: sensor crop (100, 50) side 300 at 384 px; native: crop (160, 110) side 120 at 512 px.
        T = view_map(((100, 50, 300), 384), ((160, 110, 120), 512))
        # normal pixel (192, 192) -> sensor (100+150, 50+150) = (250, 200) -> native ((250-160)*512/120, (200-110)*512/120)
        np.testing.assert_allclose(apply_affine(T, np.array([[192.0, 192.0]])), [[384.0, 384.0]], atol=1e-9)
        # normal pixel (0, 0) -> sensor (100, 50) -> native (-60*512/120, -60*512/120)
        np.testing.assert_allclose(apply_affine(T, np.array([[0.0, 0.0]])), [[-256.0, -256.0]], atol=1e-9)

    def test_native_pipeline_maps_both_ways(self):
        """Stage 2 sees stage-1 points mapped into the native render and its own
        output is mapped back to normal-render pixels before the merge."""
        import evaluate
        n, mir = V['named'], V['mirror']
        s1 = np.full((1, K, 2), 100.0)
        s1[0, n['nasion']], s1[0, n['noseBase']] = (100, 100), (100, 140)
        s1[0, n['eyeOuter']], s1[0, mir[n['eyeOuter']]] = (140, 90), (60, 90)
        T = np.array([[3.0, 0, -200], [0, 3.0, -250], [0, 0, 1]])  # normal -> native
        seen = {}

        def fake(model, imgs, M, size):
            if model == 's1':
                return s1.copy(), np.ones((1, K)), np.zeros((1, K, 3))
            # stage 2: crop centre must be the native image of the stage-1 frame centre (100, 120) -> (100, 110)
            Minv = np.linalg.inv(M[0])
            seen['centre'] = (Minv @ np.array([size / 2, size / 2, 1]))[:2]
            out = evaluate.apply_affine(T, s1[0]) + 3.0  # 3 native px = 1 normal px to the right/down
            return out[None], np.full((1, K), 6.0), np.zeros((1, K, 3))

        class Src:
            def get(self, seed):
                return 'native-img', T

        real, real_stack = evaluate.predict, evaluate.torch.stack
        evaluate.predict = fake
        evaluate.torch.stack = lambda x: x
        try:
            xy, sig, _ = evaluate.Pipeline(('s1', 256), ('s2', 256), V, Src())(None, np.eye(3)[None], keys=[7])
        finally:
            evaluate.predict, evaluate.torch.stack = real, real_stack
        np.testing.assert_allclose(seen['centre'], [100, 110], atol=1e-9)
        sel = V['region'] == 'nose'
        np.testing.assert_allclose(xy[0][sel], s1[0][sel] + 1.0, atol=1e-9)  # mapped back to normal px
        np.testing.assert_allclose(sig[0][sel], 2.0, atol=1e-9)  # 6 native px = 2 normal px
        np.testing.assert_allclose(xy[0][~sel & ~np.isin(np.arange(K), [n['eyeInner'], mir[n['eyeInner']]])],
                                   s1[0][~sel & ~np.isin(np.arange(K), [n['eyeInner'], mir[n['eyeInner']]])])


class ChinFramingAndResolutionAug(unittest.TestCase):
    def test_chin_frame_literal(self):
        from data import nose_frame
        n, mir = V['named'], V['mirror']
        p = np.zeros((K, 2))
        p[n['chin']] = (100, 200)
        p[n['nasion']], p[n['noseBase']] = (100, 100), (100, 140)
        p[n['eyeOuter']], p[mir[n['eyeOuter']]] = (140, 90), (60, 90)
        cx, cy, side, angle = nose_frame(p, n, mir, centre='chin')
        self.assertEqual((cx, cy), (100.0, 200.0))
        self.assertAlmostEqual(side, 116.0)
        self.assertAlmostEqual(angle, 0.0)
        with self.assertRaisesRegex(ValueError, 'centre must be nose or chin'):
            nose_frame(p, n, mir, centre='ear')

    def test_resolution_aug_keeps_geometry(self):
        import torch
        from train import resolution_aug
        S = 256
        ys, xs = np.mgrid[0:S, 0:S]
        blob = np.exp(-((xs + .5 - 101.3) ** 2 + (ys + .5 - 140.7) ** 2) / (2 * 6.0 ** 2)).astype(np.float32)
        img = torch.from_numpy(blob)[None, None].repeat(4, 3, 1, 1)
        out = resolution_aug(img, 1.0, torch.Generator().manual_seed(0))[:, 0].numpy()
        self.assertGreater(np.abs(out - img[:, 0].numpy()).max(), 1e-3)  # it did change the pixels
        for o in out:
            cx, cy = (o * (xs + .5)).sum() / o.sum(), (o * (ys + .5)).sum() / o.sum()
            self.assertAlmostEqual(cx, 101.3, delta=0.05)
            self.assertAlmostEqual(cy, 140.7, delta=0.05)
        same = resolution_aug(img, 0.0, torch.Generator().manual_seed(0))
        self.assertTrue(torch.equal(same, img))


class IndexCache(unittest.TestCase):
    def test_two_datasets_in_one_cache_dir_get_their_own_index(self):
        """P2d regression: the cache was keyed by the output dir, so a second
        dataset trained under the same parent reused the first one's offsets."""
        import tempfile
        from pathlib import Path
        import io
        import tarfile
        from train import cached_index

        def writeTar_py(path, members):
            with tarfile.open(path, 'w') as t:
                for name, data in members.items():
                    info = tarfile.TarInfo(name)
                    info.size = len(data)
                    t.addfile(info, io.BytesIO(data))
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            a, b = d / 'a.tar', d / 'b.tar'
            writeTar_py(a, {'00000001.jpg': b'x' * 10, '00000001.lbl': b'y' * 3})
            writeTar_py(b, {'00000005.jpg': b'x' * 700, '00000005.lbl': b'y' * 9})
            ia = cached_index([a], d, 'train')
            ib = cached_index([b], d, 'train')
            self.assertEqual(list(ia['key']), [1])
            self.assertEqual(list(ib['key']), [5])
            self.assertEqual(int(ib['js'][0]), 700)
            self.assertEqual(len(list(d.glob('index-train-*.npy'))), 2)
            # a second call for the same dataset reuses its cache file
            self.assertEqual(list(cached_index([a], d, 'train')['key']), [1])
            self.assertEqual(len(list(d.glob('index-train-*.npy'))), 2)


class PairData(unittest.TestCase):
    """P2e: pair index over keys 2*seed + member, and one jitter draw per pair."""

    def test_pair_index_literal(self):
        from data import pair_index
        # seeds 3 (keys 6, 7) and 5 (10, 11) complete; seed 4 has only its smiling member (9); seed 6 only neutral (12)
        idx = np.array([(0, 0, 0, 0, 0, k) for k in (11, 6, 9, 7, 12, 10)],
                       dtype=[('shard', 'i4'), ('jo', 'i8'), ('js', 'i8'), ('lo', 'i8'), ('ls', 'i8'), ('key', 'i8')])
        np.testing.assert_array_equal(pair_index(idx), [[1, 3], [5, 0]])
        self.assertEqual(pair_index(idx[[2, 4]]).shape, (0, 2))

    def test_collate_pairs_interleaves_members(self):
        import torch
        from data import collate_pairs
        item = lambda k: (torch.zeros(3, 2, 2, dtype=torch.uint8), np.zeros((2, 3), np.float32), np.full((1, 2), k, np.float32),
                          np.zeros(1, np.uint8), k, np.eye(3, dtype=np.float32))
        out = collate_pairs([[item(10), item(11)], [item(20), item(21)], [item(30), item(31)]])
        self.assertEqual(out[4].tolist(), [10, 11, 20, 21, 30, 31])
        self.assertEqual(out[2][:, 0, 0].tolist(), [10, 11, 20, 21, 30, 31])

    def _fake(self, shifts):
        import torch
        from torchvision.io import encode_jpeg
        n, mir = V['named'], V['mirror']
        jpg = encode_jpeg(torch.zeros(3, 64, 64, dtype=torch.uint8)).numpy().tobytes()

        class Fake:
            def __len__(self):
                return len(shifts)

            def raw(self, i):
                p = np.full((K, 2), 300.0)
                p[n['nasion']], p[n['noseBase']] = (250, 240), (250, 280)
                p[n['eyeOuter']], p[mir[n['eyeOuter']]] = (300, 230), (200, 230)
                p = p + shifts[i]
                return jpg, lbl_bytes(p[:, 0], p[:, 1], [2] * K, 512, 512), i
        return Fake()

    def test_members_share_one_jitter_draw(self):
        from data import LandmarkDataset, PairDataset
        # pair j = rows (2j, 2j+1); the smiling member's labels sit 4 px right, 2 px up (same face otherwise)
        shifts = [np.array([0.0, 0.0]) if i % 2 == 0 else np.array([4.0, -2.0]) for i in range(16)]
        base = LandmarkDataset(self._fake(shifts), V['mirror'], 256, train=True, seed=3, framing='nose', named=V['named'])
        pds = PairDataset(base, [[2 * j, 2 * j + 1] for j in range(8)])
        linear, flips = [], set()
        for j in range(8):
            a, b = pds[j]
            Ma, Mb = a[5].astype(np.float64), b[5].astype(np.float64)
            # same scale, rotation and flip; the translation differs by exactly the label shift
            np.testing.assert_allclose(Ma[:2, :2], Mb[:2, :2], atol=1e-6)
            np.testing.assert_allclose(Mb[:2, :2] @ [4.0, -2.0] + Mb[:2, 2], Ma[:2, 2], atol=1e-3)
            linear.append(Ma[:2, :2])
            flips.add(bool(np.linalg.det(Ma[:2, :2]) < 0))
        # the draw is a real jitter: it varies between pairs (scale/rotation and flip)
        self.assertGreater(np.ptp([m[0, 0] for m in linear]), 0.05)
        self.assertEqual(flips, {True, False})


class PairConsistency(unittest.TestCase):
    """P2e pair_consistency: residuals compared in source px per outer-canthus distance."""

    def setUp(self):
        from train import consistency_points
        self.pts, self.ex = consistency_points(V, 'nose')

    def case(self, ra, rb, Mb=np.eye(3), eo_b=100.0, vis_b=None):
        """One pair. Source truth: outer canthi 100 px apart (member b: eo_b), consistency points
        elsewhere; member a's crop = source (identity M), member b's crop = Mb. ra, rb: source-px
        residual per consistency point ([9, 2])."""
        import torch
        from train import pair_consistency
        src = np.zeros((2, K, 2))
        for m, eo in ((0, 100.0), (1, eo_b)):
            src[m, self.ex[0]], src[m, self.ex[1]] = (eo, 0), (0, 0)
            src[m, self.pts] = np.arange(9)[:, None] * [3.0, 5.0] + 20
        pred = src.copy()
        pred[0, self.pts] += ra
        pred[1, self.pts] += rb
        M = np.stack([np.eye(3), Mb])
        tf = lambda m, p: p @ M[m][:2, :2].T + M[m][:2, 2]
        xy = np.stack([tf(m, src[m]) for m in (0, 1)])
        pxy = np.stack([tf(m, pred[m]) for m in (0, 1)])
        vis = np.full((2, K), 2)
        if vis_b is not None:
            vis[1, self.pts] = vis_b
        t = lambda x: torch.tensor(np.asarray(x), dtype=torch.float32)
        return float(pair_consistency(t(pxy), t(xy), torch.tensor(vis), t(M), self.pts, self.ex, 256))

    def test_equal_residuals_give_zero_even_when_large(self):
        r = np.tile([[7.0, -5.0]], (9, 1))
        self.assertAlmostEqual(self.case(r, r), 0.0, places=5)

    def test_literal_value(self):
        # one point differs by 1 source px (eo 100): d = 256/1.45/100 nominal crop px; mean over 9 points
        ra = np.zeros((9, 2))
        ra[0] = (1.0, 0.0)
        expect = (np.hypot(256 / 1.45 / 100, 0.05) - 0.05) / 9
        self.assertAlmostEqual(self.case(ra, np.zeros((9, 2))), expect, places=5)

    def test_points_hidden_in_either_member_are_excluded(self):
        ra = np.zeros((9, 2))
        ra[0], ra[1] = (1.0, 0.0), (50.0, 50.0)
        vis_b = [2] * 9
        vis_b[1] = 0  # the 50 px point is hidden in the smiling member: it must not count
        expect = (np.hypot(256 / 1.45 / 100, 0.05) - 0.05) / 8
        self.assertAlmostEqual(self.case(ra, np.zeros((9, 2)), vis_b=vis_b), expect, places=5)

    def test_compared_in_source_px_through_each_crop_matrix(self):
        # member b's crop is rotated 90 degrees, scaled 2x, flipped and shifted; the same SOURCE residual
        # must give zero although its crop-px residual differs
        a = np.deg2rad(90)
        Mb = np.array([[2 * np.cos(a), 2 * np.sin(a), 40], [-2 * np.sin(a), 2 * np.cos(a), -10], [0, 0, 1]])
        Mb = np.array([[-1.0, 0, 256], [0, 1, 0], [0, 0, 1]]) @ Mb
        r = np.tile([[1.5, 0.5]], (9, 1))
        self.assertAlmostEqual(self.case(r, r, Mb=Mb), 0.0, places=4)
        # and a 1 px source difference still reads 1 px x 256/1.45/100 through that crop
        rb = r.copy()
        rb[2] += (0.0, 1.0)
        self.assertAlmostEqual(self.case(r, rb, Mb=Mb), (np.hypot(256 / 1.45 / 100, 0.05) - 0.05) / 9, places=4)

    def test_normalised_by_each_members_outer_canthus(self):
        # member b's face is twice as large in source px (eo 200): a residual twice as large is the same error
        r = np.tile([[1.0, -1.0]], (9, 1))
        self.assertAlmostEqual(self.case(r, 2 * r, eo_b=200.0), 0.0, places=5)

    def test_points_literal(self):
        from train import consistency_points
        n, mir = V['named'], V['mirror']
        P = measure_points(V)
        self.assertEqual(sorted(self.pts), sorted([n['nasion'], n['tip'], n['noseBase'], n['wing'], int(mir[n['wing']]),
                                                   *P['ac'], n['eyeInner'], int(mir[n['eyeInner']])]))
        self.assertEqual(len(set(self.pts)), 9)
        self.assertEqual(consistency_points(V, 'chin')[0], [n['chin']])
        with self.assertRaisesRegex(ValueError, 'consistency needs a crop framing'):
            consistency_points(V, 'full')


class PairScores(unittest.TestCase):
    def test_pair_measure_scores_literal(self):
        from pair_eval import pair_measure_scores, owned_points
        owned = owned_points(V, 'nose')
        truth = np.stack([face(), face()])
        pred = truth.copy()
        pred[1, P['tip']] += (0, 1.2)       # smiling member: tip 1.2 lower -> length 31.2
        pred[1, P['chin']] += (0, 40.0)     # not owned by the nose stage: must be ignored
        s = pair_measure_scores(truth, pred, owned, P)
        # M2 = 31.2/120 - 30/120 = 0.01; M3 = 4.8/31.2 - 6/30; M1, M4 unchanged
        self.assertAlmostEqual(s['M2']['median_abs_diff'], 0.01)
        self.assertAlmostEqual(s['M2']['ratio_to_step'], 0.01 / 0.0084)
        self.assertAlmostEqual(s['M3']['median_abs_diff'], abs(4.8 / 31.2 - 0.2))
        self.assertAlmostEqual(s['M3']['ratio_to_step'], abs(4.8 / 31.2 - 0.2) / 0.0542)
        self.assertAlmostEqual(s['M1']['median_abs_diff'], 0.0)
        self.assertAlmostEqual(s['M4']['median_abs_diff'], 0.0)
        self.assertAlmostEqual(s['max_ratio'], 0.01 / 0.0084)
        self.assertEqual(s['pairs'], 1)

    def test_same_error_in_both_members_scores_zero(self):
        from pair_eval import pair_measure_scores, owned_points
        truth = np.stack([face(), face(0, 1, (10, 5))])  # the smiling member sits 10 px right, 5 px down
        pred = truth.copy()
        pred[:, P['tip']] += (0, 1.2)  # biased, but equally in both members
        self.assertGreater(abs(nose_measures(pred[0], P) - nose_measures(truth[0], P)).max(), 0.01)
        s = pair_measure_scores(truth, pred, owned_points(V, 'nose'), P)
        self.assertAlmostEqual(s['max_ratio'], 0.0)

    def test_choose_rule_literal(self):
        from pair_eval import choose
        arms = [{'lambda': 0.0, 'max_ratio': .30, 'heldout_median_px': .500},
                {'lambda': 0.01, 'max_ratio': .25, 'heldout_median_px': .520},
                {'lambda': 0.03, 'max_ratio': .20, 'heldout_median_px': .530},  # best score but > 5% worse
                {'lambda': 0.1, 'max_ratio': .25, 'heldout_median_px': .510}]   # ties 0.01 -> smaller lambda wins
        r = choose(arms)
        self.assertEqual(r['lambda'], 0.01)
        self.assertAlmostEqual(r['cap_px'], 0.525)
        self.assertEqual(choose([{**arms[0], 'max_ratio': .1}, arms[1]])['lambda'], 0.0)
        with self.assertRaisesRegex(ValueError, 'need exactly one lambda = 0 arm'):
            choose(arms[1:])


class PairExpression(unittest.TestCase):
    """sample.js pairExpression (run in Node): member 0 = gaze only; member 1 = gaze + smile x c, c in
    [0.5, 1.1] from the seed, each value capped at 1; the seed's own preset is dropped."""

    def run_js(self, calls):
        import subprocess
        from pathlib import Path
        js = (f"import('{(Path(__file__).resolve().parent.parent / 'sample.js').as_uri()}').then(m=>"
              f"console.log(JSON.stringify({calls}.map(([s,mem,e,sm])=>m.pairExpression(s,mem,e,sm)))))")
        return json.loads(subprocess.run(['node', '-e', js], capture_output=True, text=True, check=True).stdout)

    def test_members(self):
        sm = {'smile': .76, 'upperLip': .19, 'jawOpen': .11}
        base = {'browRaise': .5, 'lookX': .1, 'lookY': -.2}
        calls = [[s, m, base, sm] for s in range(1, 201) for m in (0, 1)] + [[7, 1, {}, {'a': .95, 'b': .5}] for _ in range(1)]
        out = self.run_js(json.dumps(calls))
        cs = []
        for (s, m, _, _), e in zip(calls[:-1], out[:-1]):
            if m == 0:
                self.assertEqual(e, {'lookX': .1, 'lookY': -.2})
                continue
            self.assertEqual(set(e), {'smile', 'upperLip', 'jawOpen', 'lookX', 'lookY'})
            self.assertEqual((e['lookX'], e['lookY']), (.1, -.2))
            c = e['smile'] / .76
            self.assertAlmostEqual(e['upperLip'], round(.19 * c, 3), delta=1.5e-3)
            self.assertAlmostEqual(e['jawOpen'], round(.11 * c, 3), delta=1.5e-3)
            cs.append(c)
        self.assertGreaterEqual(min(cs), 0.5 - 2e-3)
        self.assertLessEqual(max(cs), 1.1 + 2e-3)
        self.assertLess(min(cs), 0.6)
        self.assertGreater(max(cs), 1.0)
        self.assertGreater(len(set(round(c, 3) for c in cs)), 150)  # drawn per seed
        # deterministic per seed
        again = self.run_js(json.dumps(calls[:6]))
        self.assertEqual(again, out[:6])
        # capping: a = .95 x c is capped at 1 whenever c > 1/.95
        e = out[-1]
        c7 = e['b'] / .5
        self.assertEqual(e['a'], min(1.0, round(.95 * c7, 3)))
        self.assertEqual(self.run_js(json.dumps([[s, 1, {}, {'a': .95}] for s in range(1, 60)])).count({'a': 1}) > 0, True)


class SoftArgmax(unittest.TestCase):
    def test_peak_lands_on_cell_centre(self):
        import torch
        from model import soft_argmax
        logits = torch.full((1, 2, 8, 8), -1e4)
        logits[0, 0, 7, 5] = 0  # row 7, column 5
        logits[0, 1, 0, 0] = 0
        xy, p = soft_argmax(logits, 4)
        np.testing.assert_allclose(xy[0].numpy(), [[22, 30], [2, 2]], atol=1e-4)
        np.testing.assert_allclose(p.sum((-1, -2)).numpy(), [[1, 1]], atol=1e-6)

    def test_two_equal_peaks_give_midpoint_and_uniform_gives_centre(self):
        import torch
        from model import soft_argmax
        logits = torch.full((1, 2, 8, 8), -1e4)
        logits[0, 0, 2, 1] = 0
        logits[0, 0, 6, 5] = 0
        logits[0, 1] = 0
        xy, _ = soft_argmax(logits, 4)
        # cells (col 1,row 2)->(6,10) and (col 5,row 6)->(22,26): midpoint (14,18); uniform -> (16,16)
        np.testing.assert_allclose(xy[0].numpy(), [[14, 18], [16, 16]], atol=1e-4)


if __name__ == '__main__':
    unittest.main()
