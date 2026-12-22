"""Real-photo selection (plan.md section 4) and the single locked check.

  python choose.py select --rows selection.json --crops DIR --model NAME=model.onnx [...] --out result.json
  python choose.py locked --rows locked.json --crops DIR --frozen frozen.json --out locked.json

rows: [{key, state, set}] (set orig | new | locked); crops: DIR/<key>.f32 (mouthCrop, 3x96x96). Bite read: softmax
P(bite) >= tau. tau = midpoint between the highest negative P(bite) and the lowest bite P(bite) above it.
Selection bars: 0 false bites, >= 4/7 orig bites, >= 1/2 new bites. Choice: most bites, then larger logit margin,
then the order given on the command line.
"""
import argparse, json, os, sys, hashlib
import numpy as np

STATES = ['closed', 'upper', 'bite', 'open']


def run(path, crops):
    import onnxruntime as ort
    s = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
    z = s.run(None, {'crop': crops})[0].astype(np.float64)
    p = np.exp(z - z.max(1, keepdims=True)); p /= p.sum(1, keepdims=True)
    return z, p


def bite_logit(z):  # log-odds of bite vs the rest
    o = np.delete(z, 2, axis=1); m = o.max(1, keepdims=True)
    return z[:, 2] - (m[:, 0] + np.log(np.exp(o - m).sum(1)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('mode'); ap.add_argument('--rows', required=True); ap.add_argument('--crops', required=True)
    ap.add_argument('--model', action='append', default=[]); ap.add_argument('--frozen'); ap.add_argument('--out', required=True)
    a = ap.parse_args()
    rows = json.load(open(a.rows))
    crops = np.stack([np.fromfile(os.path.join(a.crops, r['key'] + '.f32'), np.float32).reshape(3, 96, 96) for r in rows])
    bite = np.array([r['state'] == 'bite' for r in rows]); y = np.array([STATES.index(r['state']) for r in rows])
    if a.mode == 'select':
        res = {}
        for spec in a.model:
            name, path = spec.split('=', 1)
            z, p = run(path, crops); pb = p[:, 2]; lb = bite_logit(z)
            neg = pb[~bite].max(); above = pb[bite & (pb > neg)]
            tau = float((neg + above.min()) / 2) if len(above) else None
            read = pb >= tau if tau is not None else np.zeros(len(rows), bool)
            orig = int((read & bite & np.array([r['set'] == 'orig' for r in rows])).sum())
            new = int((read & bite & np.array([r['set'] == 'new' for r in rows])).sum())
            fp = int((read & ~bite).sum())
            margin = float(lb[bite & read].min() - lb[~bite].max()) if read.any() else None
            conf = np.zeros((4, 4), int)
            for t, q in zip(y, p.argmax(1)): conf[t, q] += 1
            res[name] = {'path': path, 'sha256': hashlib.sha256(open(path, 'rb').read()).hexdigest(), 'tau': tau,
                         'orig_bites': orig, 'new_bites': new, 'false_bites': fp, 'margin_logit': margin,
                         'passes': fp == 0 and orig >= 4 and new >= 1, 'acc4': float((p.argmax(1) == y).mean()),
                         'confusion_rows_true': conf.tolist(), 'max_negative_pbite': float(neg),
                         'max_negative_key': rows[int(np.where(~bite)[0][pb[~bite].argmax()])]['key'],
                         'rows': {r['key']: {'state': r['state'], 'pbite': round(float(pb[i]), 5), 'argmax': STATES[int(p[i].argmax())]}
                                  for i, r in enumerate(rows)}}
            print(f"{name}: tau={tau} orig {orig}/7 new {new}/2 fp {fp}/{int((~bite).sum())} margin {margin} acc4 {res[name]['acc4']:.3f} "
                  f"maxneg {neg:.4f} ({res[name]['max_negative_key']}) pass={res[name]['passes']}")
            for i, r in enumerate(rows):
                if bite[i]: print(f"   bite {r['key']:8s} {r['set']:5s} P(bite) {pb[i]:.4f} argmax {STATES[int(p[i].argmax())]}")
        ok = [n for n in res if res[n]['passes']]
        ok.sort(key=lambda n: (-(res[n]['orig_bites'] + res[n]['new_bites']), -res[n]['margin_logit'], list(res).index(n)))
        res['_winner'] = ok[0] if ok else None
        print('winner', res['_winner'])
        json.dump(res, open(a.out, 'x'), indent=1)
    else:
        fr = json.load(open(a.frozen))
        assert hashlib.sha256(open(fr['path'], 'rb').read()).hexdigest() == fr['sha256']
        z, p = run(fr['path'], crops); read = p[:, 2] >= fr['tau']
        out = {'bites': int((read & bite).sum()), 'of': int(bite.sum()), 'false_bites': int((read & ~bite).sum()),
               'negatives': int((~bite).sum())}
        out['passed'] = out['false_bites'] == 0 and out['bites'] >= 1
        json.dump(out, open(a.out, 'x')); print(out)


if __name__ == '__main__':
    main()
