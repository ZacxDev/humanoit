import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {nativeRuntime} from '../../companion/native.mjs'

const apple={platform:'darwin',home:'/Users/Test Person',env:{PATH:'/usr/bin',GEMINI_API_KEY:'private'}}
const windows={platform:'win32',home:'C:/Users/Test Person',env:{
  LOCALAPPDATA:'C:/Users/Test Person/AppData/Local',SYSTEMROOT:'C:/Windows',
  PATH:'C:/Windows/System32',PYTHONPATH:'unsafe',GEMINI_API_KEY:'private'
}}
const backend=name=>Buffer.from(JSON.stringify({backend:name}))

test('Windows probes the same isolated venv and dispatches only the working device',async()=>{
  const calls=[]
  const {nativeCapabilities,bakeCommand,voiceCommand}=nativeRuntime({...windows,probe:async(command,timeout)=>{
    calls.push({command,timeout})
    return backend('cuda')
  }})
  const [first,other]=await Promise.all([nativeCapabilities('garment'),nativeCapabilities('garment')])
  assert.deepEqual(first,{garment:{available:true,backend:'cuda'}})
  assert.deepEqual(first,other)
  assert.deepEqual(await nativeCapabilities('garment'),first)
  assert.equal(calls.length,1)
  const [{command,timeout}]=calls
  assert.ok(timeout>0&&timeout<=35000)
  assert.equal(command.args.at(-1),'--probe')
  assert.ok(!command.args.includes('metal'))
  const job=bakeCommand(first.garment.backend)
  assert.deepEqual(job.args.slice(-2),['--backend','cuda'])
  assert.equal(job.program,command.program)
  const root='C:\\Users\\Test Person\\Humanoit\\Runtimes\\cloth-bake'
  assert.equal(job.program,root+'\\venv\\Scripts\\python.exe')
  assert.deepEqual(job.options,command.options)
  assert.equal(job.options.env.PYTHONPATH,root+'\\source;'+root+'\\metal\\src')
  assert.equal(job.options.env.SYSTEMROOT,'C:/Windows')
  assert.equal(job.options.env.GEMINI_API_KEY,undefined)
  assert.equal(job.options.windowsHide,true)
  assert.equal(voiceCommand.program,'C:\\Users\\Test Person\\Humanoit\\PrivateAssets\\Speech\\.venv\\Scripts\\python.exe')
  assert.equal(voiceCommand.options.env.PYTHONPATH,undefined)
  assert.equal(bakeCommand(null,true).args.at(-1),'--progress')
})

test('CUDA graph opt-in is shared by the probe and garment job only',()=>{
  for(const value of [undefined,'0','1','yes']){
    const {bakeCommand,voiceCommand}=nativeRuntime({...windows,env:{...windows.env,HUMANOIT_CUDA_GRAPH:value}})
    for(const device of ['auto','cuda','cpu','metal',null]){
      const {env}=bakeCommand(device).options
      const enabled=value==='1'&&(device==='cuda'||device==='auto')
      assert.equal(env.HUMANOIT_CUDA_GRAPH,enabled?'1':undefined)
      assert.ok(!env.PYTHONPATH.includes('unsafe'))
    }
    assert.equal(voiceCommand.options.env.HUMANOIT_CUDA_GRAPH,undefined)
  }
})

test('Mac uses Metal only after a successful solve, falls back to a separately tested CPU',async()=>{
  for(const metal of [true,false]){
    const calls=[]
    const runtime=nativeRuntime({...apple,probe:async command=>{
      calls.push(command)
      if(command.args.includes('metal')){
        if(metal)return backend('metal')
        throw Error('MLX unavailable')
      }
      return backend('cpu')
    }})
    const {garment}=await runtime.nativeCapabilities('garment')
    assert.equal(garment.backend,metal?'metal':'cpu')
    assert.equal(calls.length,metal?1:2)
    assert.match(calls[0].program,/metal\/.venv\/bin\/python$/)
    assert.equal(calls[0].options.env.PYTHONPATH,'')
    const job=runtime.bakeCommand(garment.backend)
    assert.equal(job.program,calls.at(-1).program)
    assert.deepEqual(job.args.slice(-2),['--backend',garment.backend])
    assert.equal(job.options.env.GEMINI_API_KEY,undefined)
  }
})

