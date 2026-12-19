"""Train the dense-landmark network on P1 shards.

  python scripts/synth/train/train.py --train /tmp/hd-nose-synth/p1/train \
      --heldout /tmp/hd-nose-synth/p1/heldout --out /tmp/hd-nose-synth/p2/run1 --epochs 30

Environment: its own venv (uv venv --python 3.12; torch + torchvision from the
cu128 index, numpy, pillow, matplotlib), never the Companion venv. On NixOS
LD_LIBRARY_PATH needs libstdc++ and /run/opengl-driver/lib.
Tests: python -m unittest discover -s scripts/synth/train -p 'test_*.py'

JPEGs are decoded in the workers; warping happens batched on the GPU (data.warp_batch); workers only read
bytes and labels. Model selection: the held-out loss (a fixed 1,000-sample
subset), never the sweep set or real photos.
"""
import argparse
import json
import math
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from torch.utils.data import DataLoader

from data import (ShardSamples, LandmarkDataset, collate, warp_batch, photometric, load_vertices, index_shards,
                  pair_index, PairDataset, collate_pairs)
from model import LandmarkNet, gaussian_nll


def shards(d):
    return sorted(Path(d).glob('shard-*.tar'))


def cached_index(paths, cache_dir, name):
    """Shard index cached in cache_dir, keyed by the shard files themselves
    (resolved path, size, mtime), so two datasets sharing a cache dir never
    reuse each other's offsets (P2d: the chin run read the nose index once)."""
    import hashlib
    h = hashlib.sha1()
    for p in paths:
        st = Path(p).stat()
        h.update(f'{Path(p).resolve()}|{st.st_size}|{st.st_mtime_ns}\n'.encode())
    cache = Path(cache_dir) / f'index-{name}-{h.hexdigest()[:16]}.npy'
    if cache.exists():
        return np.load(cache)
    idx = index_shards(paths)
    np.save(cache, idx)
    return idx


def to_images(jpgs, theta, size, dev):
    x = jpgs.to(dev, non_blocking=True).float().div_(255)
    return warp_batch(x, theta.to(dev), size)


def resolution_aug(img, prob, gen):
    """With probability `prob` per sample, downsample by a factor in [0.35, 1]
    and upsample back (bilinear): a softer crop, same geometry (labels unchanged)."""
    B, _, S, _ = img.shape
    pick = torch.rand(B, device=img.device, generator=gen) < prob
    out = img.clone()
    for b in torch.nonzero(pick).flatten().tolist():
        f = 0.35 + 0.65 * torch.rand(1, device=img.device, generator=gen).item()
        n = max(8, int(round(S * f)))
        small = F.interpolate(img[b:b + 1], size=(n, n), mode='bilinear', align_corners=False, antialias=True)
        out[b:b + 1] = F.interpolate(small, size=(S, S), mode='bilinear', align_corners=False)
    return out


def consistency_points(V, framing):
    """P2e: the measure points a crop stage owns (measures.measure_points), and
    the outer-canthus pair used to normalise. nose: nasion, tip, subnasale, both
    alae, both alar crests, both inner canthi; chin: the chin vertex."""
    from measures import measure_points
    P = measure_points(V)
    if framing == 'nose':
        pts = [P['nasion'], P['tip'], P['base'], *P['al'], *P['ac'], *P['en']]
    elif framing == 'chin':
        pts = [P['chin']]
    else:
        raise ValueError('consistency needs a crop framing (nose or chin)')
    return pts, P['ex']


