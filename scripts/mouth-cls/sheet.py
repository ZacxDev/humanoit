# usage: sheet.py <synthDir> <out.png> [perClass] [seed] [filter-variant-substring]
# grid: one block per state, central 96 crop (the runtime crop), x2 zoom, caption seed/variant/identity/gap
import sys,json,numpy as np,random
from PIL import Image,ImageDraw
d,out=sys.argv[1],sys.argv[2];per=int(sys.argv[3]) if len(sys.argv)>3 else 12;rs=int(sys.argv[4]) if len(sys.argv)>4 else 0
rows=[json.loads(l) for l in open(d+'/meta.jsonl')];ok=[r for r in rows if r['ok']]
crops=np.memmap(d+'/crops.u8',np.uint8,'r').reshape(-1,120,120,3);assert len(crops)==len(ok),(len(crops),len(ok))
random.seed(rs);S=['closed','upper','bite','open'];cols=12;Z=2;c=96*Z
blocks=[]
for s in S:
    idx=[i for i,r in enumerate(ok) if r['state']==s];idx=random.sample(idx,min(per,len(idx)))
    blocks.append((s,idx))
H=sum((len(ix)+cols-1)//cols for _,ix in blocks)
im=Image.new('RGB',(cols*c,H*(c+14)),'white');g=ImageDraw.Draw(im);y=0
for s,ix in blocks:
    for k,i in enumerate(ix):
        x=(k%cols)*c;yy=y+(k//cols)*(c+14)
        im.paste(Image.fromarray(np.ascontiguousarray(crops[i][12:108,12:108])).resize((c,c),Image.NEAREST),(x,yy))
        m=ok[i]['meta'];g.text((x+2,yy+c),f"{ok[i]['seed']} {ok[i]['variant']} {m['id'][:4]} g{m['gap']}",fill='black')
    y+=((len(ix)+cols-1)//cols)*(c+14)
im.save(out);print(out,im.size)
