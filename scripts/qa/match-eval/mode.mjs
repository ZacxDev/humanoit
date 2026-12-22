// Which fit mode a match-eval run used: full (every step) or --pose-only
// (page.js evaluate poseOnly: no face-scope fits). The render the pose
// detector reads differs between the two on close-ups, so report/compare
// refuse to put a pose-only run beside a full one, as they refuse two
// renderers (renderer.mjs).
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'

// meta.json's poseOnly. Runs made before run.mjs recorded it were full runs
// unless made with --pose-only, which no record shows, so they read as full
// (false); a pose-only run of that time compares as a full one.
export async function runPoseOnly(dir){
  const meta=await readFile(join(dir,'meta.json'),'utf8').then(JSON.parse,()=>null)
  return meta?.poseOnly===true
}

const name=poseOnly=>poseOnly?'pose-only':'full'
// null when two runs may be compared, else why not.
export function modeMismatch(a,b){
  if(a===b)return null
  return `runs were made in different fit modes: '${name(a)}' vs '${name(b)}'`
}

export const MODE_FORCE_FLAG='--allow-mode-mismatch'
