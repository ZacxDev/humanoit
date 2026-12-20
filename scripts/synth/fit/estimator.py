"""P3c: estimate a target's lighting and degradation from the target image only (p2-criteria.md "P3c plan" 1).

Analysis-by-synthesis. The candidate state (start nose, fitted camera) is rendered under a fixed bank of lightings;
the one whose skin colours (nose region excluded) are closest to the target's wins; then a degradation grid is scored
on image statistics at the same skin points. Everything is compared on the stage-1 network input (the 256 px face
crop), the target's framed by its own network points, the candidate's by its exact labels.
"""
import numpy as np

SKIN = ('cheek_L', 'cheek_R', 'cheekbone_L', 'cheekbone_R', 'forhead_L', 'forhead_R', 'chin', 'jaw', 'jaw_L', 'jaw_R')
MOODS = ('nocturne', 'daylight', 'sand', 'graphite', 'softbox')
BANK_SEED, BANK_SIZE, BANK_FIRST = 16, 48, 3_950_001
BLURS, JPEGS, SHOTS = (0.0, 0.5, 1.0), (55, 75, 92), (3e-4, 2e-3)
MID = {'blur': 0.5, 'jpeg': 75, 'shot': 1e-3}
EST_NOISE = 11  # sensor-noise seed of estimator and Jc candidate renders


def bank(n=BANK_SIZE, seed=BANK_SEED):
    """The fixed lighting bank: P1 realism seeds (train split) with a P1-like look light mood / angle / elevation."""
    rng = np.random.default_rng(seed)
    return [{'realismSeed': BANK_FIRST + i, 'look': {'light': MOODS[int(rng.integers(len(MOODS)))],
                                                     'lightAngle': round(float(rng.uniform(-70, 70)), 1),
                                                     'keyElevation': round(float(rng.uniform(-5, 60)), 1)}}
            for i in range(n)]


def degradation(blur, jpeg, shot):
    """page.js realism override for one degradation setting (vignette off, other noise terms at P1 mid values)."""
    return {'camera': {'blur': float(blur), 'jpeg': int(jpeg), 'vignette': 0.0, 'saturation': 1.0,
                       'noise': {'shot': float(shot), 'read': 0.002, 'luma': 0.55}}}


def grid():
    return [(b, j, s) for b in BLURS for j in JPEGS for s in SHOTS]


def skin_mask(regions, vis=None):
    """Skin labels outside the nose; with vis ([K] classes), only visible (2) ones."""
    m = np.isin(np.asarray(regions), SKIN)
    return m if vis is None else m & (np.asarray(vis) == 2)


def srgb_to_lab(rgb):
    """rgb [..., 3] in 0..1 (sRGB) -> CIE Lab (D65)."""
    c = np.asarray(rgb, float)
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    M = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
    xyz = lin @ M.T / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > (6 / 29) ** 3, np.cbrt(xyz), xyz / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], -1)


def sample_colors(crop, pts, r=1):
    """crop [3, S, S] float 0..1; pts [N, 2] crop px -> [N, 3] mean colour of the (2r+1)^2 window (clamped)."""
    crop = np.asarray(crop, float)
    S = crop.shape[-1]
    out = []
    for x, y in np.asarray(pts, float):
        xi, yi = int(np.clip(round(x), r, S - 1 - r)), int(np.clip(round(y), r, S - 1 - r))
        out.append(crop[:, yi - r:yi + r + 1, xi - r:xi + r + 1].reshape(3, -1).mean(1))
    return np.array(out)


def color_distance(a, b):
    """Mean CIE76 Delta E between two [N, 3] sRGB colour sets."""
    return float(np.linalg.norm(srgb_to_lab(a) - srgb_to_lab(b), axis=-1).mean())


def gray(crop):
    c = np.asarray(crop, float)
    return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]


def texture_stats(crop, pts, r=3):
    """Mean |Laplacian| and mean |image - 3x3 box mean| over (2r+1)^2 patches at pts, on the grey crop."""
    g = gray(crop)
    lap = np.abs(4 * g[1:-1, 1:-1] - g[:-2, 1:-1] - g[2:, 1:-1] - g[1:-1, :-2] - g[1:-1, 2:])
    box = sum(g[1 + dy:g.shape[0] - 1 + dy, 1 + dx:g.shape[1] - 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)) / 9
    res = np.abs(g[1:-1, 1:-1] - box)
    S = lap.shape[0]
    L, B = [], []
    for x, y in np.asarray(pts, float):
        xi, yi = int(np.clip(round(x) - 1, r, S - 1 - r)), int(np.clip(round(y) - 1, r, S - 1 - r))
        L.append(lap[yi - r:yi + r + 1, xi - r:xi + r + 1].mean())
        B.append(res[yi - r:yi + r + 1, xi - r:xi + r + 1].mean())
    return float(np.mean(L)), float(np.mean(B))


def blockiness(img, box):
    """JPEG 8x8 grid excess inside box (x0, y0, x1, y1) of the ORIGINAL image [3, H, W] (0..1): mean |horizontal +
    vertical difference| across block boundaries over the mean inside blocks."""
    g = gray(img)
    x0, y0, x1, y1 = (int(v) for v in box)
    g = g[max(0, y0):y1, max(0, x0):x1]
    oy, ox = max(0, y0) % 8, max(0, x0) % 8
    dx = np.abs(np.diff(g, axis=1))
    dy = np.abs(np.diff(g, axis=0))
    bx = ((np.arange(dx.shape[1]) + ox) % 8) == 7
    by = ((np.arange(dy.shape[0]) + oy) % 8) == 7
    inside = np.concatenate([dx[:, ~bx].ravel(), dy[~by].ravel()]).mean()
    edge = np.concatenate([dx[:, bx].ravel(), dy[by].ravel()]).mean()
    return float(edge / max(inside, 1e-9))


def features(img, crop, pts_crop, pts_img):
    """The degradation features of one image: (mean |Laplacian|, mean box residual, JPEG blockiness)."""
    lap, res = texture_stats(crop, pts_crop)
    p = np.asarray(pts_img, float)
    return np.array([lap, res, blockiness(img, (*p.min(0), *(p.max(0) + 1)))])


def feature_distance(a, b):
    return float(np.abs(np.log(np.maximum(a, 1e-9) / np.maximum(b, 1e-9))).sum())


def rank(scores):
    """Indices from best (lowest) to worst; ties keep bank order."""
    return [int(i) for i in np.argsort(np.asarray(scores, float), kind='stable')]
