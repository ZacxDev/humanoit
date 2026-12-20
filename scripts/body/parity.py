"""Compare the JS port with v1.2.2 MHR.forward for all vertices and joints."""

import json
import os
import subprocess
from pathlib import Path

import numpy as np
import torch
from mhr import MHR

ROOT = Path(__file__).resolve().parents[2]
HOME = Path(os.environ.get("HUMANOIT_HOME") or Path.home() / "Humanoit")
if not HOME.is_absolute():
    raise SystemExit("HUMANOIT_HOME requires an absolute path.")
torch.set_num_threads(6)
torch.set_grad_enabled(False)
src = (
    Path(
        os.environ.get(
            "MHR_ASSETS_DEST",
            HOME / "PrivateAssets/Models/Momentum",
        )
    )
    / "assets"
)
mhr = MHR.from_files(folder=src, lod=0, device="cpu", wants_pose_correctives=True)
rng = np.random.default_rng(38113)
samples = []
for i in range(5):
    identity = np.zeros(45, np.float32)
    pose = np.zeros(204, np.float32)
    expression = np.zeros(72, np.float32)
    if i > 0:
        identity[:] = rng.normal(0, 0.54, 45)
        identity[0] = -1.2
        identity[1] = 1.5
        pose[1:6] = [1.0, -2.0, -0.11, 0.24, 0.072]
        pose[139:154] = [
            0.2,
            0.04,
            0.09,
            0.33,
            0.23,
            0.06,
            0.06,
            0.022,
            0,
            0,
            0.36,
            0.17,
            0,
            0,
            -0.043,
        ]
    if i >= 2:
        pose[11] = 0.22
        pose[30:68] = rng.normal(0, 0.22, 38)
        pose[46] = 1.31
        pose[61] = -0.98
        pose[62] = 1.22
    if i == 4:
        pose[68:122] = rng.normal(0.14, 0.13, 54)
        pose[35] = 1.648
        expression[:] = rng.normal(0.03, 0.13, 72)
    samples.append(
        {
            "identity": identity.tolist(),
            "parameters": pose.tolist(),
            "expression": expression.tolist(),
            "correctives": i != 2,
        }
    )
run = subprocess.run(
    ["node", str(ROOT / "tests/body/parity.mjs")],
    input=json.dumps(samples).encode(),
    stdout=subprocess.PIPE,
    check=True,
)
actual = np.frombuffer(run.stdout, dtype="<f4").reshape(len(samples), -1)
metrics = []
for sample, result in zip(samples, actual):
    v, j = mhr(
        *(torch.tensor([sample[k]]) for k in ["identity", "parameters", "expression"]),
        apply_correctives=sample["correctives"],
    )
    a, b, c, d = np.split(result, [v.numel(), v.numel() + 3 * 127, v.numel() + 7 * 127])
    error = np.linalg.norm(v[0].numpy() / 100.0 - a.reshape((-1, 3)), axis=-1) * 1000
    rig = j[0].numpy()
    joint_error = (
        np.linalg.norm(rig[:, :3] / 100.0 - b.reshape((-1, 3)), axis=-1) * 1000
    )
    metrics.append(
        {
            "vertexMaxMM": float(error.max()),
            "vertexRMSMM": float(np.sqrt((error**2).mean())),
            "jointMaxMM": float(joint_error.max()),
            "maxQuatError": float(np.abs(c.reshape((-1, 4)) - rig[:, 3:7]).max()),
            "maxScaleError": float(np.abs(d - rig[:, 7]).max()),
        }
    )
print(json.dumps(metrics, indent=2))
for item in metrics:
    assert item["vertexMaxMM"] < 0.012 and item["vertexRMSMM"] < 0.002
    assert (
        item["jointMaxMM"] < 0.001
        and item["maxQuatError"] < 2e-6
        and item["maxScaleError"] < 1e-6
    )