def pair_consistency(pxy, xy, vis, M, points, ex, size, eps=0.05):
    """P2e consistency term. pxy, xy: [2P, K, 2] prediction / truth in crop px,
    rows 2q (neutral) and 2q+1 (smiling) = pair q; vis [2P, K]; M [2P, 3, 3]
    source -> crop. Each member's residual is mapped back to source px through
    its own crop matrix, divided by its own true outer-canthus distance (source
    px) and expressed in nominal crop px (x size / NOSE_SIDE); d = neutral -
    smiling. Returns the mean Charbonnier sqrt(|d|^2 + eps^2) - eps over pairs x
    points where both members' labels are visible (0 if there are none)."""
    from data import NOSE_SIDE
    Ainv = torch.linalg.inv(M[:, :2, :2].float())
    r = torch.einsum('bij,bkj->bki', Ainv, (pxy[:, points] - xy[:, points]).float())
    eo = torch.einsum('bij,bj->bi', Ainv, (xy[:, ex[0]] - xy[:, ex[1]]).float()).norm(dim=-1)
    r = r / eo[:, None, None] * (size / NOSE_SIDE)
    d = r[0::2] - r[1::2]
    m = ((vis[0::2][:, points] > 0) & (vis[1::2][:, points] > 0)).float()
    c = (d.pow(2).sum(-1) + eps ** 2).sqrt() - eps
    return (c * m).sum() / m.sum().clamp(min=1)


def losses(model, img, xy, vis, size, vis_weight):
    pxy, logvar, vlog = model(img)
    mask = vis > 0
    nll = gaussian_nll(pxy, logvar, xy, mask, size)
    ce = F.cross_entropy(vlog.reshape(-1, 3).float(), vis.reshape(-1))
    err = (pxy - xy).norm(dim=-1)
    return nll + vis_weight * ce, nll, ce, err, mask, pxy, logvar, vlog


