# usage: rigsheet.py <dir> <out.png> <prefix,prefix,...>  rows = variants matching prefixes, cols = 7 characters
import sys,os,json
from PIL import Image,ImageDraw
d,out,pre=sys.argv[1],sys.argv[2],sys.argv[3].split(',')
ids=['default','lena','orion','mira','kai','noa','ari']
names=sorted({f.split('~')[1][:-4] for f in os.listdir(d)});names=[n for n in names if any(n.startswith(p) for p in pre)]
gaps=json.load(open(sys.argv[4]))['out'] if len(sys.argv)>4 else {}
c=192;im=Image.new('RGB',(150+7*c,len(names)*(c+4)),'white');g=ImageDraw.Draw(im)
for r,n in enumerate(names):
    g.text((4,r*(c+4)+c//2),n,fill='black')
    for k,i in enumerate(ids):
        p=f'{d}/{i}~{n}.png'
        if os.path.exists(p):im.paste(Image.open(p),(150+k*c,r*(c+4)))
        gp=gaps.get(f'{i}~{n}',{}).get('gap')
        g.text((152+k*c,r*(c+4)+2),f'{i} g{gp}',fill='yellow')
im.save(out);print(out,im.size)
