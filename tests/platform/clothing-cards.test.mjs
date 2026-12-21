import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {nightLooks,nightPresets} from '../../src/content/night.js'

test('the web build includes a distinct product shot and profile for each After Hours card',async()=>{
  const list=new Set((await readFile('services/web-assets.txt','utf8')).trim().split(/\r?\n/))
  const subjects=[...nightPresets.map(p=>p.id),...nightLooks.map(look=>'look-'+look.ref)]
  for(const id of subjects){
    let front
    for(const suffix of ['','-side']){
      const name='thumbs/garments/'+id+suffix+'.webp'
      assert.ok(list.has(name),name)
      const bytes=await readFile('public/'+name)
      assert.equal(bytes.toString('ascii',0,4),'RIFF',name)
      assert.equal(bytes.readUInt32LE(4)+8,bytes.length,name)
      assert.equal(bytes.toString('ascii',8,12),'WEBP',name)
      // Chrome can write an extended WebP header with a color profile or
      // a plain VP8 keyframe. Both describe the same layout on the card.
      const type=bytes.toString('ascii',12,16)
      assert.ok(type==='VP8X'||type==='VP8 ',name)
      const width=type==='VP8X'?bytes.readUIntLE(24,3)+1:bytes.readUInt16LE(26)&0x3fff
      const height=type==='VP8X'?bytes.readUIntLE(27,3)+1:bytes.readUInt16LE(28)&0x3fff
      assert.equal(width,528,name)
      assert.equal(height,id.startsWith('look-')?704:480,name)
      if(front)assert.ok(!front.equals(bytes),name)
      else front=bytes
    }
  }
})
