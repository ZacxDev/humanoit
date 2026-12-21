// The nose fit's sliders and how a fitted change is applied (no browser-only imports: match-image/index.js loads
// this eagerly, the fit itself lazily).
import {sliders,adjusted} from '../../../precision/solve/parameters.js'
import {SLIDERS} from './fitter.js'

export {SLIDERS}

// The nose sliders of a head (parameters.js sliders(), non-split), in SLIDERS order, with their current values:
// set(head, d) writes initial + d, and lo = -100 - initial for a single-valued control (wingFlare: both sides, which
// the setter keeps equal).
export function noseParams(head){
  const all=sliders(head)
  const params=SLIDERS.map(k=>all.find(p=>p.key===k))
  if(params.some(p=>!p))return null
  return {params,x0:params.map(p=>-100-p.lo)}
}

// Apply a fitted change (dx per SLIDERS entry) through each slider's own setter.
export function applyNose(state,{dx}){
  const n=noseParams(state.head)
  if(!n)return state
  state.head=adjusted(state.head,n.params,dx)
  return state
}
