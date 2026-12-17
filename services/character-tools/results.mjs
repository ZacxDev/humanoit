import {createHash} from 'node:crypto'
import {SetupError} from '../character-download.mjs'
import files from '../pack-files.json' with {type:'json'}
import {repackArchive} from './archive.mjs'

const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

export function verifiedOutput(key,data){
  if(!Object.hasOwn(files,key))throw Error('Unknown generated file.')
  const record=files[key]
  const matches=bytes=>bytes.length===record.bytes&&digest(bytes)===record.sha256
  if(matches(data))return data
  // The fast path usually succeeds. A different local deflater may have
  // produced the right payload in a different container. Never trust either
  // encoding unless the final bytes exactly match our release.
  let packed
  try{packed=repackArchive(key,data)}catch{} // Corrupt or oversized stream.
  if(packed&&matches(packed))return packed
  // PNG fallback validates the received encoding itself (see archive.mjs)
  // and returns it unchanged; its pixels come from sha-verified inputs.
  if(packed===data)return data
  throw new SetupError('Generated '+key.split('/').pop()+' failed verification on '+process.platform+' '+process.arch+
    '. Received '+data.length+' bytes, expected '+record.bytes+'. SHA-256 '+digest(data)+'. Verified downloads were kept.')
}

export function pythonFailure(label,error){
  // Do not expose exception text, commands, private paths or job input.
  const reason=error.killed?'timeout':Number.isInteger(error.code)?'exit '+error.code:
    error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'?'output too large':'process error'
  const line=String(error.stderr??'').matchAll(/convert\.py", line (\d+)/g)
  const where=Array.from(line).at(-1)?.[1]
  return new SetupError(label+' conversion failed on '+process.platform+' '+process.arch+' (Python '+reason+
    (where?', converter line '+where:'')+'). Verified downloads were kept.')
}
