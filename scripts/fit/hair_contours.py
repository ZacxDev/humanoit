"""Local shape checks in eye-aligned mm, independent of the segmentation model."""


def compare_contours(target, observed):
    # Absolute radii per side. Compare against the reference chord so an
    # intentional turn, even a deep wave, cancels when it is reproduced.
    checks = {}
    warnings = []
    for key in ("leftOuter", "rightOuter", "leftInner", "rightInner"):
        wanted, seen = target[key], observed[key]
        delta = {y: seen[y]-wanted[y] for y in wanted if y in seen}
        dips = {y: (delta[y+40]+delta[y-40])/2-delta[y]
                for y in range(10, -61, -10) if all(k in delta for k in (y-40, y, y+40))}
        peak = max(dips, key=dips.get, default=None)
        excess = round(max(0, dips[peak]), 1) if peak is not None else None
        if len(dips) < 8:
            warnings.append(key+" incomplete coverage, inspect the masks")
        if excess is not None and excess >= 3:
            warnings.append(f"{key} excess inward bend of {excess} mm at height {peak} mm")
        checks[key] = dict(excessDipMm=excess, heightMm=peak if excess else None,
                           windows=len(dips), missing=sorted(wanted.keys()-seen.keys()),
                           meanAbsMm=round(sum(map(abs, delta.values()))/len(delta), 2) if delta else None,
                           radialErrorMm={y: round(v, 1) for y, v in delta.items()})
    return dict(contours=checks, warnings=warnings)


def suggest_cheek(design, checks):
    """Only steer an open straight cut when both cheek edges agree."""
    if (design.get("family") not in ("bob", "straight") or design.get("wave", 1) > 4
            or design.get("fringe", "open") != "open" or design.get("tuck", "none") != "none"
            or design.get("locks") or design.get("omit")):
        return None
    offsets = []
    for edge in ("leftInner", "rightInner"):
        check = checks[edge]
        if check["windows"] < 8:
            return None
        values = check["radialErrorMm"]
        offsets.append(sorted(values[y] for y in range(-50, 0, 10))[2])
    if offsets[0]*offsets[1] <= 0 or min(map(abs, offsets)) < 2 or max(map(abs, offsets)) > 12:
        return None
    step = max(-10, min(10, round(-sum(offsets))))
    return max(-15, min(18, design.get("cheek", 0)+step))
