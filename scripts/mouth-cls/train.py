"""Mouth-state classifier (closed / upper / bite / open) trained on synthetic renders only.

  python train.py --data DIR [--data DIR2 ...] --out OUT --model m1|m2 [--epochs 40] [--seed 0] [--workers 8]

DIR holds gen-run.mjs output: meta.jsonl (one row per seed, ok rows have crops) and crops.u8 (ok rows, 120x120x3 u8,
field 2.0 corner spans). The model input is the runtime crop (96 px, field 1.6 = the central 96 px of the stored
crop) after training-time jitter and camera degradation. Validation: identity 'ari' held out entirely plus 5% of the
other samples (seeded). Writes OUT/model.pt (last epoch), OUT/log.jsonl, OUT/val.json.
"""
import argparse, io, json, math, os, random, time
import numpy as np
import torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image, ImageFilter

STATES = ['closed', 'upper', 'bite', 'open']
HOLD_ID = 'ari'


def load(dirs):
    metas, crops = [], []
    for d in dirs:
        rows = [json.loads(l) for l in open(os.path.join(d, 'meta.jsonl'))]
        ok = [r for r in rows if r['ok']]
        c = np.memmap(os.path.join(d, 'crops.u8'), np.uint8, 'r').reshape(-1, 120, 120, 3)
        assert len(c) == len(ok), (d, len(c), len(ok))
        metas += ok
        crops.append(np.asarray(c))
    return metas, np.concatenate(crops)


def split(metas, seed=0):
    r = random.Random(seed)
    val = [i for i, m in enumerate(metas) if m['meta']['id'] == HOLD_ID or r.random() < .05]
    vs = set(val)
    return [i for i in range(len(metas)) if i not in vs], val


def degrade(img, r):
    """img: 120x120x3 u8 (field 2.0). Returns 96x96x3 u8: frame jitter + colour + camera degradation."""
    pil = Image.fromarray(img)
    # Frame jitter: output pixel (u,v) in [0,96) maps to the stored crop around its centre (60,60).
    ang = math.radians(r.uniform(-8, 8)); s = r.uniform(.9, 1.1)
    tx, ty = r.uniform(-.06, .06) * 96, r.uniform(-.06, .06) * 96
    ca, sa = math.cos(ang) * s, math.sin(ang) * s
    # input = A @ (out - 48) + (60 + t)
    a, b, c = ca, -sa, 60 + tx - (ca * 48 - sa * 48)
    d, e, f = sa, ca, 60 + ty - (sa * 48 + ca * 48)
    pil = pil.transform((96, 96), Image.AFFINE, (a, b, c, d, e, f), resample=Image.BILINEAR)
    if r.random() < .5: pil = pil.transpose(Image.FLIP_LEFT_RIGHT)
    x = np.asarray(pil).astype(np.float32) / 255
    # Colour: gain per channel (white balance), brightness, contrast, saturation, gamma, greyscale.
    x = x * np.array([r.uniform(.85, 1.15) for _ in range(3)], np.float32)
    x = x * r.uniform(.6, 1.4)
    m = x.mean(); x = (x - m) * r.uniform(.6, 1.4) + m
    g = x.mean(2, keepdims=True); x = g + (x - g) * (0 if r.random() < .05 else r.uniform(.5, 1.5))
    x = np.clip(x, 0, 1) ** r.uniform(.7, 1.4)
    pil = Image.fromarray((np.clip(x, 0, 1) * 255 + .5).astype(np.uint8))
    # Resolution: 14..60 px per corner span (the stored crop has 60).
    if r.random() < .7:
        k = r.uniform(14, 60) / 60; n = max(8, round(96 * k))
        pil = pil.resize((n, n), Image.BOX).resize((96, 96), Image.BILINEAR)
    if r.random() < .4: pil = pil.filter(ImageFilter.GaussianBlur(r.uniform(.2, 1.5)))
    x = np.asarray(pil).astype(np.float32)
    if r.random() < .5: x = x + np.random.default_rng(r.getrandbits(32)).normal(0, r.uniform(0, .04) * 255, x.shape)
    pil = Image.fromarray(np.clip(x + .5, 0, 255).astype(np.uint8))
    if r.random() < .7:
        buf = io.BytesIO(); pil.save(buf, 'JPEG', quality=r.randint(25, 95)); buf.seek(0); pil = Image.open(buf).convert('RGB')
    return np.asarray(pil)


class Data(torch.utils.data.Dataset):
    def __init__(self, crops, labels, idx, train, seed):
        self.crops, self.labels, self.idx, self.train, self.seed, self.epoch = crops, labels, idx, train, seed, 0

    def __len__(self): return len(self.idx)

    def __getitem__(self, k):
        i = self.idx[k]
        if self.train:
            img = degrade(self.crops[i], random.Random(hash((self.seed, self.epoch, i)) & 0xffffffff))
        else:
            img = self.crops[i][12:108, 12:108]
        return torch.from_numpy(np.ascontiguousarray(img)).permute(2, 0, 1).float() / 255, self.labels[i]


