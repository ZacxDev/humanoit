"""P1 tar shards -> training batches for the dense-landmark network.

Shard format (scripts/synth/shards.js): <key>.jpg, <key>.lbl, <key>.json.
.lbl: 'HNL1', uint32 n, uint32 width, uint32 height, float32 x[n], float32 y[n],
uint8 vis[n] (0 hidden or outside, 1 contour, 2 visible). Pixel coordinates
have their origin at the top-left CORNER of the top-left pixel, y down.

Geometry is one 3x3 matrix per sample mapping input corner coordinates to
output corner coordinates. Labels are multiplied by it; the image is resampled
with grid_sample(align_corners=False), whose normalised coordinates are corner
based too, so image and labels move together exactly. A horizontal flip is
part of the matrix and also permutes the labels through the vertices.json
mirror table (vertex i of the flipped image is where vertex mirror[i] was).
"""
import json
import os
import struct
import tarfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
VERTICES = HERE.parent / 'vertices.json'


def load_vertices(path=VERTICES):
    v = json.loads(Path(path).read_text())
    ids = v['ids']
    return {
        'ids': np.array(ids),
        'region': np.array(v['region']),
        'mirror': np.array(v['mirror'], dtype=np.int64),
        'named': {k: ids.index(x) for k, x in v['named'].items()},
    }


def decode_labels(b):
    """bytes -> (x float32[n], y float32[n], vis uint8[n], width, height)."""
    if b[:4] != b'HNL1':
        raise ValueError('Not a label record')
    n, w, h = struct.unpack('<3I', b[4:16])
    if len(b) != 16 + 9 * n:
        raise ValueError(f'Label record length {len(b)} != {16 + 9 * n}')
    x = np.frombuffer(b, '<f4', n, 16).astype(np.float32)
    y = np.frombuffer(b, '<f4', n, 16 + 4 * n).astype(np.float32)
    vis = np.frombuffer(b, np.uint8, n, 16 + 8 * n).copy()
    return x, y, vis, w, h


def index_shards(paths):
    """Tar shards -> structured array of samples (shard, jpg offset/size, lbl offset/size, key)."""
    rows = []
    for si, p in enumerate(paths):
        by = {}
        with tarfile.open(p) as t:
            for m in t.getmembers():
                key, ext = m.name.rsplit('.', 1)
                by.setdefault(key, {})[ext] = (m.offset_data, m.size)
        for key in sorted(by):
            d = by[key]
            if 'jpg' in d and 'lbl' in d:
                rows.append((si, *d['jpg'], *d['lbl'], int(key)))
    return np.array(rows, dtype=[('shard', 'i4'), ('jo', 'i8'), ('js', 'i8'), ('lo', 'i8'), ('ls', 'i8'), ('key', 'i8')])


class ShardSamples:
    """Random access to samples by index (os.pread; safe in DataLoader workers)."""

    def __init__(self, paths, index=None):
        self.paths = [str(p) for p in paths]
        self.index = index_shards(self.paths) if index is None else index
        self._fds = {}

    def __len__(self):
        return len(self.index)

    def _read(self, shard, off, size):
        fd = self._fds.get(shard)
        if fd is None:
            fd = self._fds[shard] = os.open(self.paths[shard], os.O_RDONLY)
        return os.pread(fd, size, off)

    def raw(self, i):
        r = self.index[i]
        jpg = self._read(int(r['shard']), int(r['jo']), int(r['js']))
        lbl = self._read(int(r['shard']), int(r['lo']), int(r['ls']))
        return jpg, lbl, int(r['key'])

    def __getstate__(self):
        s = dict(self.__dict__)
        s['_fds'] = {}
        return s


# ---- geometry ----

def sample_matrix(w, h, size, scale=1.0, rot_deg=0.0, tx=0.0, ty=0.0, flip=False):
    """Input corner coords (w x h image) -> output corner coords (size x size).

    The input centre maps to the output centre, scaled by size/max(w, h)*scale,
    rotated by rot_deg (counter-clockwise on screen), shifted by (tx, ty)
    output fractions; then optionally mirrored about the output's vertical
    centre line.
    """
    k = size / max(w, h) * scale
    a = np.deg2rad(rot_deg)
    c, s = np.cos(a), np.sin(a)
    # y is down, so a counter-clockwise screen rotation is [[c, s], [-s, c]].
    A = k * np.array([[c, s], [-s, c]])
    t = np.array([size / 2 + tx * size, size / 2 + ty * size]) - A @ np.array([w / 2, h / 2])
    M = np.eye(3)
    M[:2, :2] = A
    M[:2, 2] = t
    if flip:
        M = np.array([[-1.0, 0, size], [0, 1, 0], [0, 0, 1]]) @ M
    return M


def crop_matrix(cx, cy, side, size):
    """Square source crop centred on (cx, cy) with the given side -> size x size."""
    k = size / side
    return np.array([[k, 0, size / 2 - k * cx], [0, k, size / 2 - k * cy], [0, 0, 1.0]])


