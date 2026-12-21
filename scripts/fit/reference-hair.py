"""Reconstruct editable Humanoit locks from calibrated images using a local GroomLab build."""
import argparse
import json
import os
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageOps

YAW = {"front": 0, "left": 90, "right": -90, "back": 180}


def load(path, mode):
    with Image.open(path) as im:
        if im.width*im.height > 32_000_000:
            raise ValueError("Crop each view below 32 MP.")
        return ImageOps.exif_transpose(im).convert(mode)


def prepare(view, folder, model):
    image = load(folder/view["image"], "RGB")
    original = image.size
    image.thumbnail((800, 800), Image.Resampling.LANCZOS)
    w, h = image.size
    factor = w/original[0]
    if "mask" in view:
        raw = load(folder/view["mask"], "L")
        if raw.size != original:
            raise ValueError("Use an aligned mask at the photo's resolution.")
        mask = np.array(raw.resize(image.size)) >= 128
    elif model:
        from mediapipe.tasks import python
        from mediapipe.tasks.python import vision
        import mediapipe as mp
        cfg = vision.ImageSegmenterOptions(base_options=python.BaseOptions(model_asset_path=str(model)),
                                           output_confidence_masks=True)
        with vision.ImageSegmenter.create_from_options(cfg) as parser:
            result = parser.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.array(image)))
            mask = result.confidence_masks[parser.labels.index("hair")].numpy_view().squeeze() > .55
    else:
        raise ValueError("Supply a white-on-black mask for each view or use --hair-model.")
    if mask.sum() < 500 or mask.mean() > .9:
        raise ValueError("Check the hair mask polarity and framing.")
    cx, cy = view["center"]
    camera = dict(width=w, height=h, yaw=YAW[view["angle"]], cx=cx*factor, cy=cy*factor,
                  scale=view["pxPerMm"]*factor)
    return camera, factor, image, mask


def project(p, cam):
    x, y, z = np.array(p).T
    horizontal = {0: x, 90: -z, -90: z, 180: -x}[cam["yaw"]]
    return np.stack((horizontal*cam["scale"]+cam["cx"], cam["cy"]-y*cam["scale"]), axis=-1)


def clean(points):
    p = np.asarray(points, float)
    if len(p) < 2 or not np.isfinite(p).all() or np.abs(p).max() > 850:
        return None
    if not (50 <= np.linalg.norm(p[0]) <= 150 and p[0, 1] >= -90):
        return None
    steps = np.linalg.norm(np.diff(p, axis=0), axis=1)
    length = steps.sum()
    if not 12 <= length <= 1500:
        return None
    if len(p) > 64 or steps.min() < 1.1:
        arc = np.r_[0, steps.cumsum()]
        t = np.linspace(0, length, min(48, int(length/2)))
        p = np.stack([np.interp(t, arc, v) for v in p.T], axis=1)
    p = np.round(p, 2)
    if np.linalg.norm(np.diff(p, axis=0), axis=1).min() < 1.01:
        return None
    return p.tolist()


def choose(guides, count, min_length):
    # Select actual curves. Averaging across the part or across two opposite waves erases shape.
    candidates, features, quality = [], [], []
    for i, g in enumerate(guides):
        p = clean(g["points"])
        if not p:
            continue
        arc = np.r_[0, np.linalg.norm(np.diff(p, axis=0), axis=1).cumsum()]
        if arc[-1] < min_length:
            continue
        t = np.linspace(0, arc[-1], 7)
        features.append(np.concatenate([np.interp(t, arc, v) for v in np.array(p).T]))
        quality.append(.45+min(1, max(0, g["confidence"])))
        candidates.append((i, p))
    if not candidates:
        return []
    a = np.array(features)
    scores = np.array(quality)
    best = np.full(len(a), np.inf)
    selected = []
    for _ in range(min(count, len(a))):
        k = scores.argmax()
        selected.append(candidates[k])
        best = np.minimum(best, np.square(a-a[k]).sum(axis=1))
        scores = best*quality
        if scores.max() <= 0:
            break
    return selected


