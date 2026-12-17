// Nose comparison by a vision model: one request with two same-scale crops,
// the PHOTO first and the current RENDER second, answered from a fixed
// vocabulary. Shared by the Companion route (services/match.mjs), which
// sends the prompt and validates the reply, and the editor, which maps a
// verdict to slider steps (nose-steps.js). Pure.
//
// Every verdict describes the PERSON in the photo relative to the CHARACTER
// in the render: "narrower" means the person's nose is narrower, so the
// character's must get narrower.

export const NOSE_PROMPT_VERSION='nose-1'

// Ordinal -2..2 per word. The order is the meaning: index 2 is "same".
export const SCALES={
  width:['much narrower','narrower','same','wider','much wider'],
  bridge:['much narrower','narrower','same','wider','much wider'],
  tipSize:['much smaller','smaller','same','larger','much larger'],
  tipUpturn:['much less','less','same','more','much more'],
  length:['much shorter','shorter','same','longer','much longer'],
  nostrils:['much less','less','same','more','much more']
}
export const ATTRIBUTES=Object.keys(SCALES)
export const CONFIDENCE=['low','medium','high']

const what={
  width:'overall nose width across the nostril wings (alae)',
  bridge:'width of the nasal bridge between the eyes',
  tipSize:'size of the nose tip (the rounded lobule)',
  tipUpturn:'how much the nose tip points upward',
  length:'nose length from between the eyes down to where the nose meets the upper lip',
  nostrils:'how much of the nostril openings is visible'
}

export const NOSE_PROMPT=`You compare noses. Image 1 is a photo of a real person. Image 2 is a 3D character rendered from the same camera.
Both are grayscale crops at the SAME SCALE: the inner corners of the eyes are the same distance apart in both images, and the nose is centred.
For each attribute, describe the PERSON's nose (image 1) relative to the CHARACTER's nose (image 2), using only the allowed words:
${ATTRIBUTES.map(k=>`- ${k}: ${what[k]}. One of: ${SCALES[k].map(w=>'"'+w+'"').join(', ')}.`).join('\n')}
Judge shape and proportion only, relative to the distance between the inner eye corners. Ignore skin colour, texture, lighting, shadows, makeup, facial hair, image sharpness and facial expression.
Use "same" when the difference is small or you cannot tell. For each attribute give a confidence: "low", "medium" or "high". Use "low" when that part is hidden, blurred or unclear.
Answer with JSON only.`

// The provider's structured-output schema (JSON Schema subset).
export const NOSE_SCHEMA={
  type:'object',
  properties:Object.fromEntries(ATTRIBUTES.map(k=>[k,{type:'object',
    properties:{verdict:{type:'string',enum:SCALES[k]},confidence:{type:'string',enum:CONFIDENCE}},
    required:['verdict','confidence']}])),
  required:ATTRIBUTES
}

// Strict validation: exactly the six attributes, each exactly {verdict,
// confidence} from its own vocabulary. Anything else is null, and the
// caller skips the round rather than guessing.
export function parseVerdict(value){
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const keys=Object.keys(value)
  if(keys.length!==ATTRIBUTES.length||!ATTRIBUTES.every(k=>keys.includes(k)))return null
  const out={}
  for(const k of ATTRIBUTES){
    const item=value[k]
    if(!item||typeof item!=='object'||Array.isArray(item))return null
    const fields=Object.keys(item)
    if(fields.length!==2||!SCALES[k].includes(item.verdict)||!CONFIDENCE.includes(item.confidence))return null
    out[k]={verdict:item.verdict,confidence:item.confidence}
  }
  return out
}

// "much narrower" -> -2 ... "much wider" -> 2.
export const ordinal=(attribute,verdict)=>SCALES[attribute].indexOf(verdict)-2
