"""Compare named, settled guide centers with the source strokes, including reversals and tips."""
import argparse
import json
import os
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageOps


def stations(points):
    p = np.asarray(points, float)
    distance = np.r_[0, np.linalg.norm(np.diff(p, axis=0), axis=1).cumsum()]
    if distance[-1] < 1 or not np.isfinite(p).all():
        raise ValueError("Degenerate or invalid stroke.")
    t = np.linspace(0, distance[-1], 65)
    return np.stack([np.interp(t, distance, v) for v in p.T], axis=1)


def check(study, settled, out, names):
    spec = json.loads(study.read_text())
    locks = {g["name"]: g for g in json.loads(settled.read_text())["locks"]}
    report = {}
    for view in spec["views"]:
        angle = view["angle"]
        scale = view["pxPerMm"]
        cx, cy = view["center"]
        with Image.open(study.parent/view["image"]) as source:
            if source.width*source.height > 32_000_000:
                raise ValueError("Crop to 32 MP or less.")
            image = ImageOps.exif_transpose(source).convert("RGB")
        draw = ImageDraw.Draw(image)
        rows = {}
        for track in spec.get("tracks", []):
            if angle not in track or track.get("mode") == "hint":
                continue
            name = track["lock"]["name"]
            if names and name not in names:
                continue
            if name not in locks:
                raise ValueError(f"Missing settled lock {name}. Check the revision.")
            lock = locks[name]
            x, y, z = np.array(lock["points"]).T
            u = {"front": x, "left": -z, "right": z, "back": -x}[angle]
            actual = stations(np.stack([cx+u*scale, cy-y*scale], axis=1))
            target = stations(track[angle])
            # For a partial stroke the endpoints need not be the guide's endpoints.
            if track.get("mode") == "paired":
                error = np.linalg.norm(actual-target, axis=1)/scale
                tip = round(float(error[-1]), 1)
            else:
                error = np.linalg.norm(actual[:, None]-target[None, :], axis=2).min(axis=0)/scale
                tip = None
            rows[name] = dict(meanMm=round(float(error.mean()), 1), peakMm=round(float(error.max()), 1),
                              tipMm=tip, sourceShiftMm=lock["peakMm"])
            draw.line(list(map(tuple, target)), "#ffa735", width=5)
            draw.line(list(map(tuple, actual)), "#00fff6", width=3)
        if rows:
            image.save(out/(angle+"-settled.png"))
            report[angle] = dict(sorted(rows.items(), key=lambda r: -r[1]["peakMm"]))
    if not report or set(names)-set().union(*report.values()):
        raise ValueError("Choose named tracks in this study. Automatic guides have no target stroke.")
    (out/"deviations.json").write_text(json.dumps(report, indent=2))
    for angle, rows in report.items():
        print(angle, "largest projected offsets (mm)", [(name, row["peakMm"]) for name, row in list(rows.items())[:5]])


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for field in ("study", "settled", "output"):
        cli.add_argument(field, type=Path)
    cli.add_argument("names", nargs="*")
    args = cli.parse_args()
    if any((p/".git").exists() for p in args.output.resolve().parents):
        cli.error("Choose a new private directory outside Git.")
    os.umask(0o077)
    args.output.mkdir(mode=0o700)
    check(args.study, args.settled, args.output, args.names)