def transform_labels(x, y, vis, M, size, flip=False, mirror=None):
    """Apply M to the labels; with flip, permute through the mirror table.
    Points that land outside the output become hidden (vis 0)."""
    p = M @ np.stack([x, y, np.ones_like(x)]).astype(np.float64)
    nx, ny, nv = p[0].astype(np.float32), p[1].astype(np.float32), vis.copy()
    if flip:
        if mirror is None:
            raise ValueError('flip needs the mirror table')
        nx, ny, nv = nx[mirror], ny[mirror], nv[mirror]
    out = (nx < 0) | (ny < 0) | (nx >= size) | (ny >= size)
    nv = np.where(out, 0, nv).astype(np.uint8)
    return nx, ny, nv


def grid_theta(M, w, h, size):
    """theta for F.affine_grid(align_corners=False): output normalised -> input normalised."""
    Minv = np.linalg.inv(M)
    n_in = np.array([[2.0 / w, 0, -1], [0, 2.0 / h, -1], [0, 0, 1]])
    out_from_norm = np.array([[size / 2, 0, size / 2], [0, size / 2, size / 2], [0, 0, 1]])
    return (n_in @ Minv @ out_from_norm)[:2].astype(np.float32)


def random_params(rng, train=True, roll=12.0, closeup=0.0):
    """Whole-frame (stage 1) jitter. P2 run1: roll 12, closeup 0. With closeup
    > 0 that share of samples is zoomed x[1.2, 1.9] (face box filling up to
    ~1.6 of the crop; labels that leave the crop become hidden)."""
    if not train:
        return dict(scale=1.0, rot_deg=0.0, tx=0.0, ty=0.0, flip=False)
    lo, hi = (1.2, 1.9) if closeup and rng.random() < closeup else (0.85, 1.2)
    return dict(scale=float(np.exp(rng.uniform(np.log(lo), np.log(hi)))), rot_deg=float(rng.uniform(-roll, roll)),
                tx=float(rng.uniform(-0.06, 0.06)), ty=float(rng.uniform(-0.06, 0.06)), flip=bool(rng.random() < 0.5))


# ---- stage 2: nose framing ----
NOSE_SIDE = 1.45  # crop side / outer-canthus distance (~1/3 of the stage-1 side)


def nose_frame(xy, named, mirror, centre='nose'):
    """Crop framing from 607 points (source corner coords): centre = midpoint
    of nasion and subnasale (centre='nose', stage 2) or the chin vertex
    (centre='chin', stage 3, P2d), side = NOSE_SIDE x outer-canthus distance,
    angle (radians) of the outer-canthus line, so the crop is de-rolled."""
    xy = np.asarray(xy, np.float64)
    if centre == 'chin':
        c = xy[named['chin']]
    elif centre == 'nose':
        c = (xy[named['nasion']] + xy[named['noseBase']]) / 2
    else:
        raise ValueError('centre must be nose or chin')
    v = xy[named['eyeOuter']] - xy[mirror[named['eyeOuter']]]
    return float(c[0]), float(c[1]), float(NOSE_SIDE * np.hypot(*v)), float(np.arctan2(v[1], v[0]))


def frame_matrix(cx, cy, side, angle, size):
    """Source crop centred on (cx, cy), `side` wide, rotated by -angle (so a
    line at `angle` becomes horizontal) -> size x size."""
    k = size / side
    c, s = np.cos(angle), np.sin(angle)
    A = k * np.array([[c, s], [-s, c]])
    M = np.eye(3)
    M[:2, :2] = A
    M[:2, 2] = np.array([size / 2, size / 2]) - A @ np.array([cx, cy])
    return M


def nose_params(rng, train=True):
    if not train:
        return dict(dx=0.0, dy=0.0, scale=1.0, rot=0.0, flip=False)
    return dict(dx=float(rng.uniform(-.1, .1)), dy=float(rng.uniform(-.1, .1)),
                scale=float(np.exp(rng.uniform(np.log(.85), np.log(1.18)))), rot=float(np.deg2rad(rng.uniform(-10, 10))),
                flip=bool(rng.random() < 0.5))


def nose_matrix(xy, named, mirror, size, dx=0.0, dy=0.0, scale=1.0, rot=0.0, flip=False, centre='nose'):
    """Stage-2/3 matrix from points, with jitter: centre shift (dx, dy) in sides
    along the de-rolled axes, side x scale, extra rotation rot (radians)."""
    cx, cy, side, angle = nose_frame(xy, named, mirror, centre)
    c, s = np.cos(angle), np.sin(angle)
    cx, cy = cx + side * (dx * c - dy * s), cy + side * (dx * s + dy * c)
    M = frame_matrix(cx, cy, side * scale, angle + rot, size)
    if flip:
        M = np.array([[-1.0, 0, size], [0, 1, 0], [0, 0, 1]]) @ M
    return M


