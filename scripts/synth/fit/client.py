"""Python side of server.mjs: one render-server process, JSON lines over its stdin/stdout."""
import base64
import json
import os
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent


class RenderServer:
    def __init__(self, size=512, hdri='/tmp/hd-nose-synth/p1/hdri', split='train', gpu='vulkan', log=None):
        env = dict(os.environ)
        env.setdefault('HUMANOIT_URL', 'http://127.0.0.1:5884/')
        cmd = ['node', str(HERE / 'server.mjs'), '--size', str(size), '--hdri', hdri, '--split', split, '--gpu', gpu]
        self.p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log or subprocess.DEVNULL,
                                  text=True, env=env, bufsize=1)
        self.info = json.loads(self._line())
        if not self.info.get('ready'):
            raise RuntimeError(f'render server not ready: {self.info}')
        self.n = 0

    def _line(self):
        line = self.p.stdout.readline()
        if not line:
            raise RuntimeError(f'render server exited (rc {self.p.poll()})')
        return line

    def call(self, fn, **args):
        self.n += 1
        self.p.stdin.write(json.dumps({'id': self.n, 'fn': fn, 'args': args}) + '\n')
        self.p.stdin.flush()
        r = json.loads(self._line())
        if r.get('id') != self.n:
            raise RuntimeError(f'out-of-order reply {r.get("id")} != {self.n}')
        if 'error' in r:
            raise RuntimeError(f'{fn}: {r["error"]}')
        return r['result']

    def views(self, override, kinds=('normal', 'nose', 'chin'), augment=False, noise_seed=None):
        out = self.call('views', override=override, kinds=list(kinds), augment=augment, noiseSeed=noise_seed)
        for v in out.values():
            v['jpeg'] = base64.b64decode(v.pop('image'))
        return out

    def close(self):
        if self.p.poll() is None:
            self.p.stdin.close()
            try:
                self.p.wait(60)
            except subprocess.TimeoutExpired:
                self.p.kill()
