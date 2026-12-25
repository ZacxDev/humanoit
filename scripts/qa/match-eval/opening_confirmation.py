"""Pre-specified directional tests on the independent auto panel."""
from collections import Counter
from hashlib import sha256
from math import comb, isfinite
from statistics import mean

from PIL import Image

EPS=1e-12

def gap(row):
    values=row['gaps']
    if len(values)!=7 or not all(isfinite(x) for x in values):
        raise ValueError('Incomplete seven-gap profile')
    return mean(max(0,x) for x in values)

def span(row):
    value=row['teeth']['all']['span']
    if not isfinite(value) or value<0:
        raise ValueError('Invalid enamel span')
    return value

def opportunity(target,current):
    deficit=gap(target)-gap(current)
    if deficit>=.02-EPS:
        return 'opening'
    if target['group'] in ('closed','short') and (
            deficit<=-.02+EPS or span(current)-target['band']['span']>=.10-EPS):
        return 'closing'
    return None

def errors(target,photo,row):
    gap(row)
    result=(abs(span(row)-target['band']['span']),
            mean(abs(max(0,u)-v) for u,v in zip(row['gaps'],target['gaps'],strict=True)),
            mean(abs(row['corners'][k]-photo['corners'][k]) for k in 'LR'))
    if not all(map(isfinite,result)):
        raise ValueError('Nonfinite errors')
    return result

def lock_entry(run,key,name,chosen,target,data):
    # Keep the denominator independent of selection and votes.
    paths=[run/key/'seam.json',run/key/'sheet.png',run/'cards'/name]
    return [opportunity(target,data['result']['original']),name,chosen,
            *[sha256(p.read_bytes()).hexdigest() for p in paths]]

def check_card(run,key,name,chosen):
    with Image.open(run/key/'sheet.png') as sheet,Image.open(run/'cards'/name) as card:
        if sheet.size!=(1200,760) or card.size!=sheet.size:
            raise ValueError('Invalid sheet dimensions')
        def panels(im):
            return [im.crop((x,0,x+400,760)).convert('RGBA').tobytes() for x in (0,400,800)]
        source,old,new=panels(sheet)
        expected=[source,new,old] if chosen=='A' else [source,old,new]
        if panels(card)!=expected:
            raise ValueError('Card does not match key '+key)
        return old==new

def panel_vote(vote,chosen,changed,identical):
    if not changed or identical:
        return 'tie'
    if vote in ('A','B'):
        return 'win' if vote==chosen else 'loss'
    return vote

def tail(n,wins):
    return sum(comb(n,i) for i in range(wins,n+1))/2**n

def verdict(direction,n,wins,before,after,motion,safe):
    if n<10:
        return 'INCONCLUSIVE'
    if (not safe or 3*wins<2*n or tail(n,wins)>.05 or before[1]<=0 or
            after[1]>.75*before[1]+EPS or after[2]>before[2]+.005+EPS):
        return 'STOP'
    if direction=='opening':
        passed=motion[0]>0 and after[0]<=before[0]+.02+EPS
    else:
        passed=min(motion)<0 and before[0]>0 and after[0]<=.7*before[0]+EPS
    return 'PASS' if passed else 'STOP'

def summary(label,rows):
    if not rows:
        print(label,'n=0')
        return 0,None,None,None
    votes=Counter(r['vote'] for r in rows)
    means=lambda k:tuple(map(mean,zip(*(r[k] for r in rows))))
    a,b,motion=map(means,('before','after','motion'))
    print(label,'n',len(rows),'raw',dict(Counter(r['raw'] for r in rows)),
          'adjusted',dict(votes),'MAEs',a,b,'gap/span motion',motion)
    return votes['win'],a,b,motion

def confirm(rows,harm,unclear):
    _,a,b,_=summary('all',rows)
    safe=(not harm and not unclear and b[0]<=a[0]+.02+EPS and
          b[1]<=a[1]+EPS and b[2]<=a[2]+.005+EPS)
    print('Common safeguards',safe)
    for group in sorted({r['group'] for r in rows}):
        summary(group,[r for r in rows if r['group']==group])
    results={}
    for direction in ('opening','closing'):
        eligible=[r for r in rows if r['direction']==direction]
        wins,old,new,motion=summary(direction,eligible)
        status=verdict(direction,len(eligible),wins,old,new,motion,safe)
        if direction=='closing' and results['opening']!='PASS':
            status='NOT TESTED'
        results[direction]=status
        print(direction,status,'one-sided tail',tail(len(eligible),wins) if eligible else None)
    return results
