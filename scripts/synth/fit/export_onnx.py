"""Export the landmark networks to ONNX for the product's in-browser nose fit (onnxruntime-web, WASM).

  py export_onnx.py --ckpt STAGE.pt --out nose-crop.onnx [--check IMAGE.jpg]

One graph per stage: input `image` float32 [1, 3, 256, 256] in [0, 1] (the network's own normalisation is inside),
outputs `xy` [1, 607, 2] (crop pixels), `logvar` [1, 607], `vis` [1, 607, 3] (logits) — LandmarkNet.forward as is.
Parity against torch (CPU, float32) is checked on random inputs and, with --check, on a real crop; the script exits 1
if the xy difference exceeds 0.01 px or the logvar/vis difference exceeds 1e-3.
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / 'train'))
import evaluate as E  # noqa: E402

XY_TOL, OUT_TOL = 0.01, 1e-3


def export(ckpt, out):
    E.DEVICE['dev'] = 'cpu'
    model, size, _ = E.load_model(ckpt, 'cpu')
    model.eval()
    x = torch.rand(1, 3, size, size)
    torch.onnx.export(model, (x,), out, input_names=['image'], output_names=['xy', 'logvar', 'vis'],
                      opset_version=17, dynamo=False, do_constant_folding=True)
    return model, size


def parity(model, size, out, extra=None):
    import onnxruntime as ort
    sess = ort.InferenceSession(out, providers=['CPUExecutionProvider'])
    inputs = [torch.rand(1, 3, size, size, generator=torch.Generator().manual_seed(s)) for s in (1, 2)]
    if extra is not None:
        inputs.append(extra)
    worst = {'xy': 0.0, 'logvar': 0.0, 'vis': 0.0}
    for x in inputs:
        with torch.no_grad():
            ref = [t.numpy() for t in model(x)]
        got = sess.run(None, {'image': x.numpy()})
        for k, a, b in zip(('xy', 'logvar', 'vis'), ref, got):
            worst[k] = max(worst[k], float(np.abs(a - b).max()))
    return worst


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--check', help='a JPEG: its centre square resized to the input size is a parity input')
    a = ap.parse_args()
    model, size = export(a.ckpt, a.out)
    extra = None
    if a.check:
        from PIL import Image
        im = Image.open(a.check).convert('RGB')
        s = min(im.size)
        im = im.crop(((im.width - s) // 2, (im.height - s) // 2, (im.width + s) // 2, (im.height + s) // 2)).resize((size, size))
        extra = torch.from_numpy(np.asarray(im, np.float32) / 255).permute(2, 0, 1)[None].contiguous()
    worst = parity(model, size, a.out, extra)
    data = Path(a.out).read_bytes()
    rec = {'out': a.out, 'ckpt': a.ckpt, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'parity_max_abs': worst}
    print(json.dumps(rec))
    if worst['xy'] > XY_TOL or worst['logvar'] > OUT_TOL or worst['vis'] > OUT_TOL:
        sys.exit(1)


if __name__ == '__main__':
    main()
