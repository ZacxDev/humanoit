import unittest
from opening_confirmation import opportunity, verdict, tail, panel_vote

def sample(gap=.10,span=.4):
    return dict(gaps=[gap]*7,teeth={'all':{'span':span}},corners={'L':0,'R':0})

class Confirmation(unittest.TestCase):
    def test_opportunities(self):
        target=dict(group='short',band={'span':.4},gaps=[.10]*7)
        self.assertEqual(opportunity(target,sample(.08,.6)),'opening')
        self.assertEqual(opportunity(target,sample(.081)),None)
        self.assertEqual(opportunity(target,sample(.12)),'closing')
        self.assertEqual(opportunity(target,sample(.1,.50)),'closing')
        self.assertEqual(opportunity(target,sample(.119,.499)),None)
        self.assertIsNone(opportunity(dict(target,group='lower'),sample(.2,.8)))
        self.assertEqual(opportunity(dict(target,group='lower'),sample(.06)),'opening')

    def test_same_pixels(self):
        self.assertEqual(panel_vote('B','B',False,True),'tie')
        self.assertEqual(panel_vote('B','B',True,True),'tie')
        self.assertEqual(panel_vote('B','B',True,False),'win')
        self.assertEqual(panel_vote('A','B',True,False),'loss')
        self.assertEqual(panel_vote('?','B',True,False),'?')

    def test_exact_gate(self):
        self.assertEqual(tail(10,9),11/1024)
        def check(n=10,w=9,after=(.12,.075,.015),motion=(.03,0),safe=True,direction='opening'):
            return verdict(direction,n,w,(.1,.1,.01),after,motion,safe)
        self.assertEqual(check(),'PASS')
        self.assertEqual(check(9,9),'INCONCLUSIVE')
        self.assertEqual(check(w=8),'STOP')
        self.assertEqual(check(w=19,n=30),'STOP')
        self.assertEqual(check(safe=False),'STOP')
        self.assertEqual(check(motion=(0,0)),'STOP')
        for after in [(.121,.075,.015),(.12,.076,.015),(.12,.075,.016)]:
            self.assertEqual(check(after=after),'STOP')
        self.assertEqual(check(direction='closing',after=(.07,.075,.015),motion=(0,-.2)),'PASS')
        self.assertEqual(check(direction='closing',after=(.071,.075,.015),motion=(0,-.2)),'STOP')


class Panel(unittest.TestCase):
    def test_frozen_panel(self):
        import json
        import subprocess
        import sys
        import tempfile
        from pathlib import Path
        from PIL import Image

        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)/'final'
            (root/'images').mkdir(parents=True)
            arm=root/'auto'
            refs={}
            groups=['closed']*8+['short']*11+['left']*2+['right']*3+['lower']*10+['cavity']*10
            for i,group in enumerate(groups):
                k='fixture'+str(i)
                (root/'images'/(k+'.jpg')).write_bytes(bytes([i]))
                g=0 if group=='closed' else .1
                refs[k]=dict(group=group,band=dict(span=0 if g==0 else .4,centroid=0,leftFraction=.5),
                             gaps=[g]*7,open=i>=24,lower=group=='lower')
                path=arm/k
                path.mkdir(parents=True)
                changed=i>=24
                a=sample(.05 if changed else g,refs[k]['band']['span'])
                b=sample(g,refs[k]['band']['span'])
                data=dict(photo=b,oracle=False,result=dict(changed=changed,original=a,final=b))
                (path/'seam.json').write_text(json.dumps(data))
                im=Image.new('RGB',(1200,760))
                if changed:im.paste('red',(800,0,1200,760))
                im.save(path/'sheet.png')
            (root/'marks.json').write_text(json.dumps(refs))
            def run(*args,status=0):
                cmd=[sys.executable,'-B',str(Path(__file__).with_name('opening-review.py')),str(root),*args]
                r=subprocess.run(cmd,capture_output=True,text=True)
                self.assertEqual(r.returncode,status,r.stdout+r.stderr)
                return r.stdout+r.stderr
            run('freeze')
            run('cards','auto')
            keys=json.loads((arm/'key.json').read_text())
            votes={name:[choice,'both','yes','yes','both','yes','yes']
                   for name,(k,choice) in keys.items()}
            def vote():
                for i in range(1,4):(arm/f'r{i}.json').write_text(json.dumps(votes))
            vote()
            output=run('score','auto')
            for expected in ['Legacy all-24 verdict STOP','opening PASS','closing INCONCLUSIVE',
                             'Identical-panel preference','opening n 20']:
                self.assertIn(expected,output)
            name=next(n for n,(k,_) in keys.items() if k=='fixture24')
            votes[name][3]='?'
            vote()
            self.assertIn('opening STOP',run('score','auto',status=1))
            path=arm/'fixture0'/'seam.json'
            path.write_text(path.read_text()+' ')
            self.assertIn('Changed locked evidence',run('score','auto',status=1))

if __name__=='__main__':unittest.main()