class Standardise(nn.Module):
    """Per-image luma mean/std normalisation (colour ratios kept), inside the graph: the runtime feeds RGB in [0, 1]."""
    def forward(self, x):
        y = .299 * x[:, 0:1] + .587 * x[:, 1:2] + .114 * x[:, 2:3]
        m = y.mean((2, 3), keepdim=True); s = y.std((2, 3), keepdim=True)
        return (x - m) / (s + 1e-3)


def block(i, o):
    return nn.Sequential(nn.Conv2d(i, o, 3, 1, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True),
                         nn.Conv2d(o, o, 3, 2, 1, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))


class M1(nn.Module):
    def __init__(self):
        super().__init__()
        self.norm = Standardise()
        self.body = nn.Sequential(block(3, 24), block(24, 32), block(32, 64), block(64, 96), block(96, 128))
        self.head = nn.Sequential(nn.Dropout(.2), nn.Linear(128, 4))

    def forward(self, x):
        return self.head(self.body(self.norm(x)).mean((2, 3)))


class M2(nn.Module):
    def __init__(self):
        super().__init__()
        import torchvision
        self.norm = Standardise()
        self.net = torchvision.models.mobilenet_v3_small(weights=None, num_classes=4)

    def forward(self, x):
        return self.net(self.norm(x))


class Ensemble(nn.Module):
    def __init__(self, *models):
        super().__init__(); self.models = nn.ModuleList(models)

    def forward(self, x):
        return torch.stack([m(x) for m in self.models]).mean(0)


def build(name):
    return {'m1': M1, 'm2': M2}[name]()


def evaluate(model, loader, dev):
    model.eval(); P, Y = [], []
    with torch.no_grad():
        for x, y in loader:
            P.append(model(x.to(dev)).float().cpu()); Y.append(y)
    P, Y = torch.cat(P), torch.cat(Y)
    return P, Y


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--data', action='append', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--model', default='m1'); ap.add_argument('--epochs', type=int, default=40)
    ap.add_argument('--batch', type=int, default=256); ap.add_argument('--lr', type=float, default=2e-3)
    ap.add_argument('--seed', type=int, default=0); ap.add_argument('--workers', type=int, default=8)
    ap.add_argument('--limit', type=int, default=0)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    torch.manual_seed(a.seed); random.seed(a.seed); np.random.seed(a.seed)
    metas, crops = load(a.data)
    labels = np.array([STATES.index(m['state']) for m in metas])
    tr, va = split(metas)
    if a.limit: tr, va = tr[:a.limit], va[:max(8, a.limit // 8)]
    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    train_ds = Data(crops, labels, tr, True, a.seed)
    tl = torch.utils.data.DataLoader(train_ds, a.batch, shuffle=True, num_workers=a.workers, drop_last=True,
                                     persistent_workers=False)
    vl = torch.utils.data.DataLoader(Data(crops, labels, va, False, a.seed), 512, num_workers=a.workers)
    model = build(a.model).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=.05)
    steps = a.epochs * len(tl); warm = len(tl)
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warm) * .5 * (1 + math.cos(math.pi * min(1, s / steps))))
    log = open(os.path.join(a.out, 'log.jsonl'), 'a')
    print(f'train {len(tr)} val {len(va)} params {sum(p.numel() for p in model.parameters())} dev {dev}', flush=True)
    for ep in range(a.epochs):
        train_ds.epoch = ep; model.train(); t0 = time.time(); tot = n = 0
        for x, y in tl:
            x, y = x.to(dev, non_blocking=True), y.to(dev)
            loss = F.cross_entropy(model(x), y, label_smoothing=.05)
            opt.zero_grad(set_to_none=True); loss.backward(); opt.step(); sched.step()
            tot += loss.item() * len(y); n += len(y)
        P, Y = evaluate(model, vl, dev)
        acc = (P.argmax(1) == Y).float().mean().item()
        rec = {'epoch': ep, 'loss': tot / n, 'val_acc': acc, 'sec': time.time() - t0}
        log.write(json.dumps(rec) + '\n'); log.flush(); print(rec, flush=True)
    torch.save({'model': a.model, 'state': model.state_dict()}, os.path.join(a.out, 'model.pt'))
    P, Y = evaluate(model, vl, dev)
    ids = np.array([metas[i]['meta']['id'] for i in va]); pred = P.argmax(1).numpy(); y = Y.numpy()
    conf = np.zeros((4, 4), int)
    for t, p in zip(y, pred): conf[t, p] += 1
    out = {'acc': float((pred == y).mean()), 'acc_ari': float((pred == y)[ids == HOLD_ID].mean()) if (ids == HOLD_ID).any() else None,
           'acc_other': float((pred == y)[ids != HOLD_ID].mean()), 'n': len(y), 'confusion_rows_true': conf.tolist(), 'states': STATES}
    json.dump(out, open(os.path.join(a.out, 'val.json'), 'w'), indent=1); print(out, flush=True)


if __name__ == '__main__':
    main()
