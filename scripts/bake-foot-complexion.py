"""Convert the owner's locally installed Footsie study to a linear UV field.

Run in the study's Pillow / NumPy / OpenCV environment with the trusted
study directory and a private output directory outside this checkout.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

import cv2
import numpy as np
from PIL import Image


def coordinates(root):
    # Read the cage's own split UVs, including seam duplicates. Deforming
    # vertex positions must never affect this material-space conversion.
    source = """
      import {createEvaluator} from './src/evaluator.js'
      const e=await createEvaluator({internal:false,fabric:false,take:'take01'})
      try{
        const meshes=['left','right'].map(side=>{
          const {attributes:{uv,photo},index}=e.raw.act.rig[side].skin.geometry
          return {uv:[...uv.array],projection:[...photo.array],index:[...index.array]}
        })
        process.stdout.write(JSON.stringify(meshes))
      }finally{e.dispose()}
    """
    return json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', source], cwd=root))


def raster(meshes, size):
    chart = np.zeros((size, size, 4), np.float32)
    coverage = np.zeros((size, size), np.uint8)
    for mesh in meshes:
        uv = np.array(mesh['uv']).reshape(-1, 2)
        uv[:, 0] = 2 * uv[:, 0] - 1
        # Allocate three quarters of the atlas to the paired plantar and
        # dorsal islands. The ankle and shin retain the lower strip.
        toes = uv[:, 1] < 1/3
        uv[toes, 0] = .5 + 3 * (uv[toes, 0] - .5)
        uv[toes, 1] *= 2.5
        uv[~toes, 1] = .75 + .75 * (uv[~toes, 1] - 1/3)
        if np.any((uv < 0) | (uv > 1)):
            raise ValueError('Unsupported foot UV layout')
        uv *= size
        field = np.array(mesh['projection']).reshape(-1, 4)
        for ids in np.array(mesh['index']).reshape(-1, 3):
            a, b, c = uv[ids]
            low = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)), 0).astype(int)
            high = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)), size).astype(int)
            b -= a
            c -= a
            det = b[0] * c[1] - b[1] * c[0]
            if abs(det) < 1.e-8:
                continue
            y, x = np.mgrid[low[1]:high[1], low[0]:high[0]]
            u = x + .5 - a[0]
            v = y + .5 - a[1]
            t = (u*c[1] - v*c[0]) / det
            s = (v*b[0] - u*b[1]) / det
            hit = (t >= 0) & (s >= 0) & (t + s <= 1)
            weights = np.stack([1-t[hit]-s[hit], t[hit], s[hit]], axis=1)
            chart[y[hit], x[hit]] = weights @ field[ids]
            coverage[y[hit], x[hit]] = 1
    if not np.isfinite(chart).all() or coverage.sum() < size * size * .02:
        raise ValueError('Missing foot UV coverage')
    return chart, coverage


def bake(root, size=1024):
    folder = root / 'private/runtime'
    chroma = np.asarray(Image.open(folder/'chroma.png').convert('RGBA'), np.float32)
    relief = np.asarray(Image.open(folder/'height.png').convert('L'), np.float32)
    chart, mask = raster(coordinates(root), size)
    uv = np.ascontiguousarray(chart[:, :, :2])
    uv *= np.array([chroma.shape[1], chroma.shape[0]], np.float32)
    uv -= .5

    def sample(data):
        return cv2.remap(data, uv, None, cv2.INTER_LINEAR,
                         borderMode=cv2.BORDER_REPLICATE)

    # Premultiply before filtering. A masked glint or strap cannot bleed
    # into the pigment when a chart approaches the edge of the reference.
    chroma[:, :, :3] -= 128.
    chroma[:, :, :3] *= chroma[:, :, 3:] / 255.
    signal = sample(chroma[:, :, :3])
    visible = np.clip(chart[:, :, 2], 0., 1.)
    luma = signal @ np.array([.299, .587, .114], np.float32)
    keratin = np.clip(chart[:, :, 3:], 0., 1.)
    signal += .5 * keratin * (luma[:, :, None] - signal)
    field = np.dstack((signal, sample(relief - 128.))) * visible[:, :, None]
    # Dilate only into empty gutters. Never paint over a neighboring island.
    for _ in range(4):
        total = cv2.boxFilter(mask, cv2.CV_32F, (3, 3), normalize=False)
        margin = (total > 0) & (mask == 0)
        sums = cv2.boxFilter(field, -1, (3, 3), normalize=False)
        field[margin] = sums[margin] / total[margin, None]
        mask[margin] = 1
    return np.rint(np.clip(field + 128., 0., 255.)).astype('uint8')


if __name__ == '__main__':
    root = Path(sys.argv[1]).resolve()
    destination = Path(sys.argv[2]).resolve()
    if destination.is_relative_to(Path(__file__).resolve().parents[1]):
        raise ValueError('Choose a private folder outside the checkout')
    data = bake(root)
    destination.mkdir(exist_ok=True, parents=True, mode=0o700)
    with tempfile.TemporaryDirectory(dir=destination) as work:
        target = Path(work) / 'complexion.bin'
        target.touch(mode=0o600)
        target.write_bytes(data.tobytes())
        os.replace(target, destination/'complexion.bin')
