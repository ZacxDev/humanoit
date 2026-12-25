"""Local review of opening-study outputs. No model calls or network access."""
import hashlib
import json
import os
import secrets
import sys
from collections import Counter
from pathlib import Path
from statistics import mean

from PIL import Image
from opening_confirmation import check_card,confirm,errors,gap,lock_entry,opportunity,panel_vote,span,summary

os.umask(0o077)
root,action=Path(sys.argv[1]),sys.argv[2]
def load(p):
    return json.loads(p.read_text())
def save(p,obj):
    with p.open('x') as stream:
        json.dump(obj,stream,indent=1)
def majority(values):
    value,n=Counter(values).most_common(1)[0]
    return value if n>=2 else '?'

refs=load(root/'marks.json')
digest=hashlib.sha256((root/'marks.json').read_bytes())
final=root.name=='final'
if root.name not in ('dev','final') or len(refs)!=(44 if final else 29):
    raise ValueError('Expected dev (29) or final (44)')
groups=Counter()
for k,t in refs.items():
    if not k.replace('_','').replace('-','').isalnum():raise ValueError(k)
    groups[t['group']]+=1
    if t['group'] not in ('closed','short','left','right','cavity','lower','other'):raise ValueError(k)
    if len(t['gaps'])!=7 or not all(0<=v<=1 for v in t['gaps']):raise ValueError(k)
    a=t['band']
    if not 0<=a['span']<=1 or (a['span'] and not (-.5<=a['centroid']<=.5 and 0<=a['leftFraction']<=1)):raise ValueError(k)
    if t['group']=='closed' and (a['span'] or any(t['gaps'])):raise ValueError(k)
    if t['group'] in ('left','right','short') and not a['span']:raise ValueError(k)
    if t['group'] in ('cavity','lower') and not t.get('open'):raise ValueError(k)
    if t['group']=='lower' and not t.get('lower'):raise ValueError(k)
    photo=root/'images'/(k+'.jpg')
    digest.update(hashlib.sha256(photo.read_bytes()).digest())
digest=digest.hexdigest()
# Amended 2026-12-25 before any final fit: three independent source-only readers relabelled
# s_018/s_020/s_024 (unilateral -> short) and swapped s_029/s_038 (cavity <-> lower); none of the
# 18 reserves read as unilateral, so the strata follow the resolved labels. Side accuracy is
# descriptive only (5 unilateral rows cannot meet 6/8).
if final and groups!=Counter(closed=8,short=11,left=2,right=3,cavity=10,lower=10):
    raise ValueError(groups)
if action=='freeze':
    print(groups)
    save(root/'lock.json',digest)
    if not final:
        (root/'targets').mkdir()
        for k,t in refs.items():save(root/'targets'/(k+'.json'),t)
    sys.exit()
if load(root/'lock.json')!=digest:raise ValueError('Changed targets')
if not final and any(load(root/'targets'/(k+'.json'))!=t for k,t in refs.items()):
    raise ValueError('Changed oracle marks')
if action=='validate':
    print('\n'.join(refs))
    sys.exit()
arm=sys.argv[3]
if arm!='auto' and (arm not in ('oracle','preview') or final):raise ValueError('Invalid arm')
def check_arm(data):
    if data['oracle']!=(arm=='oracle') or data.get('preview',False)!=(arm=='preview'):
        raise ValueError('Wrong study arm')
run=root/arm
if action=='cards':
    cards=run/'cards'
    cards.mkdir()
    keys={}
    locked={}
    for k in refs:
        data=load(run/k/'seam.json')
        check_arm(data)
        sheet=Image.open(run/k/'sheet.png')
        if sheet.size!=(1200,760):raise ValueError(k)
        flip=secrets.randbelow(2)
        if flip:
            a=sheet.crop((400,0,800,760))
            sheet.paste(sheet.crop((800,0,1200,760)),(400,0))
            sheet.paste(a,(800,0))
        name=secrets.token_hex(8)+'.png'
        sheet.save(cards/name)
        keys[name]=[k,'A' if flip else 'B']
        if final:
            locked[k]=lock_entry(run,k,name,keys[name][1],refs[k],data)
    if final:
        save(run/'opportunities.json',locked)
    save(run/'key.json',keys)
    sys.exit()