@torch.no_grad()
def evaluate(model, loader, size, dev, vis_weight):
    model.eval()
    tot, n, errs, acc = 0.0, 0, [], []
    for jpgs, theta, xy, vis, key, M in loader:
        img = to_images(jpgs, theta, size, dev)
        xy, vis = xy.to(dev), vis.to(dev)
        with torch.autocast('cuda', dtype=torch.bfloat16, enabled=dev == 'cuda'):
            loss, nll, ce, err, mask, *_ , vlog = losses(model, img, xy, vis, size, vis_weight)
        tot += loss.item() * len(jpgs)
        n += len(jpgs)
        errs.append(err[vis == 2].float().cpu())
        acc.append(((vlog.argmax(-1) > 0) == (vis > 0)).float().mean().item())
    model.train()
    e = torch.cat(errs)
    return {'loss': tot / n, 'median_px': e.median().item(), 'hidden_acc': float(np.mean(acc))}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--train', required=True)
    ap.add_argument('--heldout', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--epochs', type=int, default=30)
    ap.add_argument('--batch', type=int, default=64)
    ap.add_argument('--lr', type=float, default=1e-3)
    ap.add_argument('--wd', type=float, default=1e-4)
    ap.add_argument('--size', type=int, default=256)
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--val-n', type=int, default=1000)
    ap.add_argument('--vis-weight', type=float, default=0.5)
    ap.add_argument('--max-minutes', type=float, default=140)
    ap.add_argument('--limit', type=int, default=0, help='debug: train on the first N samples')
    ap.add_argument('--backbone', default='resnet34')
    ap.add_argument('--width', type=int, default=128)
    ap.add_argument('--seed', type=int, default=0)
    ap.add_argument('--framing', default='full', choices=['full', 'nose', 'chin'], help='full = stage 1, nose = stage 2 crop, chin = stage 3 crop')
    ap.add_argument('--roll', type=float, default=12.0, help='stage-1 roll jitter, degrees (P2 run1: 12)')
    ap.add_argument('--init', help='warm start: load model weights from this checkpoint (P2d stage 2d)')
    ap.add_argument('--res-aug', type=float, default=0.0,
                    help='probability of downsampling a training crop by [0.35, 1] and upsampling back (P2d)')
    ap.add_argument('--closeup', type=float, default=0.0, help='stage-1 share of x[1.2,1.9] close-ups (P2 run1: 0)')
    ap.add_argument('--pairs', help='P2e: --pair-expression shards (neutral/smiling pairs); an epoch = one pass over the pairs')
    ap.add_argument('--pairs-per-batch', type=int, default=16, help='P2e: pairs per batch; the rest of --batch is unpaired --train samples')
    ap.add_argument('--consist', type=float, default=0.0, help='P2e: weight lambda of the pair consistency term')
    ap.add_argument('--pair-heldout', help='P2e: held-out pair shards; pair scores (pair_eval.py) are logged every epoch')
    ap.add_argument('--pair-limit', type=int, default=0, help='P2e: score only the first N held-out pairs (dry runs)')
    ap.add_argument('--device', default='cuda', help='cuda, or cpu for a local smoke run')
    ap.add_argument('--log-every', type=int, default=100)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(a.seed)
    dev = a.device
    cuda = dev == 'cuda'
    V = load_vertices()
    tr_paths, ho_paths = shards(a.train), shards(a.heldout)
    tr = ShardSamples(tr_paths, cached_index(tr_paths, out.parent, 'train'))
    ho = ShardSamples(ho_paths, cached_index(ho_paths, out.parent, 'heldout'))
    if a.limit:
        tr.index = tr.index[:a.limit]
    val_idx = np.random.default_rng(1).permutation(len(ho))[:a.val_n]
    kw = dict(framing=a.framing, roll=a.roll, closeup=a.closeup, named=V['named'])
    ds = LandmarkDataset(tr, V['mirror'], a.size, train=True, seed=a.seed, **kw)
    vds = torch.utils.data.Subset(LandmarkDataset(ho, V['mirror'], a.size, train=False, **kw), val_idx)
    lw = dict(num_workers=a.workers, drop_last=True, persistent_workers=False, pin_memory=cuda,
              **(dict(prefetch_factor=4) if a.workers else {}))
    if a.pairs:
        # P2e: each batch = pairs_per_batch pairs (members interleaved, first) + unpaired --train samples.
        pr_paths = shards(a.pairs)
        pr = ShardSamples(pr_paths, cached_index(pr_paths, out.parent, 'pairs'))
        pidx = pair_index(pr.index)
        if a.limit:
            pidx = pidx[:a.limit]
        pds = PairDataset(LandmarkDataset(pr, V['mirror'], a.size, train=True, seed=a.seed + 1, **kw), pidx)
        cpoints, cex = consistency_points(V, a.framing)
        unpaired = a.batch - 2 * a.pairs_per_batch
        if unpaired < 0:
            raise ValueError('--batch must hold 2 x --pairs-per-batch')
        ploader = DataLoader(pds, batch_size=a.pairs_per_batch, shuffle=True, collate_fn=collate_pairs, **lw)
        loader = DataLoader(ds, batch_size=unpaired, shuffle=True, collate_fn=collate, **lw) if unpaired else None
        steps_per_epoch = len(ploader)
    else:
        if a.consist:
            raise ValueError('--consist needs --pairs')
        loader = DataLoader(ds, batch_size=a.batch, shuffle=True, collate_fn=collate, **lw)
        steps_per_epoch = len(loader)
    vloader = DataLoader(vds, batch_size=a.batch, shuffle=False, num_workers=a.workers, collate_fn=collate)
    model = LandmarkNet(len(V['ids']), width=a.width, backbone=a.backbone)
    if a.init:
        model.load_state_dict(torch.load(a.init, map_location='cpu', weights_only=False)['model'])
    model = model.to(dev).to(memory_format=torch.channels_last)
    decay = [p for n, p in model.named_parameters() if p.ndim > 1 and 'embed' not in n]
    no_decay = [p for n, p in model.named_parameters() if not (p.ndim > 1 and 'embed' not in n)]
    opt = torch.optim.AdamW([{'params': decay, 'weight_decay': a.wd}, {'params': no_decay, 'weight_decay': 0}], lr=a.lr)
    steps = a.epochs * steps_per_epoch
    warm = min(1000, steps // 20)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: min(1, (s + 1) / warm) * 0.5 * (1 + math.cos(math.pi * min(1, s / steps))))
    gen = torch.Generator(device=dev).manual_seed(a.seed)
    mem = lambda f: f() / 2**30 if cuda else 0.0
    cycle = [0]

    def batches(epoch):
        """(images, xy, vis, M, n_pair_rows) per step; pair rows come first."""
        if not a.pairs:
            for jpgs, theta, xy, vis, key, M in loader:
                yield to_images(jpgs, theta, a.size, dev), xy, vis, M, 0
            return
        pds.base.epoch = epoch
        it = None
        for pj, pt, pxy_, pv, pk, pM in ploader:
            imgs, xys, viss, Ms = [to_images(pj, pt, a.size, dev)], [pxy_], [pv], [pM]
            if loader is not None:
                try:
                    u = next(it) if it is not None else None
                except StopIteration:
                    u = None
                if u is None:  # (re)start the unpaired stream with a fresh jitter epoch
                    ds.epoch = 1000 * cycle[0] + epoch
                    cycle[0] += 1
                    it = iter(loader)
                    u = next(it)
                uj, ut, uxy, uv, uk, uM = u
                imgs.append(to_images(uj, ut, a.size, dev))
                xys.append(uxy), viss.append(uv), Ms.append(uM)
            yield torch.cat(imgs), torch.cat(xys), torch.cat(viss), torch.cat(Ms), 2 * len(pj)
    (out / 'args.json').write_text(json.dumps(vars(a), indent=1))
    log = open(out / 'log.jsonl', 'a')
    t0 = time.time()
    best = math.inf
    step = 0
    stop = False
    for epoch in range(a.epochs):
        ds.epoch = epoch
        tl = time.time()
        for img, xy, vis, M, npair in batches(epoch):
            if a.res_aug > 0:
                img = resolution_aug(img, a.res_aug, gen)
            img = photometric(img, gen).contiguous(memory_format=torch.channels_last)
            xy, vis = xy.to(dev, non_blocking=True), vis.to(dev, non_blocking=True)
            with torch.autocast('cuda', dtype=torch.bfloat16, enabled=cuda):
                loss, nll, ce, err, mask, pxy, *_ = losses(model, img, xy, vis, a.size, a.vis_weight)
            cons = torch.zeros((), device=dev)
            if npair:
                cons = pair_consistency(pxy[:npair], xy[:npair], vis[:npair], M[:npair].to(dev), cpoints, cex, a.size)
                loss = loss + a.consist * cons
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5.0)
            opt.step()
            sched.step()
            step += 1
            if step % a.log_every == 0:
                rec = {'step': step, 'epoch': epoch, 'loss': loss.item(), 'nll': nll.item(), 'ce': ce.item(),
                       'consist': cons.item(), 'median_px': err[vis == 2].median().item(), 'lr': sched.get_last_lr()[0],
                       'it_s': a.log_every / (time.time() - tl), 'mem_alloc_gb': mem(torch.cuda.max_memory_allocated),
                       'mem_reserved_gb': mem(torch.cuda.max_memory_reserved), 'minutes': (time.time() - t0) / 60}
                tl = time.time()
                log.write(json.dumps(rec) + '\n')
                log.flush()
                if not math.isfinite(rec['loss']):
                    raise RuntimeError('non-finite loss')
            if (time.time() - t0) / 60 > a.max_minutes:
                stop = True
                break
        v = evaluate(model, vloader, a.size, dev, a.vis_weight)
        rec = {'epoch': epoch, 'step': step, 'heldout': v, 'minutes': (time.time() - t0) / 60,
               'mem_reserved_gb': mem(torch.cuda.max_memory_reserved)}
        if a.pair_heldout:
            import pair_eval
            model.eval()
            rec['pair_heldout'] = pair_eval.pair_scores(model, a.size, a.pair_heldout, a.framing, V, dev, a.pair_limit)
            model.train()
        log.write(json.dumps(rec) + '\n')
        log.flush()
        ck = {'model': model.state_dict(), 'epoch': epoch, 'step': step, 'heldout': v, 'args': vars(a)}
        torch.save(ck, out / 'last.pt')
        if v['loss'] < best:
            best = v['loss']
            torch.save(ck, out / 'best.pt')
        if epoch == 0:
            torch.save(ck, out / 'epoch0.pt')
        if stop:
            break
    log.write(json.dumps({'done': True, 'minutes': (time.time() - t0) / 60, 'steps': step,
                          'planned_steps': steps, 'best_heldout_loss': best}) + '\n')
    log.close()


if __name__ == '__main__':
    main()
