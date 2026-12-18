"""Dense rig-vertex landmark network (Wood et al. 2022 style outputs).

ResNet-34 trunk (random init: no ImageNet weights, so the model carries no
third-party data terms) -> FPN decoder to stride 4 -> one heatmap per vertex
-> soft-argmax (x, y). Per-vertex log-variance and 3-way visibility come from
the decoder features pooled under each vertex's own (detached) heatmap plus a
learned per-vertex embedding.
"""
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision

MEAN = torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1)
STD = torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1)


def soft_argmax(logits, stride):
    """logits [B, K, h, w] -> (xy [B, K, 2] in input-pixel corner coordinates, probs).

    Cell (i, j) covers input pixels [stride*j, stride*(j+1)) horizontally, so
    its centre is stride*(j + 0.5)."""
    B, K, h, w = logits.shape
    p = torch.softmax(logits.float().flatten(2), -1).view(B, K, h, w)
    xs = (torch.arange(w, device=logits.device, dtype=torch.float32) + 0.5) * stride
    ys = (torch.arange(h, device=logits.device, dtype=torch.float32) + 0.5) * stride
    x = (p.sum(2) * xs).sum(-1)
    y = (p.sum(3) * ys).sum(-1)
    return torch.stack([x, y], -1), p


def conv_bn(i, o, k=3):
    return nn.Sequential(nn.Conv2d(i, o, k, padding=k // 2, bias=False), nn.BatchNorm2d(o), nn.ReLU(inplace=True))


class LandmarkNet(nn.Module):
    def __init__(self, n_points=607, width=256, feat=64, backbone='resnet34'):
        super().__init__()
        r = getattr(torchvision.models, backbone)(weights=None)
        chans = [64, 128, 256, 512] if backbone in ('resnet18', 'resnet34') else [256, 512, 1024, 2048]
        self.stem = nn.Sequential(r.conv1, r.bn1, r.relu, r.maxpool)
        self.layers = nn.ModuleList([r.layer1, r.layer2, r.layer3, r.layer4])
        self.lateral = nn.ModuleList([nn.Conv2d(c, width, 1) for c in chans])
        self.smooth = nn.ModuleList([conv_bn(width, width) for _ in range(3)])
        self.head = nn.Sequential(conv_bn(width, width), conv_bn(width, width))
        self.heat = nn.Conv2d(width, n_points, 1)
        self.feat = nn.Conv2d(width, feat, 1)
        self.embed = nn.Parameter(torch.zeros(n_points, feat))
        self.point = nn.Sequential(nn.Linear(feat, 128), nn.ReLU(inplace=True), nn.Linear(128, 4))
        nn.init.normal_(self.embed, std=0.02)
        with torch.no_grad():
            self.point[-1].bias.copy_(torch.tensor([-7.0, 0.0, 0.0, 0.0]))
        self.stride = 4
        self.n_points = n_points

    def forward(self, x):
        """x: [B,3,S,S] in [0,1]. Returns xy [B,K,2] (input pixels), logvar [B,K]
        (log variance of each coordinate in units of the input size, squared),
        vis logits [B,K,3]."""
        x = (x - MEAN.to(x)) / STD.to(x)
        f = self.stem(x)
        feats = []
        for layer in self.layers:
            f = layer(f)
            feats.append(f)
        p = self.lateral[3](feats[3])
        for i in (2, 1, 0):
            p = F.interpolate(p, size=feats[i].shape[-2:], mode='nearest') + self.lateral[i](feats[i])
            p = self.smooth[i](p)
        h = self.head(p)
        xy, prob = soft_argmax(self.heat(h), self.stride)
        fm = self.feat(h).float()
        pooled = torch.einsum('bkhw,bchw->bkc', prob.detach(), fm) + self.embed
        out = self.point(pooled)
        return xy, out[..., 0].clamp(-16, 4), out[..., 1:]


def gaussian_nll(xy, logvar, target, mask, size):
    """Isotropic 2-D Gaussian NLL (constant dropped) on coordinates normalised
    by the input size: 0.5*|d|^2*exp(-s) + s, mean over masked points."""
    d2 = (((xy - target) / size) ** 2).sum(-1)
    nll = 0.5 * d2 * torch.exp(-logvar) + logvar
    m = mask.float()
    return (nll * m).sum() / m.sum().clamp(min=1)
