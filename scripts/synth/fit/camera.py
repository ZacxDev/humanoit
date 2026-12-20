"""P3b arm (b): the camera from the network's dense points (p2-criteria.md "P3b plan" 5).

The renderer's camera (scripts/synth/page.js placeCamera, aim 0) orbits the face pivot at `distance` and angles
(yaw, pitch) and looks at it; in-plane roll, focal length, the crop and its position change the image by a 2-D
similarity only, which Procrustes removes. So a camera is (yaw, pitch, distance), fitted to the target's predicted
points (visible, nose region excluded) against the candidate state's 3-D rig vertices (page.js worldPoints).
"""
import numpy as np

YAWS = np.arange(-30, 31, 5.0)
PITCHES = np.arange(-20, 21, 5.0)
DISTANCES = np.exp(np.linspace(np.log(0.3), np.log(2.0), 7))


def project(points, pivot, yaw, pitch, distance):
    """Pinhole image coordinates (x right, y down, unit focal) of world points seen from the orbit camera, as three.js
    lookAt with up +y builds it."""
    points, pivot = np.asarray(points, float), np.asarray(pivot, float)
    y, p = np.radians(yaw), np.radians(pitch)
    eye = pivot + distance * np.array([np.sin(y) * np.cos(p), np.sin(p), np.cos(y) * np.cos(p)])
    z = (eye - pivot) / np.linalg.norm(eye - pivot)
    x = np.cross([0.0, 1.0, 0.0], z)
    x /= np.linalg.norm(x)
    up = np.cross(z, x)
    rel = points - eye
    depth = -(rel @ z)
    return np.stack([(rel @ x) / depth, -(rel @ up) / depth], -1)


def procrustes(model, target):
    """Similarity (rotation, uniform scale, translation; no reflection) taking model onto target, least squares.
    Returns (aligned model, residual RMS / target RMS radius)."""
    model, target = np.asarray(model, float), np.asarray(target, float)
    mc, tc = model.mean(0), target.mean(0)
    zm = (model[:, 0] - mc[0]) + 1j * (model[:, 1] - mc[1])
    zt = (target[:, 0] - tc[0]) + 1j * (target[:, 1] - tc[1])
    a = np.vdot(zm, zt) / np.vdot(zm, zm)
    za = a * zm
    aligned = np.stack([za.real + tc[0], za.imag + tc[1]], -1)
    return aligned, float(np.sqrt(np.mean(np.abs(zt - za) ** 2)) / np.sqrt(np.mean(np.abs(zt) ** 2)))


def cost(points, pivot, target, cam):
    return procrustes(project(points, pivot, *cam), target)[1]


def fit_camera(points, pivot, target, rounds=24):
    """points [N, 3] world, target [N, 2] image points (any similarity frame), same order and already masked.
    Grid over YAWS x PITCHES x DISTANCES, then coordinate refinement with halving steps.
    Returns ((yaw, pitch, distance), cost)."""
    best = min(((cost(points, pivot, target, (yw, pt, d)), (yw, pt, d)) for yw in YAWS for pt in PITCHES for d in DISTANCES))
    c, (yw, pt, d) = best
    steps = [2.5, 2.5, 0.15]  # degrees, degrees, log-distance
    for _ in range(rounds):
        moved = False
        for k in range(3):
            for s in (-1, 1):
                cand = [yw, pt, np.log(d)]
                cand[k] += s * steps[k]
                cam = (cand[0], cand[1], float(np.clip(np.exp(cand[2]), 0.2, 3.0)))
                cc = cost(points, pivot, target, cam)
                if cc < c:
                    c, (yw, pt, d), moved = cc, cam, True
        if not moved:
            steps = [s / 2 for s in steps]
    return (float(yw), float(pt), float(d)), float(c)


def camera_mask(V, vis_probs):
    """Points the camera fit uses: predicted visible (class 2) and outside the nose region."""
    return (np.asarray(vis_probs).argmax(-1) == 2) & (V['region'] != 'nose')
