import test from 'node:test'
import assert from 'node:assert/strict'
import {extremityFixture as fixture} from './measure-fixture.mjs'
import {markerPosition,measureExtremity,measurementCSV,sampleMetric} from '../../src/extremities/measure.js'

const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' vs '+b)

test('finger widths use the local joint bisector and halfway plane, with edge guides that follow poses',()=>{
  const {b,m}=fixture()
  for(const side of ['left','right']){
    const {rows}=measureExtremity(b,m,'Hands',side)
    assert.equal(rows[0].pipToShaft,undefined)
    for(const row of rows.slice(1)){
      const {PipWidth,MidShaftWidth}=row.metrics
      close(PipWidth.mm,side==='left'?18:16)
      close(MidShaftWidth.mm,side==='left'?15:16)
      close(row.pipToShaft,side==='left'?1.2:1)
      assert.equal(PipWidth.control,undefined)
      for(const metric of [PipWidth,MidShaftWidth]){
        assert.equal(metric.path.length,2)
        for(const edge of metric.path){
          close(edge.t,.5)
          const point=markerPosition(m,edge)
          m.positions[3*edge.a]+=.004
          close(markerPosition(m,edge).x-point.x,.002)
        }
        close(sampleMetric(b,m,'Hands',side,metric.id).mm,metric.mm)
      }
    }
  }
})

test('missing sections have no guide or ratio, and hand CSV additions preserve all original columns',()=>{
  const {b,m}=fixture()
  const lines=options=>measurementCSV(b,m,options).trim().split('\r\n').map(row=>row.split(','))
  const original=lines(),expanded=lines({fingerWidths:true})
  assert.deepEqual(expanded.map(row=>row.slice(0,6)),original)
  const widths=expanded.slice(1).filter(row=>row[6])
  assert.equal(widths.length,8)
  assert.ok(widths.every(row=>row[0]==='Hands'&&row[2]!=='Thumb'&&row[3]==='Width'))
  assert.deepEqual(widths[0].slice(6),['18.0000','15.0000','1.2000'])
  const pip=b.jointNames.indexOf('index_02_l'),dip=b.jointNames.indexOf('index_03_l')
  m.restJoints.copyWithin(3*dip,3*pip,3*pip+3)
  m.restPositions=m.restPositions.slice()
  const {metrics,pipToShaft}=measureExtremity(b,m,'Hands','left').rows[1]
  assert.equal(metrics.MidShaftWidth.mm,null)
  assert.deepEqual(metrics.MidShaftWidth.path,[])
  assert.equal(pipToShaft,null)
})
