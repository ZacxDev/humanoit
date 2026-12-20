"""Optional CUDA checks. Use the same venv and PYTHONPATH as garment_portable_test."""
import base64
import json
import os
import sys
import unittest
from unittest.mock import patch

import numpy as np
import warp as wp

from garment_portable_test import command, fixture
from garment_portable import Sequence, Solver, portable

try:
    import torch
except ImportError:
    torch = None


def layers(gap):
    panel = np.array([[0, .1, 0], [.05, .1, 0], [0, .05, 0], [.05, .05, 0]], np.float32)
    return np.vstack([panel + np.array([0, 0, k*gap], np.float32) for k in range(3)])


def inputs(x):
    faces = np.vstack([np.array([[0, 2, 1], [1, 2, 3]], np.int32) + 4*k for k in range(3)])
    body = np.array([[-1, -1, -1], [1, -1, -1], [0, 1, -1], [0, 0, -.1]], np.float32)
    body_faces = np.array([[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]], np.int32)
    mask = np.arange(len(x)) % 4 < 2
    fabric = np.tile(np.array([250, 1, 1, 1], np.float32), (len(x), 1))
    return x, faces, mask, body[None], body_faces, fabric, None, None


@unittest.skipUnless(wp.get_cuda_devices(), 'Needs Warp CUDA')
class FallbackTests(unittest.TestCase):
    def test_missing_extension_keeps_cuda_physics(self):
        with patch.dict(os.environ, HUMANOIT_CUDA_GRAPH='1'), patch.dict(sys.modules, garment_cuda=None):
            args = inputs(layers(.003))
            step, device = portable('cuda', 5, *args)
            self.assertIn('CPU network', device)
            body = args[3][0]
            self.assertTrue(np.isfinite(step(args[0], body, body, args[0])).all())


@unittest.skipUnless(torch and torch.cuda.is_available() and wp.get_cuda_devices(), 'Needs CUDA PyTorch and Warp')
class CudaTests(unittest.TestCase):
    def test_replay_after_growth_and_shrink(self):
        from garment_cuda import CudaSolver
        from nedo_sim.core.network import History
        x, faces, mask, bodies, body_faces, fabric, _, _ = inputs(layers(.03))
        scene = Sequence(x, x, np.zeros_like(x), faces, np.zeros(len(faces), np.int32),
                         bodies, np.array([0.]), body_faces)
        with wp.ScopedDevice('cuda'):
            fast = CudaSolver(scene, mask, fabric, None, None)
            reference = Solver(scene, mask, fabric, None, None)
            initial_capacity = len(fast.vt.buffers[0])
            for gap in (.03, .003, .003, .03):
                old_graph = fast.recording
                capacity = len(fast.vt.buffers[0])
                points = layers(gap)
                pose = wp.array(points, dtype=wp.vec3)
                fast.detect(pose)
                reference.detect(pose)
                if gap == .003:
                    self.assertGreater(fast.vt.size, initial_capacity)
                    self.assertGreater(fast.ee.size, 0)
                    if capacity == initial_capacity:
                        self.assertIsNone(fast.recording)
                    else:
                        self.assertIs(fast.recording, old_graph)
                else:
                    self.assertEqual((fast.vt.size, fast.ee.size), (0, 0))
                inertia = points.copy()
                # Try to move the middle panel through its neighbor. Compare
                # a single update on identical history, not diverging trajectories.
                inertia[4:8, 2] += .004
                inertia[~mask, 2] += .0004
                net = fast.network
                reference.history = History(*(a.cpu().numpy() for a in
                                              (net.previous, net.delta, net.log_scale)))
                args = points, bodies[0], bodies[0], inertia, 1
                expected = reference.advance(*args)
                actual = fast.advance(*args)
                self.assertIsNotNone(fast.recording)
                if gap == .003:
                    self.assertLess(np.max(actual[4:8, 2]), points[8, 2])
                np.testing.assert_allclose(actual, expected, rtol=0, atol=1.e-6)
                np.testing.assert_allclose(fast.network.delta.cpu().numpy(),
                                           reference.history.last_update, rtol=0, atol=1.e-6)
                np.testing.assert_allclose(fast.network.log_scale.cpu().numpy(),
                                           reference.history.log_scale, rtol=0, atol=2.e-4)

    @patch.dict(os.environ, HUMANOIT_CUDA_GRAPH='1')
    def test_probe_still_and_dynamic(self):
        for count in (0, 1, 50):
            data = fixture(count) if count else None
            args = [] if data else ['--probe']
            result = command('--backend', 'cuda', *args, data=data)
            self.assertEqual(result.returncode, 0, result.stderr)
            reply = json.loads(result.stdout.splitlines()[-1])
            self.assertIn('CUDA graph network', reply.get('stats', reply)['device'], result.stderr)
            if data:
                points = np.frombuffer(base64.b64decode(reply['result']), '<f4').reshape(count, 4, 3)
                targets = np.frombuffer(base64.b64decode(data['targets']), '<f4').reshape(count, 2, 3)
                self.assertTrue(np.isfinite(points).all())
                np.testing.assert_allclose(points[:, :2], targets, atol=1.e-7)
                self.assertGreater(np.max(np.abs(points[:, 2:, 1] - .05)), 1.e-6)
                if count == 50:
                    self.assertEqual(reply['stats']['steps'], 1620)


if __name__ == '__main__':
    unittest.main()
