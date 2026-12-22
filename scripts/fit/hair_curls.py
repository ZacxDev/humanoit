"""Optional local GroomLab curl measurements and conservative trial settings."""
import math
from pathlib import Path
import subprocess


def probe_curls(executable, rgb, mask, scale=None):
    h, w = mask.shape
    if rgb.shape != (h, w, 3) or not (32 <= h <= 1024 and 32 <= w <= 1024):
        raise ValueError("Use a 32–1024 pixel RGB crop and a matching mask.")
    if mask.sum() < 500:
        return {"reliable": False, "reason": "insufficient mask"}
    data = f"{w} {h}\n".encode()+rgb.tobytes()+mask.astype("uint8").tobytes()
    result = subprocess.run([str(Path(executable).resolve(strict=True))], input=data,
                            stdout=subprocess.PIPE, timeout=90, check=True)
    streams, share, wavelength, swing = map(float, result.stdout.split())
    if not (0 <= streams <= w*h and 0 <= share <= 1 and 0 <= wavelength <= 4*(w+h) and 0 <= swing <= 180):
        raise ValueError("Unexpected curl measurement.")
    # This is an image-space direction signal. Few periodic paths make
    # even a large swing a poor basis for an automatic correction.
    return dict(streamlines=int(streams), periodicShare=round(share, 4), swingDeg=round(swing, 2),
                wavelengthPx=round(wavelength, 2), reliable=streams*share >= 12 and wavelength > 0,
                wavelengthMm=round(wavelength/scale, 2) if scale else None)


def curl_review(views, design):
    views = {name: dict(pair) for name, pair in views.items()}
    warnings = []
    errors = []
    for name, pair in views.items():
        if not all(value["reliable"] for value in pair.values()):
            warnings.append(name+" has too few periodic paths. Check the mask and lock direction.")
        elif "fitted" in pair:
            error = round(pair["reference"]["swingDeg"]-pair["fitted"]["swingDeg"], 2)
            pair["missingSwingDeg"] = error
            errors.append(error)
            if abs(error) >= 3:
                warnings.append(f"{name} curl swing is {abs(error)}° {'low' if error > 0 else 'high'}.")
    ref = views["front"]["reference"]
    trial = None
    # A 2D wavelength can describe texture within a lock. Never equate it
    # with the pitch of a 3D helix or use this score to declare acceptance.
    if errors and (min(errors) < -1 and max(errors) > 1):
        warnings.append("Views disagree. Adjust individual locks and inspect contact.")
    elif ref["reliable"] and (all("fitted" not in pair for pair in views.values()) or len(errors) == len(views)):
        prior = design.get("curl")
        gap = sum(errors)/len(errors) if errors else ref["swingDeg"]
        if prior and errors and abs(gap) >= 2 and "radius" in prior:
            trial = dict(prior, radius=round(min(36, max(.1, prior["radius"]+max(-4, min(4, gap*.6)))), 1))
        elif prior is None and design.get("family") not in ("crop", "braid", "bun", "ponytail") and gap >= 3 and ref["swingDeg"] >= 9:
            # Bound a first trial for loose, long hair. Recheck the original
            # design at equal face scale before increasing strength.
            pitch = round(max(110, min(180, (ref["wavelengthMm"] or 30)*4)))
            radius = round(max(6, min(18, 2.4*pitch*math.tan(math.radians(min(28, ref["swingDeg"])))/(2*math.pi))), 1)
            trial = dict(preset="hollywood", radius=radius, pitch=pitch, start=.47, phase=125,
                         tip=.9, variation=.2, keepLength=True)
    return dict(views=views, warnings=warnings, trial=trial,
                note="Swing is measured in the image. Trial settings are estimates. Inspect both settled views.")
