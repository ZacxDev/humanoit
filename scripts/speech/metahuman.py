"""Run local UE5.9 Speech2Face models with their original control order and fitted DNA."""
from pathlib import Path
import os, re, struct, sys, json
import numpy as np
import onnxruntime as ort
ASSETS=Path(os.environ.get('HUMANOIT_HOME') or Path.home()/'Humanoit')/'PrivateAssets/Speech'
if not ASSETS.is_absolute():sys.exit('HUMANOIT_HOME requires an absolute path.')
EPIC=ASSETS/'epic'

class Reader:
    """Length-prefixed fields in the local face mapping."""
    def __init__(self,path):
        self.data=path.read_bytes()
        self.offset=0

    def count(self):
        n=struct.unpack_from('<I',self.data,self.offset)[0]
        self.offset+=4
        return n

    def array(self,dtype):
        size=self.count()
        values=np.frombuffer(self.data,dtype,size,self.offset)
        self.offset+=values.nbytes
        return values

    def string(self):
        return self.array('u1').tobytes().decode()

    def strings(self):
        return [self.string() for _ in range(self.count())]

def session(kind):
    asset=(EPIC/'data'/f'NNE_AudioDrivenAnimation_{kind}.uasset').read_bytes()
    p=asset.index(b'onnx\0')+5
    length=struct.unpack_from('<Q',asset,p)[0]
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=5
    return ort.InferenceSession(asset[p+8:p+8+length],sess_options=opts,providers=['CPUExecutionProvider'])

def names(key):
    text=(EPIC/'Source/MetaHumanSpeech2Face/Private/DataDefs.h').read_text()
    return re.findall(r'"([^"]+)"',text.split(' '+key+' = {',1)[1].split('}',1)[0])

def dna(values,keys):
    r=Reader(ASSETS/'face.bin')
    r.string()
    gui=r.strings()
    raw=[v.removeprefix('CTRL_expressions.') for v in r.strings()][:251]
    idx,dst,lo,hi,m,c=[r.array(t) for t in ('u2','u2','f4','f4','f4','f4')]
    out=np.zeros((len(values),len(raw)))
    for source,target,low,high,slope,intercept in zip(idx,dst,lo,hi,m,c):
        if target>=len(raw) or gui[source] not in keys:continue
        v=np.clip(values[:,keys.index(gui[source])],-1,1)
        out[:,target]+=np.where((v>=low)&(v<=high),v*slope+intercept,0)
    return raw,np.clip(out,0,1)

def solve(x,encoder,decoder,keys,mood=-1):
    n=len(x)//320
    features=np.concatenate([encoder.run(None,{'audio_signal':x[None,i:min(i+480000,n*320)]})[0]
                             for i in range(0,n*320,480000)],axis=1)
    face,blink,head=decoder.run(None,{'Z':features,'style_id':np.array([mood],'i'),
                                    'emotion_scalar.1':np.array([1.0],'f')})
    assert face.shape==(1,n,81)
    for j,k in enumerate(names('BlinkRigControlNames')):face[0,:,keys.index(k)]=blink[0,:,j]
    raw,values=dna(face[0],keys)
    assert np.isfinite(values).all()
    return raw,values,face,blink,head

def bake():
    # Only mono 16 kHz PCM crosses the loopback connection. No user paths.
    x=np.frombuffer(sys.stdin.buffer.read(),dtype='<f4')
    if not 320<=len(x)<=16000*600 or not np.isfinite(x).all():
        raise ValueError('Invalid PCM')
    encoder=session('AudioEncoder')
    decoder=session('AnimationDecoder')
    keys=names('RigControlNames')
    n=len(x)//320
    # Limit decoder attention memory for long dialogue. Overlap the windows
    # by two seconds and crossfade their shared control frames.
    step,overlap=1400,100
    values=np.empty((n,251),dtype=np.float32)
    for start in range(0,n,step):
        end=min(n,start+step+overlap)
        raw,block,*_=solve(x[start*320:end*320],encoder,decoder,keys)
        if start:
            fade=np.linspace(0,1,overlap)[:,None]
            block[:overlap]=values[start:start+overlap]*(1-fade)+block[:overlap]*fade
        values[start:end]=block
        if end==n:break
    active=np.flatnonzero(np.any(values>0,axis=0))
    header=json.dumps([raw[i] for i in active]).encode()
    out=sys.stdout.buffer
    out.write(struct.pack('<4sIII',b'UHV1',len(x),len(header),len(active)))
    out.write(header)
    out.write(np.rint(values[:,active]*65535).astype('<u2').tobytes())

if __name__=='__main__':
    if sys.argv[1:]!=['--pcm']:
        sys.exit('Expected --pcm with mono 16 kHz float32 audio on stdin.')
    bake()
