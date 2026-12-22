"""Compare warm solver loops on a synthetic moving sheet, without a renderer."""
import math
import os
import sys
from pathlib import Path
from time import perf_counter

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts' / 'cloth-bake'))
from garment import HZ, prepare


def sheet(nx, ny):
    u, v = np.meshgrid(np.linspace(-.30, .30, nx), np.linspace(0, .44, ny))
    x = np.stack((u, .32-v, .002*np.cos(u*20)*np.sin(v*4)), axis=2).reshape(-1, 3).astype(np.float32)
    faces = []
    for row in range(ny-1):
        for col in range(nx-1):
            a = row*nx + col
            b, c, d = a+1, a+nx, a+nx+1
            faces.extend([(a, c, b), (b, c, d)] if (row+col)%2 else [(a, c, d), (a, d, b)])
    mask = np.zeros(len(x), bool)
    mask[[0, nx-1]] = True
    body = np.array([[-1, -1, -2], [1, -1, -2], [0, 1, -2], [0, 0, -1]], np.float32)
    triangles = np.array([[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]], np.int32)
    fabric = np.tile(np.array([225, 1, 1, 3], np.float32), (len(x), 1))
    return x, np.array(faces, np.int32), mask, np.stack([body, body]), triangles, fabric, None, None


def smooth(t):
    return .5 - .5*math.cos(math.pi*min(1, max(0, t)))


def measure(scene, graph, steps):
    os.environ['HUMANOIT_CUDA_GRAPH'] = '1' if graph else '0'
    advance, device = prepare('cuda', *scene)
    if ('CUDA graph network' in device) != graph:
        raise RuntimeError('Unexpected solver: ' + device)
    x, _, mask, bodies = scene[:4]
    pins = x[mask].copy()
    start = perf_counter()
    for i in range(1, steps+1):
        t = i/HZ
        amount = smooth((t-.32)/.83) - smooth((t-1.8)/.67)
        target = pins.copy()
        target[1] += [-.24*amount, .035*amount, .10*amount]
        x = advance(x, bodies[0], bodies[1], target)
        if not np.isfinite(x).all() or not np.array_equal(x[mask], target):
            raise RuntimeError('Invalid pose')
    return device, perf_counter()-start


if __name__ == '__main__':
    for size in [(31, 23), (61, 45)]:
        scene = sheet(*size)
        for graph in (False, True):
            measure(scene, graph, 10)
            device, seconds = measure(scene, graph, 1080)
            print(f'{len(scene[0])} vertices, {device}: {seconds:.3f} s for {1080/HZ} s', flush=True)