def paired(track, views):
    # For known corresponding stations the two views directly specify x and z.
    front = views["front"]
    side = views["left" if "left" in track else "right"]
    a = np.array(track["front"], float)
    b = np.array(track[side["angle"]], float)
    if a.shape != b.shape:
        raise ValueError("Paired stations must correspond one to one.")
    x, y = ((a-front["center"])/front["pxPerMm"]).T
    u, v = ((b-side["center"])/side["pxPerMm"]).T
    if np.max(abs(y-v)) > 10:
        raise ValueError("Paired heights differ by more than 10 mm. Check cameras and correspondence.")
    p = np.stack((x, -(y+v)/2, -u if side["angle"] == "left" else u), axis=1)
    return p.tolist()


def fill_layers(locks, layers):
    # Only interpolate between tracks deliberately identified as neighbours.
    by_name = {lock["name"]: lock for lock in locks}
    for layer in layers:
        left, right = (by_name[n] for n in layer["between"])
        n = layer["count"]
        if not 1 <= n <= 126 or len(locks)+n > 128:
            raise ValueError("Too many layer locks.")
        if len(left["points"]) != len(right["points"]):
            raise ValueError("Layer boundaries need matching stations.")
        for i in range(1, n+1):
            a = i/(n+1)
            mix = (1-a)*np.array(left["points"])+a*np.array(right["points"])
            points = clean(mix)
            if not points:
                raise ValueError("Degenerate layer. Check the root and the order of the stations.")
            locks.append({**left, **layer.get("lock", {}), "points": points, "name": f'{layer["name"]} {i}'})