if action!='score':raise ValueError(action)
keys=load(run/'key.json')
if len(keys)!=len(refs) or any(Path(name).name!=name or choice not in ('A','B')
                              for name,(_,choice) in keys.items()):
    raise ValueError('Invalid key')
locked=load(run/'opportunities.json') if final else None
rows=[]
votes=[load(run/f'r{i}.json') for i in (1,2,3)]
if any(set(v)!=set(keys) for v in votes) or {k for k,_ in keys.values()}!=set(refs):raise ValueError('Incomplete panels')
wins=correct=nside=changed=opened=closed=0
pairs=[];harm=[];unclear=[]
for name,(k,chosen) in keys.items():
    answers=[v[name] for v in votes]
    if any(len(v)!=7 or v[0] not in ('A','B','tie','?') or
           any(v[j] not in ('left','right','both','none','?') for j in (1,4)) or
           any(v[j] not in ('yes','no','?') for j in (2,3,5,6)) for v in answers):raise ValueError(name)
    win,*f=map(majority,zip(*answers))
    old,new=(f[:3],f[3:]) if chosen=='B' else (f[3:],f[:3])
    t=refs[k];group=t['group']
    data=load(run/k/'seam.json')
    check_arm(data)
    if final and lock_entry(run,k,name,chosen,t,data)!=locked[k]:
        raise ValueError('Changed locked evidence '+k)
    identical=check_card(run,k,name,chosen)
    r=data['result']
    a,b=r['original'],r['final']
    if not r['changed'] and (not identical or a!=b):
        raise ValueError('Retained fit changed '+k)
    raw=panel_vote(win,chosen,True,False)
    vote=panel_vote(win,chosen,r['changed'],identical)
    if identical and win in ('A','B'):
        print('Identical-panel preference',k,win,raw)
    rows.append(dict(group=group,direction=opportunity(t,a),
                     before=errors(t,data['photo'],a),after=errors(t,data['photo'],b),
                     motion=(gap(b)-gap(a),span(b)-span(a)),raw=raw,vote=vote))
    delta=mean(b['gaps'])-mean(a['gaps'])
    changed+=r['changed']
    opened+=delta>0
    closed+=delta<0
    if group in ('closed','short','left','right'):
        wins+=vote=='win'
        if group in ('left','right'):
            nside+=1
            correct+=new[0]==group
        pairs.append([rows[-1]['before'],rows[-1]['after']])
    if group in ('cavity','lower'):
        if '?' in [old[1],new[1]] or (group=='lower' and '?' in (old[2],new[2])):unclear.append(k)
        if (old[1]=='yes' and new[1]=='no') or (group=='lower' and old[2]=='yes' and new[2]=='no'):harm.append(k)
if not pairs:raise ValueError('No eligible targets')
a,b=[[mean(col) for col in zip(*rows)] for rows in zip(*pairs)]
passed=(len(pairs)>=(24 if final else 6) and wins*3>=2*len(pairs) and (not final or correct>=6)
        and a[0]>0 and a[1]>0 and b[0]<=.70*a[0] and b[1]<=.75*a[1] and b[2]<=a[2]+.005
        and not harm and not unclear and (final or (opened and closed)))
print('wins',wins,len(pairs),'correct side',correct,nside,'changed',changed,'wider/narrower gap',opened,closed)
print('span, gap, corner MAEs',a,b,'harm',harm,'unresolved',unclear)
if final:
    print('Legacy all-24 verdict','PASS' if passed else 'STOP')
    print('Side criterion',correct>=6)
    result=confirm(rows,harm,unclear)
    passed=result['opening']=='PASS'
else:
    # Descriptive only. Stage 2 keeps its original decision.
    summary('Exploratory all',rows)
    for direction in ('opening','closing'):
        summary('Exploratory '+direction,[r for r in rows if r['direction']==direction])
print('PASS' if passed else 'STOP')
if not passed:sys.exit(1)