test('task-specific checks do not start other solvers and reject unsupported reports',async()=>{
  let calls=0
  const {nativeCapabilities}=nativeRuntime({...windows,probe:async()=>{calls++;return backend('metal')}})
  for(const name of ['hair','keys','mcp','lips','__proto__'])assert.deepEqual(await nativeCapabilities(name),{})
  assert.equal(calls,0)
  for(const name of ['cloth','voice','garment']){
    const result=await nativeCapabilities(name)
    assert.deepEqual(Object.keys(result),[name])
    assert.equal(result[name].available,false)
    assert.equal(result[name].backend,null)
    assert.ok(result[name].reason)
  }
  assert.equal(calls,3)
})

test('speech self-test runs silent PCM through the same local decoder and checks output length',async()=>{
  for(const truncate of [true,false]){
    let captured
    const {nativeCapabilities,voiceCommand}=nativeRuntime({...apple,probe:async(command,timeout,input)=>{
      captured={command,timeout,input}
      const output=Buffer.alloc(16+5+20)
      output.write('UHV1')
      output.writeUInt32LE(input.length/4,4)
      output.writeUInt32LE(5,8)
      output.writeUInt32LE(1,12)
      output.write('["A"]',16)
      return truncate?output.subarray(0,-1):output
    }})
    const {voice}=await nativeCapabilities('voice')
    assert.equal(captured.command,voiceCommand)
    assert.deepEqual(captured.input,Buffer.alloc(3200*4))
    assert.ok(captured.timeout>0&&captured.timeout<=15000)
    assert.equal(voice.available,!truncate)
    assert.equal(voice.backend,truncate?null:'cpu')
  }
})

test('missing native installations are isolated and do not expose local paths',async t=>{
  const home=await mkdtemp(join(tmpdir(),'Humanoit native test '))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const {nativeCapabilities,root,voiceInstalled}=nativeRuntime({home,env:{FORMA_NEDO_HOME:join(home,'custom root')}})
  assert.equal(root,join(home,'custom root'))
  assert.equal(voiceInstalled(),false)
  const all=await nativeCapabilities()
  assert.deepEqual(Object.keys(all),['cloth','garment','voice'])
  for(const status of Object.values(all)){
    assert.equal(status.available,false)
    assert.equal(status.backend,null)
    assert.ok(status.reason&&!status.reason.includes(home))
  }
})

test('Apple Silicon validates the pullover optimizer independently of pattern Metal',async()=>{
  for(const mode of ['metal','missing','mismatch','unavailable']){
    const calls=[]
    const runtime=nativeRuntime({...apple,arch:'arm64',probe:async command=>{
      calls.push(command)
      if(command.args.includes('--metal-optimizer')){
        if(mode==='metal')return backend('metal')
        if(mode==='mismatch')return backend('cpu')
        throw Error('MLX unavailable')
      }
      if(mode==='unavailable')throw Error('Native unavailable')
      return backend('cpu')
    }})
    const {cloth}=await runtime.nativeCapabilities('cloth')
    assert.equal(cloth.backend,mode==='metal'?'metal':mode==='unavailable'?null:'cpu')
    assert.equal(cloth.available,mode!=='unavailable')
    assert.equal(calls.length,mode==='metal'?1:2)
    assert.deepEqual(calls[0].args.slice(-2),['--metal-optimizer','--probe'])
    assert.equal(calls[0].options.env.GEMINI_API_KEY,undefined)
    assert.match(calls[0].program,/cloth-bake\/venv\/bin\/python$/)
    if(!cloth.available)continue
    const job=runtime.bakeCommand(null,true,cloth.backend)
    assert.equal(job.program,calls.at(-1).program)
    assert.deepEqual(job.options,calls.at(-1).options)
    assert.deepEqual(job.args.slice(0,-1),calls.at(-1).args.slice(0,-1))
    assert.equal(job.args.at(-1),'--progress')
    assert.ok(!runtime.bakeCommand('metal').args.includes('--metal-optimizer'))
  }
})

test('Intel and Windows run the CPU tailored probe without the Apple module',async()=>{
  for(const platform of [apple,windows]){
    const runtime=nativeRuntime({...platform,arch:'x64',probe:async command=>{
      assert.equal(command.args.includes('--metal-optimizer'),false)
      return backend('cpu')
    }})
    assert.equal((await runtime.nativeCapabilities('cloth')).cloth.backend,'cpu')
  }
})