def run(cfg, folder, probe, model, out):
    extra = cfg.keys() - {"views", "tracks", "layers", "finish", "count", "auto", "support", "minLength", "bake", "lockPaths"}
    if extra:
        raise ValueError(f"Unknown study fields: {sorted(extra)}")
    views = cfg["views"]
    by_angle = {v["angle"]: v for v in views}
    if len(by_angle) != len(views) or "front" not in by_angle:
        raise ValueError("Supply front and optionally distinct left, right or back cameras.")
    if len(views) > 4 or len(cfg.get("tracks", [])) > 128:
        raise ValueError("Use up to four views and 128 tracks.")
    for v in views:
        if v["angle"] not in YAW or not .1 < v["pxPerMm"] < 100:
            raise ValueError("Check camera angle and pixels per mm.")
    prepared = [prepare(v, folder, model) for v in views]
    tracks = cfg.get("tracks", [])
    data = dict(fit=[t.get("mode", "fit") == "fit" for t in tracks], views=[v[0] for v in prepared], tracks=[], count=cfg.get("count", 480),
                lockPaths=cfg.get("lockPaths", -1), bake=cfg.get("bake", True))
    for t in tracks:
        if t.get("mode") == "paired":
            if "front" not in t or ("left" in t) == ("right" in t) or "back" in t:
                raise ValueError("Paired tracks need the front and exactly one profile.")
            paired(t, by_angle)
        if t.keys() - by_angle.keys() - {"lock", "mode"}:
            raise ValueError("Unknown track field or absent camera.")
        data["tracks"].append([(np.array(t[v["angle"]])*factor).round(3).tolist() if v["angle"] in t else None
                               for v, (_, factor, _, _) in zip(views, prepared)])
    pixels = b"".join(im.tobytes()+(mask.astype("uint8")*255).tobytes() for _, _, im, mask in prepared)
    result = subprocess.run([str(probe.resolve(strict=True))], timeout=180, check=True, stdout=subprocess.PIPE,
                            input=json.dumps(data, allow_nan=False).encode()+b"\n"+pixels)
    solve = json.loads(result.stdout)
    (out/"native.json").write_bytes(result.stdout)
    locks, warnings = [], []
    if len(views) == 1:
        warnings.append("Single view. Depth and hidden surfaces are inferred.")
    if not tracks:
        warnings.append("Unconstrained draft. Inspect visible part, fringe, individual bends and shoulder coverage.")
    for t, fit in zip(tracks, solve["fits"], strict=True):
        mode = t.get("mode", "fit")
        if mode == "hint":
            continue
        if mode not in ("fit", "paired"):
            raise ValueError("Use fit, paired or hint.")
        name = t["lock"]["name"]
        p = clean(paired(t, by_angle) if mode == "paired" else (fit or {}).get("points", []))
        if not p:
            raise ValueError(f"Failed to root or fit {name}. Check native.json and correct the stroke.")
        if mode == "fit" and (not fit["errors"] or any(e["coverage"] < .75 or e["meanPx"] > 6 or not e["visible"] for e in fit["errors"])):
            warnings.append(f"Inspect stroke coverage for {name}.")
        locks.append(dict({"width": 20, "depth": 9, "curled": True, "variation": .5}, **t["lock"], points=p))
    fill_layers(locks, cfg.get("layers", []))
    count = cfg.get("auto", min(96, 128-len(locks)))
    if not 0 <= count <= 128-len(locks):
        raise ValueError("Keep automatic and named locks within 128 total.")
    selected = choose(solve["guides"], count, cfg.get("minLength", 35))
    for i, p in selected:
        locks.append(dict({"width": 23, "depth": 10, "variation": .6, "curled": True},
                          **cfg.get("support", {}), name=f"Trace {i+1}", points=p))
    if len(selected) < count:
        warnings.append("Too few automatic guides survived. Check coverage and minLength.")
    if not locks:
        raise ValueError("No usable paths. Inspect native.json, masks, cameras and strokes.")
    design = dict(cfg.get("finish", {}), family="reference", locks=locks)
    compact = json.dumps(design, separators=(",", ":"), allow_nan=False)
    if len(compact.encode()) > 64000:
        warnings.append("Large design. Use local archive import or reduce support count for the 64 KiB MCP request.")
    for j, (cam, _, image, mask) in enumerate(prepared):
        angle = views[j]["angle"]
        overlay = np.array(image)
        overlay[~mask] //= 3
        overlay = Image.fromarray(overlay)
        draw = ImageDraw.Draw(overlay)
        for lock in reversed(locks):
            xy = list(map(tuple, project(lock["points"], cam)))
            auto = lock["name"].startswith("Trace ")
            draw.line(xy, "#9ab9de" if auto else "#61ffbb", width=1 if auto else 2)
        for strokes in data["tracks"]:
            if strokes[j]:
                for x, y in strokes[j]:
                    draw.ellipse((x-2, y-2, x+2, y+2), fill="#ffb63d")
        overlay.save(out/(angle+"-paths.png"))
        Image.fromarray(mask.astype("uint8")*255).resize(
            load(folder/views[j]["image"], "RGB").size, Image.Resampling.NEAREST).save(out/(angle+"-mask.png"))
    report = {k: v for k, v in solve.items() if k not in ("guides", "fits")}
    report.update(cameras=data["views"], generated=len(solve["guides"]), selected=len(selected),
                  named=len(locks)-len(selected), warnings=warnings, review="Check both settled views before approval.")
    (out/"report.json").write_text(json.dumps(report, indent=2))
    (out/"design.json").write_text(compact)
    print(json.dumps(report))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for field in ("study", "probe", "output"):
        cli.add_argument(field, type=Path)
    cli.add_argument("--hair-model", type=Path)
    args = cli.parse_args()
    if any((p/".git").exists() for p in args.output.resolve().parents):
        cli.error("Choose a private directory outside Git.")
    if args.study.stat().st_size > 1_000_000:
        cli.error("Use a study below 1 MB.")
    os.umask(0o077)
    args.output.mkdir(mode=0o700)
    run(json.loads(args.study.read_text()), args.study.parent, args.probe, args.hair_model, args.output)
    subprocess.run(["node", str(Path(__file__).with_name("design-hair.mjs")), str(args.output/"design.json"),
                    str(args.output/"editable")], check=True)