class LandmarkDataset:
    """Yields (image uint8 [3,H,W], theta[2,3], xy, vis, key, M). The JPEG is
    decoded here (CPU); resampling happens batched on the GPU (warp_batch).
    framing 'full' = the whole render (stage 1); 'nose' / 'chin' = the stage-2 /
    stage-3 crop framed from the ground-truth points (jittered when training)."""

    def __init__(self, samples, mirror, size=256, train=True, seed=0, framing='full', roll=12.0, closeup=0.0, named=None):
        self.samples, self.mirror, self.size, self.train, self.seed = samples, mirror, size, train, seed
        self.framing, self.roll, self.closeup = framing, roll, closeup
        self.named = named if named is not None else load_vertices()['named']
        self.epoch = 0

    def __len__(self):
        return len(self.samples)

    def draw(self, rng):
        """Jitter parameters for one sample (or one P2e pair: both members share them)."""
        if self.framing in ('nose', 'chin'):
            return nose_params(rng, self.train)
        return random_params(rng, self.train, self.roll, self.closeup)

    def __getitem__(self, i):
        return self.load(i, self.draw(np.random.default_rng([self.seed, self.epoch, i])))

    def load(self, i, p):
        jpg, lbl, key = self.samples.raw(i)
        x, y, vis, w, h = decode_labels(lbl)
        if self.framing in ('nose', 'chin'):
            M = nose_matrix(np.stack([x, y], -1), self.named, self.mirror, self.size, centre=self.framing, **p)
        else:
            M = sample_matrix(w, h, self.size, **p)
        nx, ny, nv = transform_labels(x, y, vis, M, self.size, p['flip'], self.mirror)
        from torchvision.io import decode_jpeg, ImageReadMode
        import torch
        img = decode_jpeg(torch.frombuffer(bytearray(jpg), dtype=torch.uint8), mode=ImageReadMode.RGB)
        return (img, grid_theta(M, w, h, self.size),
                np.stack([nx, ny], -1), nv, key, M.astype(np.float32))


# ---- P2e: expression pairs ----

def pair_index(index):
    """Shard index of a --pair-expression render (key = 2*seed + member, member 0
    neutral, 1 smiling) -> int64 [P, 2] row numbers (neutral, smiling), sorted by
    seed; seeds missing either member are dropped."""
    pos = {int(k): i for i, k in enumerate(index['key'])}
    seeds = sorted({k // 2 for k in pos})
    rows = [(pos[2 * s], pos[2 * s + 1]) for s in seeds if 2 * s in pos and 2 * s + 1 in pos]
    return np.array(rows, dtype=np.int64).reshape(-1, 2)


class PairDataset:
    """Item j = the two members of pair j as LandmarkDataset items, framed with
    ONE jitter draw (centre shift, scale, rotation, flip), each on its own labels."""

    def __init__(self, base, pairs):
        self.base, self.pairs = base, np.asarray(pairs)

    def __len__(self):
        return len(self.pairs)

    def __getitem__(self, j):
        p = self.base.draw(np.random.default_rng([self.base.seed, self.base.epoch, 7_000_003, j]))
        return [self.base.load(int(i), p) for i in self.pairs[j]]


def collate_pairs(batch):
    """Pairs -> one batch with members interleaved: rows 2q (neutral) and 2q + 1 (smiling) are pair q."""
    return collate([m for pair in batch for m in pair])


def collate(batch):
    import torch
    jpgs = torch.stack([b[0] for b in batch])
    theta = torch.from_numpy(np.stack([b[1] for b in batch]))
    xy = torch.from_numpy(np.stack([b[2] for b in batch]))
    vis = torch.from_numpy(np.stack([b[3] for b in batch])).long()
    key = torch.tensor([b[4] for b in batch])
    M = torch.from_numpy(np.stack([b[5] for b in batch]))
    return jpgs, theta, xy, vis, key, M


def warp_batch(images, theta, size):
    """images: float [B,3,H,W] (any H, W); theta [B,2,3] -> [B,3,size,size]."""
    import torch.nn.functional as F
    grid = F.affine_grid(theta, (images.shape[0], images.shape[1], size, size), align_corners=False)
    return F.grid_sample(images, grid, mode='bilinear', padding_mode='zeros', align_corners=False)


def photometric(img, gen):
    """GPU colour augmentation on [B,3,S,S] in [0,1]: brightness, contrast,
    per-channel gain, saturation, gamma, occasional greyscale and noise.
    None of it moves a pixel."""
    import torch
    B = img.shape[0]
    dev = img.device
    u = lambda lo, hi, *s: lo + (hi - lo) * torch.rand(B, *s, device=dev, generator=gen)
    img = img * u(0.75, 1.25, 1, 1, 1)
    mean = img.mean(dim=(1, 2, 3), keepdim=True)
    img = (img - mean) * u(0.75, 1.3, 1, 1, 1) + mean
    img = img * u(0.92, 1.08, 3, 1, 1)
    grey = img.mean(1, keepdim=True)
    sat = u(0.6, 1.3, 1, 1, 1) * (torch.rand(B, 1, 1, 1, device=dev, generator=gen) > 0.08)
    img = grey + (img - grey) * sat
    img = img.clamp(0, 1) ** u(0.8, 1.25, 1, 1, 1)
    noise = torch.randn(img.shape, device=dev, generator=gen) * u(0, 0.03, 1, 1, 1)
    return (img + noise).clamp(0, 1)
