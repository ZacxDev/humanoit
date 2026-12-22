"""Export a trained mouth-state classifier (or the mean-logit ensemble of several) to ONNX and check parity.

  python export.py --ckpt A/model.pt [--ckpt B/model.pt] --out model.onnx [--check crop.f32 ...]

Graph: input `crop` float32 [N, 3, 96, 96] RGB in [0, 1] (mouth-classifier.js mouthCrop), output `logits` [N, 4]
(closed, upper, bite, open). Parity: torch (CPU, float32) vs onnxruntime on 4 random inputs and every --check crop;
exits 1 if any logit differs by more than 1e-3.
"""
import argparse, hashlib, sys
import numpy as np, torch
import train as T

TOL = 1e-3


def load(paths):
    ms = []
    for p in paths:
        ck = torch.load(p, map_location='cpu')
        m = T.build(ck['model']); m.load_state_dict(ck['state']); m.eval(); ms.append(m)
    return ms[0] if len(ms) == 1 else T.Ensemble(*ms).eval()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--ckpt', action='append', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--check', nargs='*', default=[])
    a = ap.parse_args()
    model = load(a.ckpt)
    x = torch.rand(1, 3, 96, 96)
    torch.onnx.export(model, (x,), a.out, input_names=['crop'], output_names=['logits'], opset_version=17,
                      dynamo=False, do_constant_folding=True, dynamic_axes={'crop': {0: 'n'}, 'logits': {0: 'n'}})
    import onnxruntime as ort
    sess = ort.InferenceSession(a.out, providers=['CPUExecutionProvider'])
    ins = [torch.rand(1, 3, 96, 96, generator=torch.Generator().manual_seed(s)) for s in range(4)]
    ins += [torch.from_numpy(np.fromfile(f, np.float32).reshape(1, 3, 96, 96)) for f in a.check]
    worst = 0
    with torch.no_grad():
        for t in ins:
            d = np.abs(model(t).numpy() - sess.run(None, {'crop': t.numpy()})[0]).max(); worst = max(worst, float(d))
    sha = hashlib.sha256(open(a.out, 'rb').read()).hexdigest()
    print(f'{a.out} sha256 {sha} parity max|dlogit| {worst:.2e} over {len(ins)} inputs')
    sys.exit(0 if worst <= TOL else 1)


if __name__ == '__main__':
    main()
